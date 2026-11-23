/**
 * 移动端输入框「跟手放大镜」
 *
 * 手指按住 input / textarea 并滑动时，在手指上方浮出一个放大镜：
 * 按手指坐标定位到所在字符，把该字符对齐到放大镜中心并放大渲染，
 * 一条竖线标出手指精确落点。松手即收。
 *
 * - 只在真实 touch 事件里出现，桌面鼠标不受影响。
 * - 不 preventDefault：不干扰光标移动、输入法与原生选区。
 * - 主题端与插件 widget 端共用 window.__nucmaInputMagnifierReady 标记，
 *   同一页面只绑一次事件委托；widget 输入框同样被这段委托覆盖。
 */

const LENS_W = 264;
const LENS_H = 96;
const ZOOM = 2;

let lens = null;
let canvas = null;
let ctx = null;
let state = null;
let lastPoint = null;
let raf = 0;

/** 只有可输入文本的控件才弹放大镜 */
function isTextControl(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
  if (el.disabled || el.readOnly) return false;
  const type = (el.type || 'text').toLowerCase();
  if (type === 'hidden' || type === 'checkbox' || type === 'radio' ||
      type === 'file' || type === 'range' || type === 'color' ||
      type === 'submit' || type === 'button' || type === 'reset' || type === 'image') {
    return false;
  }
  return true;
}

function fontOf(input, size) {
  const cs = window.getComputedStyle(input);
  return `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
}

function ensureLens() {
  if (lens) return;
  lens = document.createElement('div');
  lens.className = 'nucma-input-lens';
  lens.setAttribute('aria-hidden', 'true');
  canvas = document.createElement('canvas');
  lens.appendChild(canvas);
  (document.body || document.documentElement).appendChild(lens);
  ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(LENS_W * dpr);
  canvas.height = Math.round(LENS_H * dpr);
  canvas.style.width = LENS_W + 'px';
  canvas.style.height = LENS_H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/** 由手指坐标算出：当前文本、字符数组、手指落在第几个字符 */
function locate(input, x, y) {
  const cs = window.getComputedStyle(input);
  const rect = input.getBoundingClientRect();
  const fontPx = parseFloat(cs.fontSize) || 16;
  ctx.font = fontOf(input, fontPx);

  const borderL = parseFloat(cs.borderLeftWidth) || 0;
  const borderT = parseFloat(cs.borderTopWidth) || 0;
  const borderR = parseFloat(cs.borderRightWidth) || 0;
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padT = parseFloat(cs.paddingTop) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;

  let text = input.value || '';

  // textarea 按行：先用 y 找到手指所在行，只对该行做水平定位
  if (input.tagName === 'TEXTAREA') {
    const lhRaw = parseFloat(cs.lineHeight);
    const lineH = isFinite(lhRaw) && lhRaw > 0 ? lhRaw : fontPx * 1.5;
    const localY = y - rect.top - borderT - padT + (input.scrollTop || 0);
    const lines = text.split('\n');
    let line = Math.floor(localY / lineH);
    line = Math.max(0, Math.min(lines.length - 1, line));
    text = lines[line] || '';
  }

  // 文本起点（兼容 text-align: right / center）
  const contentW = (input.clientWidth || rect.width) - borderL - borderR - padL - padR;
  const textW = ctx.measureText(text).width;
  let originX = rect.left + borderL + padL;
  if (cs.textAlign === 'right' || cs.textAlign === 'end') {
    originX += Math.max(0, contentW - textW);
  } else if (cs.textAlign === 'center') {
    originX += Math.max(0, (contentW - textW) / 2);
  }
  const localX = x - originX + (input.scrollLeft || 0);

  // 逐字符累加宽度，取手指落在哪个字符（Array.from 兼容 emoji 代理对）
  const chars = Array.from(text);
  let idx = 0;
  let acc = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = ctx.measureText(chars[i]).width;
    if (acc + w / 2 >= localX) {
      idx = i;
      break;
    }
    acc += w;
    idx = i + 1;
  }

  return {
    input,
    chars,
    index: idx,
    fontPx,
    color: cs.color,
  };
}

function render(x, y) {
  if (!state || !ctx) return;
  const { input, chars, index, fontPx, color } = state;

  ctx.clearRect(0, 0, LENS_W, LENS_H);
  ctx.font = fontOf(input, fontPx * ZOOM);
  ctx.fillStyle = color || '#111';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const cx = LENS_W / 2;
  const beforeW = ctx.measureText(chars.slice(0, index).join('')).width;
  // 让手指所在字符的左边缘贴住中心竖线
  ctx.fillText(chars.join(''), cx - beforeW, LENS_H / 2 + 1);

  const rootCs = window.getComputedStyle(document.documentElement);
  const accent = rootCs.getPropertyValue('--primary').trim() || '#d13e43';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, 12);
  ctx.lineTo(cx, LENS_H - 12);
  ctx.stroke();

  const left = Math.max(8, Math.min(window.innerWidth - LENS_W - 8, x - LENS_W / 2));
  let top = y - LENS_H - 24;
  if (top < 8) top = y + 28;
  lens.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  lens.classList.add('is-visible');
}

function update() {
  if (!state || !lastPoint) return;
  const next = locate(state.input, lastPoint.x, lastPoint.y);
  state = next;
  render(lastPoint.x, lastPoint.y);
}

function onStart(e) {
  const t = e.touches && e.touches[0];
  if (!t) return;
  const el = document.elementFromPoint(t.clientX, t.clientY);
  if (!isTextControl(el)) {
    hide();
    return;
  }
  ensureLens();
  state = { input: el };
  lastPoint = { x: t.clientX, y: t.clientY };
  update();
}

function onMove(e) {
  if (!state) return;
  const t = e.touches && e.touches[0];
  if (!t) return;
  lastPoint = { x: t.clientX, y: t.clientY };
  if (raf) return;
  raf = window.requestAnimationFrame(() => {
    raf = 0;
    update();
  });
}

function hide() {
  state = null;
  lastPoint = null;
  if (raf) {
    window.cancelAnimationFrame(raf);
    raf = 0;
  }
  if (lens) lens.classList.remove('is-visible');
}

export function initInputMagnifier() {
  if (window.__nucmaInputMagnifierReady) return;
  window.__nucmaInputMagnifierReady = true;
  const opts = { passive: true, capture: true };
  document.addEventListener('touchstart', onStart, opts);
  document.addEventListener('touchmove', onMove, opts);
  document.addEventListener('touchend', hide, opts);
  document.addEventListener('touchcancel', hide, opts);
  window.addEventListener('blur', hide);
}
