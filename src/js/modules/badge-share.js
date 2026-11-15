/**
 * 成员工牌分享图：浏览器本地合成，不请求任何外部绘制服务。
 * 构图 —— 左侧吊带工牌（正面），右侧成员档案，右下角 NUCMA 字标；
 * 底色沿用工牌背面的奶白亚克力，逻辑画布 1480×1067（输出 2960×2134）。
 */
import { t } from './i18n.js';

var W = 1480;
var H = 1067;
var S = 2;

var SANS = '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif';
var DISPLAY = '"KuaiKanShiJieTi","Noto Serif SC","Songti SC",serif';

var CARD_W = 470;
var CARD_H = 732;
var CARD_LEFT = 118;
var CARD_TOP = 208;
var CARD_K = CARD_W / 316;                  /* 网页卡扣 SVG 的 viewBox 比例 */
var CARD_CX = CARD_LEFT + CARD_W / 2;
var CARD_HOLE = 20.5 * CARD_K;              /* 卡孔中心（卡面局部坐标） */
var HOLE_Y = CARD_TOP + CARD_HOLE;
/* 织带终点：网页里是卡孔下方 17 + 17.3（夹片中段），换算到卡顶上方 34.3 */
var MOUTH_Y = CARD_TOP - 34.3 * CARD_K;
var BAND_W = 26 * CARD_K;                   /* 网页织带 26/316 卡宽 */

/* 两套卡面配色：红（默认）/ 黑金（后台「黑金工牌成员」名单命中）。
   与网页 err404.css 的 .idcard.is-gold 同一套数值，改一边记得同步另一边。
   ⚠️ 黑金是**炭黑底 + 金箔字**（11-13 定稿）：卡面文字全部走金色系（nameInk / text /
      textSoft / pillInk / ghost），票根也从奶白转深炭；红卡那一组的值就是改造前的
      硬编码原值，红卡出图逐像素不变。 */
var CARD_THEMES = {
  red: {
    body: ['#932026', '#a72b2d', '#b23233', '#aa2c2f', '#992528'],
    glow: 'rgba(255,206,199,.13)',
    glowEnd: 'rgba(255,206,199,0)',
    dark: 'rgba(104,12,16,.16)',
    darkEnd: 'rgba(104,12,16,0)',
    inkShadow: 'rgba(90,6,8,.32)',
    glassA: 'rgba(255,255,255,.11)',
    glassB: 'rgba(255,255,255,.06)',
    /* 字标前的小孔：红卡沿用「白点 + 暗圈」，红底上它读起来就是个孔 */
    punch: false,
    dot: '#fffdfc',
    dotRing: 'rgba(90,10,12,.28)',
    text: 'rgba(255,255,255,.95)',
    textSoft: 'rgba(255,255,255,.78)',
    statusSoft: 'rgba(255,255,255,.8)',
    vip: '#ffecc2',
    avatarRing: 'rgba(255,255,255,.94)',
    avatarRing2: 'rgba(255,255,255,.92)',
    avatarHalo: 'rgba(255,255,255,.16)',
    avatarInk: '#fff',
    avatarBg: 'rgba(132,22,26,.72)',
    nameInk: '#fff',
    pillBg: 'rgba(255,255,255,.12)',
    pillBorder: 'rgba(255,255,255,.38)',
    pillInk: '#fff',
    ghost: 'rgba(255,255,255,.44)',
    innerEdge: 'rgba(255,255,255,.2)',
    stub: '#fffaf6',
    qrPlate: '#fff',
    dash: 'rgba(180,40,44,.55)',
    ring: 'rgba(196,140,132,.32)',
    accent: '#b13236',
    accentSoft: 'rgba(177,50,54,.7)',
    qrRing: 'rgba(177,50,54,.5)',
    org: 'rgba(150,70,64,.55)',
    /* 红卡在浅纸上有红投影就够分开了，不走外金边（保持改造前逐像素不变） */
    rim: null,
    rimGlow: null
  },
  gold: {
    /* 黑金：炭黑卡面 + 金箔字（与 err404.css 的 .idcard.is-gold 同一套数值） */
    body: ['#0f0d0a', '#1a1711', '#2b2317', '#35291a', '#0d0b08'],
    glow: 'rgba(240,206,146,.26)',
    glowEnd: 'rgba(240,206,146,0)',
    dark: 'rgba(0,0,0,.42)',
    darkEnd: 'rgba(0,0,0,0)',
    /* 黑底上「压下去」的暗影看不出层次，改用一道黑晕把金字托起来 */
    inkShadow: 'rgba(0,0,0,.6)',
    /* 玻璃斜光是从红卡（亚克力）来的，黑卡上换成极淡的金色斜光 */
    glassA: 'rgba(240,206,146,.14)',
    glassB: 'rgba(240,206,146,.08)',
    punch: true,
    dot: '#fffdfc',
    dotRing: 'rgba(226,190,124,.34)',
    text: '#eccb8b',
    textSoft: 'rgba(236,203,139,.68)',
    statusSoft: 'rgba(236,203,139,.72)',
    vip: '#f6d894',
    avatarRing: 'rgba(226,190,124,.66)',
    avatarRing2: 'rgba(226,190,124,.5)',
    avatarHalo: 'rgba(226,190,124,.14)',
    avatarInk: '#eccb8b',
    avatarBg: 'rgba(60,48,24,.9)',
    nameInk: '#eccb8b',
    pillBg: 'rgba(236,203,139,.08)',
    pillBorder: 'rgba(236,203,139,.3)',
    pillInk: '#eccb8b',
    ghost: 'rgba(236,203,139,.32)',
    innerEdge: 'rgba(240,214,160,.3)',
    stub: '#14120e',
    qrPlate: '#f6ecd4',
    dash: 'rgba(226,190,124,.5)',
    ring: 'rgba(226,190,124,.3)',
    accent: '#c9a04a',
    accentSoft: 'rgba(201,160,74,.75)',
    qrRing: 'rgba(201,160,74,.5)',
    org: 'rgba(226,190,124,.5)',
    /* 外轮廓金边：受光侧亮、背光侧收敛，三段渐变（数组交给 drawCard 去建渐变） */
    rim: ['rgba(248,232,196,.78)', 'rgba(226,190,124,.46)', 'rgba(226,190,124,.2)'],
    rimGlow: 'rgba(226,190,124,.5)'
  }
};

