import { t } from './modules/i18n.js';
import { initDiagnostics } from './modules/diagnostics.js';
import { initHighlight } from './modules/highlight.js';
import { initSiteSearch } from './modules/site-search.js';
import { initCommentSkin } from './modules/comment-skin.js';
import { initLinkLogoFallback } from './modules/link-logo-fallback.js';
import { initImageFallback } from './modules/image-fallback.js';
import { initCategoryNumeral } from './modules/category-numeral.js';

/**
 * NUCMA 国风主题 - 主脚本
 * 使用浏览器原生 API 实现全站交互与动画。
 */
(function() {
  'use strict';

  const reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
  let prefersReduced = reducedMotionMedia.matches;
  const scrollSubscribers = new Set();
  let scrollFrame = null;

  reducedMotionMedia.addEventListener('change', (event) => {
    prefersReduced = event.matches;
  });

  function requestScrollUpdate() {
    if (scrollFrame !== null) return;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = null;
      scrollSubscribers.forEach((subscriber) => subscriber());
    });
  }

  function subscribeScroll(subscriber) {
    scrollSubscribers.add(subscriber);
    if (scrollSubscribers.size === 1) {
      window.addEventListener('scroll', requestScrollUpdate, { passive: true });
    }
    subscriber();
  }

  function setElementOpen(element, open) {
    if (!element) return;
    element.classList.toggle('is-open', open);
    element.setAttribute('aria-hidden', String(!open));
  }

  // ===== 移动端菜单 =====
  function initMobileMenu() {
    var menu = document.getElementById('mobileMenu');
    var toggle = document.getElementById('mobileMenuToggle');
    if (!menu || !toggle) return;

    var closeButton = menu.querySelector('[data-mobile-menu-close]');
    var overlay = menu.querySelector('.mobile-menu-overlay');
    var links = menu.querySelectorAll('a');
    // 与 CSS 的移动端断点（max-width: 1023px）保持同一档位：CSS 在 ≤1023px 隐藏 .nh-nav、
    // 显示汉堡 #mobileMenuToggle；JS 就以 ≥1024px 为桌面，跨档时自动收起抽屉。
    var desktop = window.matchMedia('(min-width: 1024px)');
    var lastFocused = null;

    function openMenu() {
      lastFocused = document.activeElement;
      setElementOpen(menu, true);
      toggle.setAttribute('aria-expanded', 'true');
      toggle.classList.add('is-active');
      document.body.classList.add('menu-open');
      window.requestAnimationFrame(function() {
        if (closeButton) closeButton.focus();
      });
    }

    function closeMenu(restoreFocus) {
      setElementOpen(menu, false);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.classList.remove('is-active');
      document.body.classList.remove('menu-open');
      if (restoreFocus !== false && lastFocused instanceof HTMLElement) lastFocused.focus();
    }

    toggle.addEventListener('click', function() {
      if (menu.classList.contains('is-open')) {
        closeMenu();
      } else {
        openMenu();
      }
    });
    if (closeButton) closeButton.addEventListener('click', function() { closeMenu(); });
    if (overlay) overlay.addEventListener('click', function() { closeMenu(); });
    links.forEach(function(link) {
      link.addEventListener('click', function() { closeMenu(false); });
    });
    /* 抽屉里的搜索入口是 <button>，不会命中上面只绑 <a> 的关菜单逻辑。
       搜索弹层层级更高（--z-toast 9999 > --z-menu），它自己盖得住抽屉，
       但抽屉不收就会在关掉搜索后继续开着，所以点之前先收掉。 */
    Array.prototype.forEach.call(menu.querySelectorAll('[data-search-open]'), function(button) {
      button.addEventListener('click', function() { closeMenu(false); });
    });
    // 高亮当前页并展开所属分组（与桌面首帧高亮同源，按 pathname 判定）
    function markCurrent() {
      var here = location.pathname.replace(/\/+$/, '') || '/';
      Array.prototype.forEach.call(menu.querySelectorAll('[data-mobile-nav-link]'), function (link) {
        var raw = link.getAttribute('href') || '';
        var p = raw.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
        var matched = p === here || (p !== '/' && here.indexOf(p + '/') === 0);
        link.classList.toggle('on', matched);
        if (matched) {
          link.setAttribute('aria-current', 'page');
          var sub = link.closest('.mobile-nav-sublinks');
          if (sub) {
            sub.classList.add('is-expanded');
            // 分组按钮紧挨在子项容器前面；不能用 parentElement.querySelector 找，
            // 同一容器里有多个分组时会永远命中第一组的按钮 / 子项。
            var group = sub.previousElementSibling;
            if (group && group.hasAttribute && group.hasAttribute('data-mobile-group-toggle')) {
              group.setAttribute('aria-expanded', 'true');
            }
          }
        } else {
          link.removeAttribute('aria-current');
        }
      });
    }
    markCurrent();
    Array.prototype.forEach.call(menu.querySelectorAll('[data-mobile-group-toggle]'), function (btn) {
      btn.addEventListener('click', function () {
        // 只取本按钮后面的那一组子项，避免多组菜单时串到第一组
        var sub = btn.nextElementSibling;
        if (!sub || !sub.classList.contains('mobile-nav-sublinks')) return;
        var expanded = btn.getAttribute('aria-expanded') === 'true';
        btn.setAttribute('aria-expanded', String(!expanded));
        sub.classList.toggle('is-expanded', !expanded);
      });
    });
    desktop.addEventListener('change', function(event) {
      if (event.matches) closeMenu(false);
    });
    menu.addEventListener('keydown', function(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
        return;
      }
      if (event.key !== 'Tab') return;
      var focusable = Array.from(menu.querySelectorAll('a[href], button:not([disabled])'))
        .filter(function(element) { return !element.hidden && element.offsetParent !== null; });
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  // ===== 登录入口与用户菜单 =====
  function initLoginMenu() {
    var wrap = document.getElementById('loginEntryWrap');
    var entry = document.getElementById('loginEntry');
    var dropdown = document.getElementById('loginDropdown');
    if (!wrap || !entry || !dropdown) return;

    var icon = entry.querySelector('.login-icon');
    var avatar = entry.querySelector('.login-avatar');
    var placeholder = entry.querySelector('.login-avatar-placeholder');
    var loggedIn = false;
    var pinned = false;
    var openTimer = null;
    var closeTimer = null;

    function clearTimers() {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
    }

    function setOpen(open) {
      clearTimers();
      setElementOpen(dropdown, open);
      entry.setAttribute('aria-expanded', String(open));
    }

    function showMenu() {
      if (!loggedIn) return;
      clearTimers();
      openTimer = window.setTimeout(function() { setOpen(true); }, 140);
    }

    function hideMenu() {
      clearTimers();
      if (!pinned) closeTimer = window.setTimeout(function() { setOpen(false); }, 200);
    }

    function closeMenu() {
      pinned = false;
      setOpen(false);
    }

    entry.addEventListener('click', function(event) {
      event.preventDefault();
      if (!loggedIn) {
        window.location.href = '/console';
        return;
      }
      pinned = !pinned;
      setOpen(pinned);
    });
    wrap.addEventListener('pointerenter', showMenu);
    wrap.addEventListener('pointerleave', hideMenu);
    wrap.addEventListener('focusin', showMenu);
    wrap.addEventListener('focusout', function(event) {
      if (!wrap.contains(event.relatedTarget)) hideMenu();
    });
    dropdown.querySelectorAll('a').forEach(function(link) {
      link.addEventListener('click', closeMenu);
    });
    document.addEventListener('pointerdown', function(event) {
      if (!wrap.contains(event.target)) closeMenu();
    });
    document.addEventListener('keydown', function(event) {
      if (event.key === 'Escape') closeMenu();
    });

    fetch('/apis/api.console.halo.run/v1alpha1/users/-', { credentials: 'include' })
      .then(function(response) { return response.ok ? response.json() : null; })
      .then(function(data) {
        var user = data && data.user;
        // Halo returns the disabled `anonymousUser` record for guests from this
        // endpoint. Treat that response as logged out; otherwise guests would
        // incorrectly receive the avatar, account menu and logout action.
        if (!user || user.metadata?.name === 'anonymousUser' || user.spec?.disabled === true) return;
        loggedIn = true;
        wrap.classList.add('is-authenticated');
        var name = user.spec?.displayName || user.metadata?.name || t('main.user');
        var avatarUrl = user.spec?.avatar;
        entry.title = name;
        entry.setAttribute('aria-label', name);
        if (icon) icon.hidden = true;
        if (avatarUrl && avatar) {
          avatar.src = avatarUrl;
          avatar.alt = name;
          avatar.hidden = false;
        } else if (placeholder) {
          placeholder.hidden = false;
        }
      })
      .catch(function() {});
  }

  // ===== 主题切换 =====
  let themeTransitionTimer = null;
  let themeToggleTimer = null;
  let themeViewTransition = null;

  /**
   * 隐私模式、禁用 Cookie 或存储配额耗尽时 localStorage 会直接抛异常，
   * 任一处未捕获都会中断后续初始化，因此统一走这里做兜底。
   */
  var storage = {
    get: function(key) {
      try { return window.localStorage.getItem(key); } catch (e) { return null; }
    },
    set: function(key, value) {
      try { window.localStorage.setItem(key, value); } catch (e) { /* 存储不可用时忽略 */ }
    }
  };

  function initThemeToggle() {
    // 首页首屏自带一套页头（不渲染站点头部），切换入口也跟着搬进去；
    // 所以这里按「一组按钮」绑定，任何一个都能代表当前主题状态。
    var toggles = Array.prototype.slice.call(
      document.querySelectorAll('#themeToggle, [data-theme-toggle]')
    );
    if (!toggles.length) return;

    function syncPressed() {
      var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      toggles.forEach(function(t) { t.setAttribute('aria-pressed', String(isDark)); });
    }

    syncPressed();

    toggles.forEach(function(toggle) {
      toggle.addEventListener('click', function() {
        var current = document.documentElement.getAttribute('data-theme');
        var next = current === 'dark' ? 'light' : 'dark';

        // 按钮自身的反馈不依赖页面过渡：连点也能重新触发，避免动画被吃掉
        if (!prefersReduced) {
          toggle.classList.remove('is-switching');
          void toggle.offsetWidth;
          toggle.classList.add('is-switching');
          window.clearTimeout(themeToggleTimer);
          themeToggleTimer = window.setTimeout(function() {
            toggle.classList.remove('is-switching');
          }, 680);
        }

        applyTheme(next, true, toggle);
        // 视图过渡是异步提交 data-theme，这里直接按目标值回写，避免 aria-pressed 落后
        toggles.forEach(function(t) { t.setAttribute('aria-pressed', String(next === 'dark')); });
      });
    });

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function() {
      var saved = storage.get('theme-mode');
      if (saved === 'system' || !saved) applyTheme('system', true);
      syncPressed();
    });
  }

  /**
   * 应用明暗主题。
   *
   * 三段式：
   * 1. 支持 View Transitions 时，从按钮位置做圆形揭示（新旧画面各拍一张快照，
   *    用 clip-path 展开），这是最接近系统级的切换动画；
   * 2. 不支持时退回 CSS 过渡，由 html.theme-transitioning 给整页颜色属性补过渡；
   * 3. prefers-reduced-motion 或非交互式切换（跟随系统）直接落值，不做动画。
   */
  function applyTheme(mode, animate, source) {
    var actual = mode === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : mode;
    var root = document.documentElement;

    function commit() {
      root.setAttribute('data-theme', actual);
      root.setAttribute('data-color-scheme', actual);
      root.classList.remove('light', 'dark');
      root.classList.add(actual);
      storage.set('theme-mode', mode);
      storage.set('theme', actual);
    }

    var useViewTransition = animate
      && !prefersReduced
      && typeof document.startViewTransition === 'function';

    if (!useViewTransition) {
      if (animate && !prefersReduced) {
        root.classList.add('theme-transitioning');
        window.clearTimeout(themeTransitionTimer);
        themeTransitionTimer = window.setTimeout(function() {
          root.classList.remove('theme-transitioning');
        }, 480);
      }
      commit();
      return;
    }

    // 上一次揭示还没播完就直接落值，避免叠加两次快照
    if (themeViewTransition) {
      commit();
      return;
    }

    var rect = source && source.getBoundingClientRect ? source.getBoundingClientRect() : null;
    var originX = rect ? Math.round(rect.left + rect.width / 2) : Math.round(window.innerWidth - 48);
    var originY = rect ? Math.round(rect.top + rect.height / 2) : 40;
    root.style.setProperty('--theme-origin-x', originX + 'px');
    root.style.setProperty('--theme-origin-y', originY + 'px');
    // 揭示半径取「圆心到最远那个角」的距离，加 2px 余量：换任何屏幕比例都能盖满，
    // 不靠 circle(%) 在超宽屏或竖屏上碰运气。
    var farX = Math.max(originX, window.innerWidth - originX);
    var farY = Math.max(originY, window.innerHeight - originY);
    root.style.setProperty('--theme-reveal-r', Math.ceil(Math.sqrt(farX * farX + farY * farY)) + 2 + 'px');

    try {
      themeViewTransition = document.startViewTransition(commit);
      var finished = themeViewTransition.finished || themeViewTransition.updateCallbackDone;
      if (finished && finished.then) {
        finished.then(function() { themeViewTransition = null; }, function() { themeViewTransition = null; });
      } else {
        themeViewTransition = null;
      }
    } catch (error) {
      // 个别环境会因正在进行的过渡或隐藏文档抛错，落值优先，动画可舍弃
      themeViewTransition = null;
      commit();
    }
  }

  // ===== 文章移动端操作 =====
  function initArticleActions() {
    var actions = document.getElementById('articleMobileActions');
    if (!actions || !document.body.classList.contains('page-article')) return;

    var status = document.getElementById('articleActionStatus');
    var title = (document.querySelector('.post-main[data-article-title]')?.dataset.articleTitle
      || document.querySelector('.post-title')?.textContent || document.title || t('main.article')).trim();
    var url = window.location.href;
    var statusTimer = null;

    function announce(message) {
      if (!status) return;
      status.textContent = message;
      window.clearTimeout(statusTimer);
      statusTimer = window.setTimeout(function() { status.textContent = ''; }, 2400);
    }

    function copyLink() {
      if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(url);
      }
      return new Promise(function(resolve, reject) {
        var input = document.createElement('textarea');
        input.value = url;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        try {
          if (!document.execCommand('copy')) throw new Error('copy failed');
          resolve();
        } catch (error) {
          reject(error);
        } finally {
          input.remove();
        }
      });
    }

    var copyButton = actions.querySelector('[data-article-copy]');
    if (copyButton) {
      copyButton.addEventListener('click', function() {
        copyLink().then(function() { announce(t('main.linkCopied')); })
          .catch(function() { announce(t('main.copyFailed')); });
      });
    }

    var shareButton = actions.querySelector('[data-article-share]');
    if (shareButton) {
      shareButton.addEventListener('click', function() {
        if (navigator.share) {
          navigator.share({ title: title, url: url }).then(function() {
            announce(t('main.shareOpened'));
          }).catch(function(error) {
            if (error && error.name !== 'AbortError') announce(t('main.shareFailed'));
          });
          return;
        }
        copyLink().then(function() { announce(t('main.shareUnsupported')); })
          .catch(function() { announce(t('main.shareFailedCopy')); });
      });
    }

    var topButton = actions.querySelector('[data-article-top]');
    if (topButton) {
      topButton.addEventListener('click', function() {
        window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
      });
    }
  }

  // 编辑器或插件输出的图片可能缺少 alt，使用上下文补齐可访问名称。
  function initImageAccessibility() {
    var articleTitle = (document.querySelector('.post-title')?.textContent || '').trim();
    var images = document.querySelectorAll('img:not([alt])');
    images.forEach(function(image, index) {
      var linkLabel = image.closest('a')?.getAttribute('aria-label')
        || image.closest('a')?.getAttribute('title') || '';
      var figureCaption = image.closest('figure')?.querySelector('figcaption')?.textContent?.trim() || '';
      var context = figureCaption || linkLabel || (image.closest('.post-content.prose') ? articleTitle : '') || t('main.pageImage');
      image.setAttribute('alt', images.length > 1 && !figureCaption && !linkLabel
        ? t('main.imageIndex', context, index + 1) : context);
    });
  }

  // ===== 页头滚动状态（内页吸顶页头，与首屏共用同一份标记） =====
  function initHeaderScroll() {
    const shell = document.querySelector('.nh-hd-shell');
    const header = document.querySelector('.nh-hd-shell--page .nh-hd');
    if (!header) return;
    // 各版式页头高度不同（72 / 60 / 52px），首屏要靠 --header-h 扣掉页头才会刚好一屏
    function syncHeaderHeight() {
      const h = shell ? shell.getBoundingClientRect().height : 0;
      if (h > 0) document.documentElement.style.setProperty('--header-h', h + 'px');
    }
    syncHeaderHeight();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncHeaderHeight);
    window.addEventListener('resize', syncHeaderHeight, { passive: true });
    subscribeScroll(function() {
      header.classList.toggle('is-scrolled', window.scrollY > 6);
    });
  }

  // ===== 页头当前项高亮（首页首屏与内页共用） =====
  function initActiveNav() {
    const scope = document.querySelector('.nh');
    if (!scope || scope.dataset.navOn) return;
    scope.dataset.navOn = '1';
    const here = (location.pathname.replace(/\/+$/, '') || '/');
    scope.querySelectorAll('.nh-nav a, .nhmin-side a').forEach(function(a) {
      const href = a.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#') return;
      const path = href.replace(/^https?:\/\/[^/]+/i, '').replace(/\/+$/, '') || '/';
      if (path === here) a.classList.add('on');
    });
  }




  // ===== 桌面卡片式下拉面板（方案 2：悬停 / 点击展开，Esc 关闭，≤1023 自动收起） =====
  function initMegaNav() {
    const headers = document.querySelectorAll('.nh-hd');
    if (!headers.length) return;
    const here = (location.pathname.replace(/\/+$/, '') || '/');
    headers.forEach(function(header) {
      if (header.dataset.megaOn) return;
      header.dataset.megaOn = '1';
      const drops = Array.from(header.querySelectorAll('[data-nh-drop]'));
      const panels = Array.from(header.querySelectorAll('.nh-mega'));
      if (!drops.length || !panels.length) return;
      const order = drops.map(function(d) { return d.getAttribute('data-nh-drop'); });
      let openKey = null;
      let openedScrollY = 0;
      let openedAt = 0;
      let openTimer = null;
      let closeTimer = null;

      function findTrigger(key) {
        return drops.find(function(d) { return d.getAttribute('data-nh-drop') === key; });
      }
      function findPanel(key) {
        return panels.find(function(p) { return p.id === key; });
      }
      function openDrop(key, focusFirst) {
        window.clearTimeout(openTimer);
        window.clearTimeout(closeTimer);
        const panel = findPanel(key);
        if (!panel) return;
        const prevKey = openKey;
        const changed = prevKey !== key;
        if (!changed) {
          if (focusFirst) {
            const firstCard = panel.querySelector('.nh-mega-card');
            if (firstCard) firstCard.focus();
          }
          return;
        }
        // 方向性左右滑动：往右的标签切换时新内容从右滑入，往左则从左侧滑入
        const prevIdx = prevKey ? order.indexOf(prevKey) : -1;
        const nextIdx = order.indexOf(key);
        const dir = prevKey && prevIdx >= 0 ? (nextIdx > prevIdx ? 1 : -1) : 0;
        openKey = key;
        openedScrollY = window.scrollY;
        openedAt = window.performance && performance.now ? performance.now() : Date.now();
        panels.forEach(function(p) {
          const on = p === panel;
          p.classList.remove('is-open', 'slide-from-right', 'slide-from-left');
          if (on) {
            p.hidden = false;
            void p.offsetWidth;
            if (dir > 0) p.classList.add('slide-from-right');
            else if (dir < 0) p.classList.add('slide-from-left');
            p.classList.add('is-open');
          } else {
            p.hidden = true;
          }
        });
        drops.forEach(function(d) {
          const on = d === findTrigger(key);
          d.classList.toggle('is-open', on);
          const btn = d.querySelector('.nh-drop-btn');
          if (btn) {
            btn.setAttribute('aria-expanded', String(on));
            btn.classList.toggle('is-open', on);
          }
        });
        if (focusFirst) {
          const first = panel.querySelector('.nh-mega-card');
          if (first) first.focus();
        }
      }
      function closeDrop(restoreFocus) {
        window.clearTimeout(openTimer);
        window.clearTimeout(closeTimer);
        const prev = openKey ? findTrigger(openKey) : null;
        openKey = null;
        panels.forEach(function(p) { p.hidden = true; p.classList.remove('is-open', 'slide-from-right', 'slide-from-left'); });
        drops.forEach(function(d) {
          d.classList.remove('is-open');
          const btn = d.querySelector('.nh-drop-btn');
          if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            btn.classList.remove('is-open');
          }
        });
        if (restoreFocus && prev) {
          const btn = prev.querySelector('.nh-drop-btn');
          if (btn) btn.focus();
        }
      }

      drops.forEach(function(drop) {
        const key = drop.getAttribute('data-nh-drop');
        const btn = drop.querySelector('.nh-drop-btn');
        const panel = findPanel(key);
        if (!btn || !panel) return;

        drop.addEventListener('mouseenter', function() {
          window.clearTimeout(closeTimer);
          openTimer = window.setTimeout(function() { openDrop(key, false); }, 70);
        });
        panel.addEventListener('mouseenter', function() {
          window.clearTimeout(closeTimer);
        });
        function scheduleClose() {
          window.clearTimeout(openTimer);
          window.clearTimeout(closeTimer);
          closeTimer = window.setTimeout(function() { closeDrop(false); }, 200);
        }
        drop.addEventListener('mouseleave', scheduleClose);
        panel.addEventListener('mouseleave', scheduleClose);

        btn.addEventListener('click', function(e) {
          e.stopPropagation();
          if (openKey === key) closeDrop(false);
          else openDrop(key, false);
        });
        btn.addEventListener('keydown', function(e) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            openDrop(key, true);
          }
        });
        panel.addEventListener('click', function(e) {
          if (e.target.closest('.nh-mega-card')) closeDrop(false);
        });
      });

      // 悬停到「首页」直达项或右侧工具图标时收起面板
      header.querySelectorAll('.nh-nav > a.nh-nav-top, .nh-tools').forEach(function(el) {
        el.addEventListener('mouseenter', function() { closeDrop(false); });
      });

      document.addEventListener('click', function(e) {
        if (openKey && !header.contains(e.target)) closeDrop(false);
      });
      document.addEventListener('focusin', function(e) {
        if (!openKey) return;
        // 点击另一个一级标签时，mousedown 先聚焦新按钮再发 click：这里不能在 focusin 阶段清掉 openKey，
        // 否则 click 里的 openDrop 会丢失 prevKey，算不出左右切换方向。焦点留在 .nh-nav 内时交给 click/hover 处理。
        if (e.target.closest && e.target.closest('.nh-nav')) return;
        const panel = findPanel(openKey);
        if (panel && panel.contains(e.target)) return;
        closeDrop(false);
      });
      document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && openKey) {
          e.preventDefault();
          closeDrop(true);
        }
      });
      window.addEventListener('resize', function() {
        if (window.innerWidth <= 1023 && openKey) closeDrop(false);
      }, { passive: true });
      subscribeScroll(function() {
        if (!openKey) return;
        var now = window.performance && performance.now ? performance.now() : Date.now();
        // 展开瞬间页面若还在平滑滚动（如刚点完目录/锚点），先跟随滚动基准，不立刻收面板；
        // 过了这个窗口后再按滚动距离判断是否关闭。
        if (now - openedAt < 450) {
          openedScrollY = window.scrollY;
          return;
        }
        if (Math.abs(window.scrollY - openedScrollY) > 36) closeDrop(false);
      });

      // 当前页高亮：子卡片命中当前路径时，卡片与所属一级按钮一起亮红；
      // 若配置里「加入联盟」地址与「成员列表」同为 /members，只标排在前面的那张，避免同面板双红。
      const markedPaths = new Set();
      panels.forEach(function(panel) {
        const key = panel.id;
        const drop = findTrigger(key);
        panel.querySelectorAll('.nh-mega-card').forEach(function(card) {
          const raw = card.getAttribute('href') || '';
          if (!raw || raw.charAt(0) === '#') return;
          const path = raw.replace(/^https?:\/\/[^/]+/i, '').replace(/\/+$/, '') || '/';
          const hit = (path === here || (path !== '/' && here.indexOf(path + '/') === 0)) && !markedPaths.has(path);
          if (hit) {
            markedPaths.add(path);
            card.classList.add('on');
            card.setAttribute('aria-current', 'page');
            const btn = drop ? drop.querySelector('.nh-drop-btn') : null;
            if (btn) btn.classList.add('on');
          }
        });
      });
    });
  }

  // ===== 导航栏自定义链接上下滚动轮播 =====
  function initHeaderLinksCarousel() {
    const wraps = document.querySelectorAll('.header-links-wrap.is-carousel');
    if (!wraps.length) return;
    wraps.forEach(function(wrap) {
      const track = wrap.querySelector('.header-links-track');
      if (!track) return;
      const slides = track.querySelectorAll('.header-links-slide');
      if (slides.length <= 1) return;

      const interval = parseInt(wrap.dataset.interval || '3500', 10) || 3500;
      let current = 0;
      const slideH = 44; // 与 CSS 保持一致
      let timer = null;
      let hover = false;

      // 循环用：在最后复制一张第一张，滚动后无缝回滚
      if (track._carouselInited) return;
      track._carouselInited = true;
      if (slides[0]) {
        const clone = slides[0].cloneNode(true);
        track.appendChild(clone);
      }

      function goTo(i) {
        const duration = prefersReduced ? 0 : 550;
        track.style.transition = duration
          ? 'transform 550ms cubic-bezier(0.16, 1, 0.3, 1)'
          : 'none';
        track.style.transform = 'translateY(' + (-i * slideH) + 'px)';
        if (i >= slides.length) {
          window.setTimeout(function() {
            track.style.transition = 'none';
            track.style.transform = 'translateY(0)';
            current = 0;
            void track.offsetHeight;
          }, duration);
        }
      }

      function next() {
        current++;
        goTo(current);
        if (current >= slides.length) {
          // 动画回调里已经回滚
          current = current % slides.length;
        }
      }

      function stop() {
        if (!timer) return;
        window.clearInterval(timer);
        timer = null;
      }

      function start() {
        stop();
        if (prefersReduced || document.hidden) return;
        timer = window.setInterval(function() {
          if (!hover) next();
        }, Math.max(1500, interval));
      }

      wrap.addEventListener('mouseenter', function() { hover = true; });
      wrap.addEventListener('mouseleave', function() { hover = false; });
      document.addEventListener('visibilitychange', function() {
        if (document.hidden) stop();
        else start();
      });
      reducedMotionMedia.addEventListener('change', start);
      start();
    });
  }

  // ===== Hero 多背景轮播（条形指示线 + 自动轮播 + 点击切换） =====
  function initHeroBgCarousel() {
    var banner = document.querySelector('.banner.has-bg-carousel');
    if (!banner) return;
    var stage = banner.querySelector('.banner-bg-stage');
    var slides = banner.querySelectorAll('.banner-bg-slide');
    var indicators = banner.querySelectorAll('.banner-bg-indicator');
    if (!stage || slides.length < 2) return;

    var interval = parseInt(banner.dataset.bgInterval || '5000', 10) || 5000;
    var current = 0;
    var timer = null;
    var transitionToken = 0;
    var transitionCleanup = null;
    var loadPromises = [];
    // 在 banner 上注入 CSS 变量，让指示条 scaleX 动画时长与轮播间隔一致
    banner.style.setProperty('--hero-bg-duration', (interval / 1000).toFixed(2) + 's');

    function loadSlide(i) {
      if (loadPromises[i]) return loadPromises[i];
      var url = slides[i].getAttribute('data-bg-url');
      if (!url) return Promise.resolve(false);
      loadPromises[i] = new Promise(function(resolve) {
        var image = new Image();
        var settled = false;
        function finish(ok) {
          if (settled) return;
          settled = true;
          resolve(ok);
        }
        image.onload = function() { finish(true); };
        image.onerror = function() { finish(false); };
        image.decoding = 'async';
        image.src = url;
        if (image.complete) finish(image.naturalWidth > 0);
        setTimeout(function() { finish(false); }, 6000);
      });
      return loadPromises[i];
    }

    function updateIndicators(i) {
      indicators.forEach(function(ind, idx) {
        ind.classList.remove('is-active');
        ind.setAttribute('aria-selected', String(idx === i));
        ind.setAttribute('tabindex', idx === i ? '0' : '-1');
        // 触发 CSS scaleX 重播
        ind.style.animation = 'none';
        // eslint-disable-next-line no-unused-expressions
        ind.offsetHeight;
        ind.style.animation = '';
      });
      var ind = indicators[i];
      if (ind) ind.classList.add('is-active');
    }

    function playFrom(i) {
      if (transitionCleanup) {
        clearTimeout(transitionCleanup);
        transitionCleanup = null;
      }
      slides.forEach(function(slide, idx) {
        slide.classList.remove('is-entering');
        slide.classList.toggle('is-active', idx === current);
      });

      var outgoing = slides[current];
      var incoming = slides[i];
      if (!incoming || i === current) {
        updateIndicators(current);
        return;
      }

      slides.forEach(function(slide, idx) {
        if (idx === current || idx === i) return;
        slide.classList.remove('is-active', 'is-entering');
      });

      incoming.classList.remove('is-active', 'is-entering');
      incoming.style.backgroundImage = 'url("' + String(incoming.getAttribute('data-bg-url') || '').replace(/"/g, '\\"') + '")';
      // Commit the transparent state before fading in; the previous image stays underneath.
      void incoming.offsetWidth;
      incoming.classList.add('is-entering');
      transitionCleanup = setTimeout(function() {
        outgoing.classList.remove('is-active');
        incoming.classList.remove('is-entering');
        incoming.classList.add('is-active');
        transitionCleanup = null;
      }, prefersReduced ? 0 : 760);

      current = i;
      updateIndicators(current);
    }

    function requestSlide(i, skipUnavailable) {
      var token = ++transitionToken;
      function trySlide(candidate, remaining) {
        loadSlide(candidate).then(function(ready) {
          if (token !== transitionToken) return;
          if (ready) {
            playFrom(candidate);
            return;
          }
          if (!skipUnavailable || remaining <= 1) return;
          trySlide((candidate + 1) % slides.length, remaining - 1);
        });
      }
      trySlide(i, slides.length - 1);
    }

    function next() {
      requestSlide((current + 1) % slides.length, true);
    }

    function start() {
      stop();
      if (prefersReduced || document.hidden) return;
      timer = setInterval(next, interval);
    }
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
    }

    indicators.forEach(function(ind) {
      var hoverTimer = null;
      ind.addEventListener('click', function() {
        var idx = parseInt(ind.getAttribute('data-index') || '0', 10);
        if (idx === current || isNaN(idx)) return;
        requestSlide(idx);
        start();
      });
      // 悬停指示线一段时间后跳转。只切图不 start()：
      // 悬停期间轮播本就该停着（banner mouseenter 已 stop），
      // 在这里重新启动会让「悬停暂停」名存实亡。
      ind.addEventListener('mouseenter', function() {
        hoverTimer = setTimeout(function() {
          var idx = parseInt(ind.getAttribute('data-index') || '0', 10);
          if (idx === current || isNaN(idx)) return;
          requestSlide(idx);
        }, 300);
      });
      ind.addEventListener('mouseleave', function() {
        if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      });
      ind.addEventListener('keydown', function(e) {
        var target = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') target = (current + 1) % slides.length;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') target = (current - 1 + slides.length) % slides.length;
        if (e.key === 'Home') target = 0;
        if (e.key === 'End') target = slides.length - 1;
        if (target === null) return;
        e.preventDefault();
        requestSlide(target);
        if (indicators[target]) indicators[target].focus();
        start();
      });
    });
    banner.addEventListener('mouseenter', stop);
    banner.addEventListener('mouseleave', start);

    updateIndicators(0);
    loadSlide(0).then(function() {
      updateIndicators(current);
      start();
      slides.forEach(function(_, idx) {
        if (idx !== 0) loadSlide(idx);
      });
    });
    try {
      document.addEventListener('visibilitychange', function() {
        if (document.hidden) stop(); else start();
      });
    } catch (_) {}
    reducedMotionMedia.addEventListener('change', function() {
      if (prefersReduced) stop();
      else start();
    });
  }

  // ===== 滚动显现动画 =====
  function initScrollReveal() {
    var selector = '.news-item, .member-card, .link-card, .category-card, ' +
      '.faq-item, .archive-flow-item, .about-timeline-item, .about-service-item, ' +
      '.moment-item, .photo-item, ' +
      '.sidebar-card, .section-header-bar, .post-card, .intro-stat';
    var items = document.querySelectorAll(selector);
    if (!items.length || prefersReduced || !('IntersectionObserver' in window)) return;

    var observer = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-revealed');
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.01 });

    items.forEach(function(element) {
      // 文章侧栏是 sticky 的，入场动画会让它在首屏外整块消失，直接不参与
      if (element.closest('.post-sidebar')) return;
      element.classList.add('scroll-reveal');
      observer.observe(element);
    });
  }

  // ===== 数字计数动画 =====
  function initCountUp() {
    var numbers = document.querySelectorAll('.intro-stat-number, .stat-number');
    if (!numbers.length) return;

    function animate(element) {
      var target = parseInt(element.textContent, 10) || 0;
      if (target <= 0 || element.dataset.counted) return;
      element.dataset.counted = 'true';
      if (prefersReduced) return;
      var startedAt = null;
      function frame(timestamp) {
        if (startedAt === null) startedAt = timestamp;
        var progress = Math.min(1, (timestamp - startedAt) / 1500);
        var eased = 1 - Math.pow(1 - progress, 3);
        element.textContent = String(Math.round(target * eased));
        if (progress < 1) window.requestAnimationFrame(frame);
      }
      element.textContent = '0';
      window.requestAnimationFrame(frame);
    }

    if (!('IntersectionObserver' in window)) {
      numbers.forEach(animate);
      return;
    }
    var observer = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (!entry.isIntersecting) return;
        animate(entry.target);
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.01 });
    numbers.forEach(function(element) { observer.observe(element); });
  }

  // ===== 覆盖在校生：从上次计算值滚到本次值 =====
  // 数字本身只在后台真正算出新值时推进；每次加载/刷新只是重播这一段真实增长。
  // 插件未安装或接口不可用时保留后台配置的静态值，不显示 NaN / 0 闪烁。
  var STUDENT_STATS_ENDPOINT =
    '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/student-stats';

  function initServiceUsers() {
    var targets = document.querySelectorAll('.nh-service-users');
    if (!targets.length || typeof fetch !== 'function') return;
    fetch(STUDENT_STATS_ENDPOINT, { headers: { 'Accept': 'application/json' } })
      .then(function(resp) { return resp.ok ? resp.json() : null; })
      .then(function(data) {
        if (!data || typeof data.total !== 'number' || data.total <= 0) {
          // 统计未算出时，用成员数兜底，避免版心出现空白数字。
          targets.forEach(function(el) {
            var fallback = el.getAttribute('data-fallback');
            if (fallback && el.textContent.trim() === '') el.textContent = fallback;
          });
          return;
        }
        var from = typeof data.previousTotal === 'number' && data.previousTotal > 0
          ? data.previousTotal : 0;
        if (prefersReduced || from === data.total) {
          targets.forEach(function(el) { el.textContent = String(data.total); });
          return;
        }
        targets.forEach(function(el) { el.textContent = String(from); });
        var startedAt = null;
        function frame(timestamp) {
          if (startedAt === null) startedAt = timestamp;
          var progress = Math.min(1, (timestamp - startedAt) / 1600);
          var eased = 1 - Math.pow(1 - progress, 3);
          var value = Math.round(from + (data.total - from) * eased);
          targets.forEach(function(el) { el.textContent = String(value); });
          if (progress < 1) window.requestAnimationFrame(frame);
        }
        window.requestAnimationFrame(frame);
      })
      .catch(function() {
        // 接口不可达同样用成员数兜底，避免空白数字。
        targets.forEach(function(el) {
          var fallback = el.getAttribute('data-fallback');
          if (fallback && el.textContent.trim() === '') el.textContent = fallback;
        });
      });
  }

  // ===== Banner 入场动画（仅首次加载） =====
  function initBannerAnimation() {
    if (prefersReduced || !Element.prototype.animate) return;
    var banner = document.querySelector('.banner');
    if (!banner) return;

    var logoItems = banner.querySelectorAll('.banner-logo-item');
    var bannerTitle = banner.querySelector('.banner-title');
    var bannerSubtitle = banner.querySelector('.banner-subtitle');

    var delay = 0;
    logoItems.forEach(function(element, index) {
      element.animate(
        [{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 600, delay: index * 120, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }
      );
      delay = index * 120 + 240;
    });
    if (bannerTitle) {
      bannerTitle.animate(
        [{ opacity: 0, transform: 'translateY(30px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 800, delay: delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }
      );
    }
    if (bannerSubtitle) {
      bannerSubtitle.animate(
        [{ opacity: 0, transform: 'translateY(15px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 600, delay: delay + 260, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }
      );
    }
  }

  // ===== 首页卡片排序（pinned 优先，严格按 metadata.name 相等匹配） + 数量限制（pinned 不受限） =====
  // 卡片可能被 .member-card-slot 包一层（成员卡模板统一后首页/成员页共用同一片段），
  // 排序与隐藏都必须作用在最外层的 slot 上：直接隐藏内层卡片会留下 0 高度占位行，
  // 网格 gap 仍按行数计算，底部会多出一截空白；把内层卡片 appendChild 到网格还会把它从 slot 里拎出来。
  function initGridLimit() {
    document.querySelectorAll('[data-limit]').forEach(function(grid) {
      var limit = parseInt(grid.dataset.limit) || 0;
      var pinnedRaw = grid.dataset.pinnedIds || '';
      var pinnedIds = pinnedRaw
        .split(',')
        .map(function(s) { return (s || '').trim(); })
        .filter(function(s) { return s.length > 0; });
      var cardSelector = grid.classList.contains('member-grid')
        ? '.member-card'
        : (grid.classList.contains('link-grid') ? '.link-card' : '.member-card, .link-card');

      // card = 负责取 data-id 的元素；el = 真正参与网格布局的元素
      var items = Array.from(grid.querySelectorAll(cardSelector)).map(function(card) {
        return { card: card, el: card.closest('.member-card-slot') || card };
      });

      if (pinnedIds.length === 0) {
        // 无 pinned：正常全局 limit
        if (limit > 0) {
          items.forEach(function(it, i) {
            it.el.style.display = i >= limit ? 'none' : '';
          });
        }
        return;
      }

      var pinned = [];
      var others = [];
      items.forEach(function(it) {
        var id = (it.card.dataset.id || '').toString().trim();
        // 严格全等匹配：只有 pinnedIds 中完全相同的 id 才算固定
        var rank = id ? pinnedIds.indexOf(id) : -1;
        if (rank >= 0) {
          pinned.push({ el: it.el, rank: rank });
        } else {
          others.push(it);
        }
      });
      pinned.sort(function(a, b) { return a.rank - b.rank; });

      // 全部按顺序重新 appendChild，保证 pinned 全部最前
      pinned.map(function(x) { return x.el; })
        .concat(others.map(function(it) { return it.el; }))
        .forEach(function(el) { grid.appendChild(el); });

      if (limit > 0) {
        pinned.forEach(function(x) { x.el.style.display = ''; });
        if (pinned.length < limit) {
          // 数量限制：只限制 others，pinned 的卡永远保留
          var remain = limit - pinned.length;
          others.forEach(function(it, i) {
            it.el.style.display = i >= remain ? 'none' : '';
          });
        } else {
          // pinned 数已经超过 limit，pinned 仍然全部显示，other 全部隐藏
          others.forEach(function(it) { it.el.style.display = 'none'; });
        }
      }
    });
  }

  // ===== 可配置的首页/文章侧栏排序 =====
  function applyConfiguredOrder(container, itemSelector, order) {
    if (!container || !order.length) return;
    var items = Array.from(container.querySelectorAll(itemSelector));
    var byKey = {};
    items.forEach(function(item) {
      var key = item.dataset.homeSection || item.dataset.sidebarSection;
      if (key) byKey[key] = item;
    });
    order.forEach(function(key) {
      if (byKey[key]) container.appendChild(byKey[key]);
    });
  }

  function initSectionOrdering() {
    var home = document.querySelector('.home-sections[data-section-order]');
    if (home) {
      applyConfiguredOrder(home, '[data-home-section]', (home.dataset.sectionOrder || '').split(',').map(function(v) { return v.trim(); }).filter(Boolean));
    }
    var sidebar = document.querySelector('.post-sidebar[data-sidebar-order]');
    if (sidebar) {
      applyConfiguredOrder(sidebar, '[data-sidebar-section]', (sidebar.dataset.sidebarOrder || '').split(',').map(function(v) { return v.trim(); }).filter(Boolean));
    }
  }

  // ===== 文章排版：判断中文 / 书信，决定正文细节 =====
  function initPostTypography() {
    var content = document.querySelector('.post-content.prose');
    if (!content) return;
    var text = (content.textContent || '').trim();
    var firstParagraph = content.querySelector('p');
    var firstText = firstParagraph ? (firstParagraph.textContent || '').trim() : '';
    var hasCjk = /[\u3400-\u9fff]/.test(text.slice(0, 1600));
    // i18n-ignore 匹配用户来信里的称呼，属于内容解析而非界面文案
    var letterOpening = /^(尊敬的|亲爱的|致|敬启者|您好|Dear\b|To whom it may concern\b|Hi\b|Hello\b)/i.test(firstText);
    if (hasCjk && !letterOpening) content.classList.add('prose--cjk');
    if (letterOpening || !hasCjk) content.classList.add('prose--letter');
  }


  // ===== 文末署名：把连续的「【标签: 内容】」段落收成一块版权页 =====
  // 通讯稿、实践报告常用这种署名行；规则只在文章末尾生效，正文中间的【】引用不受影响。
  function initPostCredit() {
    var content = document.querySelector('.post-content.prose');
    if (!content || content.querySelector('.post-credit')) return;
    var isCredit = /^[【\[]([^】\]]{1,8})[:：][\s\S]*[】\]]$/;
    var nodes = Array.prototype.slice.call(content.children);
    var rows = [];
    for (var i = nodes.length - 1; i >= 0 && rows.length < 12; i--) {
      var el = nodes[i];
      var text = (el.textContent || '').trim();
      if (!text) continue;
      if (el.tagName === 'P' && !el.querySelector('img') && isCredit.test(text)) {
        rows.unshift(el);
        continue;
      }
      break;
    }
    if (rows.length < 2) return;

    var wrap = document.createElement('div');
    wrap.className = 'post-credit';
    var articleEl = document.querySelector('.post-main');
    var labelText = articleEl ? (articleEl.dataset.creditLabel || '') : '';
    if (labelText) {
      var label = document.createElement('div');
      label.className = 'post-credit-label';
      label.textContent = labelText;
      wrap.appendChild(label);
    }
    rows.forEach(function (p) {
      var text = (p.textContent || '').trim().replace(/^[【\[]|[】\]]$/g, '');
      var idx = text.search(/[:：]/);
      var row = document.createElement('div');
      row.className = 'post-credit-row';
      var key = document.createElement('span');
      key.className = 'post-credit-key';
      key.textContent = text.slice(0, idx).trim();
      var val = document.createElement('span');
      val.className = 'post-credit-val';
      // 中文署名里的半角逗号统一成顿号，读起来更像正式稿件
      val.textContent = text.slice(idx + 1).trim().replace(/\s*,\s*/g, '、');
      row.appendChild(key);
      row.appendChild(val);
      wrap.appendChild(row);
      p.parentNode.removeChild(p);
    });
    content.appendChild(wrap);
  }

  // ===== 正文图片：并排成组 + 低清图不放大 =====
  // 1) 同一个 figure 里的多张图、后台连续插入的两张横图 → 收成 .prose-gallery：
  //    桌面并排（每图各带说明），手机自动改上下排列。
  // 2) 原图比版心窄时最多放大到原图的 1.25 倍 —— 模糊的图不再被拉满整栏，宁可小一点居中。
  // ===== 正文图片懒加载：首图豁免，其余 SSR 后立即补 loading="lazy" =====
  function initProseLazy() {
    var hasLcp = !!document.querySelector('img[fetchpriority="high"]');
    Array.prototype.forEach.call(document.querySelectorAll('.prose, .page-content:not(.prose)'), function (scope) {
      var firstEager = !hasLcp;
      Array.prototype.forEach.call(scope.querySelectorAll('img'), function (img) {
        if (img.hasAttribute('loading')) return;
        if (firstEager) {
          img.setAttribute('loading', 'eager');
          img.setAttribute('fetchpriority', 'high');
          firstEager = false;
        } else {
          img.setAttribute('loading', 'lazy');
          img.setAttribute('decoding', 'async');
        }
      });
    });
  }

  // ===== 正文表格：包一层横向滚动容器，避免窄屏超宽表格被裁切 =====
  function initProseTables() {
    Array.prototype.forEach.call(document.querySelectorAll('.prose table'), function (table) {
      if (table.closest('.prose-table-wrap')) return;
      var wrap = document.createElement('div');
      wrap.className = 'prose-table-wrap';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(table);
    });
  }

  // ===== 侧栏双向粘滞：短侧栏停顶，长侧栏随滚动露出下方/上方 =====
  function initStickySidebar() {
    var sidebar = document.querySelector('.post-sidebar');
    var layout = document.querySelector('.post-layout');
    if (!sidebar || !layout) return;
    var desktop = window.matchMedia('(min-width: 1200px)');
    var baseTop = 86;
    var gap = 24;
    var offset = baseTop;
    var lastY = window.scrollY;
    var ticking = false;

    function apply() {
      ticking = false;
      if (!desktop.matches) {
        if (sidebar.style.top) sidebar.style.top = '';
        return;
      }
      var y = window.scrollY;
      var delta = y - lastY;
      lastY = y;
      var h = sidebar.offsetHeight;
      var minTop = Math.min(baseTop, window.innerHeight - h - gap);
      if (minTop >= baseTop) {
        offset = baseTop;
      } else {
        offset = Math.max(minTop, Math.min(baseTop, offset - delta));
      }
      sidebar.style.top = offset + 'px';
    }
    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(apply);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    desktop.addEventListener('change', function () { offset = baseTop; sidebar.style.top = ''; });
    window.addEventListener('resize', function () { offset = baseTop; }, { passive: true });
  }

  function initContentImages() {
    var content = document.querySelector('.post-content.prose');
    if (!content) return;
    var article = document.querySelector('.post-main');
    var autoPair = !article || article.dataset.pairImages !== 'false';

    var images = Array.prototype.slice.call(content.querySelectorAll('img'));
    if (!images.length) return;
    if (!images.every(function (img) { return img.complete; })) {
      if (content.dataset.pendingImages === 'true') return;
      content.dataset.pendingImages = 'true';
      var pending = images.filter(function (img) { return !img.complete; });
      var remaining = pending.length;
      pending.forEach(function (img) {
        img.addEventListener('load', function () {
          remaining -= 1;
          if (remaining <= 0) {
            delete content.dataset.pendingImages;
            initContentImages();
          }
        }, { once: true });
        img.addEventListener('error', function () {
          remaining -= 1;
          if (remaining <= 0) {
            delete content.dataset.pendingImages;
            initContentImages();
          }
        }, { once: true });
      });
      return;
    }

    function childImages(figure) {
      return Array.prototype.slice.call(figure.children).filter(function (el) {
        return el.tagName === 'IMG';
      });
    }
    function captionOf(figure) {
      var cap = figure.querySelector(':scope > figcaption');
      return cap ? (cap.textContent || '').trim() : '';
    }
    function isWide(img) {
      return img.naturalWidth > 0 && img.naturalWidth >= img.naturalHeight * 0.95;
    }
    function splitCaption(text, count) {
      if (!text) return null;
      var parts = text.split(/\s*[｜|]\s*/);
      if (parts.length === count) return parts;
      // i18n-ignore 图注里的中文连词，用于把一句说明拆给两张并排图
      parts = text.split(/\s*[，,]\s*与\s*|\s*[，,]\s*和\s*/);
      if (parts.length === count) return parts;
      return null;
    }
    function captionNode(text) {
      var cap = document.createElement('figcaption');
      cap.textContent = text;
      return cap;
    }
    function makeItem(img, captionText) {
      var fig = document.createElement('figure');
      // 并排后每格只有半个版心，sizes 跟着收，避免下载用不上的大图
      if (img.hasAttribute('sizes')) {
        img.setAttribute('sizes', '(max-width: 640px) 92vw, (max-width: 1100px) 44vw, 340px');
      }
      fig.appendChild(img);
      if (captionText) fig.appendChild(captionNode(captionText));
      return fig;
    }
    function makeGallery(items, cols) {
      var gallery = document.createElement('div');
      gallery.className = 'prose-gallery';
      gallery.style.setProperty('--gallery-cols', String(cols || 2));
      items.forEach(function (item) { gallery.appendChild(item); });
      return gallery;
    }

    // 一、同一个 figure 里的多图 → 图组
    Array.prototype.slice.call(content.querySelectorAll('figure')).forEach(function (figure) {
      var imgs = childImages(figure);
      if (imgs.length < 2) return;
      var capText = captionOf(figure);
      var parts = splitCaption(capText, imgs.length);
      var items = imgs.map(function (img, index) {
        return makeItem(img, parts ? parts[index] : '');
      });
      var gallery = makeGallery(items, imgs.length);
      if (!parts && capText) gallery.appendChild(captionNode(capText));
      figure.replaceWith(gallery);
    });

    // 二、后台连续插入的两张横图 → 自动并排（竖图并排会太窄，保持上下）
    if (autoPair) {
      var nodes = Array.prototype.slice.call(content.children);
      for (var i = 0; i < nodes.length - 1; i++) {
        var first = nodes[i];
        var second = nodes[i + 1];
        if (!first || !second || first.tagName !== 'FIGURE' || second.tagName !== 'FIGURE') continue;
        var a = childImages(first);
        var b = childImages(second);
        if (a.length !== 1 || b.length !== 1) continue;
        if (!isWide(a[0]) || !isWide(b[0])) continue;
        var gallery = makeGallery([
          makeItem(a[0], captionOf(first)),
          makeItem(b[0], captionOf(second))
        ], 2);
        content.insertBefore(gallery, first);
        first.remove();
        second.remove();
        nodes.splice(i, 2, gallery);
      }
    }

    // 三、低清图限制放大倍数：比版心窄的图最多放大到原图的 1.25 倍
    function limitUpscale(img) {
      if (img.closest('.prose-gallery')) return;
      var box = (img.closest('figure') || img.parentElement);
      var boxWidth = box ? box.clientWidth : 0;
      var natural = img.naturalWidth;
      if (!boxWidth || !natural) return;
      var max = Math.round(natural * 1.25);
      if (max < boxWidth - 2) {
        img.style.maxWidth = max + 'px';
        img.style.marginLeft = 'auto';
        img.style.marginRight = 'auto';
        img.setAttribute('data-lowres', 'true');
      } else {
        img.style.removeProperty('max-width');
        img.style.removeProperty('margin-left');
        img.style.removeProperty('margin-right');
        img.removeAttribute('data-lowres');
      }
    }
    Array.prototype.slice.call(content.querySelectorAll('img')).forEach(limitUpscale);

    if (!content.dataset.upscaleBound) {
      content.dataset.upscaleBound = 'true';
      var resizeTimer = null;
      window.addEventListener('resize', function () {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(function () {
          Array.prototype.slice.call(content.querySelectorAll('img')).forEach(limitUpscale);
        }, 180);
      }, { passive: true });
    }
  }


  // ===== 文章阅读进度 =====
  function initReadingProgress() {
    var progress = document.getElementById('readingProgress');
    var content = document.querySelector('.post-content.prose');
    if (!progress || !content) return;
    var bar = progress.querySelector('.reading-progress__bar');
    if (!bar) return;

    var frame = null;
    var lastValue = -1;
    function update() {
      frame = null;
      var rect = content.getBoundingClientRect();
      var contentTop = rect.top + window.scrollY;
      var start = Math.max(0, contentTop - 80);
      var end = Math.max(start + 1, contentTop + content.offsetHeight - window.innerHeight);
      var ratio = Math.min(1, Math.max(0, (window.scrollY - start) / (end - start)));
      var value = Math.round(ratio * 100);
      bar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      if (value !== lastValue) {
        progress.setAttribute('aria-valuenow', String(value));
        lastValue = value;
      }
    }
    function requestUpdate() {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(update);
    }

    subscribeScroll(update);
    window.addEventListener('resize', requestUpdate);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(requestUpdate).observe(content);
    }
    requestUpdate();
  }

  // ===== 文章目录：桌面侧栏与移动抽屉共享同一份标题数据 =====
  function initArticleToc() {
    var content = document.querySelector('.post-content.prose');
    var desktopToc = document.getElementById('toc');
    var desktopCard = document.getElementById('tocCard');
    var mobileToc = document.getElementById('mobileToc');
    var mobileToggle = document.getElementById('mobileTocToggle');
    var drawer = document.getElementById('mobileTocDrawer');
    if (!content || (!desktopToc && !mobileToc)) return;

    var headings = Array.from(content.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(function(heading) {
      return (heading.textContent || '').trim().length > 0;
    });
    if (!headings.length) {
      if (desktopCard) desktopCard.hidden = true;
      if (mobileToggle) mobileToggle.hidden = true;
      if (drawer) drawer.hidden = true;
      return;
    }

    var usedIds = {};
    var minLevel = Math.min.apply(null, headings.map(function(heading) {
      return parseInt(heading.tagName.slice(1), 10);
    }));
    headings.forEach(function(heading, index) {
      var base = (heading.id || heading.textContent || 'heading-' + index).toString().trim()
        .toLowerCase()
        .replace(/[^a-z0-9\u3400-\u9fff]+/g, '-')
        .replace(/^-+|-+$/g, '') || ('heading-' + index);
      var id = base;
      var suffix = 2;
      while (usedIds[id] || (document.getElementById(id) && document.getElementById(id) !== heading)) {
        id = base + '-' + suffix++;
      }
      usedIds[id] = true;
      heading.id = id;
    });

    function buildList(target) {
      if (!target) return;
      var list = document.createElement('ul');
      headings.forEach(function(heading, index) {
        var level = parseInt(heading.tagName.slice(1), 10);
        var item = document.createElement('li');
        item.style.setProperty('--toc-depth', String(Math.max(0, level - minLevel)));
        var link = document.createElement('a');
        link.href = '#' + heading.id;
        link.textContent = (heading.textContent || '').trim();
        link.dataset.tocIndex = String(index);
        link.setAttribute('aria-label', link.textContent);
        item.appendChild(link);
        list.appendChild(item);
      });
      target.replaceChildren(list);
    }

    buildList(desktopToc);
    buildList(mobileToc);
    if (desktopCard) desktopCard.hidden = false;
    if (mobileToggle) mobileToggle.hidden = false;
    if (drawer) {
      drawer.hidden = false;
      drawer.setAttribute('aria-hidden', 'true');
    }

    var closeTimer = null;
    // 文章双栏布局在 ≤1199 收起侧栏（见 main.css 的 1199 档），
    // TOC 抽屉与侧栏的显隐必须共用同一档位。
    var mobileMedia = window.matchMedia('(max-width: 1199px)');
    function finishDrawerClose(restoreFocus) {
      if (!drawer) return;
      if (drawer.open && typeof drawer.close === 'function') drawer.close();
      else drawer.removeAttribute('open');
      if (restoreFocus && mobileToggle) mobileToggle.focus();
    }
    function closeDrawer(restoreFocus) {
      if (!drawer || !drawer.open) return;
      window.clearTimeout(closeTimer);
      drawer.classList.remove('is-open');
      drawer.setAttribute('aria-hidden', 'true');
      document.documentElement.classList.remove('mobile-toc-open');
      if (mobileToggle) mobileToggle.setAttribute('aria-expanded', 'false');
      if (prefersReduced) finishDrawerClose(restoreFocus);
      else closeTimer = window.setTimeout(function() { finishDrawerClose(restoreFocus); }, 220);
    }
    function openDrawer() {
      if (!drawer || !mobileMedia.matches) return;
      window.clearTimeout(closeTimer);
      if (!drawer.open) {
        if (typeof drawer.showModal === 'function') drawer.showModal();
        else drawer.setAttribute('open', '');
      }
      drawer.setAttribute('aria-hidden', 'false');
      document.documentElement.classList.add('mobile-toc-open');
      if (mobileToggle) mobileToggle.setAttribute('aria-expanded', 'true');
      window.requestAnimationFrame(function() {
        drawer.classList.add('is-open');
        var closeButton = drawer.querySelector('[data-toc-close]');
        if (closeButton) closeButton.focus();
      });
    }

    if (mobileToggle && drawer) {
      mobileToggle.addEventListener('click', openDrawer);
      var closeButton = drawer.querySelector('[data-toc-close]');
      if (closeButton) closeButton.addEventListener('click', function() { closeDrawer(true); });
      drawer.addEventListener('cancel', function(event) {
        event.preventDefault();
        closeDrawer(true);
      });
      drawer.addEventListener('click', function(event) {
        if (event.target === drawer) closeDrawer(true);
      });
      drawer.addEventListener('close', function() {
        drawer.classList.remove('is-open');
        drawer.setAttribute('aria-hidden', 'true');
        document.documentElement.classList.remove('mobile-toc-open');
        mobileToggle.setAttribute('aria-expanded', 'false');
      });
      mobileToc.addEventListener('click', function(event) {
        if (event.target.closest('a')) closeDrawer(false);
      });
      mobileMedia.addEventListener('change', function(event) {
        if (!event.matches) closeDrawer(false);
      });
    }

    var tocLinks = Array.from(document.querySelectorAll('.toc a[data-toc-index]'));
    function updateCurrent() {
      var currentIndex = 0;
      headings.forEach(function(heading, index) {
        if (heading.getBoundingClientRect().top <= 110) currentIndex = index;
      });
      tocLinks.forEach(function(link) {
        var active = parseInt(link.dataset.tocIndex || '-1', 10) === currentIndex;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }
    subscribeScroll(updateCurrent);
  }

  // ===== 文章图片查看器 =====
  function initArticleImageViewer() {
    var content = document.querySelector('.post-content.prose');
    var viewer = document.getElementById('articleImageViewer');
    if (!content || !viewer) return;
    var viewerImage = document.getElementById('articleImageViewerImage');
    var canvas = document.getElementById('articleImageViewerCanvas');
    var counter = document.getElementById('articleImageViewerCounter');
    var caption = document.getElementById('articleImageViewerCaption');
    var zoomValue = document.getElementById('articleImageViewerZoom');
    var previousButton = viewer.querySelector('[data-image-viewer-prev]');
    var nextButton = viewer.querySelector('[data-image-viewer-next]');
    if (!viewerImage || !canvas || !counter || !caption || !zoomValue || !previousButton || !nextButton) return;

    var currentImages = [];
    var currentIndex = 0;
    var scale = 1;
    var panX = 0;
    var panY = 0;
    var dragging = false;
    var dragStartX = 0;
    var dragStartY = 0;
    var dragOriginX = 0;
    var dragOriginY = 0;
    var previousFocus = null;
    var closeTimer = null;

    function isEligible(image) {
      if (!image || image.closest('a, button')) return false;
      if (image.matches('[data-no-viewer], [data-image-viewer="false"], .emoji, .emojione, .katex img')) return false;
      if (image.closest('[data-no-viewer], .emoji, .emojione, .katex')) return false;
      return !(image.naturalWidth > 0 && image.naturalHeight > 0 && image.naturalWidth <= 160 && image.naturalHeight <= 160);
    }
    function refreshImageState(image) {
      var eligible = isEligible(image);
      image.classList.toggle('article-viewer-image', eligible);
      if (eligible) {
        image.setAttribute('aria-haspopup', 'dialog');
        if (!image.hasAttribute('tabindex')) {
          image.setAttribute('tabindex', '0');
          image.dataset.viewerTabindexAdded = 'true';
        }
      } else {
        image.removeAttribute('aria-haspopup');
        if (image.dataset.viewerTabindexAdded === 'true') {
          image.removeAttribute('tabindex');
          delete image.dataset.viewerTabindexAdded;
        }
      }
    }
    var sourceImages = Array.from(content.querySelectorAll('img'));
    sourceImages.forEach(function(image) {
      refreshImageState(image);
      if (!image.complete) image.addEventListener('load', function() { refreshImageState(image); }, { once: true });
    });
    function collectImages() {
      return sourceImages.filter(isEligible);
    }
    function imageCaption(image) {
      var figure = image.closest('figure');
      var figureCaption = figure ? figure.querySelector(':scope > figcaption') : null;
      if (!figureCaption && figure) figureCaption = figure.querySelector('figcaption');
      return ((figureCaption && figureCaption.textContent) || image.getAttribute('alt') || image.getAttribute('title') || '').trim();
    }
    // 预览用原图（srcset 里最大的一档），不要拿正文里那个小尺寸版本放大
    function bestSource(image) {
      var srcset = image.getAttribute('srcset') || '';
      var best = '';
      var bestWidth = -1;
      srcset.split(',').forEach(function (part) {
        var bits = part.trim().split(/\s+/);
        if (!bits[0]) return;
        var width = parseInt(bits[1], 10) || 0;
        if (width > bestWidth) {
          bestWidth = width;
          best = bits[0];
        }
      });
      return best || image.currentSrc || image.src;
    }
    // 图片在画布里按可用空间铺开，最多放大到原图的 1.8 倍
    function fitViewerImage() {
      var naturalWidth = viewerImage.naturalWidth;
      var naturalHeight = viewerImage.naturalHeight;
      if (!naturalWidth || !naturalHeight) return;
      var box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      var fit = Math.min(box.width / naturalWidth, box.height / naturalHeight, 1.8);
      viewerImage.style.width = Math.round(naturalWidth * fit) + 'px';
      viewerImage.style.height = 'auto';
    }
    function applyTransform() {
      viewerImage.style.transform = 'translate3d(' + panX + 'px,' + panY + 'px,0) scale(' + scale.toFixed(2) + ')';
      zoomValue.textContent = Math.round(scale * 100) + '%';
      canvas.classList.toggle('is-zoomed', scale > 1);
    }
    function resetTransform() {
      scale = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    }
    function setScale(nextScale) {
      scale = Math.min(4, Math.max(1, nextScale));
      if (scale === 1) {
        panX = 0;
        panY = 0;
      }
      applyTransform();
    }
    function renderImage() {
      var source = currentImages[currentIndex];
      if (!source) return;
      resetTransform();
      viewerImage.onload = fitViewerImage;
      viewerImage.src = bestSource(source);
      if (viewerImage.complete && viewerImage.naturalWidth) fitViewerImage();
      viewerImage.alt = source.getAttribute('alt') || t('main.articleImage');
      counter.textContent = (currentIndex + 1) + ' / ' + currentImages.length;
      caption.textContent = imageCaption(source);
      caption.hidden = !caption.textContent;
      previousButton.disabled = currentImages.length <= 1;
      nextButton.disabled = currentImages.length <= 1;
    }
    function showImage(offset) {
      if (!currentImages.length) return;
      currentIndex = (currentIndex + offset + currentImages.length) % currentImages.length;
      renderImage();
    }
    function finishViewerClose() {
      if (viewer.open && typeof viewer.close === 'function') viewer.close();
      else viewer.removeAttribute('open');
      viewerImage.removeAttribute('src');
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
    }
    function closeViewer() {
      if (!viewer.open) return;
      window.clearTimeout(closeTimer);
      viewer.classList.remove('is-open');
      document.documentElement.classList.remove('image-viewer-open');
      if (prefersReduced) finishViewerClose();
      else closeTimer = window.setTimeout(finishViewerClose, 180);
    }
    function openViewer(image) {
      currentImages = collectImages();
      currentIndex = currentImages.indexOf(image);
      if (currentIndex < 0) return;
      previousFocus = document.activeElement;
      viewer.hidden = false;
      renderImage();
      if (!viewer.open) {
        if (typeof viewer.showModal === 'function') viewer.showModal();
        else viewer.setAttribute('open', '');
      }
      document.documentElement.classList.add('image-viewer-open');
      window.requestAnimationFrame(function() {
        viewer.classList.add('is-open');
        fitViewerImage();
        var closeButton = viewer.querySelector('[data-image-viewer-close]');
        if (closeButton) closeButton.focus();
      });
    }

    content.addEventListener('click', function(event) {
      var image = event.target.closest('img');
      if (!isEligible(image)) return;
      event.preventDefault();
      openViewer(image);
    });
    content.addEventListener('keydown', function(event) {
      var image = event.target.closest('img.article-viewer-image');
      if (!image || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      openViewer(image);
    });
    viewer.querySelector('[data-image-viewer-close]').addEventListener('click', closeViewer);
    previousButton.addEventListener('click', function() { showImage(-1); });
    nextButton.addEventListener('click', function() { showImage(1); });
    viewer.querySelector('[data-image-viewer-zoom-out]').addEventListener('click', function() { setScale(scale - 0.25); });
    viewer.querySelector('[data-image-viewer-zoom-in]').addEventListener('click', function() { setScale(scale + 0.25); });
    viewer.querySelector('[data-image-viewer-reset]').addEventListener('click', resetTransform);
    viewer.addEventListener('cancel', function(event) {
      event.preventDefault();
      closeViewer();
    });
    viewer.addEventListener('click', function(event) {
      // 点图片之外的底色也算关闭，和常见看图器一致
      if (event.target === viewer || event.target === canvas || event.target.classList.contains('article-image-viewer__body')) closeViewer();
    });
    viewer.addEventListener('close', function() {
      viewer.classList.remove('is-open');
      document.documentElement.classList.remove('image-viewer-open');
    });
    window.addEventListener('resize', function() {
      if (!viewer.open) return;
      fitViewerImage();
    }, { passive: true });
    viewer.addEventListener('keydown', function(event) {
      if (event.key === 'ArrowLeft') showImage(-1);
      if (event.key === 'ArrowRight') showImage(1);
      if (event.key === '+' || event.key === '=') setScale(scale + 0.25);
      if (event.key === '-') setScale(scale - 0.25);
      if (event.key === '0') resetTransform();
    });
    canvas.addEventListener('wheel', function(event) {
      event.preventDefault();
      setScale(scale + (event.deltaY < 0 ? 0.25 : -0.25));
    }, { passive: false });
    canvas.addEventListener('dblclick', resetTransform);
    canvas.addEventListener('pointerdown', function(event) {
      if (scale <= 1 || event.button !== 0) return;
      dragging = true;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      dragOriginX = panX;
      dragOriginY = panY;
      canvas.classList.add('is-dragging');
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', function(event) {
      if (!dragging) return;
      panX = dragOriginX + event.clientX - dragStartX;
      panY = dragOriginY + event.clientY - dragStartY;
      applyTransform();
    });
    function stopDragging(event) {
      if (!dragging) return;
      dragging = false;
      canvas.classList.remove('is-dragging');
      if (event && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    }
    canvas.addEventListener('pointerup', stopDragging);
    canvas.addEventListener('pointercancel', stopDragging);
  }

  function initHistoryBackLinks() {
    document.querySelectorAll('[data-history-back]').forEach(function(link) {
      link.addEventListener('click', function(event) {
        if (window.history.length <= 1) return;
        event.preventDefault();
        window.history.back();
      });
    });
  }

  /**
   * 打开插件挂载到 window 上的组件（如 MemberApplyWidget）。
   *
   * 插件脚本以 defer 方式注入，首次点击时可能还没执行完；旧实现直接读
   * window[widgetName]，取不到就静默失败，用户只会觉得按钮点不动。
   * 这里最多等 3 秒，仍未就绪就给出可见提示，让失败有明确反馈。
   */
  function initWidgetOpeners() {
    document.querySelectorAll('[data-widget-open]').forEach(function(button) {
      button.addEventListener('click', function(event) {
        // <a> 形式的弹窗入口（如页头「加入联盟」）：拦掉 href 默认跳转，由弹窗接管；无 JS 时仍走原链接
        if (button.tagName === 'A') event.preventDefault();
        openPluginWidget(button, button.getAttribute('data-widget-open'));
      });
    });
  }

  function openPluginWidget(button, widgetName) {
    if (!widgetName) return;
    var widget = window[widgetName];
    if (widget && typeof widget.open === 'function') {
      widget.open();
      return;
    }
    if (button.dataset.widgetPending === 'true') return;
    button.dataset.widgetPending = 'true';
    button.setAttribute('aria-busy', 'true');

    var waited = 0;
    var timer = setInterval(function() {
      var late = window[widgetName];
      if (late && typeof late.open === 'function') {
        clearInterval(timer);
        button.removeAttribute('aria-busy');
        button.dataset.widgetPending = 'false';
        late.open();
        return;
      }
      waited += 200;
      if (waited < 3000) return;
      clearInterval(timer);
      button.removeAttribute('aria-busy');
      button.dataset.widgetPending = 'false';
      showFloatingNote(t('main.widgetMissing'));
    }, 200);
  }

  function showFloatingNote(text) {
    var note = document.querySelector('[data-floating-note]');
    if (!note) {
      note = document.createElement('div');
      note.className = 'floating-note';
      note.setAttribute('role', 'status');
      note.setAttribute('data-floating-note', '');
      document.body.appendChild(note);
    }
    note.textContent = text;
    note.classList.add('is-visible');
    clearTimeout(note.noteTimer);
    note.noteTimer = setTimeout(function() {
      note.classList.remove('is-visible');
    }, 4000);
  }


  // 成员跑马灯：成员较少时复制组，保证半轨宽度始终覆盖视口，避免出现空白缺口。
  function initHeroMembersMarquee() {
    var track = document.querySelector('.nhwall-track');
    if (!track) return;
    var set = track.querySelector('.nhwall-set');
    if (!set || prefersReduced) return;
    var fit = function() {
      var vw = document.documentElement.clientWidth || window.innerWidth;
      var guard = 0;
      while (track.scrollWidth / 2 < vw && guard < 12) {
        track.appendChild(set.cloneNode(true));
        track.appendChild(set.cloneNode(true));
        guard += 2;
      }
      var seconds = Math.max(18, Math.round(track.scrollWidth / 2 / 60));
      track.style.animationDuration = seconds + 's';
    };
    fit();
    window.addEventListener('resize', function() {
      window.requestAnimationFrame(fit);
    }, { passive: true });
  }

  /* 通用「一键复制」：用 data-* 属性声明，事件委托给 document，CSP 友好（不写内联 onclick）。
     - data-copy-value="文本"：直接复制属性值；
     - data-copy-source="#id"：复制目标元素 textContent（适合保留换行的多行文本）。 */
  function initUtilityActions() {
    function fallbackCopy(text) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    }

    function copyText(text) {
      if (!text) return Promise.resolve(false);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function() { return true; }, function() { return fallbackCopy(text); });
      }
      return Promise.resolve(fallbackCopy(text));
    }

    document.addEventListener('click', function(event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target || !target.closest) return;

      var copyBtn = target.closest('[data-copy-value], [data-copy-source]');
      if (!copyBtn) return;
      event.preventDefault();

      var text = copyBtn.getAttribute('data-copy-value') || '';
      var sourceSel = copyBtn.getAttribute('data-copy-source');
      if (!text && sourceSel) {
        try {
          var sourceEl = document.querySelector(sourceSel);
          if (sourceEl) text = sourceEl.textContent || '';
        } catch (_) {}
      }
      text = text.replace(/^\s+|\s+$/g, '');

      copyText(text).then(function(ok) {
        var label = copyBtn.querySelector('[data-copy-label]') || copyBtn;
        if (!copyBtn.getAttribute('data-copy-original')) {
          copyBtn.setAttribute('data-copy-original', label.textContent || '');
        }
        window.clearTimeout(copyBtn._nucmaCopyTimer);
        if (ok) {
          copyBtn.classList.add('is-copied');
          label.textContent = t('common.copied');
          copyBtn._nucmaCopyTimer = window.setTimeout(function() {
            copyBtn.classList.remove('is-copied');
            label.textContent = copyBtn.getAttribute('data-copy-original') || '';
          }, 1800);
        }
      });
    });
  }

  // HALO-136：老配置迁移提示条可关闭（模板禁止内联 onclick，统一在脚本里绑定）
  function initLegacySettingsBanner() {
    var banner = document.querySelector('.legacy-settings-banner');
    var close = banner && banner.querySelector('.legacy-settings-banner__close');
    if (!close) return;
    close.addEventListener('click', function () { banner.remove(); });
  }

  // ===== 初始化 =====
  function initTheme() {
    if (document.documentElement.dataset.nucmaInitialized === 'true') return;
    document.documentElement.dataset.nucmaInitialized = 'true';

    initDiagnostics();
    initLegacySettingsBanner();
    initThemeToggle();
    initArticleActions();
    initImageAccessibility();
    initHeaderScroll();
    initActiveNav();
    initMegaNav();
    initMobileMenu();
    initLoginMenu();
    // 先按后台固定项顺序排序，再应用显示数量限制。
    initGridLimit();
    initSectionOrdering();
    initPostTypography();
    initPostCredit();
    initProseLazy();
    initProseTables();
    initStickySidebar();
    initContentImages();
    initHighlight();
    initReadingProgress();
    initArticleToc();
    initArticleImageViewer();
    initHistoryBackLinks();
    initWidgetOpeners();
    initSiteSearch();
    initCommentSkin();
    initLinkLogoFallback();
    initImageFallback();
    initCategoryNumeral();
    initBannerAnimation();
    initHeroMembersMarquee();
    initHeaderLinksCarousel();
    initHeroBgCarousel();
    initScrollReveal();
    initCountUp();
    initServiceUsers();
    initUtilityActions();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTheme, { once: true });
  } else {
    initTheme();
  }


})();
