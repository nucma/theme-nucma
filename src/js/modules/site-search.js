/**
 * 站内搜索弹层（主题自带，替代 PluginSearchWidget 的界面）。
 *
 * 数据走 Halo 核心的索引检索接口，返回体里除了标题和摘要，还有 type、发布时间、
 * permalink，所以分组和日期柱都能在前端直接排。索引只有 post/page，成员与友情链接
 * 由弹层首次打开时懒加载的公开接口在本地匹配；署名索引里没有（ownerName 是登录名），
 * 同样从文章公开接口取注解/默认署名，与归档页同一条回落链。
 *
 * 接口对高亮词的处理是「把你传的标签名原样包上」，因此先把除 mark 以外的标签剥掉、
 * 整体转义、再把 &lt;mark&gt; 还原，注入的一律是纯文本加 mark。
 */
import { t } from './i18n.js';

var ENDPOINT = '/apis/api.halo.run/v1alpha1/indices/-/search';
var HIGHLIGHT_API = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginPostSignature/highlights';
var MEMBERS_API = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/members';
var MEMBER_GROUPS_API = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/membergroups';
var LINKS_API = '/apis/api.link.halo.run/v1alpha1/links';
var LINK_GROUPS_API = '/apis/api.link.halo.run/v1alpha1/linkgroups';
var POSTS_API = '/apis/api.content.halo.run/v1alpha1/posts';
/* 划线节选回填的最大字符数，与原生节选截断（132）同一口径 */
var HL_EXCERPT_MAX = 132;
var HISTORY_KEY = 'nucma.search.history';
var HISTORY_MAX = 8;
var LIMIT = 20;
var DEBOUNCE = 220;
var MIN_KEYWORD = 1;

/* 第 6 套「筛选条」：分组顺序按用户定的 文章 → 页面 → 成员 → 友情链接，
   row = 日期柱+标题+署名节选的行，card = 站点同款卡片。 */
var GROUP_DEFS = [
  { key: 'post', type: 'post.content.halo.run', shape: 'row', label: function () { return t('search.groupPost'); } },
  { key: 'page', type: 'page.content.halo.run', shape: 'row', label: function () { return t('search.groupPage'); } },
  { key: 'member', local: 'member', shape: 'card', label: function () { return t('search.groupMember'); } },
  { key: 'link', local: 'link', shape: 'card', label: function () { return t('search.groupLink'); } }
];

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function highlight(value) {
  return esc(value)
    .replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>');
}

/** 本地池（成员/链接）不经过索引接口，命中位置自己找，逐段转义后再包 mark。 */
function mark(value, keyword) {
  var text = String(value == null ? '' : value);
  var needle = String(keyword || '').toLowerCase();
  if (!needle) return esc(text);
  var out = '';
  var from = 0;
  for (;;) {
    var at = text.toLowerCase().indexOf(needle, from);
    if (at < 0) break;
    out += esc(text.slice(from, at)) + '<mark>' + esc(text.slice(at, at + needle.length)) + '</mark>';
    from = at + needle.length;
  }
  return out + esc(text.slice(from));
}

function hostOf(url) {
  return String(url || '').replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').split('/')[0];
}

/** 卡片没有头像/logo 时用首字占位，取法按码点，避免生僻字被切成半个代理对。 */
function firstChar(text) {
  var chars = Array.from(String(text || '').trim());
  return chars.length ? chars[0] : '?';
}

/** 摘要优先用 description；缺了就从正文剥标签取一段。 */
function excerpt(hit) {
  var raw = hit.description || hit.content || '';
  if (!hit.description) raw = String(raw).replace(/<(?!\/?mark>)[^>]*>/g, ' ');
  raw = String(raw).replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  return highlight(raw.length > 132 ? raw.slice(0, 132) + '…' : raw);
}

/** 日期柱拆成「年份小字 + MM-DD 块」，和归档页的左列一个结构。 */
function dateParts(iso) {
  if (!iso) return { y: '', md: '' };
  var d = new Date(iso);
  if (isNaN(d.getTime())) return { y: '', md: '' };
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return { y: String(d.getFullYear()), md: pad(d.getMonth() + 1) + '-' + pad(d.getDate()) };
}

