/**
 * 后台主题设置页的配色引导脚本
 * ---------------------------------------------------------------------------
 * Halo 把每个设置分组都当成一张独立表单渲染，FormKit 的 $get() 只能读到**本组**
 * 的字段（跨组实测拿不到值，属性会直接消失）。所以「后台外观里设一次颜色，
 * 八个分组一起换」不能靠 schema 变量传，只能让每组自己去读主题配置。
 *
 * settings.yaml 每个分组的第一段都是：
 *     - $el: script
 *       attrs:
 *         src: /themes/theme-nucma/assets/console/console.js
 * 每打开一个分组页，这段脚本跑一次，干三件事：
 *   ① 给 <html> 挂 nc-console（console.css 里所有动 Halo 外壳的规则的闸门）；
 *   ② 取 configmap 里 appearance 组的 console_* 值，写到 :root 的 CSS 变量上；
 *   ③ 在右下角放一个「夜间 / 日间」按钮，点一下直接改配置并立即生效。
 *
 * 拿不到配置（未登录 / 请求失败 / 字段没填过）就什么都不做，样式回落到
 * console.css 里的默认值——不影响任何功能。
 */
(function () {
  'use strict';

  var CONFIG_URL = '/api/v1alpha1/configmaps/theme-nucma-config';
  var root = document.documentElement;
  var night = false;
  var btn = null;
  var txt = null;
  var busy = false;

  // 这道闸门 = “本主题的设置页正在显示”。console.css 里所有动 Halo 外壳
  // （标签条 / 纸卡片 / 侧栏 / 顶栏）的规则都挂在 .nc-console 下：
  // 脚本跑到了才启用，跑不到就一个字都不改，Halo 保持原样。
  root.classList.add('nc-console');

  function apply(config) {
    if (!config) return;
    if (config.console_accent) root.style.setProperty('--nc-accent', config.console_accent);
    if (config.console_card) root.style.setProperty('--nc-cardbg', config.console_card);
    night = config.console_night === true;
    paint();
  }

  /* ------------------------------------------------------------------
     夜间开关
     配置里的 console_night 是唯一真源；按钮和表单里的复选框都只是它的投影。
     按钮点击 → 先改界面 → 再写配置；写失败就退回原状并闪一下红边。
     ------------------------------------------------------------------ */
  function paint() {
    root.classList.toggle('nc-night', night);
    var cb = document.querySelector('.nc input[name="console_night"]');
    if (cb) cb.checked = night;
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
        if (typeof raw === 'string') {
          cfg = JSON.parse(raw);
        } else if (raw && typeof raw === 'object') {
          cfg = raw;
        } else {
          cfg = {};
        }
        cfg.console_night = next;
        // 用 add 而不是 replace：配置里还没这个键时 replace 会失败，add 对已存在的成员是覆盖
        return fetch(CONFIG_URL, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json-patch+json' },
          body: JSON.stringify([{ op: 'add', path: '/data/appearance', value: JSON.stringify(cfg) }])
        });
      })
      .then(function (res) {
        if (!res.ok) throw new Error('write ' + res.status);
      });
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
    txt.className = 'nc-ct-txt';
    txt.textContent = '夜间';
    btn.appendChild(txt);
    btn.addEventListener('click', toggle);
    document.body.appendChild(btn);
    paint();
  }

  function unmount() {
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    btn = null;
    txt = null;
    root.classList.remove('nc-night');
    root.classList.remove('nc-console');
  }

  /* 这个脚本跟着表单区挂载/卸载，但按钮挂在 <body> 上。
     用轮询兜住两种情况：软路由切到别的后台页面要收掉按钮，切回设置页要重新挂上。
     先见过 .nc 才允许收，避免表单还没渲染完就误判。 */
  function watch() {
    var seen = false;
    setInterval(function () {
      var alive = !!document.querySelector('.nc');
      if (alive) {
        seen = true;
        if (!btn) mount();
      } else if (seen) {
        unmount();
        seen = false;
      }
    }, 800);
  }

  try {
    if (!window.fetch) return;
    watch();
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