/* 整张分享图的纸面配色：红卡用暖白纸，黑金卡必须整页转深 ——
   卡片是黑的、旁边却是一张米白纸 + 红竖条，颜色根本不在一套里（用户 11-13：
   「这个页面也要单独对这种样式的工作证进行单独排版，我觉得这个颜色不符合」）。
   深色版不是简单把底反色：卡片和底都是近黑，中间必须垫一层金色光晕才浮得起来，
   所以 gold 多一个 halo，卡片投影也从红晕换成黑晕。 */
var SHEETS = {
  red: {
    bgA: '#fdf9f6', bgB: '#faf4ef', bgC: '#f6ebe5',
    sheen: 'rgba(255,255,255,.62)',
    warm: 'rgba(221,51,51,.10)', warmEnd: 'rgba(221,51,51,0)',
    cool: 'rgba(255,255,255,.6)',
    halo: null,
    eyeDot: '#b13236', eyeText: 'rgba(36,29,28,.44)', eyeRule: 'rgba(36,29,28,.2)',
    kicker: '#b13236',
    name: '#241d1c',
    ruleFrom: 'rgba(36,29,28,.16)', ruleTo: 'rgba(36,29,28,0)',
    label: 'rgba(36,29,28,.44)', value: '#241d1c',
    markA: '#d13e43', markB: '#f09090', markHalo: 'rgba(209,62,67,.1)',
    logoBox: 'rgba(36,29,28,.08)', logoFallback: '#b13236', logoInk: '#fff', title: '#241d1c',
    wm: 'rgba(221,51,51,.16)',
    cardShadow: 'rgba(140,18,18,.3)'
  },
  /* 黑金卡：墨黑鎏金（11-13 22:26 用户选定 B）
     三次迭代的结论：
     ① 整页纯黑 —— 卡片也黑、无光，整块糊死，「太黑，单独发出去不好看」；
     ② 浅暖米 + 金晕 —— 底色本身带黄，叠上 W*0.52 的光晕和右下暖光，三层黄变雾，「像蒙了层黄，很脏」；
     ③ 纯白 —— 干净但没有材质，黑卡像贴在纸上的贴纸，「不贵气」。
     现在：深墨棕渐变（同卡片色系）＋ 卡片位置一圈暖金光托底 ＋ 全金文字 ＋ 细颗粒，
     卡片再补一圈外金边（见 drawCard 的 P.rim），解决「卡和背景融在一起」。
     红卡那一组一个值都没动，出图逐像素不变。 */
  gold: {
    bgA: '#1b1917', bgB: '#131110', bgC: '#0d0c0b',
    sheen: 'rgba(255,240,214,.05)',
    warm: 'rgba(226,190,124,.09)', warmEnd: 'rgba(226,190,124,0)',
    cool: 'rgba(255,255,255,.035)',
    halo: 'rgba(226,190,124,.17)',
    eyeDot: '#d8b26a', eyeText: 'rgba(236,203,139,.58)', eyeRule: 'rgba(226,190,124,.22)',
    kicker: '#d8b26a',
    name: '#f2e0b6',
    ruleFrom: 'rgba(226,190,124,.26)', ruleTo: 'rgba(226,190,124,0)',
    label: 'rgba(226,190,124,.52)', value: '#f4e6c2',
    markA: '#c9a45c', markB: '#f0d99b', markHalo: 'rgba(226,190,124,.14)',
    logoBox: 'rgba(226,190,124,.14)', logoFallback: '#c9a45c', logoInk: '#1a1510', title: '#f2e0b6',
    wm: 'rgba(226,190,124,.14)',
    cardShadow: 'rgba(0,0,0,.72)',
    grain: 16
  }
};

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shade(hex, amt) {
  var h = String(hex || '#cf3538').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  var n = parseInt(h, 16);
  if (isNaN(n) || h.length !== 6) return hex || '#cf3538';
  function f(v) {
    return Math.max(0, Math.min(255, Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt))));
  }
  return 'rgb(' + f((n >> 16) & 255) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
}

function setFont(ctx, size, weight, family, spacing) {
  ctx.font = weight + ' ' + size + 'px ' + family;
  if ('letterSpacing' in ctx) ctx.letterSpacing = (spacing || 0) + 'px';
}

function joinTs(v) {
  var raw = String(v == null ? '' : v).trim();
  if (!raw) return '';
  var m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '.' + m[2] + '.' + m[3];
  var d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' +
      String(d.getDate()).padStart(2, '0');
  }
  return raw;
}

