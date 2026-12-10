/**
 * 主题设置页的配色脚本
 * ---------------------------------------------------------------------------
 * Halo 把每个设置分组当独立表单渲染，FormKit 的 $get() 读不到别组的值。
 * 「后台外观」里设的颜色要影响八组，只能让每组各自读主题配置。
 *
 * 每组 settings.yaml 都注入：
 *     - $el: style  → @import console.css
 *     - $el: script → 本文件
 * 本脚本只做三件事：
 *   ① 设置页挂载时给 <html> 加 nc-console 闸门；离开时移除；
 *   ② 把配置里的强调色/卡片底色写到 :root 变量上；
 *   ③ 保留右下角的夜间/日间按钮。
 * 不再依赖 .nc 布局包裹，也不碰 Halo 的框架布局。
 */
(function () {
  'use strict';

  // 八组设置各注入一次脚本，观察者和按钮只能装一份。
  if (window.__NC_CONSOLE_READY__) return;
  window.__NC_CONSOLE_READY__ = true;

  var CONFIG_URL = '/api/v1alpha1/configmaps/theme-nucma-config';
  var CSS_MARK = 'assets/console/console.css';
  var root = document.documentElement;
  var night = false;
  var btn = null;
  var txt = null;
  var busy = false;
  var styleSeen = false;
  var observer = null;
  var styleEl = null; // 缓存命中的 style 节点，避免每次全量遍历
  var scheduled = false;

  function findImport() {
    // 命中节点仍挂在文档上就复用，设置页滚动/打字时不再全量扫描 style。
    if (styleEl && styleEl.isConnected &&
        (styleEl.textContent || '').indexOf(CSS_MARK) >= 0) return styleEl;
    var styles = document.querySelectorAll('style');
    for (var i = 0; i < styles.length; i++) {
      if ((styles[i].textContent || '').indexOf(CSS_MARK) >= 0) {
        styleEl = styles[i];
        return styleEl;
      }
    }
    styleEl = null;
    return null;
  }

  function apply(config) {
    if (!config) return;
    if (config.console_accent) root.style.setProperty('--nc-accent', config.console_accent);
    if (config.console_card) root.style.setProperty('--nc-cardbg', config.console_card);
    night = config.console_night === true;
    paint();
  }

  function paint() {
    root.classList.toggle('nc-night', night);
    var cb = document.querySelector('input[name="console_night"]');
    if (cb && cb.checked !== night) cb.checked = night;
    if (btn) {
      btn.setAttribute('aria-pressed', night ? 'true' : 'false');
      btn.title = night ? '切回浅色（改完立刻记住，不用点保存）' : '切成深色（改完立刻记住，不用点保存）';
      if (txt) txt.textContent = night ? '日间' : '夜间';
    }
  }

  function patch(next) {
    return fetch(CONFIG_URL, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('read ' + res.status);
        return res.json();
      })
      .then(function (map) {
        var raw = map && map.data && map.data.appearance;
        var cfg;
        if (typeof raw === 'string') cfg = JSON.parse(raw);
        else if (raw && typeof raw === 'object') cfg = raw;
        else cfg = {};
        cfg.console_night = next;
        return fetch(CONFIG_URL, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json-patch+json' },
          body: JSON.stringify([{ op: 'add', path: '/data/appearance', value: JSON.stringify(cfg) }])
        });
      })
      .then(function (res) { if (!res.ok) throw new Error('write ' + res.status); });
  }

  function toggle() {
    if (busy) return;
    var next = !night;
    night = next;
    paint();
    busy = true;
    patch(next)['catch'](function () {
      night = !next;
      paint();
      if (btn) {
        btn.classList.add('nc-console-toggle--err');
        setTimeout(function () { btn.classList.remove('nc-console-toggle--err'); }, 1200);
      }
    }).then(function () { busy = false; });
  }

  function mount() {
    if (document.querySelector('.nc-console-toggle')) return;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nc-console-toggle';
    txt = document.createElement('span');
    txt.textContent = '夜间';
    btn.appendChild(txt);
    btn.addEventListener('click', toggle);
    document.body.appendChild(btn);
  }

  function unmount() {
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    btn = null;
    root.classList.remove('nc-night');
    root.classList.remove('nc-console');
  }

  /* 注入的样式块判断「还在主题设置页」：软路由切走后 Halo 会移除 style 节点。
     样式节点与脚本节点同批渲染，脚本执行时先同步判一次；之后用 MutationObserver
     紧跟节点增删，不再等 800ms 轮询，打开设置页样式立即生效。 */
  function syncConsoleState() {
    var alive = !!findImport();
    if (alive === styleSeen) return;
    styleSeen = alive;
    if (alive) {
      root.classList.add('nc-console');
      if (!btn) mount();
      paint();
    } else {
      unmount();
    }
  }

  function watch() {
    syncConsoleState();
    if (typeof MutationObserver === 'undefined') return;
    if (!observer) {
      /* 只关心 style 节点的增删（进出设置页），用 rAF 合并同一帧内的多次变动。
         不再监听 characterData：表单打字 / 虚拟列表滚动时每个字符都会触发回调，
         旧实现每次都 querySelectorAll('style') 全量扫描 → 滚动掉帧。 */
      observer = new MutationObserver(function () {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(function () {
          scheduled = false;
          syncConsoleState();
        });
      });
      observer.observe(root, { childList: true, subtree: true });
    }
  }

  try {
    watch();
    if (!window.fetch) return;
    fetch(CONFIG_URL, { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (map) {
        if (!map || !map.data) return;
        var raw = map.data.appearance;
        if (!raw) return;
        if (typeof raw === 'string') {
          try { apply(JSON.parse(raw)); } catch (e) { /* 配置损坏就不管 */ }
          return;
        }
        apply(raw);
      })
      ['catch'](function () { /* 静默回落默认色 */ });
  } catch (e) {
    /* 老浏览器或异常环境：保持默认色 */
  }
})();
