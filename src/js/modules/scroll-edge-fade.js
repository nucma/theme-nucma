/**
 * 边缘渐隐（Scroll edge fade）· 原生 JS，不依赖任何库。
 * 横向滚动容器加 class="sef" 后调用 scrollEdgeFade(scroller, { fadeSize: 36, duration: 200 })。
 * 容器右侧（行内终点）还有可滚内容时该侧渐隐；离开起点后起点侧渐隐；滚到尽头时对应一侧收回到 0px。
 * 支持 LTR 与 RTL（含现代浏览器 RTL 负 scrollLeft 与老 WebKit 正序 scrollLeft）；
 * 减少动态由 CSS 取消过渡时长，JS 只负责按当前滚动位置立即写入带宽，内容始终可见。
 * 返回 { update(), destroy() }。
 *
 * 参考：https://donglang.linter.top/effects/scroll-edge-fade.md
 */
export function scrollEdgeFade(scroller, { fadeSize = 36, duration = 200 } = {}) {
  if (typeof Element === 'undefined' || !(scroller instanceof Element)) return null;
  let destroyed = false;
  const size = Math.max(0, Number(fadeSize) || 36);
  const dur = Math.max(0, Number(duration) || 200);

  scroller.classList.add('sef', 'sef-js');
  scroller.style.setProperty('--sef-fade-size', `${size}px`);
  scroller.style.setProperty('--sef-duration', `${dur}ms`);

  const update = () => {
    if (destroyed) return;
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    if (max <= 1 || size <= 0) {
      scroller.style.setProperty('--sef-left', '0px');
      scroller.style.setProperty('--sef-right', '0px');
      return;
    }
    let rtl = false;
    try { rtl = window.getComputedStyle(scroller).direction === 'rtl'; } catch (_) { rtl = false; }
    const raw = scroller.scrollLeft;
    /* 折算成「距行内起点的距离 pos（0..max）」：LTR 起点在左（scrollLeft 0→max），
       RTL 起点在右（现代内核 scrollLeft 0→-max，老 WebKit 为 max→0） */
    const pos = Math.min(Math.max(rtl ? (raw <= 0 ? -raw : max - raw) : raw, 0), max);
    /* CSS 里 --sef-left 放在 --sef-start-pos（行内起点侧）、--sef-right 放在 --sef-end-pos（行内终点侧），
       RTL 下 CSS 会把起点位置切到右侧，所以这里统一按「起点侧带宽 / 终点侧带宽」写入即可 */
    const startBand = Math.round(size * Math.min(1, pos / size));
    const endBand = Math.round(size * Math.min(1, (max - pos) / size));
    scroller.style.setProperty('--sef-left', `${startBand}px`);
    scroller.style.setProperty('--sef-right', `${endBand}px`);
  };

  let ticking = false;
  const onScroll = () => {
    if (ticking || destroyed) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      ticking = false;
      update();
    });
  };

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(update);
    ro.observe(scroller);
  }
  scroller.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', update, { passive: true });
  /* 字体加载完成后胶囊宽度可能变化（标签由文字撑开），补一次测量 */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (!destroyed) update(); }).catch(() => {});
  }
  update();

  return {
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', update);
      if (ro) ro.disconnect();
      scroller.classList.remove('sef', 'sef-js');
      scroller.style.removeProperty('--sef-fade-size');
      scroller.style.removeProperty('--sef-duration');
      scroller.style.removeProperty('--sef-left');
      scroller.style.removeProperty('--sef-right');
    },
  };
}