function clampText(ctx, text, maxW) {
  var s = String(text || '');
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

/* 图片必须走 blob 再交给 <img>：跨域头像/Logo 若拿不到 CORS 就静默退回字形，
   绝不把未授权的图片画进画布（否则 toBlob 会因画布被污染而失败）。
   外链头像不可达时最多等 4s，不能把「保存」按钮一直卡在生成中。 */

/* QQ 头像 CDN（q1.qlogo.cn 等）不返回 CORS 头：<img> 能显示，但 fetch 与画布绘制
   都会被浏览器拒绝，导出的工作证上只剩占位字母。头像改走成员插件的同源代理
   （0.0.3+ 的 /plugins/PluginMembers/avatar），代理不可用时仍按原逻辑退回字形。 */
var AVATAR_CDN = /^https?:\/\/(?:q[1-3]?|thirdqq)\.qlogo\.cn\//i;
var AVATAR_PROXY = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/avatar?url=';

function proxyAvatar(url) {
  if (!url || !AVATAR_CDN.test(url)) return url;
  return AVATAR_PROXY + encodeURIComponent(url);
}

function loadImage(url) {
  if (!url) return Promise.resolve(null);
  var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = setTimeout(function() { if (ctrl) ctrl.abort(); }, 4000);
  return fetch(url, { mode: 'cors', credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined })
    .then(function(res) { return res.ok ? res.blob() : null; })
    .then(function(blob) {
      clearTimeout(timer);
      if (!blob) return null;
      return new Promise(function(resolve) {
        var href = URL.createObjectURL(blob);
        var img = new Image();
        img.onload = function() { URL.revokeObjectURL(href); resolve(img); };
        img.onerror = function() { URL.revokeObjectURL(href); resolve(null); };
        img.src = href;
      });
    })
    .catch(function() { clearTimeout(timer); return null; });
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise(function(resolve) { setTimeout(resolve, ms); })
  ]);
}

