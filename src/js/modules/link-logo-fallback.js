/**
 * 友链 logo 加载失败回落。
 *
 * 后台 logo 字段填了地址但目标图挂掉（防盗链/失效）时，img 会渲染成
 * 灰色空块，看起来像「图挂了」。此时把 img 移除并按卡片名称首字补一个
 * 文字占位（模板侧的无图分支只在「字段为空」时渲染，覆盖不了这种场景）。
 */
export function initLinkLogoFallback() {
  function showFallback(img) {
    var box = img.closest('.link-logo');
    if (!box || box.querySelector('.link-logo-text')) return;
    var name = img.alt || '';
    img.remove();
    var span = document.createElement('span');
    span.className = 'link-logo-text';
    span.textContent = name ? name.charAt(0) : '?';
    box.appendChild(span);
  }

  function scan(root) {
    Array.prototype.forEach.call(root.querySelectorAll('.link-logo img'), function (img) {
      if (img.dataset.logoFallbackBound) return;
      img.dataset.logoFallbackBound = '1';
      if (img.complete && img.naturalWidth === 0) {
        showFallback(img);
      } else {
        img.addEventListener('error', function () { showFallback(img); }, { once: true });
      }
    });
  }

  scan(document);
}
