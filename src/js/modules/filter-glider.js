/**
 * 筛选胶囊共享高亮滑块（Filter active glider）· 原生 JS，不依赖任何库。
 * 把原来「哪个胶囊 .is-active 哪个自己变红」的瞬时跳变，收敛为一颗红色胶囊在标签之间平滑滑动、伸缩过渡。
 * - 滑块挂在横向滚动容器内部，用 offsetLeft / offsetTop 定位，天然跟随横向滚动与 RTL，无需监听 scroll；
 * - 只有脚本完成首次定位后才给容器加 .glider-ready（此刻滑块已对准激活胶囊，切换瞬间零闪白）；
 * - 脚本未跑、出错或无激活项时，胶囊保留原 .is-active 红底兜底，内容始终可读；
 * - 减少动态由 CSS 将滑块 transition 置为 none，直接到位，不做位移动画。
 * 返回 { update(), destroy() }。
 */
export function filterGlider(nav) {
  if (typeof Element === 'undefined' || !(nav instanceof Element)) return null;
  const doc = nav.ownerDocument;
  const win = doc.defaultView || window;

  const glider = doc.createElement('span');
  glider.className = 'member-filter-glider';
  glider.setAttribute('aria-hidden', 'true');

  let destroyed = false;
  let frame = 0;
  let ro = null;
  let mo = null;
  let observedItems = [];

  function activeItem() {
    return nav.querySelector('.member-filter-item.is-active');
  }

  function observeItems() {
    if (!ro) return;
    const items = Array.prototype.slice.call(nav.querySelectorAll('.member-filter-item'));
    observedItems.forEach((el) => {
      if (items.indexOf(el) === -1) {
        try { ro.unobserve(el); } catch (_) {}
      }
    });
    items.forEach((el) => {
      if (observedItems.indexOf(el) === -1) {
        try { ro.observe(el); } catch (_) {}
      }
    });
    observedItems = items;
  }

  function place(animate) {
    if (destroyed) return;
    const active = activeItem();
    if (!active) {
      // 没有激活胶囊：收起共享滑块并交还原生 CSS 红底，避免无高亮或悬空红块
      glider.classList.add('is-empty');
      nav.classList.remove('glider-ready');
      return;
    }
    const w = active.offsetWidth;
    const h = active.offsetHeight;
    if (w <= 0 || h <= 0) return;

    const wasOff = glider.classList.contains('is-empty') || !nav.classList.contains('glider-ready');
    if (!animate || wasOff) glider.classList.add('no-anim');
    glider.style.width = w + 'px';
    glider.style.height = h + 'px';
    glider.style.transform = 'translate3d(' + active.offsetLeft + 'px, ' + active.offsetTop + 'px, 0)';
    glider.classList.remove('is-empty');
    nav.classList.add('glider-ready');
    if (!animate || wasOff) {
      // 强制一次回流确认无过渡状态已生效，首帧即就位，避免从左上角飞入
      void glider.offsetWidth;
      glider.classList.remove('no-anim');
    }
  }

  function scheduleUpdate(animate) {
    if (destroyed) return;
    if (frame) win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      place(animate !== false);
    });
  }

  nav.insertBefore(glider, nav.firstChild);
  nav.classList.add('has-glider');
  place(false);
  observeItems();

  if (typeof win.ResizeObserver === 'function') {
    try {
      ro = new win.ResizeObserver(() => {
        observeItems();
        place(false);
      });
      ro.observe(nav);
      observedItems.forEach((el) => { try { ro.observe(el); } catch (_) {} });
    } catch (_) {
      ro = null;
    }
  }

  if (typeof win.MutationObserver === 'function') {
    try {
      mo = new win.MutationObserver((mutations) => {
        for (let i = 0; i < mutations.length; i++) {
          if (mutations[i].target !== glider) {
            scheduleUpdate(true);
            break;
          }
        }
      });
      mo.observe(nav, {
        attributes: true,
        attributeFilter: ['class', 'style'],
        childList: true,
        subtree: true,
      });
    } catch (_) {
      mo = null;
    }
  }

  if (doc.fonts && doc.fonts.ready) {
    doc.fonts.ready.then(() => place(false)).catch(() => {});
  }

  return {
    update: () => place(false),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      if (ro) { try { ro.disconnect(); } catch (_) {} ro = null; }
      if (mo) { try { mo.disconnect(); } catch (_) {} mo = null; }
      nav.classList.remove('has-glider', 'glider-ready');
      if (glider.parentNode === nav) nav.removeChild(glider);
    },
  };
}
