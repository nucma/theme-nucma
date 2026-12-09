/**
 * 全局图片兜底：img 与 CSS background-image 加载失败时回退到主题内置占位图。
 *
 * 背景：本地 / 测试环境的封面路径常带脏前缀（如 /upload/~/.halo2/...），
 * 图片挂掉后 img 变灰色空块、背景图直接空白；模板的无图分支只在「字段为空」时
 * 渲染，覆盖不了「填了地址但图挂了」。这里在前端统一兜底，生产数据正常时不触发。
 *
 * 占位图 URL 由 layout.html 注入的 NUCMA_RUNTIME.placeholder 提供（@{/assets/...}
 * 会自动带主题前缀），取不到时退化为空字符串，不做任何替换。
 *
 * 与既有专用兜底的关系：
 *  - .link-logo img 由 initLinkLogoFallback 换成首字，这里跳过；
 *  - 带 data-no-img-fallback 的元素（头像字形回退等）显式跳过；
 *  - 已经回退过的元素用 data-img-fallback 标记，避免占位图自身再触发 error 死循环。
 */
export function initImageFallback() {
  var placeholder = (window.NUCMA_RUNTIME && window.NUCMA_RUNTIME.placeholder) || '';
  if (!placeholder) return;

  var MARK = 'data-img-fallback';
  var SKIP = 'a[href] img.link-logo-img, .link-logo img, [data-no-img-fallback]';

  function isSkipped(img) {
    return img.hasAttribute(MARK) || img.matches(SKIP) || img.closest(SKIP);
  }

  function fallbackImg(img) {
    if (isSkipped(img)) return;
    img.setAttribute(MARK, '1');
    img.src = placeholder;
    img.removeAttribute('srcset');
  }

  function scanImgs(root) {
    Array.prototype.forEach.call(root.querySelectorAll('img'), function (img) {
      if (isSkipped(img)) return;
      // 已经加载完且成功的不动；complete 但 naturalWidth=0 说明已失败
      if (img.complete) {
        if (img.naturalWidth === 0 && img.getAttribute('src')) fallbackImg(img);
        return;
      }
      img.addEventListener('error', function () { fallbackImg(img); }, { once: true });
    });
  }

  // CSS background-image 没有 error 事件，用一次性的 Image 探测；只处理 http(s) 与相对路径，
  // data URI / 渐变 / 空值跳过。探测失败才替换，避免给正常图片多加请求。
  var BG_SELECTOR = '[style*="background-image"], [style*="background:"]';
  function scanBackgrounds(root) {
    Array.prototype.forEach.call(root.querySelectorAll(BG_SELECTOR), function (el) {
      if (el.hasAttribute(MARK)) return;
      var inline = el.getAttribute('style') || '';
      var m = /background(?:-image)?\s*:\s*([^;]+)/i.exec(inline);
      if (!m) return;
      var value = m[1].trim();
      var u = /url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec(value);
      if (!u) return;
      var url = u[1].trim();
      if (!url || /^(data:|blob:)/i.test(url)) return;
      el.setAttribute(MARK, '1');
      var probe = new Image();
      probe.onload = function () { /* 正常，保持原样 */ };
      probe.onerror = function () {
        el.style.backgroundImage = 'url("' + placeholder + '")';
      };
      probe.src = url;
    });
  }

  scanImgs(document);
  scanBackgrounds(document);
}
