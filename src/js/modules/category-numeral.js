/**
 * 专题页「溢出编号」版式的编号滚动。
 *
 * 模板直接渲染真实编号（01、02…），滚进视口后才从 00 滚上去。
 * 脚本没跑、浏览器不支持 IntersectionObserver、或用户偏好减少动效时，
 * 编号保持模板渲染的真值 —— 不会停在 00 这种「看起来坏了」的状态。
 */
export function initCategoryNumeral() {
  var nodes = document.querySelectorAll('[data-cat-numeral]');
  if (!nodes.length) return;
  if (!('IntersectionObserver' in window)) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  function pad(value) {
    return (value < 10 ? '0' : '') + value;
  }

  function run(element) {
    var target = parseInt(element.getAttribute('data-cat-numeral'), 10) || 0;
    if (target <= 0) return;
    var startedAt = null;
    element.textContent = pad(0);
    function frame(timestamp) {
      if (startedAt === null) startedAt = timestamp;
      var progress = Math.min(1, (timestamp - startedAt) / 620);
      var eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = pad(Math.round(target * eased));
      if (progress < 1) window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);
  }

  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      run(entry.target);
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px 10% 0px', threshold: 0.01 });

  Array.prototype.forEach.call(nodes, function (element) {
    observer.observe(element);
  });
}