function drawCover(ctx, img, x, y, w, h) {
  if (!img) return;
  var iw = img.naturalWidth || img.width;
  var ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  var k = Math.max(w / iw, h / ih);
  var dw = iw * k;
  var dh = ih * k;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function drawContain(ctx, img, x, y, w, h) {
  if (!img) return;
  var iw = img.naturalWidth || img.width;
  var ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  var k = Math.min(w / iw, h / ih);
  var dw = iw * k;
  var dh = ih * k;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/* ---------------- 背景：工牌背面的奶白亚克力 ---------------- */
function drawBackdrop(ctx, SK) {
  var bg = ctx.createLinearGradient(0, 0, W * 0.32, H);
  bg.addColorStop(0, SK.bgA);
  bg.addColorStop(0.46, SK.bgB);
  bg.addColorStop(1, SK.bgC);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  /* 金色光晕：只在纸面仍是深色时才需要（深色那版已废弃，halo 现为 null）。
     浅底上这层金会把整幅图染黄，所以这里留分支是为了万一将来又出深色纸面。 */
  if (SK.halo) {
    var hx = CARD_LEFT + CARD_W / 2;
    var hy = CARD_TOP + CARD_H * 0.52;
    var halo = ctx.createRadialGradient(hx, hy, 0, hx, hy, W * 0.58);
    halo.addColorStop(0, SK.halo);
    halo.addColorStop(1, 'rgba(226,190,124,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
  }

  var sheen = ctx.createLinearGradient(0, 0, 0, H * 0.38);
  sheen.addColorStop(0, SK.sheen);
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H * 0.38);

  var warm = ctx.createRadialGradient(W * 0.96, H * 1.04, 0, W * 0.96, H * 1.04, W * 0.62);
  warm.addColorStop(0, SK.warm);
  warm.addColorStop(0.62, SK.warmEnd);
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, W, H);

  var cool = ctx.createRadialGradient(W * 0.06, -H * 0.06, 0, W * 0.06, -H * 0.06, W * 0.5);
  cool.addColorStop(0, SK.cool);
  cool.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, W, H);

  /* 细颗粒：高级印刷品的砂面质感，缩略图看不出，点开放大才有。
     用 140px 的小噪点图平铺 + overlay，比逐像素改 ImageData 快，也更容易压缩。
     ⚠️ 噪点会让 PNG 体积明显变大，grain 值别往上加太多。 */
  if (SK.grain) {
    var gs = document.createElement('canvas');
    gs.width = 140; gs.height = 140;
    var gx = gs.getContext('2d');
    var gd = gx.createImageData(140, 140);
    for (var gi = 0; gi < gd.data.length; gi += 4) {
      var gv = 128 + (Math.random() - 0.5) * SK.grain;
      gd.data[gi] = gd.data[gi + 1] = gd.data[gi + 2] = gv;
      gd.data[gi + 3] = 255;
    }
    gx.putImageData(gd, 0, 0);
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = ctx.createPattern(gs, 'repeat');
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

/* ---------------- 吊带 ----------------
   与网页同一套几何：带宽 26/316，卡孔 → 横杆 17、横杆 → 夹口中段 17.3，
   带端插进金属夹片里面（MOUTH_Y），由卡扣 SVG 盖住断口。
   卡片摆正后带子也是直的；上端直接出画，织带字允许被顶边裁掉一部分。 */
/* 织带皮肤：红 / 金两套（与网页 err404.js 的 STRAP_SKIN 同值）。
   金卡挂香槟金带，字母转主题红 —— 白字压在香槟金上只剩 2:1 出头，等于糊掉。
   带子上还有高光、斜纹、两侧压边三层细节，全是照红带调的红调子，所以整组一起换。 */
var STRAP_SKINS = {
  red: {
    shine: 'rgba(255,214,210,.16)',
    weave: 'rgba(70,8,8,.07)',
    edgeDark: 'rgba(74,10,10,.34)',
    edgeLight: 'rgba(255,255,255,.26)',
    ink: 'rgba(255,255,255,.97)'
  },
  gold: {
    shine: 'rgba(255,252,232,.24)',
    weave: 'rgba(118,86,26,.075)',
    edgeDark: 'rgba(122,94,40,.38)',
    edgeLight: 'rgba(255,252,238,.5)',
    ink: 'rgba(255,252,240,.97)'
  }
};
var STRAP_GOLD = '#9b7420';

function drawStrap(ctx, base, gold) {
  var K = gold ? STRAP_SKINS.gold : STRAP_SKINS.red;
  if (gold) base = STRAP_GOLD;
  var x = CARD_CX;
  var hw = BAND_W / 2;
  var top = -80;
  var bottom = MOUTH_Y;
  var i;

  var grad = ctx.createLinearGradient(x - hw, 0, x + hw, 0);
  grad.addColorStop(0, shade(base, 0.14));
  grad.addColorStop(0.45, base);
  grad.addColorStop(1, shade(base, -0.24));
  ctx.fillStyle = grad;
  ctx.fillRect(x - hw, top, BAND_W, bottom - top);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x - hw, top, BAND_W, bottom - top);
  ctx.clip();
  /* 中心光泽：让带子像织物不是纸片 */
  ctx.strokeStyle = K.shine;
  ctx.lineWidth = BAND_W * 0.9;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bottom);
  ctx.stroke();
  /* 织物斜纹 */
  ctx.strokeStyle = K.weave;
  ctx.lineWidth = 1;
  for (var yy = top; yy < bottom; yy += 9) {
    ctx.beginPath();
    ctx.moveTo(x - hw, yy);
    ctx.lineTo(x + hw, yy + 26);
    ctx.stroke();
  }
  ctx.restore();

  /* 两侧压边 */
  ctx.strokeStyle = K.edgeDark;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(x - hw + 0.9, top);
  ctx.lineTo(x - hw + 0.9, bottom);
  ctx.stroke();
  ctx.strokeStyle = K.edgeLight;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x + hw - 0.6, top);
  ctx.lineTo(x + hw - 0.6, bottom);
  ctx.stroke();

  /* 空心 NUCMA：字号与网页一致（带宽 60% 为字高），底部贴住夹口 */
  ctx.font = '400 100px ' + DISPLAY;
  var cap = ctx.measureText('N').actualBoundingBoxAscent || 72;   /* 100px 时的大写字高 */
  var fs = 100 * (BAND_W * 0.60) / cap;
  setFont(ctx, fs, 400, DISPLAY, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = K.ink;
  ctx.lineWidth = Math.max(1.15, fs * 0.058);

  var word = 'NUCMA';
  var widths = [];
  var sum = 0;
  for (i = 0; i < word.length; i++) {
    widths[i] = ctx.measureText(word[i]).width;
    sum += widths[i];
  }
  var runW = 118 * CARD_K;                     /* 网页静息时整词弧长 118，按卡宽换算 */
  var end = bottom - 16;
  var pos = end - runW;
  var gap = (runW - sum) / (word.length - 1);
  for (i = 0; i < word.length; i++) {
    var m = ctx.measureText(word[i]);
    ctx.save();
    ctx.translate(x, pos + widths[i] / 2);
    ctx.rotate(Math.PI / 2);
    ctx.strokeText(word[i], 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    ctx.restore();
    pos += widths[i] + gap;
  }
}

/* ---------------- 工牌正面 ---------------- */
function drawCard(ctx, data) {
  var P = CARD_THEMES[data.gold ? 'gold' : 'red'];
  var pad = 18;
  var off = document.createElement('canvas');
  off.width = (CARD_W + pad * 2) * S;
  off.height = (CARD_H + pad * 2) * S;
  var c = off.getContext('2d');
  c.scale(S, S);
  c.translate(pad, pad);

  var stubY = CARD_H * 0.623;

  c.save();
  rr(c, 0, 0, CARD_W, CARD_H, 30);
  c.clip();

  var body = c.createLinearGradient(CARD_W * 0.18, 0, CARD_W * 0.84, CARD_H);
  body.addColorStop(0, P.body[0]);
  body.addColorStop(0.24, P.body[1]);
  body.addColorStop(0.51, P.body[2]);
  body.addColorStop(0.77, P.body[3]);
  body.addColorStop(1, P.body[4]);
  c.fillStyle = body;
  c.fillRect(0, 0, CARD_W, CARD_H);

  var glow = c.createRadialGradient(CARD_W * 0.86, -CARD_H * 0.08, 0, CARD_W * 0.86, -CARD_H * 0.08, CARD_W * 0.8);
  glow.addColorStop(0, P.glow);
  glow.addColorStop(0.62, P.glowEnd);
  c.fillStyle = glow;
  c.fillRect(0, 0, CARD_W, CARD_H);

  var dark = c.createRadialGradient(0, CARD_H * 1.04, 0, 0, CARD_H * 1.04, CARD_W * 0.74);
  dark.addColorStop(0, P.dark);
  dark.addColorStop(0.7, P.darkEnd);
  c.fillStyle = dark;
  c.fillRect(0, 0, CARD_W, CARD_H);

  /* 玻璃斜光 */
  c.fillStyle = P.glassA;
  c.beginPath();
  c.moveTo(CARD_W * 0.24, 0);
  c.lineTo(CARD_W * 0.37, 0);
  c.lineTo(CARD_W * 0.1, CARD_H);
  c.lineTo(0, CARD_H);
  c.closePath();
  c.fill();
  c.fillStyle = P.glassB;
  c.beginPath();
  c.moveTo(CARD_W * 0.63, 0);
  c.lineTo(CARD_W * 0.7, 0);
  c.lineTo(CARD_W * 0.57, CARD_H);
  c.lineTo(CARD_W * 0.52, CARD_H);
  c.closePath();
  c.fill();

  /* 顶部字标 */
  var topY = 61;
  if (P.punch) {
    /* 金卡浅底：白点读不出「孔」，按网页 mask 的做法直接挖穿，透出底下的奶白 */
    c.save();
    c.globalCompositeOperation = 'destination-out';
    c.beginPath();
    c.arc(35, topY, 5.6, 0, Math.PI * 2);
    c.fill();
    c.restore();
    c.strokeStyle = P.dotRing;
    c.lineWidth = 1;
    c.beginPath();
    c.arc(35, topY, 5.6, 0, Math.PI * 2);
    c.stroke();
  } else {
    c.fillStyle = P.dot;
    c.beginPath();
    c.arc(35, topY, 5.6, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = P.dotRing;
    c.lineWidth = 1;
    c.stroke();
  }
  setFont(c, 14.3, 800, SANS, 3.2);
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillStyle = P.text;
  c.fillText('MEMBERS PASS', 48, topY + 5);

  var status = data.status || t('members.verified');
  setFont(c, 12, 800, SANS, 1.6);
  var statusW = c.measureText(status).width;
  c.fillStyle = data.verified ? P.vip : P.statusSoft;
  c.beginPath();
  c.arc(CARD_W - 22 - statusW - 10, topY + 0.5, 2.8, 0, Math.PI * 2);
  c.fill();
  c.textAlign = 'right';
  c.fillText(status, CARD_W - 22, topY + 5);

  /* 头像 */
  var acx = CARD_W / 2;
  var acy = 170;
  var ar = 68;
  c.fillStyle = P.avatarRing;
  c.beginPath();
  c.arc(acx, acy, ar, 0, Math.PI * 2);
  c.fill();
  c.save();
  c.beginPath();
  c.arc(acx, acy, ar - 4, 0, Math.PI * 2);
  c.clip();
  if (data.avatar) {
    drawCover(c, data.avatar, acx - ar + 4, acy - ar + 4, (ar - 4) * 2, (ar - 4) * 2);
  } else {
    c.fillStyle = P.avatarBg;
    c.fillRect(acx - ar, acy - ar, ar * 2, ar * 2);
    setFont(c, 62, 400, DISPLAY, 0);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = P.avatarInk;
    c.fillText((data.name || 'N').charAt(0), acx, acy + 2);
  }
  c.restore();
  c.strokeStyle = P.avatarRing2;
  c.lineWidth = 3;
  c.beginPath();
  c.arc(acx, acy, ar - 1.5, 0, Math.PI * 2);
  c.stroke();
  c.strokeStyle = P.avatarHalo;
  c.lineWidth = 6;
  c.beginPath();
  c.arc(acx, acy, ar + 6, 0, Math.PI * 2);
  c.stroke();

  /* 姓名 / 学校 / 分组 */
  var name = data.name || 'NUCMA';
  var nameSize = 40;
  c.textBaseline = 'alphabetic';
  setFont(c, nameSize, 400, DISPLAY, 0);
  while (nameSize > 24 && c.measureText(name).width > CARD_W * 0.84) {
    nameSize -= 2;
    setFont(c, nameSize, 400, DISPLAY, 0);
  }
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.shadowColor = P.inkShadow;
  c.shadowBlur = 10;
  c.shadowOffsetY = 2;
  c.fillStyle = P.nameInk;
  c.fillText(name, acx, 313);
  c.shadowColor = 'transparent';
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;

  var school = data.school || '';
  if (school) {
    setFont(c, 15.5, 700, SANS, 1.4);
    c.fillStyle = P.textSoft;
    c.fillText(clampText(c, school, CARD_W * 0.8), acx, 344);
  }

  var group = data.group || '';
  if (group) {
    setFont(c, 13, 800, SANS, 1.1);
    var gw = Math.min(c.measureText(group).width + 30, CARD_W * 0.76);
    var gh = 34;
    var gy = 365;
    rr(c, acx - gw / 2, gy, gw, gh, 17);
    c.fillStyle = P.pillBg;
    c.fill();
    c.strokeStyle = P.pillBorder;
    c.lineWidth = 1;
    c.stroke();
    c.fillStyle = P.pillInk;
    c.fillText(clampText(c, group, gw - 24), acx, gy + 23);
  }

  /* 中段空心字，被票根切掉一截 */
  c.save();
  c.beginPath();
  c.rect(0, 0, CARD_W, stubY);
  c.clip();
  setFont(c, 65, 400, DISPLAY, 5);
  c.textAlign = 'center';
  c.globalAlpha = 0.42;
  c.strokeStyle = P.ghost;
  c.lineWidth = 1.8;
  c.strokeText('NUCMA', acx, stubY + 4);
  c.restore();

  /* 奶白票根 */
  c.fillStyle = P.stub;
  c.fillRect(0, stubY, CARD_W, CARD_H - stubY);
  c.setLineDash([5, 6]);
  c.strokeStyle = P.dash;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(25, stubY + 1);
  c.lineTo(CARD_W - 25, stubY + 1);
  c.stroke();
  c.setLineDash([]);

  var qs = 172;
  var qx = (CARD_W - qs) / 2;
  var qy = stubY + 33;
  /* 二维码底版跟着卡色走：黑金卡是香槟米底（纯白方块在黑卡上太刺眼）。
     极性仍是浅底深码，扫得动。 */
  c.fillStyle = P.qrPlate;
  rr(c, qx - 6, qy - 6, qs + 12, qs + 12, 12);
  c.fill();
  c.strokeStyle = P.ring;
  c.lineWidth = 1;
  c.stroke();
  if (data.qr && data.link) {
    c.drawImage(data.qr, qx, qy, qs, qs);
  } else {
    c.save();
    c.beginPath();
    c.rect(qx, qy, qs, qs);
    c.clip();
    c.strokeStyle = P.qrRing;
    c.lineWidth = 2.5;
    c.beginPath();
    c.arc(qx + qs / 2, qy + qs / 2, qs * 0.36, 0, Math.PI * 2);
    c.stroke();
    setFont(c, 66, 400, DISPLAY, 0);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = P.accent;
    c.fillText('NU', qx + qs / 2, qy + qs / 2 - 4);
    setFont(c, 10, 800, SANS, 2.4);
    c.fillStyle = P.accentSoft;
    c.fillText('NUCMA', qx + qs / 2, qy + qs / 2 + 40);
    c.restore();
  }

  setFont(c, 12, 800, SANS, 3.4);
  c.textAlign = 'center';
  c.fillStyle = P.org;
  c.fillText(clampText(c, data.siteTitle || 'NUCMA', CARD_W * 0.86), CARD_W / 2, CARD_H - 32);
  c.restore();

  /* 内沿高光：只留一圈极淡的边，别在卡顶堆出白条
     （原来这里还额外画了一条 2px 纯白直线，顶部会变成一道明显亮带） */
  rr(c, 0.8, 0.8, CARD_W - 1.6, CARD_H - 1.6, 29.2);
  c.strokeStyle = P.innerEdge;
  c.lineWidth = 1.2;
  c.stroke();

  /* 外轮廓金边 + 辉光：黑金卡是暖褐炭黑，深色纸面也是同一色系，
     卡片下半部会直接糊进背景（用户 11-13 22:26：「背景和工作证有点融为一体了」）。
     这圈边画在卡片边界上、带 10px 外辉光，暗部再暗也有一条金线把它和背景分开。
     描边必须走**渐变**：均匀一圈看着就是「画了个框」，
     受光侧（左上）亮、背光侧（右下）几乎消失，才像金属包边的反光。
     红卡 P.rim 为 null，不画。 */
  if (P.rim) {
    var rimGrad = c.createLinearGradient(0, 0, CARD_W * 0.9, CARD_H);
    rimGrad.addColorStop(0, P.rim[0]);
    rimGrad.addColorStop(0.42, P.rim[1]);
    rimGrad.addColorStop(1, P.rim[2]);
    c.save();
    rr(c, 0, 0, CARD_W, CARD_H, 30);
    c.shadowColor = P.rimGlow;
    c.shadowBlur = 11;
    c.strokeStyle = rimGrad;
    c.lineWidth = 1.7;
    c.stroke();
    c.restore();
  }

  /* 打孔：清成透明，主画布上透出奶白底 */
  c.globalCompositeOperation = 'destination-out';
  rr(c, CARD_W * 0.5 - 14.85, CARD_HOLE - 6.7, 29.7, 13.4, 6.7);
  c.fill();
  c.globalCompositeOperation = 'source-over';

  return { canvas: off, pad: pad };
}

/* 卡扣直接复用页面里的 #claspWrap：同一份金属 SVG，
   孔沿、横杆、夹口和织带插入的位置与网页逐像素一致。 */
var CLASP_TOP = 85;   /* SVG 视口向上扩出的空间（夹片在卡顶以上） */

function drawClasp(ctx, img, gold) {
  if (!img) return;
  /* 金色工牌**不再**用 ctx.filter 染金（原来的做法）：iOS / Safari 不支持
     CanvasRenderingContext2D.filter，赋值被静默忽略，出图就是银卡扣。
     现在金卡时由 loadSvgImage() 给克隆出来的 SVG 的 <g> 挂上 SVG 自带滤镜
     #claspGold，序列化成图片时滤镜一起走，画进 canvas 已经是金色。
     gold 参数保留只为可读性，实际不参与绘制。 */
  ctx.drawImage(img, CARD_LEFT, CARD_TOP - CLASP_TOP * CARD_K, CARD_W, (492 + CLASP_TOP) * CARD_K);
}

function loadSvgImage(svg, gold) {
  if (!svg) return Promise.resolve(null);
  var clone = svg.cloneNode(true);
  clone.removeAttribute('class');
  clone.removeAttribute('style');
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  /* 网页里 .clasp 有 overflow:visible，夹片画在 viewBox 之上；
     转成图片后把视口向上扩 85，否则金属夹会被裁掉。 */
  clone.setAttribute('viewBox', '0 -' + CLASP_TOP + ' 316 ' + (492 + CLASP_TOP));
  clone.setAttribute('width', '316');
  clone.setAttribute('height', String(492 + CLASP_TOP));
  /* 金 / 银由克隆体自己决定，不依赖页面当前显示的成员是谁 */
  var group = clone.querySelector('g');
  if (group) {
    if (gold) group.setAttribute('filter', 'url(#claspGold)');
    else group.removeAttribute('filter');
  }
  var markup = new XMLSerializer().serializeToString(clone);
  return new Promise(function(resolve) {
    var img = new Image();
    img.onload = function() { resolve(img); };
    img.onerror = function() { resolve(null); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  });
}

/* ---------------- 右下落款：logo + 站名 ---------------- */
function drawFooterBrand(ctx, data, SK) {
  var right = W - 140;
  var box = 72;
  var gap = 18;
  var title = data.siteTitle || 'NUCMA';

  var fontSize = 34;
  setFont(ctx, fontSize, 800, SANS, 0.4);
  while (ctx.measureText(title).width > 520 && title.length > 2) {
    fontSize -= 1;
    setFont(ctx, fontSize, 800, SANS, 0.4);
  }
  var tw = ctx.measureText(title).width;
  var tx = right - tw;
  var bx = tx - gap - box;
  var by = CARD_TOP + CARD_H - box;
  var centerY = by + box / 2;

  /* 标题以 logo 的垂直中线为基准：拿实际墨迹的上下沿算基线，
     纯拉丁「NUCMA」和中英混排「NUCMA 本地开发」都不会一高一低。
     （原来的固定 +12 只对上大写字母，汉字会明显偏上。）
     注意：actualBoundingBox* 是相对「当前对齐点」量的，所以必须先声明
     用 alphabetic 基线再测，否则拿到的是上一步遗留下来的 middle/top。 */
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  var metrics = ctx.measureText(title);
  var asc = metrics.actualBoundingBoxAscent;
  var desc = metrics.actualBoundingBoxDescent;
  var base = (typeof asc === 'number' && typeof desc === 'number')
    ? centerY + (asc - desc) / 2
    : centerY + fontSize * 0.34;

  ctx.save();
  ctx.shadowColor = 'rgba(90,30,24,.12)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  rr(ctx, bx, by, box, box, 18);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = SK.logoBox;
  ctx.lineWidth = 1;
  rr(ctx, bx, by, box, box, 18);
  ctx.stroke();

  if (data.logo) {
    ctx.save();
    rr(ctx, bx + 3, by + 3, box - 6, box - 6, 15);
    ctx.clip();
    drawContain(ctx, data.logo, bx + 9, by + 9, box - 18, box - 18);
    ctx.restore();
  } else {
    ctx.fillStyle = SK.logoFallback;
    ctx.beginPath();
    ctx.arc(bx + box / 2, by + box / 2, box * 0.34, 0, Math.PI * 2);
    ctx.fill();
    setFont(ctx, 32, 400, DISPLAY, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = SK.logoInk;
    ctx.fillText('N', bx + box / 2, by + box / 2 + 1);
  }

  /* 占位分支会把 ctx.font 改成 32px 快看体，这里必须按标题自己的字号重设一次：
     否则「量的是 34px 黑体、画的是 32px 快看体」，基线怎么算都对不上。 */
  setFont(ctx, fontSize, 800, SANS, 0.4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = SK.title;
  ctx.fillText(title, tx, base);
}

function drawProfile(ctx, data, SK) {
  var rx = 700;
  /* 右端对齐落款（drawFooterBrand 的 right = W - 140）：
     标题最后一个字不能越过下方站名的最后一个字 */
  var rw = W - 140 - rx;

  /* 眉标：顶边与卡片齐平，字号放大一档 */
  var eyeY = CARD_TOP + 48;
  ctx.fillStyle = SK.eyeDot;
  ctx.beginPath();
  ctx.arc(rx + 5, eyeY - 6, 4.5, 0, Math.PI * 2);
  ctx.fill();
  setFont(ctx, 18, 800, SANS, 4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = SK.eyeText;
  ctx.fillText('MEMBERS PASS', rx + 24, eyeY);
  var ex = rx + 24 + ctx.measureText('MEMBERS PASS').width + 22;
  ctx.strokeStyle = SK.eyeRule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(ex + 0.5, eyeY - 20);
  ctx.lineTo(ex + 0.5, eyeY + 3);
  ctx.stroke();
  setFont(ctx, 20, 800, SANS, 2.6);
  ctx.fillStyle = SK.kicker;
  ctx.fillText(t('members.badgeShareTitle'), ex + 18, eyeY);

  /* 姓名：单行优先；单行得把字压到 30 出头（比副文本还小）时改折两行。
     折两行能撑到 66 上下，才配当这张图的主角。
     折行后分隔线和三行档案整体下移一行，行距保持不变，不会压线。 */
  var name = data.name || 'NUCMA';
  var NAME_MAX = 96;      /* 短名字的上限，与原设计一致 */
  var ONE_FLOOR = 48;     /* 单行缩到这个字号还放不下，就考虑折行 */
  var TWO_MAX = 72;       /* 折行后的上限，两个字的名字不会被吹大 */
  var TWO_FLOOR = 34;

  function nameW(sz) {
    setFont(ctx, sz, 400, DISPLAY, 1.5);
    return ctx.measureText(name).width;
  }
  /* 断行位置：左右两行宽度最接近，且两边都不超宽 */
  function splitAt(sz) {
    setFont(ctx, sz, 400, DISPLAY, 1.5);
    var best = -1, bestDiff = Infinity, k, a, b;
    for (k = 1; k < name.length; k++) {
      a = ctx.measureText(name.slice(0, k)).width;
      b = ctx.measureText(name.slice(k)).width;
      if (a > rw || b > rw) continue;
      if (Math.abs(a - b) < bestDiff) { bestDiff = Math.abs(a - b); best = k; }
    }
    return best;
  }

  var size = NAME_MAX;
  while (size > ONE_FLOOR && nameW(size) > rw) size -= 1;
  var lines = [name];
  if (nameW(size) > rw) {
    var two = 0, ts;
    for (ts = TWO_MAX; ts >= TWO_FLOOR; ts -= 1) {
      if (splitAt(ts) > 0) { two = ts; break; }
    }
    /* 单行缩到 ONE_FLOOR 还放不下 → 折两行。
       长名字折两行永远比挤成 12px 一行好看，所以这里不再跟单行比大小。 */
    if (two) {
      var cut = splitAt(two);
      lines = [name.slice(0, cut), name.slice(cut)];
      size = two;
    }
  }
  /* 快看体字身比常规字高（墨迹约 1.15 倍），行距按 1.34 才留得出空隙 */
  var lineH = lines.length > 1 ? Math.round(size * 1.34) : 0;

  ctx.fillStyle = SK.name;
  setFont(ctx, size, 400, DISPLAY, 1.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  /* 折行时整块上提 16px，把下移的空间还给下面的分隔线与档案 */
  var nameY = CARD_TOP + (lineH ? 180 : 196);
  ctx.fillText(lines[0], rx, nameY, rw);
  if (lines.length > 1) ctx.fillText(lines[1], rx, nameY + lineH, rw);

  /* 分隔线：原来学校 / 分组的位置直接换成 hr；折行时跟着最后一行下移 */
  var ruleY = nameY + lineH + 66;
  var rule = ctx.createLinearGradient(rx, ruleY, W - 80, ruleY);
  rule.addColorStop(0, SK.ruleFrom);
  rule.addColorStop(1, SK.ruleTo);
  ctx.strokeStyle = rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rx, ruleY + 0.5);
  ctx.lineTo(W - 80, ruleY + 0.5);
  ctx.stroke();

  /* 三行档案：标签在左，值右对齐；行首竖条同成员页标题 */
  var rows = [
    ['QQ', data.qq || '—'],
    [t('members.badgeJoined'), joinTs(data.joined) || '—'],
    [t('members.badgeShareSchool'), data.school || '—']
  ];
  var y0 = ruleY + 76;
  var i;
  for (i = 0; i < rows.length; i++) {
    var by = y0 + i * 88;
    drawStripMark(ctx, rx, by, SK);
    var label = rows[i][0];
    setFont(ctx, 31, 800, SANS, 0.6);
    ctx.textAlign = 'left';
    ctx.fillStyle = SK.label;
    ctx.fillText(label, rx + 24, by);
    var valueX = rx + 24 + ctx.measureText(label).width + 40;
    var avail = W - 80 - valueX;

    var value = String(rows[i][1]);
    var vs = 31;
    setFont(ctx, vs, 800, SANS, 0.4);
    while (vs > 22 && ctx.measureText(value).width > avail) {
      vs -= 1;
      setFont(ctx, vs, 800, SANS, 0.4);
    }
    ctx.fillStyle = SK.value;
    ctx.fillText(clampText(ctx, value, avail), valueX, by);
  }
}

/* 成员页标题左侧的小竖条：4px 圆角、红→浅红渐变、外圈 2px 淡红光晕 */
function drawStripMark(ctx, x, baseline, SK) {
  var w = 5;
  var h = 34;
  var top = baseline - 26;
  rr(ctx, x - 2.5, top - 2.5, w + 5, h + 5, 5);
  ctx.fillStyle = SK.markHalo;
  ctx.fill();
  var g = ctx.createLinearGradient(0, top, 0, top + h);
  g.addColorStop(0, SK.markA);
  g.addColorStop(1, SK.markB);
  rr(ctx, x, top, w, h, 3);
  ctx.fillStyle = g;
  ctx.fill();
}

/* 与页脚 style33 的 .l-wm 同款：快看世界体、字心镂空、只留 1.5px 红描边 */
function drawWordmark(ctx, SK) {
  setFont(ctx, 160, 400, DISPLAY, -2);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.strokeStyle = SK.wm;
  ctx.lineWidth = 1.9;
  ctx.strokeText('NUCMA', W - 56, H - 18);
}

export function renderBadgeShare(data) {
  data = data || {};
  var fontLoad = document.fonts && document.fonts.load
    ? withTimeout(document.fonts.load('400 64px KuaiKanShiJieTi').catch(function() { return null; }), 1500)
    : Promise.resolve();
  var fontsReady = document.fonts && document.fonts.ready
    ? withTimeout(document.fonts.ready.catch(function() { return null; }), 1500)
    : Promise.resolve();
  var tasks = [
    fontLoad,
    fontsReady,
    loadImage(proxyAvatar(data.avatar)),
    loadImage(data.logo),
    loadSvgImage(document.getElementById('claspWrap'), !!data.gold)
  ];
  return Promise.all(tasks.map(function(p) { return p || Promise.resolve(); }))
    .then(function(res) {
      var avatar = res[2] || null;
      var logo = res[3] || null;
      var clasp = res[4] || null;

      var canvas = document.createElement('canvas');
      canvas.width = W * S;
      canvas.height = H * S;
      var ctx = canvas.getContext('2d');
      ctx.scale(S, S);

      /* ⚠️ 变量不能叫 S —— 模块顶层 var S = 2 是导出倍率，var 提升会把它顶掉，
         canvas.width = W * S 直接变 NaN，出图就「生成失败」。 */
      var SK = SHEETS[data.gold ? 'gold' : 'red'];
      drawBackdrop(ctx, SK);
      drawStrap(ctx, data.strapColor || '#cf3538', !!data.gold);

      var card = drawCard(ctx, {
        name: data.name,
        school: data.school,
        group: data.group,
        qq: data.qq,
        link: data.link,
        status: data.status,
        verified: data.verified,
        siteTitle: data.siteTitle,
        avatar: avatar,
        qr: data.qr,
        gold: !!data.gold
      });

      ctx.save();
      ctx.shadowColor = SK.cardShadow;
      ctx.shadowBlur = 62;
      ctx.shadowOffsetY = 30;
      ctx.drawImage(card.canvas, CARD_LEFT - card.pad, CARD_TOP - card.pad,
        CARD_W + card.pad * 2, CARD_H + card.pad * 2);
      ctx.restore();

      drawClasp(ctx, clasp, !!data.gold);
      drawProfile(ctx, data, SK);
      drawFooterBrand(ctx, { logo: logo, siteTitle: data.siteTitle }, SK);
      drawWordmark(ctx, SK);

      return new Promise(function(resolve, reject) {
        canvas.toBlob(function(blob) {
          if (blob) resolve(blob);
          else reject(new Error('badge share encode failed'));
        }, 'image/png');
      });
    });
}
