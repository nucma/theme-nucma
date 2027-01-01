/**
 * 正文划线 + 划词分享（无需登录）。
 *
 * 仿公众号的做法：选中正文 → 浮出小工具条 → 划线 / 取消划线 / 分享；
 * 划过的地方再点一下，同样浮出工具条。
 *
 * 存储分两层：
 * - 全网划线：提交到署名插件的公开 API（PluginPostSignature /highlights），
 *   文本完全相同（严格到标点）合并计数，所以手机划了 PC 也能看到，
 *   并显示「有几位读者划了这句话」。
 * - 本地记录：仍留一份在 localStorage，用于识别「自己划过」并在
 *   「显示他人划线」关闭时兜底只显示自己的。
 *
 * 位置用「正文纯文本偏移量」存，不用 XPath —— 主题改版、图片重新排版都不会错位；
 * 渲染时把一个范围拆成若干个 .hl-mark（同一 data-hl-id），
 * 这样跨段落、跨图片的划线也不会破坏原有结构。
 */
import { createShareCard } from './share-card.js';
import { t } from './i18n.js';
import {
  MAX_LEGACY_SIGNS,
  extractLegacySigns,
  buildCancelCandidates,
  acceptCancelResult,
  shouldAnnouncePartialRemote,
  cancelReflectedInRemote
} from './highlight-cancel.js';

var KEY_PREFIX = 'nucma.hl.v1:';
var SIGN_KEY = 'nucma.hl.sign';
var LEGACY_SIGN_KEY = 'nucma.hl.legacySigns.v1';
var GONE_KEY = 'nucma.hl.gone.v1';
var GONE_TTL = 120000;
var MAX_MARKS = 200;
var HIGHLIGHT_API = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginPostSignature/highlights';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/* 触摸端（手机/平板）：系统自带的「拷贝 / 查询」菜单必然贴在选区旁边，
   浮动气泡一定被它压住，所以工具条改成停靠视口底部，由 CSS 定位。 */
function prefersDock() {
  try {
    return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  } catch (error) {
    return 'ontouchstart' in window;
  }
}

/* 刚取消掉的记录名。Halo 删扩展走异步 GC，删完还要十来秒才从列表里消失，
   不挡一下会出现「点了取消、刷新后划线又回来」的假象。 */
function loadGone() {
  try {
    var raw = window.localStorage.getItem(GONE_KEY);
    var saved = raw ? JSON.parse(raw) : {};
    var now = Date.now();
    var alive = {};
    Object.keys(saved).forEach(function (name) {
      if (saved[name] > now) alive[name] = saved[name];
    });
    return alive;
  } catch (error) {
    return {};
  }
}

/* 本浏览器的匿名标识：不登录也算一位读者，但同一浏览器重复提交不会重复计数。 */
function randomSign() {
  /* 至少 128-bit 随机（HALO-111）：用 crypto 生成 16 字节十六进制，无 crypto 时多次取样兜底 */
  if (window.crypto && window.crypto.getRandomValues) {
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return 's' + hex;
  }
  var out = 's';
  for (var j = 0; j < 6; j++) {
    out += Math.random().toString(36).slice(2, 12);
  }
  return out.slice(0, 33);
}

/* 升级前用过的短 sign：必须留档，否则后端 signers 里仍是旧 sign，
   取消划线时带新 sign 删不掉计数、重划会重复计数（HALO-208）。 */
function loadLegacySigns() {
  try {
    var raw = window.localStorage.getItem(LEGACY_SIGN_KEY);
    var list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(function (s) { return typeof s === 'string' && s; }).slice(-MAX_LEGACY_SIGNS) : [];
  } catch (error) {
    return [];
  }
}

function saveLegacySigns(signs) {
  try {
    window.localStorage.setItem(LEGACY_SIGN_KEY, JSON.stringify(signs.slice(-MAX_LEGACY_SIGNS)));
  } catch (error) {
    /* 隐私模式下写不进去，只在本次会话内兼容 */
  }
}

function ensureSign() {
  try {
    var sign = window.localStorage.getItem(SIGN_KEY);
    /* 旧版本生成的短 sign 熵不足，升级后重新生成；旧值留档供一次性取消迁移 */
    if (!sign || sign.length < 33) {
      if (sign && sign.length >= 3) {
        var legacy = loadLegacySigns();
        if (legacy.indexOf(sign) < 0) {
          legacy.push(sign);
          saveLegacySigns(legacy);
        }
      }
      sign = randomSign();
      window.localStorage.setItem(SIGN_KEY, sign);
    }
    return sign;
  } catch (error) {
    return randomSign();
  }
}