function readHistory() {
  try {
    var list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string' && x; }) : [];
  } catch (e) {
    return [];
  }
}

function writeHistory(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
  } catch (e) {
    // 隐私模式下 localStorage 会抛，忽略即可
  }
}

export function initSiteSearch() {
  var root = document.getElementById('nucma-search');
  if (!root || root.dataset.nucmaSearch === 'true') return;
  root.dataset.nucmaSearch = 'true';

  var input = root.querySelector('#ns-input');
  var panel = root.querySelector('.ns__panel');
  var listEl = root.querySelector('[data-ns-list]');
  var hintEl = root.querySelector('[data-ns-hint]');
  var stateEl = root.querySelector('[data-ns-state]');
  var stateMain = root.querySelector('[data-ns-state-main]');
  var stateSub = root.querySelector('[data-ns-state-sub]');
  var recentEl = root.querySelector('[data-ns-recent]');
  var recentList = root.querySelector('[data-ns-recent-list]');
  var clearBtn = root.querySelector('[data-ns-clear]');
  var countEl = root.querySelector('[data-ns-count]');
  var chipsEl = root.querySelector('[data-ns-chips]');
  var chipsList = root.querySelector('[data-ns-chips-list]');
  var timeEl = root.querySelector('[data-ns-time]');

  // 成员与友情链接不在核心索引里：首屏不渲染，弹层首次打开时按需拉公开接口（见 ensureExtra），
  // 全站页面因此少掉一段隐藏 DOM，缓存由浏览器与浏览器前进后退复用。
  var pool = { member: [], link: [] };
  // 文章署名同样靠公开接口取：注解 nucma.cn/author → 后台默认署名（theme.config.sidebar.author_text）。
  var authorMap = {};
  var extraPromise = null;
  /* 三类「结果不完整」分开记，避免超时先设提示、后到数据补齐提示却粘滞不清（HALO-206）：
     extraFailed = 分组/成员/友链/文章接口真实失败；extraTruncated = fetchAll 触顶；
     extraTimedOut = 5s 兜底超时（仅临时态，数据补齐后必须清除）。 */
  var extraFailed = false;
  var extraTruncated = false;
  var extraTimedOut = false;

  function partialNotice() {
    return (extraFailed || extraTruncated || extraTimedOut) ? t('search.partialData') : '';
  }

  function fetchJson(url) {
    return fetch(url, { headers: { Accept: 'application/json' } }).then(function (resp) {
      if (!resp.ok) throw new Error('http ' + resp.status);
      return resp.json();
    });
  }

  /* 分页拉全：成员/友链/文章接口默认一页 100 条，只拉第 1 页会让第 100 条之后的条目搜不到。
     逐页拉到没有下一页或达到上限为止；同页无新条目、或接口忽略分页参数时立即收敛，防止死循环。 */
  function fetchAll(url, pageSize, cap) {
    var size = pageSize || 100;
    var limit = cap || 2000;
    var maxPages = Math.max(1, Math.ceil(limit / size)) + 1;
    var collected = [];
    var seen = {};
    function next(page) {
      var sep = url.indexOf('?') >= 0 ? '&' : '?';
      return fetchJson(url + sep + 'page=' + page + '&size=' + size).then(function (data) {
        var items = Array.isArray(data) ? data : ((data && data.items) || []);
        var added = 0;
        items.forEach(function (it) {
          var meta = (it && it.metadata) || {};
          var spec = (it && it.spec) || {};
          var key = meta.name || spec.url || spec.displayName || (it && it.name) || '';
          if (!key) key = '@' + page + '-' + added;
          if (seen[key]) return;
          seen[key] = 1;
          collected.push(it);
          added += 1;
        });
        var total = data && typeof data.total === 'number' ? data.total : -1;
        var hasMoreByApi = added > 0 && items.length >= size &&
          (total >= 0 ? collected.length < total : true);
        if (hasMoreByApi && (collected.length >= limit || page >= maxPages)) extraTruncated = true;
        var more = hasMoreByApi && collected.length < limit;
        return (more && page < maxPages) ? next(page + 1) : collected;
      });
    }
    return next(1);
  }

  function nameOfGroup(group) {
    var name = (group && group.metadata && group.metadata.name) || (group && group.name) || '';
    var display = (group && group.spec && group.spec.displayName) || (group && group.displayName) || name;
    return { name: name, display: display };
  }

  function loadExtra() {
    var membersJob = Promise.all([
      fetchAll(MEMBERS_API, 100, 2000),
      fetchJson(MEMBER_GROUPS_API).catch(function (err) {
        extraFailed = true;
        if (window.console && console.warn) console.warn('[ns-search] member groups failed', err);
        return [];
      })
    ]).then(function (res) {
      var groupNames = {};
      var groups = res[1];
      if (groups && !Array.isArray(groups)) groups = groups.items || [];
      (groups || []).forEach(function (g) {
        var pair = nameOfGroup(g);
        if (pair.name) groupNames[pair.name] = pair.display;
      });
      var memberData = res[0];
      var items = Array.isArray(memberData) ? memberData : ((memberData && memberData.items) || []);
      pool.member = items.map(function (m) {
        var spec = m.spec || {};
        var avatar = spec.avatar || '';
        if (avatar && avatar.indexOf('qlogo.cn') >= 0) avatar = avatar.replace('s=640', 's=160');
        var name = (m.metadata && m.metadata.name) || '';
        return {
          name: spec.displayName || '',
          desc: '',
          group: groupNames[spec.groupName] || '',
          school: spec.school || '',
          avatar: avatar,
          logo: '',
          url: name ? '/members?badge=' + encodeURIComponent(name) : '/members'
        };
      });
    }).catch(function (err) {
      /* 插件缺失或接口异常：成员组自然为空，但要让人知道结果不完整 */
      extraFailed = true;
      if (window.console && console.warn) console.warn('[ns-search] members failed', err);
    });

    var linksJob = Promise.all([
      fetchAll(LINKS_API, 100, 2000),
      fetchJson(LINK_GROUPS_API).catch(function (err) {
        extraFailed = true;
        if (window.console && console.warn) console.warn('[ns-search] link groups failed', err);
        return [];
      })
    ]).then(function (res) {
      var groupNames = {};
      var groups = res[1];
      if (groups && !Array.isArray(groups)) groups = groups.items || [];
      (groups || []).forEach(function (g) {
        var pair = nameOfGroup(g);
        if (pair.name) groupNames[pair.name] = pair.display;
      });
      var data = res[0];
      var items = Array.isArray(data) ? data : ((data && data.items) || []);
      pool.link = items.map(function (l) {
        var spec = l.spec || {};
        return {
          name: spec.displayName || '',
          desc: spec.description || '',
          group: groupNames[spec.groupName] || '',
          school: '',
          avatar: '',
          logo: spec.logo || '',
          url: spec.url || ''
        };
      });
    }).catch(function (err) {
      extraFailed = true;
      if (window.console && console.warn) console.warn('[ns-search] links failed', err);
    });

    var postsJob = fetchAll(POSTS_API, 100, 2000).then(function (items) {
      items = items || [];
      var fallback = root.dataset.nsDefaultAuthor || '';
      items.forEach(function (p) {
        var name = p.metadata && p.metadata.name;
        if (!name) return;
        var ann = (p.metadata && p.metadata.annotations) || {};
        var author = ann['nucma.cn/author'] || fallback;
        if (author) authorMap[name] = author;
      });
    }).catch(function (err) {
      extraFailed = true;
      if (window.console && console.warn) console.warn('[ns-search] posts failed', err);
    });

    return Promise.all([membersJob, linksJob, postsJob]).catch(function (err) {
      extraFailed = true;
      if (window.console && console.warn) console.warn('[ns-search] extra sources failed', err);
    });
  }

  /** 懒加载只触发一次；给个 5s 兜底，接口卡死不拖住搜索结果显示，超时先提示、后到再补渲染。 */
  function ensureExtra() {
    if (!extraPromise) extraPromise = loadExtra();
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (timedOut) {
        if (done) return;
        done = true;
        if (timedOut && !extraTimedOut) extraTimedOut = true;
        resolve();
      };
      extraPromise.then(function () { finish(false); }, function () { finish(false); });
      window.setTimeout(function () { finish(true); }, 5000);
    });
  }

  var items = [];
  var sel = -1;
  var seq = 0;
  var timer = 0;
  var lastOpener = null;
  var groups = [];      // 当次结果按组分好，chips 只切视图不重查
  var filter = '';
  /* 会话级划线缓存：postName -> Promise(划线列表)，弹层关闭不清理（跨搜索复用） */
  var hlCache = {};
  var lastKeyword = '';

  function show(el, on) { el.hidden = !on; }

  function hideChips() {
    show(chipsEl, false);
    chipsList.innerHTML = '';
  }

  function setIdle() {
    items = [];
    sel = -1;
    groups = [];
    filter = '';
    panel.classList.remove('is-loading');
    listEl.innerHTML = '';
    hideChips();
    show(stateEl, false);
    show(hintEl, !input.value.trim());
    var history = readHistory();
    show(recentEl, history.length > 0);
    recentList.innerHTML = history.map(function (kw) {
      return '<button type="button" class="ns__recentItem" data-ns-kw="' + esc(kw) + '">' + esc(kw) + '</button>';
    }).join('');
    countEl.textContent = '';
  }

  function setState(main, sub) {
    items = [];
    sel = -1;
    groups = [];
    filter = '';
    panel.classList.remove('is-loading');
    listEl.innerHTML = '';
    hideChips();
    show(hintEl, false);
    show(recentEl, false);
    stateMain.textContent = main;
    var notice = partialNotice();
    stateSub.textContent = [sub || '', notice].filter(Boolean).join(' · ');
    show(stateSub, !!(sub || notice));
    show(stateEl, true);
    countEl.textContent = '';
  }

  /** 文章/页面的行：日期柱 + 标题；第二行「文 / 署名 · 节选」只在节选真带划线时出现。 */
  function rowHtml(hit, index) {
    var d = dateParts(hit.creationTimestamp);
    var text = excerpt(hit);
    var author = authorMap[hit.metadataName] || '';
    var byline = text.indexOf('<mark>') >= 0
      ? '<span class="ns__byline">' +
      (author ? '<em>' + esc(t('post.bylinePrefix')) + '</em><b>' + esc(author) + '</b>' : '') +
      '<i>' + text + '</i></span>'
      : '';
    return '<a class="ns__row" role="listitem" href="' + esc(hit.permalink || '#') + '" data-i="' + index + '">' +
      '<span class="ns__dayCol">' +
      (d.y ? '<span class="ns__year">' + d.y + '</span>' : '') +
      '<span class="ns__day">' + esc(d.md) + '</span></span>' +
      '<span class="ns__main">' +
      '<span class="ns__title">' + highlight(hit.title) + '</span>' +
      byline +
      '</span></a>';
  }

  /** 成员/链接的卡片：和成员页、友链页同款（48 方图 + 名称 + 副行），选中态用卡片自己的 3px 朱红左条。 */
  function cardHtml(hit, index, keyword) {
    var isLink = hit.kind === 'link';
    var media = isLink ? hit.logo : hit.avatar;
    var sub;
    var attrs = '';
    if (isLink) {
      sub = [hostOf(hit.permalink), hit.description].filter(Boolean).join(' · ');
      attrs = ' target="_blank" rel="noopener noreferrer"';
    } else {
      sub = [hit.school, hit.group].filter(Boolean).join(' · ');
    }
    return '<a class="ns__card" role="listitem" href="' + esc(hit.permalink || '#') + '"' + attrs +
      ' data-i="' + index + '">' +
      '<span class="ns__logo">' +
      (media ? '<img src="' + esc(media) + '" alt="" loading="lazy" width="48" height="48">' : esc(firstChar(hit.title))) +
      '</span>' +
      '<span class="ns__cinfo">' +
      '<span class="ns__cname"><b>' + mark(hit.title, keyword) + '</b>' +
      (isLink ? '' : '<span class="ns__badge">' + esc(t('members.verified')) + '</span>') +
      '</span>' +
      (sub ? '<span class="ns__csub">' + mark(sub, keyword) + '</span>' : '') +
      '</span></a>';
  }

  function matchLocal(kind, keyword) {
    var needle = keyword.toLowerCase();
    var out = [];
    pool[kind].forEach(function (row) {
      if ((row.name + ' ' + row.desc + ' ' + row.group + ' ' + row.school).toLowerCase().indexOf(needle) < 0) return;
      out.push({
        local: true, kind: kind, title: row.name, description: row.desc,
        group: row.group, school: row.school, avatar: row.avatar, logo: row.logo,
        permalink: row.url
      });
    });
    return out;
  }

  function render(hits, millis, keyword) {
    panel.classList.remove('is-loading');
    show(hintEl, false);
    show(recentEl, false);
    show(stateEl, false);

    var buckets = [];
    // 顺序按用户定的：文章 → 页面 → 成员 → 友情链接（页面属正文，紧跟文章）
    GROUP_DEFS.forEach(function (def) {
      var bucket = def.local ? matchLocal(def.local, keyword)
        : hits.filter(function (h) { return h.type === def.type; });
      if (bucket.length) buckets.push({ key: def.key, label: def.label(), shape: def.shape, items: bucket });
    });

    groups = buckets;
    filter = '';
    lastKeyword = keyword;
    if (!buckets.length) {
      listEl.innerHTML = '';
      setState(t('search.noResults'), t('search.emptyHint'));
      return;
    }
    renderChips(millis);
    renderList();
  }

  function renderChips(millis) {
    var total = groups.reduce(function (n, g) { return n + g.items.length; }, 0);
    var chips = [{ key: '', label: t('common.all'), n: total }].concat(groups.map(function (g) {
      return { key: g.key, label: g.label, n: g.items.length };
    }));
    chipsList.innerHTML = chips.map(function (c) {
      return '<button type="button" class="ns__chip" data-ns-filter="' + esc(c.key) + '">' +
        esc(c.label) + '<span class="ns__chipN">' + c.n + '</span></button>';
    }).join('');
    var notice = partialNotice();
    timeEl.textContent = millis + ' ms' + (notice ? ' · ' + notice : '');
    show(chipsEl, true);
  }

  /** chips 只切视图：分组数据还在内存里，切换不再打接口。 */
  function renderList() {
    var shown = filter ? groups.filter(function (g) { return g.key === filter; }) : groups;
    var rows = [];
    var html = '';
    var index = 0;
    shown.forEach(function (g) {
      html += '<p class="ns__group"><span class="ns__groupDash" aria-hidden="true"></span>' +
        esc(g.label) + '<span class="ns__groupN">' + g.items.length + '</span></p>';
      if (g.shape === 'card') {
        html += '<div class="ns__cards">' + g.items.map(function (hit) {
          rows.push(hit);
          return cardHtml(hit, index++, lastKeyword);
        }).join('') + '</div>';
      } else {
        g.items.forEach(function (hit) {
          rows.push(hit);
          html += rowHtml(hit, index++);
        });
      }
    });
    items = rows;
    /* 新结果一律不带预选：只有真按过 ↑↓ 才出现高亮，鼠标没碰却有一行「被选中」是假信号 */
    sel = -1;
    listEl.innerHTML = html;
    countEl.textContent = t('search.hitsTotal', rows.length);
    paint();
    hydrateHighlights();
  }

  /* 搜索结果的节选优先显示「被划线的话」：对文章/页面类结果异步查划线，
     取 count 最高的一条替换掉原来的 description/正文截断节选。插件缺失或
     无划线时保持原样，不打断既有展示。 */
  function hydrateHighlights() {
    /* 竞态令牌：主查询 render 时若关键词已变（seq 前进），旧关键词的划线
       回调直接丢弃，避免慢响应把旧结果的节选串进新结果行。 */
    var token = seq;
    var posts = [];
    items.forEach(function (hit, i) {
      if (!hit || hit.local) return;
      if (hit.type !== 'post.content.halo.run' && hit.type !== 'page.content.halo.run') return;
      if (!hit.metadataName) return;
      posts.push({ hit: hit, index: i });
    });
    if (!posts.length) return;
    posts.forEach(function (entry) {
      var postName = entry.hit.metadataName;
      /* 会话级去重：同一 postName 的划线在本次弹层生命周期内只请求一次 */
      if (!hlCache[postName]) {
        var url = HIGHLIGHT_API + '?postName=' + encodeURIComponent(postName);
        hlCache[postName] = window.fetch(url, { headers: { 'Accept': 'application/json' } })
          .then(function (resp) { if (!resp.ok) throw new Error('bad'); return resp.json(); })
          .then(function (data) { return Array.isArray(data) ? data : []; })
          .catch(function (err) {
            /* 失败不缓存：下次搜索重试，本次只保留原节选 */
            delete hlCache[postName];
            throw err;
          });
      }
      hlCache[postName].then(function (list) {
        if (token !== seq) return;
        if (!list.length) return;
        var best = list.reduce(function (a, b) {
          return ((a && a.count) || 0) >= ((b && b.count) || 0) ? a : b;
        });
        if (!best || !best.text) return;
        var text = best.text;
        /* 与原生节选同一截断口径，长划线不撑乱行高 */
        if (text.length > HL_EXCERPT_MAX) text = text.slice(0, HL_EXCERPT_MAX) + '…';
        applyHighlightExcerpt(entry.index, text);
      }).catch(function () { /* 查不到划线就保留原节选 */ });
    });
  }

  /* 把某一行的节选替换成划线文本；该行没有第二行（节选）时就补一个。 */
  function applyHighlightExcerpt(index, text) {
    var row = listEl.querySelector('[data-i="' + index + '"]');
    if (!row) return;
    var main = row.querySelector('.ns__main');
    if (!main) return;
    var excerpt = esc(text);
    var byline = '<span class="ns__byline"><i>' + excerpt + '</i></span>';
    var existing = main.querySelector('.ns__byline');
    if (existing) {
      existing.innerHTML = '<i>' + excerpt + '</i>';
    } else {
      main.insertAdjacentHTML('beforeend', byline);
    }
  }

  function paint() {
    Array.prototype.forEach.call(chipsList.querySelectorAll('.ns__chip'), function (chip) {
      chip.classList.toggle('is-active', chip.getAttribute('data-ns-filter') === filter);
    });
    Array.prototype.forEach.call(listEl.querySelectorAll('[data-i]'), function (row) {
      var on = Number(row.getAttribute('data-i')) === sel;
      row.classList.toggle('is-selected', on);
      if (on) row.scrollIntoView({ block: 'nearest' });
    });
  }

  function search(keyword) {
    var token = ++seq;
    var started = Date.now();
    panel.classList.add('is-loading');
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? window.setTimeout(function () { controller.abort(); }, 8000) : 0;
    var options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyword: keyword,
        limit: LIMIT,
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>'
      })
    };
    if (controller) options.signal = controller.signal;
    fetch(ENDPOINT, options).then(function (res) {
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    }).then(function (data) {
      if (token !== seq) return;
      /* 成员/友链/署名池可能还在加载：等它就绪再渲染，避免首次搜索漏掉本地分组 */
      return ensureExtra().then(function () {
        if (token !== seq) return;
        render(data.hits || [], Date.now() - started, keyword);
        if (extraTimedOut) {
          extraPromise.then(function () {
            if (token !== seq) return;
            /* 超时只是临时态：数据补齐后清掉它，是否仍提示「部分数据」由真实失败/触顶决定（HALO-206） */
            extraTimedOut = false;
            render(data.hits || [], Date.now() - started, keyword);
          }, function () {
            if (token !== seq) return;
            extraTimedOut = false;
            render(data.hits || [], Date.now() - started, keyword);
          });
        }
      });
    }).catch(function () {
      if (token !== seq) return;
      setState(t('search.error'), '');
    }).finally(function () {
      if (timer) window.clearTimeout(timer);
    });
  }

  function onInput() {
    var keyword = input.value.trim();
    clearBtn.hidden = !keyword;
    window.clearTimeout(timer);
    if (keyword.length < MIN_KEYWORD) { setIdle(); return; }
    timer = window.setTimeout(function () { search(keyword); }, DEBOUNCE);
  }

  function remember(keyword) {
    if (!keyword) return;
    var history = readHistory().filter(function (x) { return x !== keyword; });
    history.unshift(keyword);
    writeHistory(history);
  }

  /* 开合动效：面板从页头方向下落 + 淡入（CSS transition 在 main.css 的 .ns__panel）。
     关闭不能立刻 hidden，否则倒放没机会播，所以留一个和 transform 时长一致的收尾定时器。 */
  var NS_EXIT_MS = 300;
  var exitTimer = 0;

  function open(opener) {
    lastOpener = opener || null;
    window.clearTimeout(exitTimer);
    exitTimer = 0;
    root.hidden = false;
    document.documentElement.classList.add('ns-open');
    /* 先把「收起态」落一帧再切 is-open，否则同一帧里改两次 class 过渡不会触发。 */
    void root.offsetWidth;
    root.classList.add('is-open');
    // 首次打开就预取成员/友链/署名池，和用户输入并行，不占首屏
    ensureExtra();
    // 重开时保留上一次的关键词并直接回到那份结果，只有空输入才显示提示/最近搜索。
    if (input.value.trim()) onInput(); else setIdle();
    window.setTimeout(function () { input.focus(); }, 30);
  }

  function close() {
    if (root.hidden || exitTimer) return;
    root.classList.remove('is-open');
    window.clearTimeout(exitTimer);
    exitTimer = window.setTimeout(function () {
      exitTimer = 0;
      root.hidden = true;
      /* 滚动锁放在淡出结束再解，避免收合途中滚动条回来把面板位置顶一下。 */
      document.documentElement.classList.remove('ns-open');
    }, NS_EXIT_MS);
    if (lastOpener) lastOpener.focus();
  }

  /* 键盘游标：sel = -1 表示「还没人用过上下键」，此时一行都不高亮。
     从这个起点出发，↓ 进第一条、↑ 进最后一条，之后按原逻辑循环。 */
  function move(step) {
    if (!items.length) return;
    sel = sel < 0
      ? (step > 0 ? 0 : items.length - 1)
      : (sel + step + items.length) % items.length;
    paint();
  }

  function activate() {
    var hit = items[sel];
    if (!hit) return;
    remember(input.value.trim());
    // 统一防线：只放行 http(s) 链接。友链外链走新窗口，其余站内相对路径走当前页；
    // javascript:/data: 等伪协议一律拒绝（数据侧已审核，这里是纵深防御）。
    if (/^https?:\/\//i.test(hit.permalink)) {
      if (hit.local && hit.kind === 'link') {
        window.open(hit.permalink, '_blank', 'noopener');
        return;
      }
      window.location.href = hit.permalink;
      return;
    }
    if (/^\//.test(hit.permalink)) {
      window.location.href = hit.permalink;
    }
  }

  root.addEventListener('click', function (event) {
    if (event.target.closest('[data-ns-close]')) { close(); return; }
    var chip = event.target.closest('[data-ns-filter]');
    if (chip) { filter = chip.getAttribute('data-ns-filter'); renderList(); input.focus(); return; }
    var kw = event.target.closest('[data-ns-kw]');
    if (kw) { input.value = kw.getAttribute('data-ns-kw'); onInput(); input.focus(); return; }
    if (event.target.closest('[data-ns-recent-clear]')) { writeHistory([]); setIdle(); return; }
    if (event.target.closest('[data-ns-clear]')) { input.value = ''; onInput(); input.focus(); return; }
    var row = event.target.closest('[data-i]');
    if (row) {
      event.preventDefault();
      sel = Number(row.getAttribute('data-i'));
      paint();
      activate();
    }
  });

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', function (event) {
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
    else if (event.key === 'Enter') { event.preventDefault(); if (sel >= 0) activate(); else if (input.value.trim()) search(input.value.trim()); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
  });

  document.addEventListener('keydown', function (event) {
    /* 用 is-open 而不是 hidden 判在场：淡出收尾的 300ms 里 hidden 还是 false，
       拿 hidden 判会把这段窗口的 Ctrl/⌘+K 一起挡掉。 */
    if (root.classList.contains('is-open')) {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      return;
    }
    var isK = typeof event.key === 'string' && event.key.toLowerCase() === 'k';
    if ((event.metaKey || event.ctrlKey) && isK) {
      event.preventDefault();
      open(null);
    }
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-search-open]'), function (button) {
    button.addEventListener('click', function () { open(button); });
  });
}