export function initHighlight() {
  var article = document.querySelector('.post-main');
  var content = document.querySelector('.post-content.prose');
  var toolbar = document.getElementById('hlToolbar');
  if (!article || !content || !toolbar) return;
  if (article.dataset.highlight === 'false') return;

  var dialog = document.getElementById('shareCardDialog');
  var dialogImage = document.getElementById('shareCardImage');
  var dialogLoading = dialog ? dialog.querySelector('[data-share-card-loading]') : null;
  var downloadButton = dialog ? dialog.querySelector('[data-share-card-download]') : null;
  var nativeButton = dialog ? dialog.querySelector('[data-share-card-native]') : null;
  var dialogStatus = document.getElementById('shareCardStatus');
  var statusRegion = document.getElementById('articleActionStatus');
  var markButton = toolbar.querySelector('[data-hl-action="mark"]');
  var unmarkButton = toolbar.querySelector('[data-hl-action="unmark"]');
  var shareButton = toolbar.querySelector('[data-hl-action="share"]');
  var countLabel = toolbar.querySelector('[data-hl-count-label]');

  var storageKey = KEY_PREFIX + location.pathname.replace(/\/+$/, '');
  var showOthers = article.dataset.highlightShowOthers !== 'false';
  var postName = article.dataset.postName || '';
  var deviceSign = ensureSign();
  var goneNames = loadGone();
  var marks = [];        // 渲染用的合并列表（含 count / own）
  var localMarks = loadMarks();  // 本机划过记录
  // 0.2.61 升级时没留档旧短 sign 的用户，本地划线记录里仍带提交时 sign，回收进留档（HALO-208）
  var recoveredSigns = extractLegacySigns(localMarks, 33);
  if (recoveredSigns.length) {
    var archivedSigns = loadLegacySigns();
    var mergedSigns = archivedSigns.slice();
    recoveredSigns.forEach(function (sign) {
      if (mergedSigns.indexOf(sign) < 0) mergedSigns.push(sign);
    });
    if (mergedSigns.length > archivedSigns.length) saveLegacySigns(mergedSigns);
  }
  var state = null;
  var selectionTimer = null;
  var pendingShare = null;
  var pendingQuote = '';

  function loadMarks() {
    try {
      var raw = window.localStorage.getItem(storageKey);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        return item && typeof item.start === 'number' && typeof item.end === 'number' && item.end > item.start;
      });
    } catch (error) {
      return [];
    }
  }

  function saveMarks() {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(localMarks.slice(-MAX_MARKS)));
    } catch (error) {
      /* 隐私模式下写入会被拒，划线只在本次会话有效，不弹窗打断阅读 */
    }
  }

  /* 从署名插件拉全网划线。失败或插件缺失时静默回落，只显示本地记录。
     兼容两种返回：旧版裸数组；新版分页对象 {items,total,page,size,hasMore}（HALO-226），
     按页拉全，避免一篇文章超过一页时只看到第一页划线。
     中途某页失败时保留已收集部分并提示；50 页上限触顶也给出截断提示（HALO-274）。 */
  function fetchRemoteMarks() {
    if (!showOthers || !postName) return Promise.resolve([]);
    var collected = [];
    var seen = {};
    var partial = false;
    var truncated = false;
    function next(page) {
      var url = HIGHLIGHT_API + '?postName=' + encodeURIComponent(postName) + '&page=' + page + '&size=100';
      return window.fetch(url, { headers: { 'Accept': 'application/json' } })
        .then(function (resp) {
          if (!resp.ok) {
            var httpError = new Error('bad status ' + resp.status);
            httpError.status = resp.status;
            throw httpError;
          }
          return resp.json();
        })
        .then(function (data) {
          var list = Array.isArray(data) ? data : ((data && data.items) || []);
          var added = 0;
          list.forEach(function (item) {
            if (!item || !item.name || seen[item.name]) return;
            seen[item.name] = 1;
            collected.push(item);
            added += 1;
          });
          var hasMore = !Array.isArray(data) && data && (data.hasMore === true ||
            (typeof data.total === 'number' && collected.length < data.total));
          if (hasMore && added > 0) {
            if (page < 50) return next(page + 1);
            truncated = true;
          }
          return collected;
        })
        .catch(function (error) {
          /* 单页失败保留已收集部分（HALO-274）；插件缺失 / 404 且无已收集数据时
             静默回落，避免每篇文章都播报「部分加载」（HALO-280）。 */
          if (!shouldAnnouncePartialRemote(error && error.status, collected.length)) return collected;
          partial = true;
          return collected;
        });
    }
    return next(1).then(function (list) {
      if (partial || truncated) announce(t('hl.partialRemote'));
      return list.map(function (item) {
        return {
          id: 'r' + item.name,
          name: item.name,
          start: item.start,
          end: item.end,
          text: item.text,
          count: item.count,
          remote: true,
          own: false
        };
      }).filter(function (item) {
        return typeof item.start === 'number' && typeof item.end === 'number'
          && item.end > item.start && !goneNames[item.name];
      });
    });
  }

  /* 提交一条划线到后端；文本相同由后端合并，并由匿名 sign 去重。
     返回记录名，存进本地记录，之后才认得出「这条是我划的」。 */
  function submitRemote(start, end, text) {
    if (!postName) return Promise.resolve(null);
    return window.fetch(HIGHLIGHT_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        postName: postName, text: text, start: start, end: end, sign: deviceSign
      })
    })
      .then(function (resp) {
        if (!resp.ok) throw new Error('bad status ' + resp.status);
        return resp.json();
      })
      .catch(function () {
        return null;
      });
  }

  /* 取消自己的那一次划线：后端从 signers 里移除指定 sign 并同步 count。
     sign 可显式传入：旧短 sign 升级后需要按提交时的身份取消一次。 */
  function cancelRemote(name, text, sign) {
    if (!postName || !name) return Promise.resolve(null);
    return window.fetch(HIGHLIGHT_API + '/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ postName: postName, name: name, text: text, sign: sign || deviceSign })
    })
      .then(function (resp) {
        if (!resp.ok) throw new Error('bad status ' + resp.status);
        return resp.json();
      })
      .catch(function () {
        return null;
      });
  }

  /* 必须收全部文本节点（包括 <style>/<script> 与块之间的换行）——
     Range.toString() 和 textContent 都把它们算进偏移，少收一个就会整体错位。
     编辑器会把内容自带的样式以 <style class="pjax"> 塞进正文开头，正是这个坑。 */
  function textNodes() {
    var walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var node = walker.nextNode();
    while (node) {
      if (node.nodeValue && node.nodeValue.length) nodes.push(node);
      node = walker.nextNode();
    }
    return nodes;
  }

  /* 用 Range 量前缀长度，比手工累加更稳，也自动忽略注释节点 */
  function offsetAt(container, offset) {
    var range = document.createRange();
    try {
      range.setStart(content, 0);
      range.setEnd(container, offset);
    } catch (error) {
      return -1;
    }
    return range.toString().length;
  }

  function paintMark(id, start, end, count) {
    var nodes = textNodes();
    var cursor = 0;
    var pieces = [];
    nodes.forEach(function (node) {
      var length = node.nodeValue.length;
      var nodeStart = cursor;
      var nodeEnd = cursor + length;
      cursor = nodeEnd;
      if (nodeEnd <= start || nodeStart >= end) return;
      pieces.push({
        node: node,
        from: Math.max(0, start - nodeStart),
        to: Math.min(length, end - nodeStart)
      });
    });
    pieces.forEach(function (piece) {
      if (piece.to <= piece.from || !piece.node.parentNode) return;
      var range = document.createRange();
      range.setStart(piece.node, piece.from);
      range.setEnd(piece.node, piece.to);
      var span = document.createElement('span');
      span.className = 'hl-mark';
      span.setAttribute('data-hl-id', id);
      if (count > 0) span.setAttribute('data-hl-count', String(count));
      try {
        range.surroundContents(span);
      } catch (error) {
        /* 一个文本节点被其它标签截断时跳过这一段，剩下的段照常包 */
      }
    });
  }

  function clearMarks() {
    var painted = content.querySelectorAll('.hl-mark');
    for (var i = 0; i < painted.length; i++) {
      painted[i].replaceWith(document.createTextNode(painted[i].textContent));
    }
    content.normalize();
  }

  /* 渲染合并后的 marks：远程（含 count）优先，本地只补远程没有的段落。
     两条源都用「纯文本偏移」定位，重叠时以远程为准。 */
  function paintAll() {
    clearMarks();
    var list = [];
    marks.forEach(function (mark) {
      list.push(mark);
    });
    list.sort(function (a, b) { return a.start - b.start; });
    list.forEach(function (mark) {
      paintMark(mark.id, mark.start, mark.end, mark.count || 0);
    });
  }

  /* 合并本地 + 远程：远程直接进列表，并标出哪几条是自己划的（用来给「取消划线」）；
     本地只补远程没有的段落，保证「显示他人划线」关闭时仍能看到自己划过的。 */
  function mergeMarks(remote) {
    var merged = [];
    remote.forEach(function (r) { merged.push(r); });
    localMarks.forEach(function (local) {
      var hit = null;
      // 优先按提交时拿到的记录名反查，最准
      if (local.remoteName) {
        merged.forEach(function (m) {
          if (!hit && m.name && m.name === local.remoteName) hit = m;
        });
      }
      // 记录名丢了就退回区间重叠判断
      if (!hit) {
        merged.forEach(function (m) {
          if (!hit && m.start < local.end && m.end > local.start) hit = m;
        });
      }
      if (hit) {
        hit.own = true;
        hit.localId = local.id;
        return;
      }
      merged.push({
        id: local.id,
        name: local.remoteName || null,
        start: local.start,
        end: local.end,
        text: local.text,
        count: 0,
        own: true,
        localId: local.id
      });
    });
    return merged;
  }

  function markById(id) {
    var found = null;
    marks.forEach(function (item) { if (item.id === id) found = item; });
    return found;
  }

  /* 自己是否已经划过同一句话（严格到标点，与后端合并口径一致）。 */
  function ownMarkByText(text) {
    var found = null;
    marks.forEach(function (item) {
      if (!found && item.own && item.text === text) found = item;
    });
    return found;
  }

  function refreshMarks() {
    fetchRemoteMarks().then(function (remote) {
      marks = mergeMarks(remote);
      paintAll();
    });
  }

  function announce(message) {
    if (!statusRegion || !message) return;
    statusRegion.textContent = message;
    window.setTimeout(function () {
      if (statusRegion.textContent === message) statusRegion.textContent = '';
    }, 2200);
  }

  function hideToolbar() {
    toolbar.removeAttribute('data-open');
    state = null;
    setCount(0);
  }

  /* 工具条左侧的「N 人划线」：只有点开已有划线时才有值，新选区不显示。
     数字单独包一层 <b>，让「数字强调」样式能加粗而不影响单位文字。 */
  function setCount(count) {
    if (!countLabel) return;
    if (count > 0) {
      /* 计数来自远端 JSON，用 textContent 安全写入（数字节点 + 单位文本节点） */
      countLabel.textContent = '';
      var num = document.createElement('b');
      num.textContent = String(Number(count) || 0);
      countLabel.appendChild(num);
      countLabel.appendChild(document.createTextNode(' ' + t('hl.countUnit')));
      countLabel.hidden = false;
    } else {
      countLabel.hidden = true;
      countLabel.textContent = '';
    }
  }

  function showToolbar(rect, next) {
    state = next;
    // 先定计数文案再量尺寸：计数会让工具条变宽，量晚了气泡会偏
    setCount(next.count || 0);
    toolbar.setAttribute('data-open', 'true');
    markButton.hidden = !!next.markId;
    unmarkButton.hidden = !next.markId;
    /* 触摸端不跟选区走：位置交给 CSS 的底部停靠，这样与系统选区菜单绝不重叠，
       也顺便避开「气泡贴边被系统菜单盖住」和「按钮太小点不中」两个问题。 */
    if (prefersDock()) {
      toolbar.setAttribute('data-dock', 'true');
      toolbar.removeAttribute('data-below');
      toolbar.style.left = '';
      toolbar.style.top = '';
      return;
    }
    toolbar.removeAttribute('data-dock');
    var barWidth = toolbar.offsetWidth;
    var barHeight = toolbar.offsetHeight;
    var center = rect.left + rect.width / 2;
    /* 只在正文这一栏里浮：选区贴到右边缘时，工具条不许飘到右侧栏上面去 */
    var column = content ? content.getBoundingClientRect() : null;
    var minLeft = 10;
    var maxLeft = Math.max(10, window.innerWidth - barWidth - 10);
    if (column && column.width > 0) {
      minLeft = Math.max(minLeft, Math.round(column.left));
      maxLeft = Math.min(maxLeft, Math.round(column.right) - barWidth);
      if (maxLeft < minLeft) maxLeft = minLeft;
    }
    var left = clamp(center - barWidth / 2, minLeft, maxLeft);
    var top = rect.top - barHeight - 12;
    var below = false;
    if (top < 8) {
      top = rect.bottom + 12;
      below = true;
    }
    toolbar.style.left = Math.round(left) + 'px';
    toolbar.style.top = Math.round(clamp(top, 8, window.innerHeight - barHeight - 8)) + 'px';
    toolbar.setAttribute('data-below', below ? 'true' : 'false');
    toolbar.style.setProperty('--hl-arrow-x', Math.round(clamp(center - left, 16, barWidth - 16)) + 'px');
  }

  function markAt(start, end) {
    for (var i = 0; i < marks.length; i++) {
      if (marks[i].start <= start && marks[i].end >= end) return marks[i];
      if (marks[i].start < end && marks[i].end > start) return marks[i];
    }
    return null;
  }

  function handleSelection() {
    var selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      /* 工具条已经开着就别收：手机上点按按钮会先把选区清掉，
         这时收起来会让紧接着的点击落到空处，表现就是「点了划线没反应」。 */
      if (state) return;
      hideToolbar();
      return;
    }
    var range = selection.getRangeAt(0);
    if (!content.contains(range.commonAncestorContainer)) {
      hideToolbar();
      return;
    }
    var start = offsetAt(range.startContainer, range.startOffset);
    var end = offsetAt(range.endContainer, range.endOffset);
    if (start < 0 || end <= start) {
      hideToolbar();
      return;
    }
    var picked = range.toString();
    var leading = picked.length - picked.replace(/^\s+/, '').length;
    var trailing = picked.length - picked.replace(/\s+$/, '').length;
    start += leading;
    end -= trailing;
    if (end <= start) {
      hideToolbar();
      return;
    }
    var text = content.textContent.slice(start, end);
    var existing = markAt(start, end);
    var rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return;
    showToolbar(rect, {
      start: start,
      end: end,
      text: text,
      // 只有自己划过的才给「取消划线」；别人的划线仍可再划一次（算作自己这一份）
      markId: existing && existing.own ? existing.id : null,
      count: existing ? existing.count || 0 : 0,
      range: range.cloneRange(),
      anchorEl: null
    });
  }

  function addMark() {
    if (!state) return;
    var start = state.start;
    var end = state.end;
    var text = content.textContent.slice(start, end);
    // 已经划过同一句话：这次点「划线」就是取消，绝不重复计数
    var duplicate = ownMarkByText(text) || (state.markId ? markById(state.markId) : null);
    if (duplicate && duplicate.own) {
      removeMark(duplicate.id);
      return;
    }
    localMarks = localMarks.filter(function (mark) {
      return mark.end <= start || mark.start >= end;
    });
    var localId = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var record = { id: localId, start: start, end: end, text: text, sign: deviceSign };
    localMarks.push(record);
    localMarks.sort(function (a, b) { return a.start - b.start; });
    saveMarks();
    hideToolbar();
    var selection = window.getSelection();
    if (selection) selection.removeAllRanges();
    /* 先把这条画上去，不等后端往返：弱网下 POST + 刷新列表要好几秒，
       中间页面毫无变化，读者会以为没划上，再划一次反而变成取消。 */
    marks = marks.concat([{
      id: localId,
      name: null,
      start: start,
      end: end,
      text: text,
      count: 1,
      own: true,
      localId: localId
    }]).sort(function (a, b) { return a.start - b.start; });
    paintAll();
    // 提交到后端（相同文本合并、同一浏览器去重），记下返回的记录名，
    // 下次再点这句话就能认出「是我划的」，给的是取消而不是再加一。
    submitRemote(start, end, text).then(function (saved) {
      if (saved && saved.name) {
        record.remoteName = saved.name;
        saveMarks();
      }
      refreshMarks();
    });
    announce(toolbar.dataset.tipSaved);
  }

  function removeMark(id) {
    if (!id) return;
    var record = markById(id);
    var localId = record ? (record.localId || (record.remote ? null : record.id)) : id;
    // 本地记录删掉，避免刷新后又被补画回来
    if (localId) {
      localMarks = localMarks.filter(function (mark) { return mark.id !== localId; });
      saveMarks();
    }
    hideToolbar();
    // 后端把自己那一份计数减掉；旧短 sign 升级成 128-bit 后，本地记录可能没带 sign，
    // 依次用「记录 sign → 当前 sign → 历史短 sign」取消，命中一次即停（HALO-208）。
    // 已知身份的 removed=false 可判成功（多人划过已减计数）；猜测的历史 sign 返回
    // removed=false 无法与 no-op 区分，必须继续试探（HALO-276 / 277）。
    var built = buildCancelCandidates(record, loadLegacySigns(), deviceSign);
    var candidates = built.candidates;
    var knownSigns = built.known;
    var sawUncertain = false;
    function markGone() {
      if (!record || !record.name) return;
      goneNames[record.name] = Date.now() + GONE_TTL;
      try {
        window.localStorage.setItem(GONE_KEY, JSON.stringify(goneNames));
      } catch (error) {
        /* 隐私模式下写不进去，只在本次会话内挡一下 */
      }
      // 立即从渲染列表摘掉，不等后端异步 GC 完成
      marks = marks.filter(function (item) { return item.name !== record.name; });
      paintAll();
      refreshMarks();
    }
    function tryCancel(index) {
      if (index >= candidates.length) {
        /* 全试完仍未确认（例如旧版后端对正确历史 sign 返回 removed=false 且多人划过），
           用远端计数是否真的减少兜底，避免误标 gone（HALO-277）。 */
        if (sawUncertain && record && record.name) {
          fetchRemoteMarks().then(function (remote) {
            if (cancelReflectedInRemote(record.count, remote, record.name)) markGone();
            else refreshMarks();
          });
        } else {
          refreshMarks();
        }
        return;
      }
      var candidate = candidates[index];
      cancelRemote(record && record.name, record && record.text, candidate).then(function (result) {
        if (acceptCancelResult(result, candidate, knownSigns)) {
          markGone();
          return;
        }
        if (result && result.removed === false && knownSigns.indexOf(candidate) < 0) sawUncertain = true;
        tryCancel(index + 1);
      });
    }
    tryCancel(0);
    announce(toolbar.dataset.tipRemoved);
  }

  /* 工具条自身按下时不要抢走选区。
     只在 mousedown 上 preventDefault：touchstart 上拦截会把后续 click 一起吃掉，
     手机端点按钮就没反应了。触摸端靠「工具条开着就不因选区清空而收起」撑着。 */
  toolbar.addEventListener('mousedown', function (event) { event.preventDefault(); });

  toolbar.addEventListener('click', function (event) {
    var button = event.target.closest('[data-hl-action]');
    if (!button) return;
    var action = button.dataset.hlAction;
    if (action === 'mark') addMark();
    else if (action === 'unmark') removeMark(state && state.markId);
    else if (action === 'share') {
      var text = state && state.text;
      hideToolbar();
      openShareCard(text);
    }
  });

  /* 点已经划过的文字：直接给这一段的分享入口；
     只有「自己划的」才给取消划线，他人划线只给分享；
     有计数时工具条左侧显示「N 人划线」。 */
  function openMarkToolbar(mark) {
    var id = mark.getAttribute('data-hl-id');
    var record = markById(id);
    if (!record) return;
    var own = !!record.own;
    showToolbar(mark.getBoundingClientRect(), {
      start: record.start,
      end: record.end,
      text: record.text || content.textContent.slice(record.start, record.end),
      markId: own ? record.id : null,
      count: record.count || 0,
      range: null,
      anchorEl: mark
    });
  }

  var markOpenedAt = 0;
  content.addEventListener('mousedown', function (event) {
    var mark = event.target.closest('.hl-mark');
    if (!mark) return;
    event.preventDefault();
    markOpenedAt = Date.now();
    openMarkToolbar(mark);
  });
  /* 触摸端不保证合成 mousedown（iOS 长按会直接进选择模式），补一条 click 兜底 */
  content.addEventListener('click', function (event) {
    if (Date.now() - markOpenedAt < 700) return;
    var mark = event.target.closest('.hl-mark');
    if (!mark) return;
    openMarkToolbar(mark);
  });

  document.addEventListener('selectionchange', function () {
    window.clearTimeout(selectionTimer);
    /* 触摸端多等一会儿：系统的选区菜单先出来，我们再落位，避免两个气泡打架 */
    selectionTimer = window.setTimeout(handleSelection, prefersDock() ? 240 : 150);
  });

  document.addEventListener('mousedown', function (event) {
    if (toolbar.contains(event.target) || event.target.closest('.hl-mark')) return;
    hideToolbar();
  });

  /* 滚动时跟着选区走，而不是直接消失：手机上滚动几乎必然发生，
     一滚就收会让工具条看起来「没出来过」。 */
  var followFrame = 0;
  function followAnchor() {
    followFrame = 0;
    if (!state) return;
    var rect = null;
    try {
      if (state.anchorEl && state.anchorEl.isConnected) rect = state.anchorEl.getBoundingClientRect();
      else if (state.range) rect = state.range.getBoundingClientRect();
    } catch (error) {
      rect = null;
    }
    if (!rect || (!rect.width && !rect.height)) {
      hideToolbar();
      return;
    }
    showToolbar(rect, state);
  }
  window.addEventListener('scroll', function () {
    if (!state || followFrame) return;
    followFrame = window.requestAnimationFrame(followAnchor);
  }, { passive: true });
  window.addEventListener('resize', hideToolbar, { passive: true });

  /* ---------- 分享图 ---------- */

  function announceShare(message) {
    if (!dialogStatus || !message) return;
    dialogStatus.textContent = message;
    window.setTimeout(function () {
      if (dialogStatus.textContent === message) dialogStatus.textContent = '';
    }, 2200);
  }

  function supportsFileShare(blob) {
    if (!blob || !navigator.canShare || !navigator.share) return false;
    try {
      return navigator.canShare({ files: [new File([blob], 'share.png', { type: 'image/png' })] });
    } catch (error) {
      return false;
    }
  }

  /* 整篇卡片的正文字：只取正文第一段。
     不用副标题（.post-deck）—— 它是摘要，常把后面的小标题串进来；
     正文里找不到段落时才退回正文开头一段纯文本。 */
  function articleSummary() {
    if (!content) return '';
    /* 正文开头常被编辑器塞进 <style class="pjax">：直接取 textContent 会把整段 CSS
       当成正文画进分享图（实测出现 "opacity:0; transform: translateY(-10px)"）。
       与下面取上下文用同一套清洗：先克隆、摘掉不可见节点、再读文本。 */
    var readable = content.cloneNode(true);
    var junk = readable.querySelectorAll('style,script,noscript,template');
    for (var k = 0; k < junk.length; k++) junk[k].remove();
    var paras = readable.querySelectorAll('p');
    for (var i = 0; i < paras.length; i++) {
      var text = String(paras[i].textContent || '').trim();
      if (text) return text;
    }
    return String(readable.textContent || '').trim();
  }

  /* 整篇卡片的封面：优先用模板给的 data-article-cover（后台没开「显示封面」也在），
     拿不到再退回页面上那张封面图；都没有就返回空串，卡片自然不带图。 */
  function articleCover() {
    var direct = article.dataset.articleCover;
    if (direct) return direct;
    var image = document.querySelector('.post-cover img');
    return image ? (image.currentSrc || image.src || '') : '';
  }


  /* whole=true 时生成「整篇」卡片：正文用摘要/首段，不再取选区前后文 */
  function openShareCard(text, whole) {
    if (!dialog) {
      announce(toolbar.dataset.tipSelect);
      return;
    }
    var data = article.dataset;
    pendingShare = null;
    pendingQuote = whole ? '' : (text || '');
    if (dialogImage) {
      dialogImage.hidden = true;
      dialogImage.removeAttribute('src');
    }
    if (dialogLoading) dialogLoading.hidden = false;
    if (nativeButton) nativeButton.hidden = true;
    if (downloadButton) downloadButton.disabled = true;
    dialog.setAttribute('data-ready', 'false');
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    /* 正文开头常被编辑器塞进 <style class="pjax">，textContent 会把里面的 CSS
       也算进来——取上下文前先克隆一份、把 style/script 摘掉，避免分享图里
       冒出 "padding:1rem !important" 这种东西。 */
    var body = '';
    if (content) {
      var readable = content.cloneNode(true);
      var junk = readable.querySelectorAll('style,script,noscript');
      for (var j = 0; j < junk.length; j++) junk[j].remove();
      body = readable.textContent || '';
    }
    var at = body.indexOf(text);
    if (at < 0) {
      /* 选区跨节点时原文里可能夹着换行，压平空格再找一次 */
      var flat = body.replace(/[\s\u00a0]+/g, ' ');
      var flatText = String(text).replace(/[\s\u00a0]+/g, ' ');
      var flatAt = flat.indexOf(flatText);
      if (flatAt >= 0) {
        body = flat;
        at = flatAt;
      }
    }
    var before = whole ? '' : (at > 0 ? body.slice(Math.max(0, at - 90), at) : '');
    var after = whole ? '' : (at >= 0 ? body.slice(at + text.length, at + text.length + 90) : '');
    createShareCard({
      quote: text || '',
      before: before,
      after: after,
      body: whole ? articleSummary() : '',
      /* 封面只给整篇分享；划线分享保持原样（不带图） */
      cover: whole ? articleCover() : '',
      title: data.articleTitle || '',
      category: data.articleCategory || '',
      date: data.articleDate || '',
      author: data.articleAuthor || '',
      authorPrefix: data.authorPrefix || '',
      url: data.articleUrl || location.href,
      brand: dialog.dataset.brand || '',
      brandShort: dialog.dataset.brandShort || '',
      logo: dialog.dataset.logo || '',
      qrHint: dialog.dataset.tipQr || '',
      qrScript: dialog.dataset.qrScript || '',
      cardLabel: t('hl.cardLabel'),
      cardLabelEn: t('hl.cardLabelEn'),
      metaSource: t('hl.cardSource'),
      metaAuthor: t('hl.cardAuthor'),
      metaSection: t('hl.cardSection')
    }).then(function (card) {
      pendingShare = card;
      if (dialogImage) {
        dialogImage.src = card.dataUrl;
        dialogImage.hidden = false;
      }
      if (dialogLoading) dialogLoading.hidden = true;
      if (downloadButton) downloadButton.disabled = false;
      if (nativeButton) nativeButton.hidden = !supportsFileShare(card.blob);
      dialog.setAttribute('data-ready', 'true');
    }).catch(function () {
      if (dialogLoading) {
        dialogLoading.hidden = false;
        dialogLoading.textContent = dialog.dataset.tipFailed || '';
      }
    });
  }

  function closeDialog() {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  }

  if (dialog) {
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) closeDialog();
    });
    dialog.addEventListener('cancel', function () { closeDialog(); });
    var closeButton = dialog.querySelector('[data-share-card-close]');
    if (closeButton) closeButton.addEventListener('click', closeDialog);
    if (downloadButton) {
      downloadButton.addEventListener('click', function () {
        if (!pendingShare) return;
        var link = document.createElement('a');
        link.href = pendingShare.dataUrl;
        link.download = (article.dataset.articleTitle || document.title || 'nucma') + '.png';
        document.body.appendChild(link);
        link.click();
        link.remove();
        announceShare(dialog.dataset.tipSaved);
      });
    }
    if (nativeButton) {
      nativeButton.addEventListener('click', function () {
        if (!pendingShare || !pendingShare.blob) return;
        var file = new File([pendingShare.blob], (article.dataset.articleTitle || 'nucma') + '.png', { type: 'image/png' });
        navigator.share({
          files: [file],
          title: article.dataset.articleTitle || document.title,
          text: pendingQuote
        }).catch(function () {
          announceShare(dialog.dataset.tipFailed);
        });
      });
    }
  }

  /* 整篇文章的分享入口：眉标行小胶囊 / 右下角悬浮 / 文末按钮，同一套动作 */
  var wholeButtons = document.querySelectorAll('[data-share-article]');
  for (var wb = 0; wb < wholeButtons.length; wb++) {
    wholeButtons[wb].hidden = false;
    wholeButtons[wb].addEventListener('click', function () {
      openShareCard('', true);
    });
  }

  refreshMarks();
}
