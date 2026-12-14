import { t } from './i18n.js';
import { schoolOf, sharedCircles, normalize as normalizeSchool } from './schools.js';
/**
 * 成员关系星图（3D 星云关系网）。
 *
 * 视觉参照「诗云星图」这类 3D 关系星图：
 * - 节点只有成员头像，不再画「学校 / 分组」这一层，避免学校名抢走注意力；
 * - 每个头像的光晕取该头像的主色调（跨域头像走成员插件的同源头像代理，画布才读得到像素）；
 * - 连线是极细的彩色纤维，带流动光点，形成"星云纤维"的质感；
 * - 整张图绕 Y 轴缓慢自转，可拖动旋转、滚轮缩放；
 * - 头像下方的小字是成员名称，不是学校。
 *
 * 交互约定：
 * - 第一次点头像 = 以该成员为中心重排，亮起他的关系网（其余头像外推压暗）；
 * - 再点同一个头像 = 打开他的工作证（复用成员卡上的详情按钮）；
 * - 点空白处 / 「重置视角」 = 退出聚焦，回到全员星图；
 * - 拖动 = 旋转视角（不是平移）；滚轮 = 缩放；方向键 = 旋转；回车 = 同点击。
 *
 * 关系数据（按优先级，前一层不可用才退到下一层）：
 * 1. 插件的 school-affinity（后台按成员变化预先算好的校际关联 + 学校字典），
 *    把学校关联映射到成员之间。接口只做校际，成员级探测已删除——
 *    多问一次接口只是多一次 404，省不下任何算力。
 * 2. 本地结构关系：同校 → 同组。这一层只保证图不空，界面上会标明来源。
 *
 * 性能约束：
 * - 每帧复用投影结果，不在渲染循环里新建大量对象；
 * - 辉光用离屏精灵，避免每帧 createRadialGradient；
 * - 头像按 URL 缓存，取色只做一次（20×20 采样）；
 * - 不在视口内或标签页隐藏时停止 rAF。
 */

var TAU = Math.PI * 2;
var GOLDEN = 2.399963229728653;

var MAX_NODES = 140;
var AVATAR_LIMIT = 160;
// 规范 §2.5：全局边数上限 220
var MAX_RELATIONS = 220;
// 同一成员最多 12 条线，超出按 优先级 → 强度 截断，落选的进「查看全部关系」灰列
var MAX_EDGES_PER_MEMBER = 12;

// 相机与投影：焦距按视口短边取比例，保证不同尺寸下星图占比一致
var CAM_Z = 4.2;
var FOCAL_RATIO = 2.02;
var MIN_ZOOM = 0.55;
var MAX_ZOOM = 2.4;

// 布局半径（世界单位，1 ≈ 视野短边的一半）
// 全员视图要"满天星"：成员散得很开，把半径撑到接近视野，避免全挤在中间一小团。
// 球半径随成员数自适应放大（见 layoutOverview 里的 spread 计算）。
var OVERVIEW_RADIUS = 1.18;
var ORBIT_RADIUS = 0.50;
var PARK_RADIUS = 1.22;
// 节点基础尺寸：实际渲染时再按成员数缩小（见 fitNodeScale），这里只是参照值
var MEMBER_WORLD_R = 0.092;
var FOCUS_WORLD_R = 0.126;
// 成员数越大，节点越小——几千人也别让头像糊成一片
var NODE_SCALE_MIN = 0.4;

// 自转角速度（弧度/毫秒），约 2.5°/s，比参考视频再慢一点
var AUTO_SPIN = 0.000042;
var FOCUS_SPIN_RATIO = 0.34;

var REVEAL_DURATION = 560;
var REVEAL_STAGGER = 40;

var DEFAULT_ACCENT = '209,62,67';

// 关系数据：后台只在成员变化时算一次并落盘，前端读的就是这一份（不触发模型调用）
var SCHOOL_AFFINITY_ENDPOINT = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/school-affinity';

// 头像代理：QQ 头像 CDN 不返回 CORS 头，画布读不到像素，取主色必须走同源代理
var AVATAR_CDN = /^https?:\/\/(?:q[1-3]|thirdqq)\.qlogo\.cn\//i;
var AVATAR_PROXY = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/avatar?url=';

var FONT_STACK = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

// —— 前端假成员（仅预览用，不改数据库）——
// 真实成员少时（线上目前 6 人），星图太稀疏，走马灯 / 「查看全部关系」看不出效果。
// 这里注入一批合成成员卡片，结构对齐 .member-card 的读取字段，buildGraph 一视同仁。
// 假成员只在本地 dev 预览生效：构建脚本用 esbuild 的 define 把 __DEV__ 内联成常量。
// 整个「数据定义 + 注入分支」都包在 if (__DEV__) 里，生产构建（__DEV__=false）时
// 连同数组字面量一起被 esbuild 折叠删除——只删 if 分支不删数组，12 个假成员的名字
// 仍会留在产物里，既不干净也占体积。
// 不能用 import.meta.env.PROD：这里的 JS 走 esbuild（非 Vite）打包，iife 格式下
// import.meta 会直接报错，且 esbuild 不会像 Vite 那样替换 import.meta.env。
// i18n-ignore-start：以下为测试成员姓名/学校/分组，属临时预览数据，不进词典
var TEST_MEMBERS_ENABLED = __DEV__;
var TEST_MEMBERS = [];
if (__DEV__) {
  TEST_MEMBERS = [
    { name: '重大万能墙', school: '重庆大学', group: '重庆校墙联' },
    { name: '重大虎溪墙', school: '重庆大学', group: '重庆校墙联' },
    { name: '重大A区墙', school: '重庆大学', group: '重庆校墙联' },
    { name: '重大B区墙', school: '重庆大学', group: '重庆校墙联' },
    { name: '重大C区墙', school: '重庆大学', group: '重庆校墙联' },
    { name: '重大D区墙', school: '重庆大学', group: '重庆校墙联' },
    { name: '西大万能墙', school: '西南大学', group: '重庆校墙联' },
    { name: '西政万能墙', school: '西南政法大学', group: '重庆校墙联' },
    { name: '重师万能墙', school: '重庆师范大学', group: '重庆校墙联' },
    { name: '重邮万能墙', school: '重庆邮电大学', group: '重庆校墙联' },
    { name: '川外万能墙', school: '四川外国语大学', group: '重庆校墙联' },
    { name: '西大北碚墙', school: '西南大学', group: '重庆校墙联' }
  ];
}
// i18n-ignore-end
// 头像取色失败时的兜底配色（按成员顺序分配，保证每个人仍有可区分的颜色）
var PALETTE = [
  '110,231,215',
  '127,178,255',
  '255,212,121',
  '255,143,177',
  '183,155,255',
  '163,230,53',
  '255,164,96',
  '120,200,255'
];

var CURVE_SAMPLES = 12;

function clamp(value, min, max) {
  return value < min ? min : (value > max ? max : value);
}

// 俯仰和左右旋转一样可以无限翻：把角度折回 (-π, π]，数学上完全等价，
// 只是避免无限累加后浮点精度变差。翻过头顶时星图会自然倒过来。
function wrapAngle(angle) {
  var a = angle + Math.PI;
  a = a - TAU * Math.floor(a / TAU);
  return a - Math.PI;
}

// 带一点回弹的出场曲线，星点"亮起来"的手感更接近系统动画
function easeOutBack(t) {
  var c1 = 1.70158;
  var c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// 字符串 → 稳定的 0..1 小数：给每个成员派生固定的抖动，
// 同一成员每次刷新都落在同一位置，不会每次进页面都换一张图
function hash01(text) {
  var h = 2166136261;
  for (var i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

export function createMemberNetwork(options) {
  var section = options.section;
  var canvas = options.canvas;
  if (!section || !canvas || !canvas.getContext) {
    return createNoopNetwork();
  }

  var ctx = canvas.getContext('2d');
  var tip = options.tip || null;
  var countEl = options.countEl || null;
  var listEl = options.listEl || null;
  var container = options.container || null;
  var buttons = options.buttons || [];
  var affinityEl = options.affinityEl || null;
  var linkTipEl = options.linkTipEl || null;
  var focusEl = section.querySelector('[data-member-network-focus]');
  var noteEl = section.querySelector('[data-member-network-note]');
  var rotateBtn = section.querySelector('[data-member-network-rotate]');
  var resetBtn = section.querySelector('[data-member-network-reset]');
  var searchBtn = section.querySelector('[data-member-network-search]');
  var searchBox = section.querySelector('[data-member-network-search-box]');
  var searchInput = section.querySelector('[data-member-network-search-input]');
  var searchResults = section.querySelector('[data-member-network-search-results]');
  var searchClose = section.querySelector('[data-member-network-search-close]');

  var affinityConf = options.affinity || {};
  var affinityEnabled = affinityConf.enabled !== false;
  var affinityMinStrength = typeof affinityConf.minStrength === 'number'
    ? affinityConf.minStrength : 0;
  var affinityShowReason = affinityConf.showReason !== false;

  // 显示方式记忆：后台可配默认值，用户手动切换后写进 localStorage
  var storageKey = options.storageKey || 'nucma:members:view';
  var defaultMode = options.defaultMode === 'network' ? 'network' : 'grid';

  var reduceMotion = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  // —— 数据 ——
  var nodes = [];            // 全部是成员，没有学校 / 分组节点
  var edges = [];            // 由 relations 派生，供渲染用
  var relations = [];        // { a, b, strength, category, reason, source }
  /* 规范 §2.4/§2.5：有些关系「成立但不该画线」——置信度不足、或被每成员 12 条上限
     挤了出去。悄悄丢掉等于对访客说「你和他没关系」，而真相是「有一条我们不敢确定」，
     所以它们留在「查看全部关系」里灰着列出来。 */
  var omitted = [];          // 置信度不足等不成线的关系
  var notDrawn = {};         // 成员名 → 灰列条目（omitted + 被上限挤掉的），rebuildEdges 重建
  var dictBySchool = {};     // 后台下发的学校字典（规范化校名 → 条目）
  var aiLoaded = false;
  var aiState = { status: 'idle', reason: '', meta: null, source: 'none' };
  var linkPaths = [];        // 参与悬停命中的连线
  var hoveredLink = null;
  var signature = '';
  var accent = readAccent();
  var avatarCache = new Map();

  // —— 视图 ——
  var view = { yaw: 0.42, pitch: -0.16, zoom: 1 };
  var zoomTarget = 1;
  var spinVX = 0;
  var spinVY = 0;
  var autoSpin = true;
  /* Apple 速度交接：记录最近 ~120ms 的指针位移+时间戳，松手时按真实速度给初速。
     只看最后一帧位移会让快速甩动（末帧很小）几乎甩不动。 */
  var dragSamples = [];
  var DRAG_SAMPLE_WINDOW = 120;

  // —— 聚焦 ——
  var focusNode = null;
  var relatedStrength = new Map();   // 聚焦时：关联节点 → 强度
  var relatedList = [];

  var active = false;
  var inView = true;
  var width = 0;
  var height = 0;

  var revealAt = 0;
  var pointer = { x: -1, y: -1, inside: false, dragging: false, moved: 0, lastX: 0, lastY: 0, id: null };
  var hovered = null;
  var focused = null;
  var frame = null;
  var lastTime = 0;
  var listeners = [];
  var starSeed = 0;

  // —— 沉浸态：进入「关系网」视图后整页切夜色 ——
  // immersive = 是否处于「关系网 + 全屏星图」状态。星图只有夜色这一套皮肤，
  // 所以沉浸期间不提供明暗切换（按钮在 CSS 里收起），退出时无条件还原进入前的明暗。
  var immersive = false;
  var immersivePrevTheme = 'light';
  var themeTransitionTimer = null;
  // 关系卡浮层的 resize 监听解绑器：卡片形态与尺寸随断点变化，重启时要换新
  var relResizeOff = null;

  // —— 关系卡状态 ——
  // relOpen = 展开还是只留窄条；relStack = 聚焦浏览的历史（行点进去还能退回来）；
  // dockShift / dockShiftX = 星图为关系卡让出的纵 / 横向位移（平滑量，画在投影里）。
  // 手机卡片贴底 → 只上移；桌面卡片靠左 → 只右移，两边互不叠加。
  var relOpen = true;
  var relStack = [];
  var relBackJump = false;
  var dockShift = 0;
  var dockShiftTarget = 0;
  var dockShiftX = 0;
  var dockShiftXTarget = 0;
  // 本页搜索：query 为空时全部照常显示，有值时非匹配成员淡出、匹配成员亮起
  var searchQuery = '';
  var searchHits = [];

  function now() {
    return window.performance && window.performance.now ? window.performance.now() : Date.now();
  }

  /* 本页搜索：只按成员名做子串匹配（不跳页、不改筛选器），
     命中者在星图里保持亮度，其余淡出，点结果即 setFocus。 */
  function matchesSearch(node) {
    if (!searchQuery || !node) {
      return false;
    }
    return String(node.name || '').toLowerCase().indexOf(searchQuery) >= 0;
  }

  function searchFade(node) {
    return searchQuery && !matchesSearch(node) ? 0.12 : 1;
  }

  function searchRank(node) {
    var name = String(node.name || '').toLowerCase();
    if (name === searchQuery) {
      return 0;
    }
    if (name.indexOf(searchQuery) === 0) {
      return 1;
    }
    return 2;
  }

  function readAccent() {
    var style = getComputedStyle(document.documentElement);
    var raw = (style.getPropertyValue('--primary-rgb') || '').replace(/\s+/g, '');
    return /^\d+,\d+,\d+$/.test(raw) ? raw : DEFAULT_ACCENT;
  }

  function prefersReducedMotion() {
    return reduceMotion ? reduceMotion.matches : false;
  }

  /* 是不是真有「悬停」这种输入：桌面 true，手机 / 平板触摸 false */
  function hasHover() {
    return !window.matchMedia || window.matchMedia('(hover: hover)').matches;
  }

  function readStoredMode() {
    try {
      var value = window.localStorage.getItem(storageKey);
      if (value === 'network' || value === 'globe') {
        return 'network';
      }
      return value === 'grid' ? 'grid' : '';
    } catch (error) {
      return '';
    }
  }

  function storeMode(mode) {
    try {
      window.localStorage.setItem(storageKey, mode);
    } catch (error) {
      // 隐私模式下写不进去，不影响当前会话
    }
  }

  // ======================= 离屏辉光精灵 =======================

  var glowCache = new Map();

  /**
   * 辉光精灵：一张 128px 的径向渐变贴图，按颜色缓存。
   * 每帧 createRadialGradient 在低端机上很贵，贴图缩放几乎没有成本。
   */
  function glowSprite(rgb) {
    var hit = glowCache.get(rgb);
    if (hit) {
      return hit;
    }
    if (glowCache.size > 220) {
      glowCache.clear();
    }
    var size = 128;
    var off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    var g = off.getContext('2d');
    var grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(' + rgb + ',0.95)');
    grad.addColorStop(0.16, 'rgba(' + rgb + ',0.55)');
    grad.addColorStop(0.42, 'rgba(' + rgb + ',0.16)');
    grad.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2, 0, TAU);
    g.fill();
    glowCache.set(rgb, off);
    return off;
  }

  // ======================= 头像与主色调 =======================

  function avatarSource(url) {
    if (!url) {
      return '';
    }
    return AVATAR_CDN.test(url) ? AVATAR_PROXY + encodeURIComponent(url) : url;
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var l = (max + min) / 2;
    if (max === min) {
      return { h: 0, s: 0, l: l };
    }
    var d = max - min;
    var s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    var h;
    if (max === r) {
      h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    } else if (max === g) {
      h = ((b - r) / d + 2) / 6;
    } else {
      h = ((r - g) / d + 4) / 6;
    }
    return { h: h, s: s, l: l };
  }

  function hslToRgb(h, s, l) {
    if (s === 0) {
      var v = Math.round(l * 255);
      return { r: v, g: v, b: v };
    }
    function hue2rgb(p, q, input) {
      var value = input;
      if (value < 0) value += 1;
      if (value > 1) value -= 1;
      if (value < 1 / 6) return p + (q - p) * 6 * value;
      if (value < 1 / 2) return q;
      if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
      return p;
    }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    return {
      r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
      g: Math.round(hue2rgb(p, q, h) * 255),
      b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
    };
  }

  /**
   * 只取有彩色像素的加权平均：去掉接近纯黑（头发）与接近纯白（背景）的像素，
   * 再按饱和度加权，避免整张图的平均色变成灰。最后把明度/饱和度夹到发光区间，
   * 否则深色头像的光晕在深底上会看不见。
   */
  function sampleAvatarColor(image) {
    try {
      var size = 20;
      var off = document.createElement('canvas');
      off.width = size;
      off.height = size;
      var g = off.getContext('2d', { willReadFrequently: true });
      g.drawImage(image, 0, 0, size, size);
      var data = g.getImageData(0, 0, size, size).data;
      var sumR = 0, sumG = 0, sumB = 0, weight = 0;
      for (var i = 0; i < data.length; i += 4) {
        var alpha = data[i + 3] / 255;
        if (alpha < 0.6) {
          continue;
        }
        var r = data[i], gg = data[i + 1], b = data[i + 2];
        var max = Math.max(r, gg, b);
        var min = Math.min(r, gg, b);
        var lum = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255;
        if (lum > 0.93 || lum < 0.07) {
          continue;
        }
        var sat = max === 0 ? 0 : (max - min) / max;
        var w = 0.2 + sat * sat * 3.4;
        sumR += r * w;
        sumG += gg * w;
        sumB += b * w;
        weight += w;
      }
      if (!weight) {
        return null;
      }
      var hsl = rgbToHsl(sumR / weight, sumG / weight, sumB / weight);
      // 近灰头像给一点色相偏移也没有意义，直接交给兜底配色
      if (hsl.s < 0.09) {
        return null;
      }
      var rgb = hslToRgb(hsl.h, clamp(hsl.s, 0.44, 0.9), clamp(hsl.l, 0.46, 0.6));
      return rgb.r + ',' + rgb.g + ',' + rgb.b;
    } catch (error) {
      // 画布被污染（非代理的跨域头像）时读不到像素，退回兜底配色
      return null;
    }
  }

  function loadAvatar(url) {
    if (!url) {
      return null;
    }
    var cached = avatarCache.get(url);
    if (cached) {
      avatarCache.delete(url);
      avatarCache.set(url, cached);
      return cached;
    }
    var entry = { image: new Image(), ready: false, color: null, triedFallback: false, source: url };
    entry.image.decoding = 'async';
    entry.image.onload = function() {
      entry.ready = entry.image.naturalWidth > 0;
      if (entry.ready) {
        entry.color = sampleAvatarColor(entry.image);
      }
      requestDraw();
      makeSureAnimating();
    };
    entry.image.onerror = function() {
      entry.ready = false;
      // 代理不可用（插件未启用 / 版本较旧）时退回原始地址，至少别把头像丢掉
      if (!entry.triedFallback && entry.source && entry.image.src.indexOf(AVATAR_PROXY) >= 0) {
        entry.triedFallback = true;
        entry.image.src = url;
        return;
      }
      requestDraw();
    };
    entry.image.src = avatarSource(url);
    avatarCache.set(url, entry);
    if (avatarCache.size > AVATAR_LIMIT) {
      avatarCache.delete(avatarCache.keys().next().value);
    }
    return entry;
  }

  function signatureOf(list) {
    var parts = [];
    for (var i = 0; i < list.length; i++) {
      var name = list[i].querySelector('.member-name');
      var img = list[i].querySelector('.member-avatar img');
      parts.push(
        (name ? (name.textContent || '').trim() : '')
        + '#' + (img ? img.getAttribute('src') || '' : '')
        + '#' + (list[i].getAttribute('data-group') || '')
        + '#' + (list[i].getAttribute('data-school') || '')
      );
    }
    return list.length + ':' + parts.join('|');
  }

  // 球面均匀分布（Fibonacci），成员之间三维间距稳定，不会挤在赤道上
  function spherePoint(index, total, radius) {
    var y = 1 - (index + 0.5) * 2 / Math.max(1, total);
    var ring = Math.sqrt(Math.max(0, 1 - y * y));
    var phi = index * GOLDEN;
    return {
      x: Math.cos(phi) * ring * radius,
      y: y * radius,
      z: Math.sin(phi) * ring * radius
    };
  }

  // 当前全员视图的节点基准半径（由 overviewSpread 按成员数算出，聚焦时复用）
  var baseNodeR = MEMBER_WORLD_R;

  function makeNode(name, x, y, z, worldR, fallbackColor) {
    return {
      kind: 'member',
      name: name,
      x: x,
      y: y,
      z: z,
      tx: x,
      ty: y,
      tz: z,
      worldR: worldR,
      targetR: worldR,
      fallbackColor: fallbackColor,
      avatar: null,
      card: null,
      trigger: null,
      group: '',
      school: '',
      initial: '',
      // 屏幕态
      sx: 0,
      sy: 0,
      radius: 0,
      depth: 1,
      depthAlpha: 1,
      alpha: 1,
      targetAlpha: 1,
      depthScale: 1,
      scale: 1,
      hoverEase: 0,
      reveal: 0,
      delay: 0,
      // 标签布局状态：记住上帧槽位与「相对头像」的偏移。
      // 偏移而不是绝对坐标，快速拖动时名字才会跟着头像走，不会慢半拍。
      labelSlot: -1,
      labelX: null,
      labelY: null,
      labelOX: null,
      labelOY: null
    };
  }

  function nodeColor(node) {
    if (node.avatar && node.avatar.color) {
      return node.avatar.color;
    }
    return node.fallbackColor || accent;
  }

  /**
   * 构图：只有成员，没有学校 / 分组这一层。
   * 学校只作为"关系依据"参与连线，不再出现在节点与标签上。
   */
  function buildGraph(cards) {
    var list = cards;
    if (cards.length > MAX_NODES) {
      list = [];
      var step = cards.length / MAX_NODES;
      for (var s = 0; s < MAX_NODES; s++) {
        list.push(cards[Math.floor(s * step)]);
      }
    }

    // 前端假成员注入：真实成员过少时补到星图里，便于预览走马灯与「查看全部关系」。
    // 合成卡片是纯内存 DOM，不进列表、不进库，只喂给 buildGraph。
    if (TEST_MEMBERS_ENABLED) {
      var existing = {};
      for (var ei = 0; ei < list.length; ei++) {
        var en = list[ei].querySelector('.member-name');
        if (en) existing[(en.textContent || '').trim()] = true;
      }
      var synthetic = [];
      for (var ti = 0; ti < TEST_MEMBERS.length; ti++) {
        var fake = TEST_MEMBERS[ti];
        if (existing[fake.name]) continue;
        var holder = document.createElement('div');
        holder.setAttribute('data-school', fake.school);
        holder.setAttribute('data-group', fake.group);
        var nameSpan = document.createElement('span');
        nameSpan.className = 'member-name';
        nameSpan.textContent = fake.name;
        holder.appendChild(nameSpan);
        // 不塞头像 img：buildGraph 读不到 src 时走首字占位，符合「头像缺失」的真实情况
        synthetic.push(holder);
      }
      list = list.concat(synthetic);
    }

    nodes = [];
    edges = [];
    relations = [];
    omitted = [];
    notDrawn = {};
    linkPaths.length = 0;
    hovered = null;
    focused = null;
    hoveredLink = null;
    focusNode = null;
    relatedStrength.clear();
    relatedList = [];
    hideTip();
    hideLinkTip();
    renderFocusLine();
    renderRelationDock(null);

    for (var i = 0; i < list.length; i++) {
      var card = list[i];
      var nameEl = card.querySelector('.member-name');
      var img = card.querySelector('.member-avatar img');
      var avatarUrl = img && img.getAttribute('src') ? img.getAttribute('src') : '';
      var slot = card.closest ? card.closest('.member-card-slot') : null;
      var name = (nameEl ? (nameEl.textContent || '').trim() : '') || t('members.labelMembers');
      var node = makeNode(
        name,
        0,
        0,
        0,
        MEMBER_WORLD_R,
        PALETTE[i % PALETTE.length]
      );
      node.avatar = avatarUrl ? loadAvatar(avatarUrl) : null;
      node.card = card;
      node.group = card.getAttribute('data-group') || '';
      node.school = (card.getAttribute('data-school') || '').trim();
      node.trigger = slot ? slot.querySelector('[data-member-preview]') : null;
      node.initial = name.slice(0, 1);
      node.delay = 60 + i * REVEAL_STAGGER;
      nodes.push(node);
    }

    // 初始位置先落在球面上，聚焦动画从真实位置开始，不会有"从原点炸开"的跳变
    layoutOverview(nodes);
    // 全员节点基准半径随数量变化：聚焦动画从真实尺寸起跳，不会"从大炸小"
    baseNodeR = nodes.length ? (nodes[0].targetR || MEMBER_WORLD_R) : MEMBER_WORLD_R;
    for (var n = 0; n < nodes.length; n++) {
      nodes[n].x = nodes[n].tx;
      nodes[n].y = nodes[n].ty;
      nodes[n].z = nodes[n].tz;
      nodes[n].alpha = nodes[n].targetAlpha;
    }

    buildLocalRelations();
    rebuildEdges();

    zoomTarget = 1;
    revealAt = prefersReducedMotion() ? 0 : now();
    buildFocusList();
    /* N21：网格视图不请求 AI。数据进来时若还在网格视图，挂起等 setMode 进网络再拉，
       避免用户从不打开关系网也让 AI 分析白白跑一趟（后端每次都是真实模型调用）。 */
    if (active) {
      loadAffinity();
    }
  }

  // ======================= 关系数据 =======================

  /**
   * 加一条边。同一对成员只留一条：**优先级高者胜**（结构 > 地缘 > 行为 > 组织），
   * 同层取强度高者 —— 规范 §2.1 的唯一性规则。
   * meta 携带规范里的可选字段：points（共同点标签）、direction（主办校名字）、
   * verified / evidence / confidence；缺省值按规范 §1 的缺省口径。
   */
  function addRelation(a, b, strength, category, reason, source, meta) {
    if (!a || !b || a === b || relations.length >= MAX_RELATIONS) {
      return null;
    }
    var extra = meta || {};
    var prio = priorityOf(category, extra.layer);
    var lo = a.name < b.name ? a : b;
    var hi = a.name < b.name ? b : a;
    for (var i = 0; i < relations.length; i++) {
      var existing = relations[i];
      if (existing.a === lo && existing.b === hi) {
        var better = prio < existing.prio || (prio === existing.prio && strength > existing.strength);
        if (better) {
          /* 一对一如果只是「同区县」，踩到 AI 给的结构关系时会被顶掉。AI 常常不给来源，
             但本地字典那条有备案出处 —— 顶掉的时候别把唯一的核实入口一起丢了。 */
          var keptEvidence = (extra.evidence && extra.evidence.length)
            ? extra.evidence : existing.evidence;
          existing.strength = clamp(strength, 0, 1);
          existing.category = category;
          existing.layer = extra.layer || styleOf(category).layer;
          existing.prio = prio;
          existing.reason = reason || '';
          existing.source = source;
          existing.points = extra.points || [];
          existing.direction = extra.direction || '';
          existing.verified = extra.verified === true;
          existing.evidence = keptEvidence || [];
          existing.confidence = typeof extra.confidence === 'number' ? extra.confidence : 0.6;
        }
        return existing;
      }
    }
    var link = {
      a: lo,
      b: hi,
      strength: clamp(strength, 0, 1),
      category: category,
      layer: extra.layer || styleOf(category).layer,
      prio: prio,
      reason: reason || '',
      source: source,
      points: extra.points || [],
      direction: extra.direction || '',
      verified: extra.verified === true,
      evidence: extra.evidence || [],
      confidence: typeof extra.confidence === 'number' ? extra.confidence : 0.6
    };
    relations.push(link);
    return link;
  }

  /**
   * 记一条「成立但不画线」的关系（规范 §2.4：置信度 < 0.5）。
   * 星图上没有线，但关系卡展开时要在灰列里点名，并说清为什么没画 ——
   * 悄悄丢掉会让访客以为这两人毫无关系，那是假信息。
   */
  function addOmitted(a, b, strength, category, reason, source, meta) {
    if (!a || !b || a === b || omitted.length >= MAX_RELATIONS) {
      return;
    }
    var lo = a.name < b.name ? a : b;
    var hi = a.name < b.name ? b : a;
    for (var i = 0; i < omitted.length; i++) {
      if (omitted[i].a === lo && omitted[i].b === hi) {
        return;
      }
    }
    var extra = meta || {};
    omitted.push({
      a: lo,
      b: hi,
      strength: clamp(strength, 0, 1),
      category: category,
      layer: extra.layer || styleOf(category).layer,
      prio: priorityOf(category, extra.layer),
      reason: reason || '',
      source: source,
      points: extra.points || [],
      confidence: typeof extra.confidence === 'number' ? extra.confidence : 0.6,
      note: extra.note || 'low'
    });
  }

  /** 「疑似…」档案标签：结构关系没核实到，就只在两端成员身上挂这一句（规范 §2.3） */
  function pushSuspect(one, other, text) {
    var tag = t('network.suspectTag', text);
    var both = [one, other];
    for (var i = 0; i < 2; i++) {
      var node = both[i];
      if (node && node.archive && node.archive.indexOf(tag) < 0) {
        node.archive.push(tag);
      }
    }
  }

  /** 规范化后的校名比对：联盟里同一所学校常写成「南开中学 / 南开中学校」两种 */
  function sameSchoolName(one, other) {
    if (!one || !other) {
      return false;
    }
    var key = String(one).replace(/[\s\u3000]/g, '');
    var alt = String(other).replace(/[\s\u3000]/g, '');
    if (key === alt) {
      return true;
    }
    return key + '\u5b66\u6821' === alt || key === alt + '\u5b66\u6821';
  }

  function nodeBySchool(school) {
    for (var i = 0; i < nodes.length; i++) {
      if (sameSchoolName(nodes[i].school, school)) {
        return nodes[i];
      }
    }
    return null;
  }

  /**
   * 把一个引用名解析成节点数组（成员名优先精确匹配，其次校名容错）。
   * AI 关联和后台手动关联共用这一套：手输的「南开中学」也能匹配到校名写
   * 「重庆市南开中学校」的成员。返回数组是因为一所学校可能对应多个成员墙。
   */
  function resolveNodeRef(ref) {
    if (!ref) {
      return null;
    }
    var byName = {};
    for (var n = 0; n < nodes.length; n++) {
      byName[nodes[n].name] = nodes[n];
    }
    if (byName[ref]) {
      return [byName[ref]];
    }
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      if (sameSchoolName(nodes[i].school, ref)) {
        out.push(nodes[i]);
      }
    }
    return out.length ? out : null;
  }

  /**
   * 共同点标签（规范 §3.3）：先区县，再圈层，再主管单位；都没有才退「同市」。
   * 最多 3 个，第 4 个起由调用方折叠成 +N。
   */
  /* 标签带 tone：圈层是「同一批人、同一套玩法」，比同区县铁得多，卡片上要单独亮金；
     其余标签仍是灰底，避免满屏都是重点。 */
  function tagItem(text, tone) {
    return { text: text, tone: tone || '' };
  }

  function pointText(item) {
    if (typeof item === 'string') {
      return item;
    }
    return (item && item.text) || '';
  }

  function tagsFor(a, b, opts) {
    var out = [];
    var da = a && a.dict;
    var db = b && b.dict;
    var district = opts && opts.district;
    if (!district && da && db && da.district && da.district === db.district) {
      district = da.district;
    }
    /* 圈层（七龙珠这类）比「同在一个区」有说服力得多，所以排第一位；
       区县退第二，主管单位第三。 */
    var circles = sharedCircles(da, db);
    for (var i = 0; i < circles.length && out.length < 3; i++) {
      out.push(tagItem(t('network.tagCircle', circles[i]), 'circle'));
    }
    if (district && out.length < 3) {
      out.push(tagItem(t('network.tagDistrict', district), 'district'));
    }
    if (da && db && da.authority && da.authority === db.authority && out.length < 3) {
      out.push(tagItem(t('network.tagAuthority', da.authority), 'authority'));
    }
    if (!out.length && da && db && da.city && da.city === db.city) {
      out.push(tagItem(t('network.tagCity', da.city), 'city'));
    }
    return out.slice(0, 3);
  }

  /**
   * 地缘关系的强度不能只看「同不同区」：两所同在七龙珠的学校，哪怕不在一个区，
   * 实际交集也远比同区里两所不相干的学校深。所以按共同圈层 / 同一主管单位加权，
   * 最高 0.92（留一点给结构层，别把集团校压下去）。
   */
  function geoBoost(one, other, base) {
    var da = one && one.dict;
    var db = other && other.dict;
    var extra = 0;
    if (sharedCircles(da, db).length) {
      extra += 0.2;
    }
    if (da && db && da.authority && da.authority === db.authority) {
      extra += 0.06;
    }
    return clamp(base + extra, 0, 0.92);
  }

  /**
   * 本地关系（规范 §5 的降级层：AI 不可用时至少要有 P1 结构 + P2 地缘，不能空白）。
   * 1. 同校 → geo / same-school
   * 2. 同组 → organization
   * 3. 同区县 → geo / same-district（校名查学校字典，查不到就不参与）
   * 4. 集团校 / 云校班 → structure（有向）；**主办校必须是成员**才成边，
   *    否则只在成员身上挂一张档案标签（规范 §2.6，例：大足一中「承办 巴蜀云校班」）。
   *    字典条目若来自后台 AI 补全（未经人工核实），同样不成线，只挂「疑似」标签。
   */

  /** 这条字典资料算不算「人工核实过」：后台 AI 补的一律不算（规范 §2.3 的红线） */
  function dictVerified(dict) {
    return !!dict && dict.verified !== false && dict.source !== 'ai';
  }

  /** 校名 → 字典条目：后台下发且人工核实过者可纠正本地，其余由 schools.js 兜底 */
  function dictFor(school) {
    var key = normalizeSchool(school);
    var remote = key ? dictBySchool[key] : null;
    var local = schoolOf(school);
    if (remote && (dictVerified(remote) || !local)) {
      return remote;
    }
    return local;
  }

  function buildLocalRelations() {
    var bySchool = {};
    var byGroup = {};
    var byDistrict = {};
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      node.dict = dictFor(node.school);
      node.archive = [];
      if (node.school) {
        (bySchool[node.school] = bySchool[node.school] || []).push(node);
      }
      if (node.group) {
        (byGroup[node.group] = byGroup[node.group] || []).push(node);
      }
      if (node.dict && node.dict.district) {
        (byDistrict[node.dict.district] = byDistrict[node.dict.district] || []).push(node);
      }
    }

    // 结构层：集团校 / 云校班（有向，主持校 → 承办校）
    // tag 必须是 t('…') 字面量调用：i18n 字典只扫 t() 里的键，写成键名字符串就漏词典。
    var STRUCT = {
      'group-school': { weight: 0.9, reason: function(host) { return t('network.groupReason', host); } },
      'cloud-class': { weight: 0.85, reason: function(host) { return t('network.cloudReason', host); } },
      trusteeship: { weight: 0.68, reason: function(host) { return t('network.trusteeReason', host); } }
    };
    for (var s = 0; s < nodes.length; s++) {
      var child = nodes[s];
      var dict = child.dict;
      if (!dict) {
        continue;
      }
      var ops = [];
      if (dict.group) {
        ops.push(dict.group);
      }
      if (dict.operator) {
        ops.push(dict.operator);
      }
      for (var o = 0; o < ops.length; o++) {
        var op = ops[o];
        var rule = STRUCT[op.kind] || STRUCT['group-school'];
        var host = nodeBySchool(op.host);
        if (!host || host === child) {
          // 主办校不是联盟成员：不成边，只留档案标签（{kind, host} 由卡片渲染成高亮关系名）
          child.archive.push({ kind: op.kind, host: op.host });
          continue;
        }
        var reason = rule.reason(op.host);
        if (!dictVerified(dict) || !dictVerified(host.dict)) {
          // 字典里这组结构关系还是后台 AI 补的、没人工核过：不画实线，只挂「疑似」
          pushSuspect(child, host, reason);
          continue;
        }
        addRelation(host, child, rule.weight, op.kind, reason, 'local-dict', {
          layer: 'structure',
          direction: host.name,
          points: tagsFor(host, child),
          verified: true,
          evidence: [{ title: dict.src }],
          confidence: 0.9
        });
      }
    }

    /* AI 补的字典：同集团但主办校不是成员时，兄弟校之间不画实线，只挂「疑似」标签。
       人工集团归属表由 applyManualGroups 单独画实线，两条来源不会互相顶掉。 */
    var byGroupHost = {};
    for (var gi = 0; gi < nodes.length; gi++) {
      var gd = nodes[gi].dict;
      if (!gd || !gd.group || !gd.group.host || dictVerified(gd)) {
        continue;
      }
      var gkey = normalizeSchool(gd.group.host);
      (byGroupHost[gkey] = byGroupHost[gkey] || []).push(nodes[gi]);
    }
    Object.keys(byGroupHost).forEach(function(key) {
      var bucket = byGroupHost[key];
      for (var a = 0; a < bucket.length; a++) {
        for (var b = a + 1; b < bucket.length; b++) {
          pushSuspect(bucket[a], bucket[b], t('network.groupReason', bucket[a].dict.group.host));
        }
      }
    });

    Object.keys(bySchool).forEach(function(school) {
      var bucket = bySchool[school];
      if (bucket.length < 2) {
        return;
      }
      if (bucket.length <= 6) {
        for (var m = 0; m < bucket.length; m++) {
          for (var k = m + 1; k < bucket.length; k++) {
            addRelation(bucket[m], bucket[k], 0.62, 'same-school', '',
              'local', { layer: 'geo', points: [t('network.sameSchool')] });
          }
        }
        return;
      }
      // 人数多时连成环：每人只连左右各一位，线少但仍成网
      for (var r = 0; r < bucket.length; r++) {
        addRelation(bucket[r], bucket[(r + 1) % bucket.length], 0.5, 'same-school',
          '', 'local', { layer: 'geo' });
      }
    });

    // 地缘层：同区县（同城 / 同省按规范只做标签，不画线）
    Object.keys(byDistrict).forEach(function(district) {
      var bucket = byDistrict[district];
      if (bucket.length < 2) {
        return;
      }
      var pair = function(one, other) {
        addRelation(one, other, geoBoost(one, other, 0.52), 'same-district',
          '',
          'local-dict', {
            layer: 'geo',
            points: tagsFor(one, other, { district: district }),
            verified: true,
            evidence: [one.dict && one.dict.src ? { title: one.dict.src } : {}]
          });
      };
      if (bucket.length <= 6) {
        for (var m = 0; m < bucket.length; m++) {
          for (var k = m + 1; k < bucket.length; k++) {
            pair(bucket[m], bucket[k]);
          }
        }
        return;
      }
      for (var r = 0; r < bucket.length; r++) {
        pair(bucket[r], bucket[(r + 1) % bucket.length]);
      }
    });

    Object.keys(byGroup).forEach(function(group) {
      var bucket = byGroup[group];
      if (bucket.length < 2 || bucket.length > 12) {
        return;
      }
      /* 组织型分组（重庆校墙联这类）的同组关系【只认后台手动配置】：
         本地兜底不再自动连成环，否则没配名单时也会冒出一圈「组织关联」。 */
      if (isOrgMember({ name: group, school: '' })) {
        return;
      }
      for (var r = 0; r < bucket.length; r++) {
        addRelation(bucket[r], bucket[(r + 1) % bucket.length], 0.38,
          'organization', '', 'local', { layer: 'organization' });
      }
    });
  }

  /**
   * 把后台算好的校际关联落到成员上（规范 §1 的字段口径）：
   * - 接口只给校际（school-affinity），按两成员所属学校推导，**校名做「学校」二字的容错**
   *   （后台常给「重庆市南开中学校」，成员档案里写「重庆市南开中学」，以前严格比对会整条丢掉）；
   * - 背景层（同市 / 同省 / 同圈层 / 同主管）不画线，规范 §2 末行；
   * - confidence < 0.5 不画线，进关系卡灰列（规范 §2.4）；
   * - structure 层 verified !== true 不画线，改为档案标签「疑似…」（规范 §2.3）。
   */
  /* 组织型成员：像「重庆校墙联」这种本身就是组织的账号，和旗下墙之间不是平级的
     「合作 / 同组」，而是隶属 / 加盟关系 —— 单列一类「组织关联」。识别按名字关键词，
     覆盖「校墙联 / 联盟 / 总会 / 联合会」，两端有一端命中即改写类别。 */
  // i18n-ignore：组织名称识别词是数据匹配口径，不是界面文案
  var ORG_NAME_WORDS = ['校墙联', '联盟', '总会', '联合会'];
  function isOrgMember(node) {
    if (!node) {
      return false;
    }
    var name = node.name || '';
    var school = node.school || '';
    for (var i = 0; i < ORG_NAME_WORDS.length; i++) {
      if (name.indexOf(ORG_NAME_WORDS[i]) >= 0 || school.indexOf(ORG_NAME_WORDS[i]) >= 0) {
        return true;
      }
    }
    return false;
  }

  function applyAiRelations(data) {
    if (!data || !Array.isArray(data.links) || !data.links.length) {
      return 0;
    }
    var byName = {};
    for (var i = 0; i < nodes.length; i++) {
      byName[nodes[i].name] = nodes[i];
    }

    var added = 0;

    /** 把库里给的校名或成员名解析成节点（成员名优先，其次校名容错匹配） */
    function resolve(ref) {
      return resolveNodeRef(ref);
    }

    function hostNameOf(link, left, right) {
      var dir = link.direction;
      if (!dir || typeof dir !== 'string') {
        return '';
      }
      var parts = dir.split('->');
      if (parts.length !== 2) {
        return '';
      }
      var from = parts[0].trim();
      var hostNodes = resolve(from);
      if (!hostNodes || !hostNodes.length) {
        return '';
      }
      // 方向里写的那一端才是主办校，落成成员名，绘制时在另一端画箭头
      return hostNodes[0].name;
    }

    function push(left, right, link, strength) {
      var category = link.category || 'link';
      var layer = link.layer || styleOf(category).layer;
      if (BACKGROUND_ONLY[category] || layer === 'background') {
        // 规范 §2 末行：同市 / 同省 / 同圈层 / 同主管只是背景，只出标签，永远不画线
        return;
      }
      var reason = link.reason || '';
      /* 一端是组织型成员（重庆校墙联之类）：这类关系【只认后台手动配置】。
         AI 从公开网页推断的隶属 / 加盟并不可靠（有的只是往来），全部丢弃，
         由 applyManualRelations 用后台名单补齐。没有手动配置就没有这类关系。 */
      if (isOrgMember(left) || isOrgMember(right)) {
        return;
      }
      /* 模型只看「同区」时容易把七龙珠兄弟校判成中等，这里按共同圈层补回权重，
         本地兜底和 AI 两条路走同一套算法，同一对成员的强度不会前后跳。 */
      if (category === 'same-district') {
        strength = geoBoost(left, right, strength);
      }
      var confidence = typeof link.confidence === 'number' ? link.confidence : 0.6;
      // 组织关联的旧 points（"联合转发 / 联名活动"）已不再表达隶属，整组丢掉：
      // points 留空，胶囊才会回退到类别名「组织关联」，说明行则由 reason 写"旗下成员 / 加盟"。
      // 其余类别照原样取水，取不到再按共同点字典补。
      var pts = category === 'affiliation'
        ? []
        : (Array.isArray(link.points) && link.points.length
          ? link.points.slice(0, 3)
          : tagsFor(left, right));
      if (confidence < 0.5) {
        // 规范 §2.4：不画线，但在关系卡灰列里点名，并说清是「置信度较低」
        addOmitted(left, right, strength, category, reason, 'ai', {
          layer: layer, points: pts, confidence: confidence, note: 'low'
        });
        return;
      }
      if (layer === 'structure' && link.verified !== true) {
        // 未核实的结构关系不画线，只在两端挂「疑似」档案标签
        pushSuspect(left, right, reason || (CATEGORY_LABELS[category] || ''));
        return;
      }
      if (addRelation(left, right, strength, category, reason, 'ai', {
        layer: layer,
        direction: hostNameOf(link, left, right),
        points: pts,
        verified: link.verified === true,
        evidence: Array.isArray(link.evidence) ? link.evidence : [],
        confidence: confidence
      })) {
        added++;
      }
    }

    /* 后台「最多连线数」是 AI 结果的上限：正常由后端裁好再落盘，但改了上限或沿用旧缓存时
       缓存里可能还多于新上限，这里按强度降序兜底裁一次，保证改完立刻生效。
       手动关联走 applyManualRelations，不占这个额度、不会被这里裁掉。 */
    var incoming = data.links.slice();
    var linkCap = aiState.meta && typeof aiState.meta.maxLinks === 'number' ? aiState.meta.maxLinks : 0;
    if (linkCap > 0 && incoming.length > linkCap) {
      incoming.sort(function(a, b) {
        return (typeof b.strength === 'number' ? b.strength : 0) -
          (typeof a.strength === 'number' ? a.strength : 0);
      });
      incoming = incoming.slice(0, linkCap);
    }

    incoming.forEach(function(link) {
      var left = resolve(link.a);
      var right = resolve(link.b);
      if (!left || !right) {
        return;
      }
      var strength = typeof link.strength === 'number' ? link.strength : 0.3;
      if (strength < affinityMinStrength) {
        return;
      }
      for (var m = 0; m < left.length; m++) {
        for (var k = 0; k < right.length; k++) {
          if (left[m] !== right[k]) {
            push(left[m], right[k], link, strength);
          }
        }
      }
    });
    return added;
  }

  /**
   * 落库后台「成员 → 关联配置」里手动填的关系。
   *
   * 口径（用户 2026-11-17 定）：
   * - 涉及组织型成员（重庆校墙联之类）的关系【只认这里】：AI 判的那些全部不画，
   *   applyAiRelations 已经把它们拦掉了；这里把名单里的补回来，胶囊「组织关联」、
   *   说明「旗下成员 / 加盟」，强度按后台选的档位。
   * - 其他成员之间：AI 结果照常保留（applyAiRelations 落的），这里再并上手动配的，
   *   同一对成员由 addRelation 按「强度高者胜」取舍，不会重复。
   *
   * 两端都支持成员名或校名，走 resolveNodeRef 做容错匹配；匹配不到就跳过
   * （后台手输的校名可能还没入库成成员，等入库后自然就生效了）。
   */
  function applyManualRelations(manualLinks) {
    if (!Array.isArray(manualLinks) || !manualLinks.length) {
      return 0;
    }
    var added = 0;
    manualLinks.forEach(function(link) {
      if (!link) {
        return;
      }
      var left = resolveNodeRef(link.a);
      var right = resolveNodeRef(link.b);
      if (!left || !right) {
        return;
      }
      var strength = typeof link.strength === 'number' ? clamp(link.strength, 0, 1) : 0.6;
      /* 后台手填的关系说明（如「开展学校合作」）：优先显示在关系卡的说明行。
         留空时按类别回退到默认文案，保持旧配置不变。 */
      var note = typeof link.note === 'string' ? link.note.trim() : '';
      var orgRelated = false;
      for (var li = 0; li < left.length; li++) {
        orgRelated = orgRelated || isOrgMember(left[li]);
      }
      for (var ri = 0; ri < right.length; ri++) {
        orgRelated = orgRelated || isOrgMember(right[ri]);
      }
      for (var m = 0; m < left.length; m++) {
        for (var k = 0; k < right.length; k++) {
          if (left[m] === right[k]) {
            continue;
          }
          if (orgRelated) {
            // 校墙联相关：组织关联。手填说明优先，没填才用默认的隶属口径
            if (addRelation(left[m], right[k], strength, 'affiliation',
              note || t('network.orgAffiliationReason'), 'manual', {
                layer: 'organization', points: [], verified: true, confidence: 1
              })) {
              added++;
            }
          } else {
            // 其他成员：AI 之外并上手动配的这一条；类别用 manual 让胶囊写「手动关联」
            if (addRelation(left[m], right[k], strength, 'manual', note, 'manual', {
              layer: 'activity', confidence: 1
            })) {
              added++;
            }
          }
        }
      }
    });
    return added;
  }

  /**
   * 后台人工维护的集团归属：这是集团关系的【可信来源】，画实线。
   *
   * 口径（用户 2026-11-18 定，双轨）：
   * - 表里填了「学校 → 主办校」，主办校本身是成员时画 主办校 → 成员校 的有向结构边；
   * - 主办校不是成员时，同属一个主办校的成员校之间画兄弟校结构边（方向仍然写主办校）；
   * - AI 字典推断的集团关系仍走疑似标签，不在这里画实线。
   */
  function applyManualGroups(groups) {
    if (!Array.isArray(groups) || !groups.length) {
      return 0;
    }
    var byHost = {};
    groups.forEach(function(group) {
      if (!group || !group.school || !group.host) {
        return;
      }
      var host = String(group.host).trim();
      if (!host) {
        return;
      }
      (byHost[host] = byHost[host] || []).push(String(group.school).trim());
    });

    var added = 0;
    Object.keys(byHost).forEach(function(host) {
      var memberNodes = [];
      byHost[host].forEach(function(ref) {
        (resolveNodeRef(ref) || []).forEach(function(node) {
          if (memberNodes.indexOf(node) < 0) {
            memberNodes.push(node);
          }
        });
      });
      if (memberNodes.length < 2) {
        return;
      }
      var reason = t('network.groupReason', host);
      var meta = {
        layer: 'structure',
        points: [host],
        verified: true,
        confidence: 0.9
      };
      // 主办校本身在联盟里：保持有向边（主持校 → 承办校）
      var hostNodes = resolveNodeRef(host) || [];
      if (hostNodes.length) {
        hostNodes.forEach(function(h) {
          memberNodes.forEach(function(child) {
            if (h !== child && addRelation(h, child, 0.9, 'group-school', reason, 'manual-group',
              Object.assign({}, meta, { direction: h.name }))) {
              added++;
            }
          });
        });
        return;
      }
      // 主办校不在联盟里：同集团兄弟校之间连线
      for (var i = 0; i < memberNodes.length; i++) {
        for (var j = i + 1; j < memberNodes.length; j++) {
          if (addRelation(memberNodes[i], memberNodes[j], 0.8, 'group-school', reason,
            'manual-group', Object.assign({}, meta, { direction: host }))) {
            added++;
          }
        }
      }
    });
    return added;
  }

  /**
   * 收下后台随关联一起下发的学校字典（规范 §四 schools[]）。
   * 只补「本地 schools.js 里查无此校」的空位，不覆盖人工核实过的条目；
   * 字典只是让卡片能写出区县 / 圈层，画不画线仍由关联数据本身说了算。
   */
  function applySchoolDict(list) {
    if (!Array.isArray(list) || !list.length) {
      return;
    }
    for (var i = 0; i < list.length; i++) {
      var entry = list[i];
      if (!entry || !entry.name) {
        continue;
      }
      var keys = [entry.name].concat(entry.alias || []);
      for (var k = 0; k < keys.length; k++) {
        var key = normalizeSchool(keys[k]);
        if (key && !dictBySchool[key]) {
          dictBySchool[key] = entry;
        }
      }
    }
    for (var n = 0; n < nodes.length; n++) {
      if (!nodes[n].dict) {
        nodes[n].dict = dictFor(nodes[n].school);
      }
    }
  }

  /**
   * 拉取关系数据：后台只在成员变化时算一次并落盘，这里读的就是那一份结果。
   * 接口不可用就只剩本地同校同组，界面上会写明"AI 不可用"。
   */
  function loadAffinity() {
    if (aiLoaded) {
      rebuildEdges();
      return;
    }
    aiLoaded = true;
    aiState.status = affinityEnabled ? 'loading' : 'disabled';

    /* 即便主题侧关掉了 AI，也要拉一次接口：后台「关联配置」的手动名单独立于 AI 开关，
       接口在 enabled=false 时仍会带上 manualLinks，关掉 AI 不该让用户配的关系消失。 */
    fetchJson(SCHOOL_AFFINITY_ENDPOINT)
      .then(function(data) {
        aiState.status = data ? (data.enabled === false ? 'disabled' : 'ready') : (affinityEnabled ? 'failed' : 'disabled');
        aiState.reason = data && data.reason ? data.reason : '';
        aiState.meta = data && data.meta ? data.meta : null;
        // 字典要先进节点、再算关系：卡片上的「同区县 / 同圈层」标签读的就是这份资料
        applySchoolDict(data && data.schools);
        // AI 判的关联：AI 关闭时不下发 links；校墙联相关的边在 applyAiRelations 里已被拦掉
        applyAiRelations(affinityEnabled ? data : null);
        // 后台手动关联：独立于 AI 开关，始终生效
        applyManualRelations(data && data.manualLinks);
        // 后台人工集团归属：可信结构边，独立于 AI 开关
        applyManualGroups(data && data.manualGroups);
        rebuildEdges();
        renderRelationDock(focusNode);
        renderFocusLine();
        requestDraw();
        makeSureAnimating();
      })
      .catch(function() {
        aiState.status = 'failed';
        aiState.reason = 'ai-unavailable';
        rebuildEdges();
        renderRelationDock(focusNode);
        renderFocusLine();
      });
  }

  function fetchJson(url) {
    /* N15：15s 强制中止。AI 分析最坏情况后端挂 30s，前端不能陪它等——
       超时返回 null 走「AI 不可用」降级，且失败不缓存、下次进入可重试。 */
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller
      ? window.setTimeout(function() { controller.abort(); }, 15000)
      : null;
    return fetch(url, {
      headers: { 'Accept': 'application/json' },
      signal: controller ? controller.signal : undefined
    })
      .then(function(resp) {
        return resp.ok ? resp.json() : null;
      })
      .catch(function() {
        return null;
      })
      .finally(function() {
        if (timer) window.clearTimeout(timer);
      });
  }

  function rebuildEdges() {
    edges = [];
    linkPaths.length = 0;
    hoveredLink = null;
    notDrawn = {};
    var drawn = withinMemberCap();
    for (var i = 0; i < relations.length; i++) {
      var relation = relations[i];
      if (!drawn[i]) {
        // 规范 §2.5：被那位成员的 12 条上限挤出去的，转进关系卡灰列
        fileNotDrawn(relation, 'cap');
        continue;
      }
      var edge = makeEdge(relation.a, relation.b, relation.strength, relation);
      edges.push(edge);
      linkPaths.push(edge);
    }
    for (var o = 0; o < omitted.length; o++) {
      fileNotDrawn(omitted[o], omitted[o].note);
    }
    renderNote();
  }

  /* 灰列按人归堆：一条边没画，两位成员各自的关系卡里都要能看到它和没画的原因 */
  function fileNotDrawn(relation, note) {
    var ends = [relation.a, relation.b];
    for (var i = 0; i < 2; i++) {
      if (!ends[i]) {
        continue;
      }
      var bucket = notDrawn[ends[i].name] = notDrawn[ends[i].name] || [];
      bucket.push({ relation: relation, note: note });
    }
  }

  /**
   * 规范 §2.5：每位成员最多 12 条线，超出按 优先级 → 强度 截断。
   * 一条边只要有一端把它挤出了 12 强就不画，否则那一端的连线数还是超限。
   */
  function withinMemberCap() {
    var byNode = {};
    var kept = [];
    var drawn = [];
    for (var i = 0; i < relations.length; i++) {
      (byNode[relations[i].a.name] = byNode[relations[i].a.name] || []).push(i);
      (byNode[relations[i].b.name] = byNode[relations[i].b.name] || []).push(i);
    }
    Object.keys(byNode).forEach(function(name) {
      var idx = byNode[name];
      idx.sort(function(x, y) {
        var one = relations[x];
        var other = relations[y];
        if (one.prio !== other.prio) {
          return one.prio - other.prio;
        }
        return other.strength - one.strength;
      });
      for (var k = 0; k < idx.length && k < MAX_EDGES_PER_MEMBER; k++) {
        kept[idx[k]] = (kept[idx[k]] || 0) + 1;
      }
    });
    for (var n = 0; n < relations.length; n++) {
      drawn[n] = kept[n] === 2;
    }
    return drawn;
  }

  /* 一条线都没有的时候别让访客对着空星图猜原因：把后台给的状态翻成人话。
     旧版这里什么都不说，于是「后台开关没开」「模型没配好」「正在分析」看起来
     全都是「星图坏了」——排查一次要翻三层日志。
     注意 key 必须写在 t(...) 里：i18n 字典是扫 t('key') 字面量生成的，
     换成对象表（NOTE_KEYS[...]）这几个 key 就进不了字典，前端会原样吐 key。 */
  function renderNote() {
    if (!noteEl) {
      return;
    }
    if (relations.length) {
      noteEl.hidden = true;
      noteEl.textContent = '';
      return;
    }
    var text = '';
    if (aiState.reason === 'disabled-by-admin') {
      text = t('network.noteDisabled');
    } else if (aiState.reason === 'ai-unavailable') {
      text = t('network.noteAiDown');
    } else if (aiState.reason === 'pending') {
      text = t('network.notePending');
    } else if (aiState.reason === 'not-enough-schools') {
      text = t('network.noteNotEnough');
    }
    noteEl.textContent = text;
    noteEl.hidden = !text;
  }

  /** 与指定成员有关的关系，按强度排序 */
  function relationsOf(node) {
    var out = [];
    for (var i = 0; i < relations.length; i++) {
      var relation = relations[i];
      if (relation.a === node || relation.b === node) {
        out.push(relation);
      }
    }
    out.sort(function(x, y) {
      return y.strength - x.strength;
    });
    return out;
  }

  /**
   * 一条纤维：三点贝塞尔，控制点在两端中点法向偏移，弧线走向随位置变化。
   * 控制点只依赖世界坐标，构图时算一次即可。
   */
  function makeEdge(a, b, weight, link) {
    var seed = hash01(a.name + '>' + b.name);
    var style = styleOf(link && link.category, link && link.layer);
    // 股数：结构层按规范写死（集团校 5 / 云校班 5 / 托管 4），其余层随强度 3~5
    var strands = style.layer === 'structure'
      ? style.strands
      : (weight >= 0.6 ? 5 : (weight >= 0.4 ? 4 : 3));
    // 虚线只画一股：多股 dash 必然互相错位，叠出来是满屏散落的短点（截图里那种
    // 扎眼红点就是这么来的），单股才是一条干净整齐的虚线。弱关系本就该退到背景。
    if (style.dash) {
      strands = 1;
    }
    return {
      a: a,
      b: b,
      weight: weight,
      link: link,
      style: style,
      // 弯曲量按当前长度比例算，控制点在绘制时求值：聚焦重排后弧线不会脱节
      bendRatio: (0.12 + seed * 0.1) * (seed > 0.5 ? 1 : -1),
      strands: strands,
      particles: style.particle && seed > 0.25
        ? [{ t: seed, speed: 0.00012 + seed * 0.00018 }]
        : [],
      ctrl: { x: 0, y: 0, z: 0 },
      points: []
    };
  }

  /** 控制点跟着两端实时重算：中点 + 垂直于连线的偏移 */
  function updateEdgeCtrl(edge) {
    var a = edge.a;
    var b = edge.b;
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var dz = b.z - a.z;
    var length = Math.hypot(dx, dy, dz) || 1;
    var helper = Math.abs(dy / length) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    var nx = helper.y * dz - helper.z * dy;
    var ny = helper.z * dx - helper.x * dz;
    var nz = helper.x * dy - helper.y * dx;
    var nlen = Math.hypot(nx, ny, nz) || 1;
    var bend = length * edge.bendRatio;
    edge.ctrl.x = (a.x + b.x) / 2 + (nx / nlen) * bend;
    edge.ctrl.y = (a.y + b.y) / 2 + (ny / nlen) * bend;
    edge.ctrl.z = (a.z + b.z) / 2 + (nz / nlen) * bend;
  }

  // ======================= 关系分析面板 =======================

  var CATEGORY_LABELS = {
    'group-school': t('network.groupSchool'),
    'cloud-class': t('network.cloudClass'),
    'trusteeship': t('network.trusteeship'),
    'same-school': t('network.sameSchool'),
    'same-district': t('network.sameDistrict'),
    cooperation: t('network.partner'),
    organization: t('network.smallOrg'),
    affiliation: t('network.orgAffiliation'),
    // 旧接口的四个 category，后台还没改成规范键时仍要能显示
    region: t('network.region'),
    school: t('network.sameSchool'),
    group: t('network.sameGroup'),
    link: t('network.linkFallback'),
    // 后台「关联配置」页手填的普通成员关系：胶囊单独写「手动关联」，
    // 跟 AI 判的通用「关联」区分开，让人一眼看出哪些是人工确认过的。
    manual: t('network.manual')
  };

  /* 结构关系的三张嘴：`kind` 是卡片上高亮的关系名，`line` 是它下一行
     「挂牌到哪一所」的说法（集团校挂牌 / 云校班 / 托管帮扶 三种动词不一样）。
     line 在这里就取到带 {0} 的模板，渲染时再填学校名 —— 键必须写成 t('…') 字面量，
     tools/gen-i18n-dict.mjs 只从 t() 调用里收集键，写成裸字符串会漏进字典。 */
  var STRUCT_KIND = {
    'group-school': { kind: t('network.kindGroupSchool'), line: t('network.brandedBy') },
    'cloud-class': { kind: t('network.kindCloudClass'), line: t('network.cloudClassOf') },
    trusteeship: { kind: t('network.kindTrusteeship'), line: t('network.trusteeReason') }
  };

  /** 卡片上写「哪所学校」：有备案校名就用校名，没录学校才退回墙上挂的名字 */
  function schoolLabelOf(node) {
    return (node && (node.school || node.name)) || '';
  }

  /** 档案标签里混着两种东西：结构关系（{kind, host}）和普通文字标签（「疑似：xx」） */
  function archiveEntry(item) {
    if (!item || typeof item !== 'object' || !item.host) {
      return null;
    }
    var spec = STRUCT_KIND[item.kind] || STRUCT_KIND['group-school'];
    return { kind: spec.kind, line: spec.line.replace('{0}', item.host) };
  }

  /** 关系名胶囊 + 下面一行写清关联到哪一所（两处调用共用，间距也一起统一） */
  function appendKind(host, label, line) {
    var kindEl = document.createElement('span');
    kindEl.className = 'member-network-tip-kind';
    kindEl.textContent = label;
    host.appendChild(kindEl);

    var schoolEl = document.createElement('p');
    schoolEl.className = 'member-network-tip-school';
    schoolEl.textContent = line;
    host.appendChild(schoolEl);
  }

  /**
   * 线的画法（《成员关系网-前台渲染规范》§2 与 §4）：
   * layer 决定线型 / 线宽 / 颜色，category 只是同一层里的细分。
   * `arrow` = 有向边，`particle` = 沿线的流动光点，`dash` = 虚线节奏（null = 实线）。
   * 颜色取规范给的四组 token，不再按两端头像色做渐变 —— 一条线的含义应当由层决定，
   * 两端头像色混出来的颜色读不出「这是集团校还是同区县」。
   */
  /* 背景层四类（规范 §2 表格最后一行 + §3.3）：信息是真的，但它们不足以成为一条线——
     全重庆的学校都「同市」，画出来是一张人人相连的网，等于没有信息。
     后台已不会下发这些 category，这里再兜一层，防止旧缓存或误配置把线画出来。 */
  var BACKGROUND_ONLY = {
    'same-city': true,
    'same-province': true,
    'same-circle': true,
    'same-authority': true
  };

  var EDGE_STYLE = {
    'group-school': { layer: 'structure', prio: 1, dash: null, width: 2.4, strands: 5,
      arrow: true, particle: true, rgb: '226,190,124', alpha: 0.72 },
    'cloud-class': { layer: 'structure', prio: 1, dash: null, width: 2.2, strands: 5,
      arrow: true, particle: true, rgb: '226,190,124', alpha: 0.72 },
    trusteeship: { layer: 'structure', prio: 1, dash: null, width: 2.0, strands: 4,
      arrow: true, particle: true, rgb: '226,190,124', alpha: 0.72 },
    'same-school': { layer: 'geo', prio: 2, dash: null, width: 1.7, strands: 4,
      arrow: false, particle: false, rgb: '255,255,255', alpha: 0.44 },
    'same-district': { layer: 'geo', prio: 2, dash: null, width: 1.6, strands: 3,
      arrow: false, particle: false, rgb: '255,255,255', alpha: 0.4 },
    // 活动/地缘层＝弱关系，退到背景：虚线节奏放缓（点更短、间距更大）、颜色压暗、
    // 透明度调低，别和结构层的金色实线抢视线。柔光层对虚线关闭（见 drawEdge）。
    cooperation: { layer: 'activity', prio: 3, dash: [3, 8], width: 1.5, strands: 4,
      arrow: false, particle: true, rgb: '214,116,110', alpha: 0.4 },
    region: { layer: 'activity', prio: 3, dash: [3, 8], width: 1.5, strands: 3,
      arrow: false, particle: true, rgb: '214,116,110', alpha: 0.36 },
    organization: { layer: 'organization', prio: 4, dash: [3, 6], width: 1.35, strands: 3,
      arrow: false, particle: false, rgb: '255,255,255', alpha: 0.3 },
    // 组织关联（旗下 / 加盟）：语义上属于组织层，用同一套点状虚线退在背景，
    // 但类别单独列出，胶囊写「组织关联」而非平级的「同组 / 合作」。
    affiliation: { layer: 'organization', prio: 4, dash: [3, 6], width: 1.35, strands: 3,
      arrow: false, particle: false, rgb: '255,255,255', alpha: 0.3 },
    // 旧键映射（规范 §1.2）
    school: { layer: 'geo', prio: 2, dash: null, width: 1.7, strands: 4,
      arrow: false, particle: false, rgb: '255,255,255', alpha: 0.44 },
    group: { layer: 'organization', prio: 4, dash: [3, 6], width: 1.35, strands: 3,
      arrow: false, particle: false, rgb: '255,255,255', alpha: 0.3 },
    link: { layer: 'activity', prio: 3, dash: [3, 8], width: 1.5, strands: 3,
      arrow: false, particle: true, rgb: '214,116,110', alpha: 0.36 },
    // 手动关联线型沿用通用 link（活动层），只是类别名不同
    manual: { layer: 'activity', prio: 3, dash: [3, 8], width: 1.5, strands: 3,
      arrow: false, particle: true, rgb: '214,116,110', alpha: 0.36 }
  };

  var DEFAULT_STYLE = EDGE_STYLE.link;

  /** category 没登记时按层兜底，绝不因为写错一个键就不画 */
  function styleOf(category, layer) {
    if (category && EDGE_STYLE[category]) {
      return EDGE_STYLE[category];
    }
    if (layer === 'structure') {
      return EDGE_STYLE['group-school'];
    }
    if (layer === 'geo') {
      return EDGE_STYLE['same-district'];
    }
    if (layer === 'organization') {
      return EDGE_STYLE.organization;
    }
    return DEFAULT_STYLE;
  }

  /** 优先级：结构 > 地缘 > 行为 > 组织（同一对成员只留一条边时要靠它取舍） */
  function priorityOf(category, layer) {
    return styleOf(category, layer).prio;
  }

  /** 强度分档：文案、胶囊配色、强度条都从这里取，三处不会各判各的 */
  function strengthLevel(value) {
    if (value >= 0.7) {
      return 'strong';
    }
    if (value >= 0.45) {
      return 'medium';
    }
    return 'weak';
  }

  function strengthLabel(value) {
    var level = strengthLevel(value);
    if (level === 'strong') {
      return t('network.strong');
    }
    if (level === 'medium') {
      return t('network.medium');
    }
    return t('network.weak');
  }

  function normalizedStrength(link) {
    var value = link && typeof link.strength === 'number' ? link.strength : 0.3;
    return clamp(value, 0, 1);
  }

  /* ======================= 关系卡（星图上唯一的关系详情浮层） =======================
     2026-11-17 合并：原来是两块 —— 左上竖排的胶囊列表（一排名字 + 一个「查看全部关系」
     按钮）和底部「关系分析」通栏（同一批名字再看一遍，类别·强度一模一样）。
     信息量没有增加，却各占一块地方；手机上那条竖栏还会变成贴底半屏，把星图压掉一半。
     现在只剩一张卡：收起时是一枚窄条（谁 · 几组关系），展开后每一行把
     「关系类型 / 挂牌到哪一所 / 强度 / 权威来源」一次讲完 —— 这些内容原来只藏在
     悬停卡片里，触屏根本读不到，那才是真正该被搬到明面上的东西。 */

  function relBody() {
    return affinityEl ? affinityEl.querySelector('[data-mn-rel-body]') : null;
  }

  function relInner() {
    return affinityEl ? affinityEl.querySelector('[data-mn-rel-inner]') : null;
  }

  /* 关联一多，卡片不能一直往上长到把星图吃掉：给一个上限，超出就在卡片内部滚动；
     关联少时仍按内容自适应（syncRelBodyHeight 里取 Math.min(full, limit)）。
     桌面上限按「视口高度 − 站点抬头 − 底部重置按钮」来算，同时受画布高度约束，
     别让卡片顶到抬头或盖住左下角的重置钮。手机端维持原来的抽屉比例。 */
  function relMaxHeight() {
    var vh = window.innerHeight || 720;
    var narrow = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
    if (narrow) {
      return Math.round(Math.min(vh * 0.46, 380));
    }
    var host = affinityEl && affinityEl.parentElement;
    var hostH = host ? host.clientHeight : Math.round(vh * 0.62);
    var header = document.querySelector('.site-header');
    var headerH = header && header.offsetHeight ? header.offsetHeight : 64;
    // 重置钮 34px 高 + bottom:16px + 12px 呼吸；抬头侧也在画布内留同样多
    var chrome = 62;
    var viewportAvail = vh - headerH - chrome;
    var headEl = affinityEl && affinityEl.querySelector('.mn-rel-head');
    var headH = headEl ? headEl.offsetHeight : 52;
    var cardAvail = Math.min(viewportAvail, hostH - 140);
    return Math.max(220, Math.round(cardAvail - headH));
  }

  /* 可滚 / 滚到底：CSS 用这两个类决定要不要在底部做渐隐，提示「下面还有」 */
  function syncRelScroll() {
    var body = relBody();
    if (!body || !affinityEl) {
      return;
    }
    var can = relOpen && body.scrollHeight - body.clientHeight > 2;
    affinityEl.classList.toggle('is-scrollable', can);
    affinityEl.classList.toggle('is-at-end', can
      && body.scrollTop + body.clientHeight >= body.scrollHeight - 2);
  }

  /* 收起 / 展开的高度过渡：body 是 overflow:hidden，高度得写成像素才能做动画（auto 不可过渡）。
     换人时内容重排、inner 高度变了，这里同步重算，卡片会自己长回去。 */
  function syncRelBodyHeight(animate) {
    var body = relBody();
    var inner = relInner();
    if (!body || !inner) {
      return;
    }
    var full = inner.offsetHeight;
    var limit = relMaxHeight();
    var target = relOpen ? Math.min(full, limit) : 0;
    // 撑到上限才允许内部滚动；没超就锁死，免得手机上划出橡皮筋
    body.style.overflowY = relOpen && full > limit + 1 ? 'auto' : 'hidden';
    if (!animate || prefersReducedMotion()) {
      body.style.transition = 'none';
      body.style.height = target + 'px';
      // 强制回流后再把过渡交回去，否则「立即生效」这一次会被过渡吃掉
      void body.offsetHeight;
      body.style.transition = '';
    } else {
      body.style.height = target + 'px';
    }
    body.style.opacity = relOpen ? '1' : '0';
    body.setAttribute('aria-hidden', relOpen ? 'false' : 'true');
    syncRelScroll();
  }

  /* 星图给关系卡让位：手机卡片贴底 → 焦点上移；桌面卡片靠左 → 焦点右移。
     位移写进投影而不是挪 DOM，连线和头像才能一起跟着走，不会各走各的。 */
  function updateDockShift() {
    var visible = affinityEl && !affinityEl.hidden && affinityEl.offsetHeight;
    var narrow = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
    if (narrow) {
      dockShiftTarget = visible
        ? Math.round(Math.min(affinityEl.offsetHeight * 0.58, 190))
        : 0;
      dockShiftXTarget = 0;
    } else {
      dockShiftTarget = 0;
      // 卡片宽度的一半再多一点：星图中心移到卡片右侧，焦点不会被压住
      dockShiftXTarget = visible
        ? Math.round(Math.min(affinityEl.offsetWidth * 0.54, width * 0.24))
        : 0;
    }
    if (prefersReducedMotion()) {
      dockShift = dockShiftTarget;
      dockShiftX = dockShiftXTarget;
    }
    requestDraw();
    makeSureAnimating();
  }

  /* 手机端关系卡贴底，右下角「申请加入」浮钮得让到它上面。
     高度写不死（关系行会换行），所以每次渲染后实测，写成浮钮的绝对底距 ——
     注意是绝对底距，不是在插件默认的 5rem 上再加一遍。 */
  function syncDockLift() {
    var root = document.documentElement;
    if (!root || !root.style) {
      return;
    }
    var docked = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
    var lift = docked && affinityEl && !affinityEl.hidden && affinityEl.offsetHeight
      ? Math.round(affinityEl.offsetHeight + 16)
      : 0;
    if (lift) {
      root.style.setProperty('--mn-fab-bottom', lift + 'px');
    } else {
      root.style.removeProperty('--mn-fab-bottom');
    }
  }

  function storeRelOpen(open) {
    try {
      window.sessionStorage.setItem('nucma:members:rel', open ? 'open' : 'peek');
    } catch (error) {
      // 隐私模式写不进去，只影响下次进页面时的默认形态
    }
  }

  function applyRelOpen(animate) {
    if (!affinityEl) {
      return;
    }
    var toggle = affinityEl.querySelector('[data-mn-rel-toggle]');
    affinityEl.classList.toggle('is-open', relOpen);
    if (toggle) {
      toggle.setAttribute('aria-expanded', relOpen ? 'true' : 'false');
    }
    syncRelBodyHeight(animate);
    // 高度要等这一帧排完才量得准（关系行可能换行）
    requestAnimationFrame(function() {
      syncRelOpenHeight();
      syncDockLift();
      updateDockShift();
    });
  }

  /* 展开态在断点变化 / 字体加载后会变高：再量一次，别让卡片留一条空白或裁掉半行 */
  function syncRelOpenHeight() {
    if (!relOpen) {
      return;
    }
    var body = relBody();
    var inner = relInner();
    if (!body || !inner) {
      return;
    }
    var full = inner.offsetHeight;
    var limit = relMaxHeight();
    body.style.overflowY = full > limit + 1 ? 'auto' : 'hidden';
    body.style.height = Math.min(full, limit) + 'px';
    syncRelScroll();
  }

  /* 关系行：整行底色跟着强度走（金 / 绿 / 朱红，和悬停卡片同一套），左边那道竖线只当强调。
     右侧原来空着一大片，现在放共同点胶囊；一条胶囊都没有才退回分类名，
     这样「凭什么算有关联」在名字同一行就说完了，不必再多一行「小组织 · 弱关联」。 */
  /** 规范 §3.4 的排序：结构 > 地缘 > 行为 > 组织，同层再按强度 */
  function byImportance(x, y) {
    var px = priorityOf(x.category, x.layer);
    var py = priorityOf(y.category, y.layer);
    if (px !== py) {
      return px - py;
    }
    return y.strength - x.strength;
  }

  /* 关系卡按关联强度从强到弱排（强 → 中 → 弱）；强度相同才退回去按类别重要性。
     星图连线仍按 结构>地缘>行为>组织 截断，但左侧关系卡是给人读的，先看谁最亲。 */
  function byStrength(x, y) {
    var d = y.strength - x.strength;
    return d !== 0 ? d : byImportance(x, y);
  }

  function hiddenIndexOf(hidden, relation) {
    for (var i = 0; i < hidden.length; i++) {
      if (hidden[i].relation === relation) {
        return i;
      }
    }
    return -1;
  }

  /* 灰列的一行：头像 + 名字 + 关系名，右侧写明「为什么星图上找不到这条线」。
     不配强度条 —— 强度条会让人以为线只是画得细，而事实是它没被画。 */
  function buildGrayRow(focus, entry) {
    var relation = entry.relation;
    var other = relation.a === focus ? relation.b : relation.a;

    var item = document.createElement('li');
    item.className = 'mn-rel-item is-muted';

    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'mn-rel-row';
    row.setAttribute('data-member-name', other.name);
    row.appendChild(buildRelAvatar(other));

    var body = document.createElement('span');
    body.className = 'mn-rel-row-body';

    var line1 = document.createElement('span');
    line1.className = 'mn-rel-row-line1';
    var nm = document.createElement('b');
    nm.className = 'mn-rel-row-name';
    nm.textContent = other.name;
    line1.appendChild(nm);
    var kindEl = document.createElement('em');
    kindEl.className = 'mn-rel-row-kind';
    kindEl.textContent = CATEGORY_LABELS[relation.category] || t('network.linkFallback');
    line1.appendChild(kindEl);
    var why = document.createElement('span');
    why.className = 'mn-rel-row-why';
    why.textContent = entry.note === 'cap' ? t('network.overCap') : t('network.lowConfidence');
    line1.appendChild(why);
    body.appendChild(line1);

    if (relation.reason) {
      var sub = document.createElement('span');
      sub.className = 'mn-rel-row-sub';
      sub.textContent = relation.reason;
      body.appendChild(sub);
    }
    row.appendChild(body);
    item.appendChild(row);
    return item;
  }

  function buildRelRow(focus, relation) {
    var other = relation.a === focus ? relation.b : relation.a;
    var facts = describeRelation(relation, other);
    var level = strengthLevel(relation.strength);

    var item = document.createElement('li');
    item.className = 'mn-rel-item is-' + level;

    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'mn-rel-row';
    row.setAttribute('data-member-name', other.name);
    row.appendChild(buildRelAvatar(other));

    var body = document.createElement('span');
    body.className = 'mn-rel-row-body';

    var line1 = document.createElement('span');
    line1.className = 'mn-rel-row-line1';
    var nm = document.createElement('b');
    nm.className = 'mn-rel-row-name';
    nm.textContent = other.name;
    line1.appendChild(nm);
    if (facts.kind) {
      var kindEl = document.createElement('em');
      kindEl.className = 'mn-rel-row-kind';
      kindEl.textContent = facts.kind.kind;
      line1.appendChild(kindEl);
    }

    /* 行尾一组：共同点胶囊 + 强度条。胶囊说「凭什么」，强度条说「多近」，一起靠右。
       结构关系已经有关联名胶囊了，不再重复挂共同点。 */
    var chips = [];
    if (!facts.kind) {
      chips = relation.points && relation.points.length
        ? relation.points
        : [CATEGORY_LABELS[relation.category] || t('network.linkFallback')];
    }
    var side = document.createElement('span');
    side.className = 'mn-rel-row-side';
    if (chips.length) {
      var tagBox = document.createElement('span');
      tagBox.className = 'mn-rel-row-tags';
      chips.slice(0, 3).forEach(function(point) {
        var chip = document.createElement('span');
        var tone = (point && point.tone) ? ' is-' + point.tone : '';
        chip.className = 'member-network-tip-tag' + tone;
        chip.textContent = pointText(point);
        tagBox.appendChild(chip);
      });
      side.appendChild(tagBox);
    }
    side.appendChild(strengthBar(relation.strength));
    line1.appendChild(side);
    body.appendChild(line1);

    var subText = facts.kind ? facts.kindLine : facts.reasonText;
    if (subText) {
      var sub = document.createElement('span');
      sub.className = 'mn-rel-row-sub' + (facts.kind ? ' is-kind' : '');
      sub.textContent = subText;
      body.appendChild(sub);
    }
    row.appendChild(body);
    item.appendChild(row);

    /* 来源只在真能跳转时才出现：没有公开链接就整行省掉，
       不再留一个「已核实」白占一行高度（规范里的「已核实」在悬停卡片里仍在）。
       链接不能在 button 里（按钮里嵌链接是非法 HTML），所以放在行下方靠右，
       点来源时也不会顺带把聚焦切到这个人。 */
    var pick = bestEvidence(relation);
    if (pick && pick.url) {
      var wrap = document.createElement('div');
      wrap.className = 'mn-rel-src';
      wrap.appendChild(sourceAnchor(relation, pick));
      item.appendChild(wrap);
    }
    return item;
  }

  function renderRelationDock(focus) {
    if (!affinityEl) {
      return;
    }
    if (!affinityEnabled || !focus) {
      affinityEl.hidden = true;
      relStack = [];
      updateDockShift();
      syncDockLift();
      return;
    }
    affinityEl.hidden = false;
    bindRelationDock();

    /* 灰列只剩「置信度不足」（规范 §2.4）：这类关系确实没成立，才另起一段说明原因。
       被每人 12 条上限挤掉的关系（note=cap）本身是成立的，只是星图不画那条线 ——
       左侧关系卡是给人读全量的，照常显示、照常染色，不该让它凭空消失或挂个「超出上限」。 */
    var notDrawnAll = notDrawn[focus.name] || [];
    var hidden = notDrawnAll.filter(function(entry) {
      return entry.note !== 'cap';
    });
    var mine = relations.filter(function(relation) {
      if (relation.a !== focus && relation.b !== focus) {
        return false;
      }
      return hiddenIndexOf(hidden, relation) < 0;
    });

    // 抬头：头像 + 名字 + 几组关系。收起态和展开态共用这一条，收起时不重建内容
    var summary = affinityEl.querySelector('[data-mn-rel-summary]');
    while (summary && summary.firstChild) {
      summary.removeChild(summary.firstChild);
    }
    if (summary) {
      summary.appendChild(buildRelAvatar(focus));
      var who = document.createElement('b');
      who.className = 'mn-rel-who';
      who.textContent = focus.name;
      summary.appendChild(who);
      var count = document.createElement('span');
      count.className = 'mn-rel-count';
      // 「几组关联」是全部口径（画线的 + 灰列的），和星图上的线数不必相等
      count.textContent = t('network.groups', mine.length + hidden.length);
      summary.appendChild(count);
    }
    var back = affinityEl.querySelector('[data-mn-rel-back]');
    if (back) {
      back.hidden = !relStack.length;
    }

    var inner = relInner();
    while (inner && inner.firstChild) {
      inner.removeChild(inner.firstChild);
    }
    if (!inner) {
      return;
    }

    if (!mine.length && !hidden.length) {
      var empty = document.createElement('p');
      empty.className = 'mn-rel-empty';
      empty.textContent = t('network.memberNoPair', focus.name);
      inner.appendChild(empty);
    } else if (mine.length) {
      // 关系卡按关联强度从强到弱排，强度相同再按类别重要性
      var sorted = mine.slice().sort(byStrength);
      var list = document.createElement('ul');
      list.className = 'mn-rel-list';
      sorted.forEach(function(relation, index) {
        var item = buildRelRow(focus, relation);
        // 逐行错开一点点入场，整块不像「啪」地一下出现
        item.style.setProperty('--i', String(Math.min(index, 6)));
        list.appendChild(item);
      });
      inner.appendChild(list);
    }

    if (hidden.length) {
      var moreTitle = document.createElement('p');
      moreTitle.className = 'mn-rel-more-title';
      moreTitle.textContent = t('network.notDrawnTitle', hidden.length);
      inner.appendChild(moreTitle);
      var grayList = document.createElement('ul');
      grayList.className = 'mn-rel-list';
      hidden.slice().sort(function(x, y) {
        return byStrength(x.relation, y.relation);
      }).forEach(function(entry) {
        grayList.appendChild(buildGrayRow(focus, entry));
      });
      inner.appendChild(grayList);
    }

    // 参与分析的学校数是全网口径：移到抬头（头像那一列）的空白处，不再独占底部一行
    var meta = aiState.meta || {};
    var schoolsEl = affinityEl.querySelector('[data-mn-rel-schools]');
    if (schoolsEl) {
      schoolsEl.hidden = !meta.schoolCount;
      if (meta.schoolCount) {
        schoolsEl.textContent = t('network.schools', meta.schoolCount);
      }
    }

    // 换人 / 返回上一层都从头看，别停在上一个人的半截位置
    var scrollBox = relBody();
    if (scrollBox) {
      scrollBox.scrollTop = 0;
    }
    applyRelOpen(false);
  }

  /* 关系卡的全部交互集中在一处（事件委托）：关系行每次换人都重建，
     逐条绑会留下悬空监听。 */
  var relBound = false;

  function bindRelationDock() {
    if (relBound || !affinityEl) {
      return;
    }
    relBound = true;
    var canHover = hasHover();
    var drag = null;
    var suppressClick = false;

    affinityEl.addEventListener('click', function(event) {
      var target = event.target;
      if (!target || !target.closest) {
        return;
      }
      if (suppressClick) {
        // 刚拖过：这一下是「松手」，不该再当点击把卡片弹开
        suppressClick = false;
        return;
      }
      if (target.closest('[data-mn-rel-back]')) {
        var prev = relStack.pop() || null;
        relBackJump = true;
        setFocus(prev);
        relBackJump = false;
        return;
      }
      if (target.closest('[data-mn-rel-toggle]')) {
        relOpen = !relOpen;
        storeRelOpen(relOpen);
        applyRelOpen(true);
        return;
      }
      var row = target.closest('.mn-rel-row');
      if (row) {
        var node = nodeByName(row.getAttribute('data-member-name'));
        if (node && node !== focusNode) {
          setFocus(node);
        }
      }
    });

    if (canHover) {
      /* 桌面：悬停某一行 = 星图上对应的人亮起并弹出他的判断依据，
         和直接悬停头像走同一条路，两边不会各说一套。 */
      affinityEl.addEventListener('pointerover', function(event) {
        var row = event.target && event.target.closest ? event.target.closest('.mn-rel-row') : null;
        if (!row) {
          return;
        }
        var node = nodeByName(row.getAttribute('data-member-name'));
        if (!node) {
          return;
        }
        hovered = node;
        renderTip();
        requestDraw();
      });
      affinityEl.addEventListener('pointerout', function(event) {
        var row = event.target && event.target.closest ? event.target.closest('.mn-rel-row') : null;
        if (!row || row.contains(event.relatedTarget)) {
          return;
        }
        if (hovered && hovered.name === row.getAttribute('data-member-name')) {
          hovered = null;
          hideTip();
          requestDraw();
        }
      });
    } else {
      /* 手机：抽屉抬头按住往下拖 = 收起、往上拖 = 展开；轻点由 toggle 按钮负责。
         阈值 34px 是「明显是拖，不是手抖」的量级。 */
      affinityEl.addEventListener('pointerdown', function(event) {
        var head = event.target && event.target.closest ? event.target.closest('.mn-rel-head') : null;
        if (!head) {
          return;
        }
        drag = { y: event.clientY, open: relOpen };
        affinityEl.classList.add('is-dragging');
      });
      affinityEl.addEventListener('pointermove', function(event) {
        if (!drag) {
          return;
        }
        var dy = event.clientY - drag.y;
        if (Math.abs(dy) > 10) {
          suppressClick = true;
        }
        if (dy > 34 && drag.open) {
          drag = null;
          affinityEl.classList.remove('is-dragging');
          relOpen = false;
          storeRelOpen(false);
          applyRelOpen(true);
        } else if (dy < -34 && !drag.open) {
          drag = null;
          affinityEl.classList.remove('is-dragging');
          relOpen = true;
          storeRelOpen(true);
          applyRelOpen(true);
        }
      });
      ['pointerup', 'pointercancel'].forEach(function(name) {
        affinityEl.addEventListener(name, function() {
          affinityEl.classList.remove('is-dragging');
          drag = null;
          // suppressClick 留到随后的 click 里消费掉；没触发 click 时下次点击会吃掉一次，
          // 但视觉上只是「第一次点不动」，比误触开合好
          window.setTimeout(function() { suppressClick = false; }, 400);
        });
      });
    }

    /* 高度动画结束后再量一次：收起 / 展开过程中量到的都是中间态，
       手机端「申请加入」浮钮和星图让位会停在半路。 */
    var bodyEl = relBody();
    if (bodyEl) {
      bodyEl.addEventListener('scroll', syncRelScroll, { passive: true });
      bodyEl.addEventListener('transitionend', function(event) {
        if (event.propertyName !== 'height') {
          return;
        }
        syncRelOpenHeight();
        syncDockLift();
        updateDockShift();
      });
    }

    // 断点切换 / 旋屏会改变卡片形态与高度
    if (relResizeOff) {
      relResizeOff();
    }
    var onResize = function() {
      syncRelOpenHeight();
      syncRelScroll();
      syncDockLift();
      updateDockShift();
    };
    window.addEventListener('resize', onResize, { passive: true });
    relResizeOff = function() {
      window.removeEventListener('resize', onResize);
      relResizeOff = null;
    };
  }

  /**
   * 一条关系的「说法」：谁挂牌给谁、怎么描述、强度叫什么、理由要不要留。
   * 悬停卡片和关系行都从这里取，两处永远不会各说一套。
   * 结构关系（集团校 / 云校班 / 托管）说明白「与哪所学校有关联」比列共同点有用得多，
   * 所以这一类的第二行换成高亮的关系名 + 挂牌到哪一所。
   */
  function describeRelation(relation, target) {
    var facts = {
      relation: relation || null,
      kind: null,
      kindLine: '',
      hostNode: null,
      peerNode: null,
      metaText: '',
      reasonText: ''
    };
    if (!relation) {
      return facts;
    }
    var kind = STRUCT_KIND[relation.category] || null;
    var hostNode = null;
    var peerNode = null;
    if (kind && relation.direction) {
      hostNode = relation.a.name === relation.direction ? relation.a
        : (relation.b.name === relation.direction ? relation.b : null);
      if (hostNode) {
        peerNode = relation.a === target ? relation.b : relation.a;
      } else {
        kind = null;
      }
    } else {
      kind = null;
    }
    facts.kind = kind;
    facts.hostNode = hostNode;
    facts.peerNode = peerNode;
    /* 「显示分析依据」关闭时不写依据文案：关系卡与连线提示共用这一份 facts */
    facts.reasonText = affinityShowReason ? (relation.reason || '') : '';
    if (kind) {
      facts.metaText = strengthLabel(relation.strength);
      facts.kindLine = hostNode === target
        ? t('network.memberSchool', schoolLabelOf(peerNode))
        : kind.line.replace('{0}', schoolLabelOf(hostNode));
      /* 关系名和挂牌行已经把话说完：reason 再重复一遍只会把卡片撑高一行 */
      var hostSchool = schoolLabelOf(hostNode);
      if (facts.reasonText && ((hostSchool && facts.reasonText.indexOf(hostSchool) >= 0)
        || facts.reasonText.indexOf(kind.kind) >= 0)) {
        facts.reasonText = '';
      }
    } else {
      facts.metaText = (CATEGORY_LABELS[relation.category] || t('network.linkFallback'))
        + ' · ' + strengthLabel(relation.strength);
    }
    return facts;
  }

  // 卡片抬头的头像：先显首字，图到了再换，避免头像未就绪时留一个空圈
  function buildRelAvatar(node) {
    var box = document.createElement('span');
    box.className = 'mn-rel-avatar';
    var fallback = node && node.initial ? node.initial : '\u00b7';
    var src = node && node.avatar && node.avatar.source ? avatarSource(node.avatar.source) : '';
    box.textContent = fallback;
    if (!src) {
      return box;
    }
    var img = new Image();
    img.alt = '';
    img.onload = function() {
      if (img.naturalWidth > 0) {
        box.textContent = '';
        box.appendChild(img);
      }
    };
    img.src = src;
    return box;
  }

  function buildFocusList() {
    if (!listEl) {
      return;
    }
    while (listEl.firstChild) {
      listEl.removeChild(listEl.firstChild);
    }
    nodes.forEach(function(node) {
      var item = document.createElement('li');
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'member-network-node-button';
      button.textContent = node.name;
      button.addEventListener('click', function() {
        activateNode(node);
      });
      button.addEventListener('focus', function() {
        focused = node;
        renderTip();
        requestDraw();
      });
      button.addEventListener('blur', function() {
        if (focused === node) {
          focused = null;
          hideTip();
          requestDraw();
        }
      });
      item.appendChild(button);
      listEl.appendChild(item);
    });
  }

  function setCards(nextCards) {
    var next = nextCards || [];
    var sig = signatureOf(next);
    if (sig !== signature) {
      signature = sig;
      aiLoaded = false;
      buildGraph(next);
    }
    if (countEl) {
      countEl.textContent = t('network.memberCount', next.length);
    }
    requestDraw();
    if (active && !prefersReducedMotion()) {
      schedule();
    }
  }

  // ======================= 聚焦与布局 =======================

  function setFocus(node) {
    if (focusNode === node) {
      return;
    }
    // 关系卡里点进下一层时记一条历史，「返回」能退回上一个人；
    // 从「返回」上来的一步不再入栈，否则会自己套自己。
    if (!relBackJump && node && focusNode) {
      relStack.push(focusNode);
      if (relStack.length > 8) {
        relStack.shift();
      }
    }
    focusNode = node;
    hovered = null;
    hideTip();
    // 点成员就是来看关系的：无论上次收起过没有，都从展开态开始
    if (node && !relOpen) {
      relOpen = true;
      storeRelOpen(true);
    }
    relatedStrength.clear();
    relatedList = [];
    if (node) {
      var links = relationsOf(node);
      for (var i = 0; i < links.length; i++) {
        var other = links[i].a === node ? links[i].b : links[i].a;
        if (!relatedStrength.has(other) || relatedStrength.get(other) < links[i].strength) {
          relatedStrength.set(other, links[i].strength);
        }
      }
      relatedList = Array.from(relatedStrength.keys()).sort(function(x, y) {
        return relatedStrength.get(y) - relatedStrength.get(x);
      });
      zoomTarget = 1.1;
    } else {
      zoomTarget = 1;
    }
    layoutTargets();
    if (prefersReducedMotion()) {
      stepMotion(400);
    }
    renderFocusLine();
    renderRelationDock(node);
    requestDraw();
    makeSureAnimating();
  }

  /* 全员视图"满天星"：成员数越多，球半径越大、节点越小，整张星图始终铺满视野、
     彼此不糊成一团。半径随数量对数增长（100 人 ≈ 1.0，1000 人 ≈ 1.7），
     节点半径随数量平方根反比缩小，几千人也能看清单个头像。 */
  function overviewSpread(count) {
    var n = Math.max(1, count);
    // 18 人 ≈0.98、140 人 ≈1.12、1000 人 ≈1.26：铺开但不越过视野边界
    var radius = clamp(0.78 + Math.log10(n) * 0.16, 0.78, 1.32);
    // 窄屏（手机竖屏）横向空间只有桌面三分之一，半径同步收紧，别让边缘头像被裁掉
    var aspect = width / Math.max(1, height);
    var fit = clamp(0.72 + aspect * 0.22, 0.72, 1);
    radius *= fit;
    var nodeR = MEMBER_WORLD_R * clamp(Math.sqrt(40 / n), NODE_SCALE_MIN, 1);
    return { radius: radius, nodeR: nodeR };
  }

  function layoutOverview(list) {
    var spread = overviewSpread(list.length);
    for (var i = 0; i < list.length; i++) {
      var point = spherePoint(i, list.length, spread.radius);
      list[i].tx = point.x;
      list[i].ty = point.y * 0.86;
      list[i].tz = point.z;
      list[i].targetR = spread.nodeR;
      list[i].targetAlpha = 1;
    }
  }

  /**
   * 聚焦：被选中的头像移到中心并放大，直接关联的成员围成一圈，
   * 其余头像推到外圈压暗——"以我为中心的关系网"一眼能读出来。
   */
  function layoutTargets() {
    if (!focusNode) {
      layoutOverview(nodes);
      return;
    }
    focusNode.tx = 0;
    focusNode.ty = 0;
    focusNode.tz = 0;
    focusNode.targetR = FOCUS_WORLD_R;
    focusNode.targetAlpha = 1;

    var orbitCount = relatedList.length;
    // 每个成员的环绕起点不同（由名字派生），换人聚焦时不会每次都摆成同一条直线
    var phase = hash01(focusNode.name) * TAU;
    var tilt = 0.3;
    var parked = [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node === focusNode) {
        continue;
      }
      var index = relatedList.indexOf(node);
      if (index >= 0) {
        var angle = phase + (index / Math.max(1, orbitCount)) * TAU;
        var radius = ORBIT_RADIUS * (orbitCount <= 6 ? 1 : 1.06);
        // 椭圆轨道整体倾斜一点，两个关联人时也不会连成一条水平线
        var ox = Math.cos(angle) * radius;
        var oy = Math.sin(angle) * radius * 0.74;
        node.tx = ox * Math.cos(tilt) - oy * Math.sin(tilt);
        node.ty = ox * Math.sin(tilt) + oy * Math.cos(tilt);
        node.tz = Math.sin(angle * 1.7) * 0.26;
        node.targetR = baseNodeR * 0.95;
        node.targetAlpha = 0.96;
      } else {
        parked.push(node);
      }
    }
    var parkSpread = overviewSpread(nodes.length);
    // 外圈随视野缩放：手机上别把无关成员甩到屏幕外（比例与全员视图一致）
    var parkRadius = PARK_RADIUS * (parkSpread.radius / 0.98);
    for (var p = 0; p < parked.length; p++) {
      var point = spherePoint(p, parked.length, parkRadius);
      parked[p].tx = point.x;
      parked[p].ty = point.y * 0.8;
      parked[p].tz = point.z;
      parked[p].targetR = baseNodeR * 0.62;
      // 与聚焦无关的成员只留极淡的存在感，不参与视觉竞争；
      // 人少时压到 0.07，人多时略微提亮，免得背景空得只剩两三个点
      parked[p].targetAlpha = clamp(0.07 + nodes.length * 0.0001, 0.07, 0.26);
    }
  }

  function renderFocusLine() {
    if (!focusEl) {
      return;
    }
    if (!focusNode) {
      focusEl.hidden = true;
      focusEl.textContent = '';
      return;
    }
    // 聚焦行：名字 + 直接相连关系数 +（大模型参与分析的学校数）
    var mine = relations.filter(function(relation) {
      return relation.a === focusNode || relation.b === focusNode;
    });
    var meta = aiState.meta || {};
    focusEl.hidden = false;
    var line = t('members.networkFocus', focusNode.name, mine.length);
    if (meta.schoolCount) {
      line += ' · ' + t('network.schools', meta.schoolCount);
    }
    focusEl.textContent = line;
  }

  // ======================= 3D 投影 =======================

  var focal = 0;
  // 画布通常比高宽得多：横向拉伸一点，星图才不会缩在中间一条竖带上
  var xStretch = 1;

  function projectNode(node) {
    var cy = Math.cos(view.yaw);
    var sy = Math.sin(view.yaw);
    var cp = Math.cos(view.pitch);
    var sp = Math.sin(view.pitch);

    var x1 = node.x * cy + node.z * sy;
    var z1 = -node.x * sy + node.z * cy;
    var y2 = node.y * cp - z1 * sp;
    var z2 = node.y * sp + z1 * cp;

    var depth = CAM_Z - z2;
    if (depth < 0.8) {
      depth = 0.8;
    }
    var scale = focal / depth * view.zoom;
    node.sx = width / 2 + dockShiftX + x1 * scale * xStretch;
    // dockShift / dockShiftX：关系卡贴底或靠左时，整张星图同步让位
    node.sy = height / 2 + 4 - dockShift + y2 * scale;
    node.depth = depth;
    // 近大远小：以相机距离 4.2 为基准
    node.depthScale = clamp(1 + (CAM_Z - depth) * 0.16, 0.82, 1.18);
    node.radius = node.worldR * scale;
    node.depthAlpha = clamp(0.34 + (5.4 - depth) * 0.30, 0.24, 1);
  }

  // ======================= 背景 =======================

  var stars = [];
  var dust3d = [];
  var backdropCache = null;   // 光斑渐变精灵（尺寸/accent 变时重建）
  var vignetteCache = null;   // 静态暗角渐变（尺寸变时重建）
  var starBuckets = [];       // 星点按 alpha 分桶复用的扁平数组
  var dustBuckets = [];       // 星尘按 alpha 分桶复用的扁平数组
  for (var sb = 0; sb < 8; sb++) {
    starBuckets.push([]);
    dustBuckets.push([]);
  }

  function initStars() {
    stars.length = 0;
    for (var i = 0; i < 140; i++) {
      stars.push({
        x: Math.random(),
        y: Math.random(),
        size: 0.3 + Math.random() * 1.1,
        depth: 0.2 + Math.random() * 1.6,
        phase: Math.random() * TAU
      });
    }
    // 3D 星尘：跟着视角一起转，给"球形空间"一点体积感
    dust3d.length = 0;
    for (var d = 0; d < 64; d++) {
      var p = spherePoint(d, 96, 1.05 + Math.random() * 0.75);
      dust3d.push({
        x: p.x,
        y: p.y,
        z: p.z,
        size: 0.5 + Math.random() * 1.3,
        alpha: 0.12 + Math.random() * 0.4,
        phase: Math.random() * TAU
      });
    }
    starSeed++;
  }

  function drawBackdrop(time) {
    // 沉浸态：画布保持透明，透出整页 body 的深空底色与 CSS 星空层，
    // 只保留彩色光晕与画布内自转的星点，让星图真正「融进背景」。
    if (!immersive) {
      ctx.fillStyle = '#06070c';
      ctx.fillRect(0, 0, width, height);
    }

    var drift = Math.sin(view.yaw) * width * 0.02;
    var blobs = [
      { x: width * 0.36 + drift, y: height * 0.38, r: Math.max(width, height) * 0.52, rgb: accent, a: 0.11 },
      { x: width * 0.74 - drift * 1.4, y: height * 0.72, r: Math.max(width, height) * 0.46, rgb: '86,70,180', a: 0.12 },
      { x: width * 0.16 - drift, y: height * 0.82, r: Math.max(width, height) * 0.38, rgb: '24,120,150', a: 0.07 }
    ];
    /* 掉帧优化：光斑渐变此前每帧新建 3 个 createRadialGradient。配色/半径只在
       尺寸或强调色变化时变，缓存成离屏精灵，每帧只 drawImage + 平移 drift。 */
    var backdropKey = width + 'x' + height + ':' + accent;
    if (!backdropCache || backdropCache.key !== backdropKey) {
      backdropCache = { key: backdropKey, sprites: blobs.map(function(b) {
        var size = Math.ceil(b.r * 2);
        var off = document.createElement('canvas');
        off.width = size;
        off.height = size;
        var g2 = off.getContext('2d');
        var rg = g2.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        rg.addColorStop(0, 'rgba(' + b.rgb + ',' + b.a + ')');
        rg.addColorStop(0.55, 'rgba(' + b.rgb + ',' + (b.a * 0.32).toFixed(3) + ')');
        rg.addColorStop(1, 'rgba(' + b.rgb + ',0)');
        g2.fillStyle = rg;
        g2.fillRect(0, 0, size, size);
        return { canvas: off, r: b.r };
      }) };
    }
    for (var i = 0; i < blobs.length; i++) {
      var b = blobs[i];
      var sprite = backdropCache.sprites[i];
      ctx.drawImage(sprite.canvas, b.x - sprite.r, b.y - sprite.r, sprite.r * 2, sprite.r * 2);
    }

    /* 掉帧优化：140 颗背景星此前每颗一次 beginPath+arc+fill。按 alpha 量化到
       8 档分桶，同档合成一条 path 一次 fill——fill 次数 140 → ≤8。 */
    ctx.save();
    ctx.fillStyle = '#dfe6ff';
    var buckets = starBuckets;
    for (var bi = 0; bi < buckets.length; bi++) {
      buckets[bi].length = 0;
    }
    for (var s = 0; s < stars.length; s++) {
      var star = stars[s];
      var sx = ((star.x + view.yaw * 0.018 * star.depth) % 1 + 1) % 1 * width;
      var sy = star.y * height;
      var twinkle = 0.45 + 0.55 * Math.abs(Math.sin(time * 0.0006 + star.phase));
      var alpha = 0.16 + twinkle * 0.42 * (0.5 + star.depth * 0.3);
      // alpha 实际范围约 0.25~0.5：量化到 8 档（每档 1/32），桶中心还原接近原值
      var bucket = Math.min(7, Math.max(0, Math.round(alpha * 32) - 8));
      buckets[bucket].push(sx, sy, star.size * (0.7 + star.depth * 0.25));
    }
    for (var bi2 = 0; bi2 < buckets.length; bi2++) {
      var bucket2 = buckets[bi2];
      if (!bucket2.length) {
        continue;
      }
      ctx.globalAlpha = Math.min(1, (bi2 + 8) / 32);
      ctx.beginPath();
      for (var si = 0; si < bucket2.length; si += 3) {
        ctx.moveTo(bucket2[si] + bucket2[si + 2], bucket2[si + 1]);
        ctx.arc(bucket2[si], bucket2[si + 1], bucket2[si + 2], 0, TAU);
      }
      ctx.fill();
    }
    ctx.restore();

    // 暗角只在非沉浸态绘制：沉浸态已由整页背景统一，无需再压暗四角
    if (immersive) {
      return;
    }
    // 暗角渐变完全静态（只依赖尺寸），缓存对象，不再每帧新建
    var vignetteKey = width + 'x' + height;
    if (!vignetteCache || vignetteCache.key !== vignetteKey) {
      var vg = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.28,
        width / 2, height / 2, Math.max(width, height) * 0.72);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.55)');
      vignetteCache = { key: vignetteKey, gradient: vg };
    }
    ctx.fillStyle = vignetteCache.gradient;
    ctx.fillRect(0, 0, width, height);
  }

  /** 3D 星尘：与节点共用同一套旋转与透视，随视角一起转，形成体积感 */
  function drawDust(time) {
    var cy = Math.cos(view.yaw);
    var sy = Math.sin(view.yaw);
    var cp = Math.cos(view.pitch);
    var sp = Math.sin(view.pitch);
    /* 掉帧优化：星尘同背景星，按 alpha 分桶合成 path 批绘，64 次 fill → ≤8。 */
    ctx.save();
    ctx.fillStyle = '#dfe6ff';
    var dbuckets = dustBuckets;
    for (var dbi = 0; dbi < dbuckets.length; dbi++) {
      dbuckets[dbi].length = 0;
    }
    for (var i = 0; i < dust3d.length; i++) {
      var d = dust3d[i];
      var x1 = d.x * cy + d.z * sy;
      var z1 = -d.x * sy + d.z * cy;
      var y2 = d.y * cp - z1 * sp;
      var z2 = d.y * sp + z1 * cp;
      var depth = CAM_Z - z2;
      if (depth < 0.9) {
        continue;
      }
      var scale = focal / depth * view.zoom;
      var sx = width / 2 + dockShiftX + x1 * scale * xStretch;
      var sy2 = height / 2 + 4 - dockShift + y2 * scale;
      if (sx < -5 || sy2 < -5 || sx > width + 5 || sy2 > height + 5) {
        continue;
      }
      var twinkle = 0.65 + 0.35 * Math.sin(time * 0.0009 + d.phase);
      var dAlpha = d.alpha * twinkle;
      var bucket = Math.min(7, Math.max(0, Math.round(dAlpha * 12)));
      dbuckets[bucket].push(sx, sy2, d.size);
    }
    for (var db2 = 0; db2 < dbuckets.length; db2++) {
      var arr = dbuckets[db2];
      if (!arr.length) {
        continue;
      }
      ctx.globalAlpha = Math.min(1, (db2 + 0.5) / 12);
      ctx.beginPath();
      for (var di = 0; di < arr.length; di += 3) {
        ctx.moveTo(arr[di] + arr[di + 2], arr[di + 1]);
        ctx.arc(arr[di], arr[di + 1], arr[di + 2], 0, TAU);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // ======================= 纤维 =======================

  /**
   * 把世界坐标的三次贝塞尔采样点投影到屏幕。
   * 每条纤维由 3~5 条平行细线组成，才有参考视频里"光纤束"的密度。
   */
  function drawEdge(edge, dim) {
    var cy = Math.cos(view.yaw);
    var sy = Math.sin(view.yaw);
    var cp = Math.cos(view.pitch);
    var sp = Math.sin(view.pitch);

    function project(x, y, z) {
      var x1 = x * cy + z * sy;
      var z1 = -x * sy + z * cy;
      var y2 = y * cp - z1 * sp;
      var z2 = y * sp + z1 * cp;
      var depth = CAM_Z - z2;
      if (depth < 0.8) {
        depth = 0.8;
      }
      var scale = focal / depth * view.zoom;
      return {
        x: width / 2 + dockShiftX + x1 * scale * xStretch,
        // 必须和 projectNode 同步减去 dockShift：此前连线没跟着卡片上移，
        // 手机端一聚焦就出现"线断在半路"的问题
        y: height / 2 + 4 - dockShift + y2 * scale,
        d: depth
      };
    }

    var a = edge.a;
    var b = edge.b;
    updateEdgeCtrl(edge);
    var sa = project(a.x, a.y, a.z);
    var sb = project(b.x, b.y, b.z);
    var sc = project(edge.ctrl.x, edge.ctrl.y, edge.ctrl.z);
    /* 掉帧优化：命中检测用的折线点只在指针移动时生成，不再每帧为每条边
       分配 13 个对象。这里缓存本帧屏幕坐标，findHoveredLink 按需重建 points。 */
    edge.sa = sa;
    edge.sb = sb;
    edge.sc = sc;
    var depth = (sa.d + sb.d) / 2;
    var depthAlpha = clamp((5.5 - depth) / 2.2, 0.18, 1);
    var visibility = Math.min(a.alpha, b.alpha);
    var alpha = depthAlpha * (dim ? 0.14 : 1) * clamp(0.35 + visibility * 0.85, 0, 1)
      * Math.min(searchFade(a), searchFade(b));

    if ((sa.x < -120 && sb.x < -120) || (sa.x > width + 120 && sb.x > width + 120)) {
      return;
    }

    // 屏幕空间法向：让多条细线平行偏移，形成纤维束
    var dx = sb.x - sa.x;
    var dy = sb.y - sa.y;
    var len = Math.hypot(dx, dy) || 1;
    var nx = -dy / len;
    var ny = dx / len;

    var style = edge.style || DEFAULT_STYLE;
    var rgb = style.rgb;
    /* 线色按「层」定，不按两端头像色混（规范 §4）：一条线的含义是「集团校 / 同区县 /
       活动合作」，混色之后读不出含义，只会变成一条说不清的彩线。 */
    var front = style.alpha * (0.6 + edge.weight * 0.4);
    /* 掉帧优化：原来每帧为每条边 createLinearGradient + 两次 addColorStop，
       而渐变两端只差 20% 透明度（0.8 系数），肉眼几乎分辨不出。改为纯色 stroke，
       省掉满屏连线每帧几十次渐变对象分配——Canvas 创建渐变是重操作。 */
    ctx.save();
    ctx.strokeStyle = 'rgba(' + rgb + ',' + (front * alpha * 0.9).toFixed(3) + ')';
    // 虚线必须 butt，round 会把 dash 的两端补成圆头，节奏就糊了
    ctx.lineCap = style.dash ? 'butt' : 'round';
    if (style.dash) {
      ctx.setLineDash(style.dash);
    }
    var strands = edge.strands;
    var spread = style.layer === 'structure' ? 2.1 : 1.9;
    for (var i = 0; i < strands; i++) {
      var offset = (i - (strands - 1) / 2) * spread;
      var wobble = Math.sin(i * 2.1 + edge.weight * 6) * 1.1;
      ctx.lineWidth = style.width * (0.72 + edge.weight * 0.38);
      // 单股虚线不需要中间股那道额外高光，按基础透明度走即可
      ctx.globalAlpha = (style.dash
        ? 0.72
        : (0.5 + (i === Math.floor(strands / 2) ? 0.35 : 0))) * alpha;
      ctx.beginPath();
      ctx.moveTo(sa.x + nx * offset, sa.y + ny * offset);
      ctx.quadraticCurveTo(
        sc.x + nx * (offset + wobble),
        sc.y + ny * (offset + wobble),
        sb.x + nx * offset,
        sb.y + ny * offset
      );
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // 柔光层只给实线纤维：虚线若也叠这层 lighter，断续的点会被连成一条亮带，
    // 正是"扎眼"的来源之一。虚线保持干净的点状退在背景即可。
    if (!style.dash) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (0.05 + edge.weight * 0.07) * alpha;
      ctx.strokeStyle = 'rgba(' + rgb + ',0.6)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.quadraticCurveTo(sc.x, sc.y, sb.x, sb.y);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    /* 有向关系（规范 §2.2）：箭头画在**承办方**那一端，主办校一端点一个 3px 实心点。
       方向字段存的是主办校名字，所以先判断主办校是 a 还是 b。 */
    if (style.arrow && edge.link && edge.link.direction) {
      var hostIsA = edge.link.direction === a.name;
      var head = hostIsA ? sb : sa;
      var tail = hostIsA ? sa : sb;
      var qx1 = (1 - 0.84) * (1 - 0.84) * tail.x + 2 * (1 - 0.84) * 0.84 * sc.x + 0.84 * 0.84 * head.x;
      var qy1 = (1 - 0.84) * (1 - 0.84) * tail.y + 2 * (1 - 0.84) * 0.84 * sc.y + 0.84 * 0.84 * head.y;
      var vx = head.x - qx1;
      var vy = head.y - qy1;
      var vlen = Math.hypot(vx, vy) || 1;
      var ux = vx / vlen;
      var uy = vy / vlen;
      var tipX = head.x - ux * (a.radius || 8);
      var tipY = head.y - uy * (a.radius || 8);
      var size = 7;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (0.55 + edge.weight * 0.45) * alpha);
      ctx.strokeStyle = 'rgba(' + rgb + ',0.92)';
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tipX - ux * size - uy * size * 0.55, tipY - uy * size + ux * size * 0.55);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(tipX - ux * size + uy * size * 0.55, tipY - uy * size - ux * size * 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tail.x, tail.y, 3, 0, TAU);
      ctx.fillStyle = 'rgba(' + rgb + ',0.9)';
      ctx.fill();
      ctx.restore();
    }

    // 流动光点：沿纤维缓慢滑行，给静止画面一点生命
    for (var q = 0; q < edge.particles.length; q++) {
      var particle = edge.particles[q];
      var tt = ((time_now * particle.speed) + particle.t) % 1;
      var mt2 = 1 - tt;
      var pxw = mt2 * mt2 * a.x + 2 * mt2 * tt * edge.ctrl.x + tt * tt * b.x;
      var pyw = mt2 * mt2 * a.y + 2 * mt2 * tt * edge.ctrl.y + tt * tt * b.y;
      var pzw = mt2 * mt2 * a.z + 2 * mt2 * tt * edge.ctrl.z + tt * tt * b.z;
      var sp2 = project(pxw, pyw, pzw);
      var fade = Math.sin(tt * Math.PI);
      ctx.save();
      ctx.globalAlpha = 0.5 * alpha * fade;
      ctx.fillStyle = '#fff6ea';
      ctx.beginPath();
      ctx.arc(sp2.x, sp2.y, 1 + edge.weight * 1.1, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  // ======================= 节点 =======================

  function drawNode(node) {
    var radius = node.radius * node.scale;
    if (!(radius > 0.8)) {
      return;
    }
    var color = nodeColor(node);
    var isFocus = node === focusNode;
    var alpha = clamp(node.alpha * node.depthAlpha * searchFade(node), 0, 1);
    if (alpha < 0.02) {
      return;
    }

    // 1. 外层辉光：用头像主色，聚焦的头像再亮一档
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (isFocus ? 0.62 : 0.42) * alpha * (0.78 + node.hoverEase * 0.55);
    var glowR = radius * (isFocus ? 3.9 : 3.2);
    var sprite = glowSprite(color);
    ctx.drawImage(sprite, node.sx - glowR, node.sy - glowR, glowR * 2, glowR * 2);
    if (node.hoverEase > 0.02) {
      ctx.globalAlpha = 0.3 * node.hoverEase;
      ctx.drawImage(sprite, node.sx - glowR * 1.9, node.sy - glowR * 1.9, glowR * 3.8, glowR * 3.8);
    }
    ctx.restore();

    // 2. 头像本体
    var entry = node.avatar;
    ctx.save();
    ctx.globalAlpha = clamp(alpha + 0.15, 0, 1);
    ctx.beginPath();
    ctx.arc(node.sx, node.sy, radius, 0, TAU);
    ctx.closePath();
    ctx.clip();
    if (entry && entry.ready) {
      var image = entry.image;
      var size = Math.min(image.naturalWidth, image.naturalHeight);
      ctx.drawImage(
        image,
        (image.naturalWidth - size) / 2,
        (image.naturalHeight - size) / 2,
        size,
        size,
        node.sx - radius,
        node.sy - radius,
        radius * 2,
        radius * 2
      );
      if (node.depth > CAM_Z) {
        ctx.fillStyle = 'rgba(4,6,12,' + clamp((node.depth - CAM_Z) * 0.3, 0, 0.5).toFixed(3) + ')';
        ctx.fillRect(node.sx - radius, node.sy - radius, radius * 2, radius * 2);
      }
    } else {
      ctx.fillStyle = 'rgba(' + color + ',0.85)';
      ctx.fillRect(node.sx - radius, node.sy - radius, radius * 2, radius * 2);
      ctx.fillStyle = 'rgba(8,10,16,0.85)';
      ctx.font = '600 ' + Math.max(9, Math.round(radius * 0.9)) + 'px ' + FONT_STACK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(node.initial || '', node.sx, node.sy + 1);
    }
    ctx.restore();

    // 3. 描边：主色光圈；聚焦时再加一圈虚焦外环，明确"我就是中心"
    ctx.save();
    ctx.globalAlpha = clamp(alpha + 0.1, 0, 1);
    ctx.beginPath();
    ctx.arc(node.sx, node.sy, radius, 0, TAU);
    ctx.strokeStyle = 'rgba(' + color + ',' + (0.7 + node.hoverEase * 0.3).toFixed(2) + ')';
    ctx.lineWidth = Math.max(1, radius * 0.1);
    ctx.stroke();
    ctx.restore();

    if (isFocus || node.hoverEase > 0.02) {
      ctx.save();
      ctx.globalAlpha = isFocus ? 0.55 : node.hoverEase * 0.7;
      ctx.beginPath();
      ctx.arc(node.sx, node.sy, radius * (isFocus ? 1.55 : 1.34), 0, TAU);
      ctx.strokeStyle = 'rgba(' + color + ',0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * 头像下方的小字：成员名称，不显示学校。
   * 名称比头像宽时优先放下方，其次上方、右侧、左侧；都被占就跳过（悬停时除外）。
   *
   * 名字乱跳的两个来源都在这里掐掉：
   * 1. 排序键必须稳定。原来用 b.alpha - a.alpha，而 alpha 随自转 / 聚焦逐帧变化，
   *    一旦两名成员 alpha 交叉就整组重排，标签选位顺序跟着翻转 → 名字乱跳。
   *    现在除 focus / hover 两个特权节点外，一律按 name 固定顺序，自转不再影响次序。
   * 2. 候选槽位有黏性。节点记住上帧选中的 slot，只要它还合法（不越界、不撞人 / 不撞其他标签）
   *    就继续用；只有失效才另找。再对标签的像素位置做帧间插值，槽位万一切换也是平滑滑动。
   */
  var labelRects = [];

  function drawLabels() {
    labelRects.length = 0;
    var ordered = nodes.slice().sort(function(a, b) {
      if (a === focusNode) return -1;
      if (b === focusNode) return 1;
      if (a === hovered || a === focused) return -1;
      if (b === hovered || b === focused) return 1;
      // 稳定排序：名字固定次序，不再随 alpha 翻转
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });

    var occupied = [];
    for (var o = 0; o < nodes.length; o++) {
      var other = nodes[o];
      var r = Math.max(6, other.radius * other.scale);
      occupied.push({ node: other, x: other.sx - r, y: other.sy - r, w: r * 2, h: r * 2 });
    }

    function hits(rect, node) {
      for (var r = 0; r < labelRects.length; r++) {
        var placed = labelRects[r];
        if (rect.x < placed.x + placed.w && rect.x + rect.w > placed.x
          && rect.y < placed.y + placed.h && rect.y + rect.h > placed.y) {
          return true;
        }
      }
      for (var n = 0; n < occupied.length; n++) {
        var block = occupied[n];
        if (block.node === node) {
          continue;
        }
        if (rect.x < block.x + block.w && rect.x + rect.w > block.x
          && rect.y < block.y + block.h && rect.y + rect.h > block.y) {
          return true;
        }
      }
      return false;
    }

    for (var i = 0; i < ordered.length; i++) {
      var node = ordered[i];
      if (node.alpha < 0.24) {
        continue;
      }
      var text = node.name;
      if (!text) {
        continue;
      }
      var narrow = width < 600;
      var isFocus = node === focusNode;
      var size = clamp(node.radius * 0.34, narrow ? 10 : 11, isFocus ? 18 : 15);
      var maxLength = narrow ? 7 : 10;
      if (text.length > maxLength) {
        text = text.slice(0, maxLength - 1) + '…';
      }

      ctx.save();
      ctx.font = (isFocus ? '600 ' : '500 ') + size.toFixed(1) + 'px ' + FONT_STACK;
      var textWidth = ctx.measureText(text).width;
      var gap = Math.max(6, node.radius * node.scale) + 7;
      var rect = null;
      var x = 0;
      var y = 0;
      var candidates = [
        { x: node.sx - textWidth / 2, y: node.sy + gap + size },
        { x: node.sx - textWidth / 2, y: node.sy - gap - 1 },
        { x: node.sx + gap, y: node.sy + size * 0.34 },
        { x: node.sx - gap - textWidth, y: node.sy + size * 0.34 }
      ];
      // 按「上帧槽位优先」重排候选：槽位不变时标签稳定停在原位，自转 / 深度变化
      // 不再让它在下/上/右/左之间反复横跳。上帧槽位失效时才依次尝试其他三个。
      var order = [0, 1, 2, 3];
      if (node.labelSlot > 0 && node.labelSlot < 4) {
        order.splice(node.labelSlot, 1);
        order.unshift(node.labelSlot);
      }
      var chosenSlot = -1;
      for (var oi = 0; oi < order.length; oi++) {
        var ci = order[oi];
        var cand = candidates[ci];
        if (cand.x < 10 || cand.x + textWidth > width - 10
          || cand.y < size + 8 || cand.y > height - 10) {
          continue;
        }
        var box = { x: cand.x - 3, y: cand.y - size, w: textWidth + 6, h: size * 1.4 };
        if (!hits(box, node)) {
          rect = box;
          x = cand.x;
          y = cand.y;
          chosenSlot = ci;
          break;
        }
      }
      if (!rect) {
        if (node.alpha < 0.7 && node !== focusNode) {
          ctx.restore();
          continue;
        }
        x = clamp(node.sx - textWidth / 2, 10, Math.max(10, width - textWidth - 10));
        y = clamp(node.sy + gap + size, size + 8, height - 10);
        chosenSlot = 0;
      }
      var prevSlot = node.labelSlot;
      node.labelSlot = chosenSlot;
      /* 名字必须贴着头像走：插值只作用在「相对头像的偏移」上，不作用在绝对坐标上。
         快速拖动 / 自转时 node.sx/sy 每帧变化，名字用同一帧的头像位置加偏移，
         所以不会再比头像慢半拍；只有槽位切换（避让别的头像）时偏移才平滑滑动。 */
      var targetOX = x - node.sx;
      var targetOY = y - node.sy;
      if (node.reveal < 1 || node.labelOX == null || node.labelOY == null || prevSlot !== chosenSlot) {
        node.labelOX = targetOX;
        node.labelOY = targetOY;
      } else {
        var dx = (targetOX - node.labelOX) * 0.26;
        var dy = (targetOY - node.labelOY) * 0.26;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 11) {
          dx = dx / dist * 11;
          dy = dy / dist * 11;
        }
        node.labelOX += dx;
        node.labelOY += dy;
      }
      node.labelX = node.sx + node.labelOX;
      node.labelY = node.sy + node.labelOY;
      rect = { x: node.labelX - 3, y: node.labelY - size, w: textWidth + 6, h: size * 1.4 };
      labelRects.push(rect);
      /* 调试钩子：默认不存在；测试注入数组后可核对名字相对头像的偏移是否跟手。 */
      var dbg = window.__NUCMA_NETWORK_DEBUG__;
      if (dbg && dbg.length < 4000) {
        dbg.push({ name: node.name, slot: node.labelSlot,
          sx: node.sx, sy: node.sy, lx: node.labelX, ly: node.labelY });
      }

      /* 名字跟随头像的入场进度一起从无到有：node.reveal 是头像 scale 用的同一条
         easeOutBack 进度。它在 revealT<=0 时是 0.001（几乎全透明），完成后到 1。
         乘进来后名字不会再「先于头像满亮出现」，与头像同步。 */
      var revealFade = clamp(node.reveal, 0, 1);
      if (revealFade < 0.02) {
        ctx.restore();
        continue;
      }
      var labelAlpha = clamp(node.alpha * searchFade(node) * (isFocus ? 1 : 0.88) + 0.1 * searchFade(node), 0, 1) * revealFade;
      ctx.globalAlpha = labelAlpha;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      // 不用 shadowBlur：它是 canvas 里最重的操作之一，全屏几十个标签每帧模糊会明显掉帧；
      // 浅色文字在深空底上本来就可读，直接纯色填充即可
      ctx.shadowBlur = 0;
      ctx.fillStyle = isFocus
        ? 'rgba(255,255,255,1)'
        : 'rgba(233,236,245,0.94)';
      ctx.fillText(text, node.labelX, node.labelY);
      ctx.restore();
    }
  }

  // ======================= 动画与主循环 =======================

  var time_now = 0;

  /** 每帧把节点朝目标位置收一点：既做布局过渡，也做"聚焦"的推拉动画 */
  function stepMotion(delta) {
    var k = clamp(delta / 190, 0.05, 1);
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      node.x += (node.tx - node.x) * k;
      node.y += (node.ty - node.y) * k;
      node.z += (node.tz - node.z) * k;
      node.worldR += (node.targetR - node.worldR) * k;
      node.alpha += (node.targetAlpha - node.alpha) * k;
    }
    view.zoom += (zoomTarget - view.zoom) * k;
    dockShift += (dockShiftTarget - dockShift) * k;
    dockShiftX += (dockShiftXTarget - dockShiftX) * k;
  }

  function draw() {
    if (!width || !height) {
      return;
    }
    var time = now();
    time_now = time;
    ctx.clearRect(0, 0, width, height);

    drawBackdrop(time);
    drawDust(time);

    for (var i = 0; i < nodes.length; i++) {
      projectNode(nodes[i]);
    }

    for (var k = 0; k < nodes.length; k++) {
      var node = nodes[k];
      var appear = 1;
      if (revealAt) {
        // 变量名不能叫 t：会遮蔽模块级的 i18n 函数 t()，星图为空时画兜底文案就会抛错
        var revealT = clamp((time - revealAt - node.delay) / REVEAL_DURATION, 0, 1);
        appear = revealT <= 0 ? 0.001 : easeOutBack(revealT);
      }
      /* 名字要与头像同步：把入场进度 appear 记到 node.reveal，drawLabels 据此淡入。
         否则头像从 scale 0 长大，名字却一上来就是满不透明度，看着像名字「先到」、
         再从左上滑到头像旁——名字必须跟着自己的头像一起从无到有。 */
      node.reveal = appear;
      var hoverTarget = (node === hovered || node === focused || node === focusNode) ? 1 : 0;
      if (prefersReducedMotion()) {
        node.hoverEase = hoverTarget;
      } else {
        node.hoverEase += (hoverTarget - node.hoverEase) * 0.2;
      }
      node.scale = appear * (1 + node.hoverEase * 0.12);
    }

    // 纤维：远的先画，近的后画；聚焦时只亮与中心有关的那几条
    var orderedEdges = edges.slice().sort(function(a, b) {
      return (b.a.depth + b.b.depth) - (a.a.depth + a.b.depth);
    });
    var highlight = hovered || focused || focusNode;
    for (var e = 0; e < orderedEdges.length; e++) {
      var edge = orderedEdges[e];
      var dim = false;
      if (highlight) {
        dim = edge.a !== highlight && edge.b !== highlight;
      }
      if (edge === hoveredLink) {
        continue;
      }
      if (hoveredLink) {
        dim = true;
      }
      drawEdge(edge, dim);
    }
    if (hoveredLink) {
      drawEdge(hoveredLink, false);
    }

    // 按 depth 降序绘制（远的先画、近的后画）；聚焦节点额外排到最后，保证永远不被其他成员盖住
    var orderedNodes = nodes.slice().sort(function(a, b) {
      if (a === focusNode) return 1;
      if (b === focusNode) return -1;
      return b.depth - a.depth;
    });
    for (var n = 0; n < orderedNodes.length; n++) {
      drawNode(orderedNodes[n]);
    }

    drawLabels();

    // 没有任何成员时给一句明确的空状态
    if (!nodes.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = '500 14px ' + FONT_STACK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('network.noMatch'), width / 2, height / 2);
    }
  }

  function requestDraw() {
    if (frame) {
      return;
    }
    draw();
  }

  function schedule() {
    if (frame || !active || !inView || document.hidden) {
      return;
    }
    lastTime = 0;
    frame = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  }

  function tick(time) {
    frame = null;
    var delta = lastTime ? Math.min(64, time - lastTime) : 16;
    lastTime = time;

    if (!pointer.dragging) {
      if (Math.abs(spinVX) > 0.000004 || Math.abs(spinVY) > 0.000004) {
        view.yaw += spinVX * delta;
        view.pitch += spinVY * delta;
        /* 按时间归一化衰减：0.955 是 60fps（16.7ms/帧）的每帧系数，
           换算到任意 delta 后高刷/低帧手感一致，不再随帧率变化。 */
        var decay = Math.pow(0.955, delta / 16.667);
        spinVX *= decay;
        spinVY *= decay;
      } else {
        spinVX = 0;
        spinVY = 0;
      }
      if (autoSpin && !prefersReducedMotion()) {
        view.yaw += AUTO_SPIN * delta * (focusNode ? FOCUS_SPIN_RATIO : 1);
      }
      view.pitch = wrapAngle(view.pitch);
    }

    stepMotion(delta);
    draw();
    if (!prefersReducedMotion()) {
      schedule();
    }
  }

  // ======================= 命中检测 =======================

  function findHovered() {
    var best = null;
    var bestDistance = Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.depth > CAM_Z + 1.0 || node.alpha < 0.22) {
        continue;
      }
      var dx = pointer.x - node.sx;
      var dy = pointer.y - node.sy;
      var distance = Math.sqrt(dx * dx + dy * dy);
      var hit = Math.max(9, node.radius * node.scale + 6);
      if (distance <= hit && distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best;
  }

  function hideTip() {
    cancelTipHide();
    if (tip) {
      tip.hidden = true;
    }
    syncRelRow(null);
  }

  /* 指针从画布挪到卡片里的「来源链接」上，必然先触发一次 canvas 的 pointerleave。
     立刻隐藏的话那条链接永远点不到，于是给 240ms 的宽限：期间指针落到卡片上就取消隐藏。 */
  var tipHideTimer = 0;

  function cancelTipHide() {
    if (tipHideTimer) {
      window.clearTimeout(tipHideTimer);
      tipHideTimer = 0;
    }
  }

  function hideTipSoon() {
    cancelTipHide();
    tipHideTimer = window.setTimeout(function() {
      tipHideTimer = 0;
      hideTip();
    }, 240);
  }

  function hideLinkTip() {
    if (linkTipEl) {
      linkTipEl.hidden = true;
    }
  }

  function findHoveredLink() {
    if (!linkPaths.length) {
      return null;
    }
    var best = null;
    var bestDistance = Infinity;
    for (var i = 0; i < linkPaths.length; i++) {
      var item = linkPaths[i];
      if (item.a.alpha < 0.3 || item.b.alpha < 0.3) {
        continue;
      }
      var tolerance = 4 + item.weight * 4;
      var limit = tolerance * tolerance;
      // 按需重建折线点（原来是每帧在 drawEdge 里为所有边生成，白做 390+ 次/帧）
      if (!item.sa || !item.sb || !item.sc) {
        continue;
      }
      var points = item.points;
      if (!points.length) {
        for (var p = 0; p <= CURVE_SAMPLES; p++) {
          points.push({ x: 0, y: 0 });
        }
      }
      for (var p2 = 0; p2 <= CURVE_SAMPLES; p2++) {
        var curveT = p2 / CURVE_SAMPLES;
        var mt = 1 - curveT;
        points[p2].x = mt * mt * item.sa.x + 2 * mt * curveT * item.sc.x + curveT * curveT * item.sb.x;
        points[p2].y = mt * mt * item.sa.y + 2 * mt * curveT * item.sc.y + curveT * curveT * item.sb.y;
      }
      for (var j = 1; j < points.length; j++) {
        var distance = pointSegmentDistance(
          pointer.x, pointer.y, points[j - 1].x, points[j - 1].y, points[j].x, points[j].y
        );
        if (distance <= limit && distance < bestDistance) {
          bestDistance = distance;
          best = item;
        }
      }
    }
    return best;
  }

  function pointSegmentDistance(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) {
      var ox = px - x1;
      var oy = py - y1;
      return ox * ox + oy * oy;
    }
    var segT = ((px - x1) * dx + (py - y1) * dy) / lengthSquared;
    segT = segT < 0 ? 0 : (segT > 1 ? 1 : segT);
    var ex = px - (x1 + segT * dx);
    var ey = py - (y1 + segT * dy);
    return ex * ex + ey * ey;
  }

  /** 连线提示：谁和谁、哪类关联、多强、模型为什么这么判断 */
  /* 来源权威度：政府/教委网站 > 高校 > 其余。同一对关系可能挂着好几条依据，
     卡片只放一条，那就得放最硬的那条 —— 随手排第一的公众号链接说服力远不如区教委名单。 */
  var SOURCE_TIERS = ['.gov.cn', '.edu.cn', '.org.cn', '.org', '.com'];

  function authorityRank(url) {
    var host = '';
    try {
      host = new URL(url).host || '';
    } catch (e) {
      return SOURCE_TIERS.length + 1;
    }
    for (var i = 0; i < SOURCE_TIERS.length; i++) {
      if (host.slice(-SOURCE_TIERS[i].length) === SOURCE_TIERS[i]) {
        return i;
      }
    }
    return SOURCE_TIERS.length;
  }

  /** 挑一条最权威、且带链接的依据；全都只有标题没有链接就返回 null（调用方只写「已核实」） */
  function bestEvidence(relation) {
    var list = evidenceOf(relation);
    var best = null;
    var bestRank = 99;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || !item.url) {
        continue;
      }
      var rank = authorityRank(item.url);
      if (rank < bestRank) {
        best = item;
        bestRank = rank;
      }
    }
    if (!best) {
      return null;
    }
    var host = '';
    try {
      host = new URL(best.url).host;
    } catch (e) {
      host = '';
    }
    return { url: best.url, title: best.title || '', host: host };
  }

  /** 来源行（规范 §3.1 第四行）：已核实 · 权威域名 / 模型推断 / 未提供来源 */
  function sourceText(link) {
    if (!link) {
      return '';
    }
    if (link.verified || link.source === 'local-dict' || link.source === 'local') {
      var pick = bestEvidence(link);
      return pick && pick.host ? t('network.verified') + ' \u00b7 ' + pick.host
        : t('network.verified');
    }
    if (link.source === 'ai') {
      return t('network.inferred');
    }
    return t('network.noSource');
  }

  /** 共同点标签（最多 3 个，第 4 个起折叠成 +N，title 里保留全量） */
  function appendPoints(host, list) {
    if (!list || !list.length) {
      return;
    }
    var row = document.createElement('p');
    row.className = 'member-network-tip-points';
    var shown = list.slice(0, 3);
    shown.forEach(function(item) {
      var chip = document.createElement('span');
      var tone = (item && item.tone) ? ' is-' + item.tone : '';
      chip.className = 'member-network-tip-tag' + tone;
      chip.textContent = pointText(item);
      row.appendChild(chip);
    });
    if (list.length > 3) {
      var more = document.createElement('span');
      more.className = 'member-network-tip-tag is-more';
      more.textContent = t('network.morePoints', list.length - 3);
      more.setAttribute('title', list.map(pointText).join(' / '));
      row.appendChild(more);
    }
    host.appendChild(row);
  }

  function evidenceOf(relation) {
    return relation && Array.isArray(relation.evidence) ? relation.evidence : [];
  }

  /* 来源行：规范要求「可点新窗口」。之前整行是纯文本，等于把唯一的核实入口做成了死字：
     结构关系本来就靠公开来源撑腰，不给链接这条线就只能是「模型说的」。 */
  function sourceAnchor(relation, pick) {
    var a = document.createElement('a');
    a.className = 'member-network-tip-src is-link';
    a.href = pick.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    // 一行只放得下域名：卡片里空间紧，写「已核实 · www.cq.gov.cn」会把行挤满
    a.textContent = (pick.host || sourceText(relation)) + ' \u2197';
    a.title = (pick.title ? t('network.verified') + ' \u00b7 ' + pick.title : sourceText(relation));
    return a;
  }

  function sourceLine(relation) {
    var text = sourceText(relation);
    // 只在「已核实」时给链接：模型推断的条目挂个链接反而像背书
    var pick = (relation && (relation.verified || relation.source === 'local-dict'
      || relation.source === 'local')) ? bestEvidence(relation) : null;
    if (!pick || !pick.url) {
      var plain = document.createElement('p');
      plain.className = 'member-network-tip-src';
      plain.textContent = text;
      /* 本地字典里的依据只有出处名（如「沙坪坝区政府部门预算」）没有链接，
         那也留着当悬停提示，总比只写一个「已核实」强 */
      var held = evidenceOf(relation)[0];
      if (held && held.title) {
        plain.title = held.title;
      }
      return plain;
    }
    return sourceAnchor(relation, pick);
  }

  /* 强度条（规范 §3.1 第 1 行）：3 格，≥0.7 三格、≥0.45 两格、其余一格 */
  function strengthBar(strength) {
    var bar = document.createElement('span');
    var level = strengthLevel(strength);
    bar.className = 'member-network-tip-bar is-' + level;
    bar.setAttribute('aria-hidden', 'true');
    var filled = level === 'strong' ? 3 : (level === 'medium' ? 2 : 1);
    for (var i = 0; i < 3; i++) {
      var cell = document.createElement('i');
      if (i < filled) {
        cell.className = 'is-on';
      }
      bar.appendChild(cell);
    }
    return bar;
  }

  function renderLinkTip() {
    if (!linkTipEl) {
      return;
    }
    if (!hoveredLink) {
      hideLinkTip();
      return;
    }
    var link = hoveredLink.link;
    var strength = normalizedStrength(link);
    while (linkTipEl.firstChild) {
      linkTipEl.removeChild(linkTipEl.firstChild);
    }

    var head = document.createElement('div');
    head.className = 'member-network-link-tip-head';
    var pair = document.createElement('strong');
    /* 有向关系写「主办 → 承办」，无向写「A ↔ B」（规范 §3.2） */
    if (link.direction) {
      pair.textContent = link.direction === link.b.name
        ? link.b.name + ' \u2192 ' + link.a.name
        : link.a.name + ' \u2192 ' + link.b.name;
    } else {
      pair.textContent = link.a.name + ' \u2194 ' + link.b.name;
    }
    head.appendChild(pair);
    var tag = document.createElement('em');
    tag.textContent = (CATEGORY_LABELS[link.category] || t('network.linkFallback'))
      + ' \u00b7 ' + strengthLabel(strength);
    head.appendChild(tag);
    linkTipEl.appendChild(head);

    /* 本地兜底那几类（同校 / 同区县 / 同组）本来就是标签说清的事，
       再补一句「同一区县内的教研与活动常有交集」等于什么都没说，索性不写 */
    if (link.reason && affinityShowReason) {
      var note = document.createElement('p');
      note.className = 'member-network-link-tip-reason';
      note.textContent = link.reason;
      linkTipEl.appendChild(note);
    }

    var src = document.createElement('p');
    src.className = 'member-network-link-tip-src';
    src.textContent = sourceText(link);
    linkTipEl.appendChild(src);

    linkTipEl.hidden = false;
    positionFloating(linkTipEl);
  }

  /** 浮层跟随鼠标，并夹在区块可视范围内，避免贴边溢出 */
  function positionFloating(element) {
    var canvasRect = canvas.getBoundingClientRect();
    var sectionRect = section.getBoundingClientRect();
    var left = (canvasRect.left - sectionRect.left) + pointer.x + 14;
    var top = (canvasRect.top - sectionRect.top) + pointer.y + 16;
    var maxLeft = section.clientWidth - element.offsetWidth - 10;
    var maxTop = section.clientHeight - element.offsetHeight - 10;
    element.style.left = clamp(left, 10, Math.max(10, maxLeft)) + 'px';
    element.style.top = clamp(top, 10, Math.max(10, maxTop)) + 'px';
  }

  /** 两个人之间的那条关系（没有直接连线就返回 null） */
  function relationBetween(a, b) {
    if (!a || !b || a === b) {
      return null;
    }
    for (var i = 0; i < relations.length; i++) {
      var relation = relations[i];
      if ((relation.a === a && relation.b === b) || (relation.a === b && relation.b === a)) {
        return relation;
      }
    }
    return null;
  }

  function nodeByName(name) {
    if (!name) {
      return null;
    }
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].name === name) {
        return nodes[i];
      }
    }
    return null;
  }

  /**
   * 星图与关系卡指向同一个人：悬停头像 → 卡片里对应那行亮起，悬停关系行 → 头像发光。
   * 两边都按 data-member-name 对号，不依赖 DOM 顺序。
   */
  function syncRelRow(node) {
    if (!affinityEl) {
      return;
    }
    var rows = affinityEl.querySelectorAll('.mn-rel-row');
    var name = node && node.name ? node.name : '';
    for (var i = 0; i < rows.length; i++) {
      var hit = !!name && rows[i].getAttribute('data-member-name') === name;
      // 亮的是整行（含下方的来源链接），只亮上半截会像没选中
      var item = rows[i].closest ? rows[i].closest('.mn-rel-item') : null;
      (item || rows[i]).classList.toggle('is-hover', hit);
    }
  }

  /**
   * 悬停提示：名字 + 与当前聚焦成员的具体关联（类别 · 强度 + 判断依据）。
   * 全员视图下没有「与谁」这个参照，退一步只写「几组关联」；
   * 有聚焦但这两人之间没有直接连线时直接说「未发现关联」——
   * 用户在星图上找不到线时，最想知道的正是这句。
   * 星图上依旧不出现学校名：学校名统一写在关系卡里。
   */
  function renderTip() {
    if (!tip) {
      return;
    }
    var target = hovered || focused;
    if (!target || !target.name) {
      hideTip();
      return;
    }

    while (tip.firstChild) {
      tip.removeChild(tip.firstChild);
    }
    var row = document.createElement('span');
    row.className = 'member-network-tip-row';
    var nameEl = document.createElement('strong');
    nameEl.className = 'member-network-tip-name';
    nameEl.textContent = target.name;
    row.appendChild(nameEl);

    var relation = relationBetween(target, focusNode);
    var facts = describeRelation(relation, target);
    var metaText = facts.metaText;
    var reasonText = facts.reasonText;
    if (!relation) {
      if (focusNode && target !== focusNode) {
        metaText = t('network.noLink');
      } else {
        var count = relationsOf(target).length;
        metaText = count ? t('network.groups', count) : '';
      }
    }
    if (metaText) {
      var meta = document.createElement('em');
      meta.className = 'member-network-tip-meta' + (relation
        ? ' is-' + strengthLevel(relation.strength)
        : ' is-muted');
      meta.textContent = metaText;
      row.appendChild(meta);
    }
    if (relation) {
      row.appendChild(strengthBar(relation.strength));
      /* 整张卡片跟着强度换色：强=金、中=绿、弱=朱红，不用读文字也知道这条关系有多近 */
      tip.className = 'member-network-tip is-' + strengthLevel(relation.strength);
    } else {
      tip.className = 'member-network-tip';
    }
    tip.appendChild(row);

    /* 没有两两关系时，成员自己的档案里也可能藏着一条结构关系 —— 比如大足一中承办巴蜀
       云校班，但巴蜀中学不是联盟成员、画不出线。这种同样按关系名高亮，别埋成一行灰字。 */
    var archiveKind = null;
    var plainTags = [];
    if (!relation) {
      var archive = target.archive || [];
      for (var ai = 0; ai < archive.length; ai++) {
        var entry = archiveEntry(archive[ai]);
        if (entry) {
          if (!archiveKind) {
            archiveKind = entry;
          }
        } else if (typeof archive[ai] === 'string') {
          plainTags.push(archive[ai]);
        }
      }
    }

    /* 第 2 行：结构关系 = 高亮的关系名 + 挂牌到哪一所；
       其余关系仍挂共同点标签，两样都没有就不写这一块 */
    if (facts.kind) {
      appendKind(tip, facts.kind.kind, facts.kindLine);
    } else if (archiveKind) {
      appendKind(tip, archiveKind.kind, archiveKind.line);
    } else {
      appendPoints(tip, relation ? relation.points : plainTags);
    }

    if (reasonText) {
      var why = document.createElement('p');
      why.className = 'member-network-tip-reason';
      why.textContent = reasonText;
      tip.appendChild(why);
    }

    /* 末行：来源（已核实 / 模型推断 / 未提供来源），有公开链接就做成可点 */
    if (relation) {
      tip.appendChild(sourceLine(relation));
    }

    tip.hidden = false;
    var canvasRect = canvas.getBoundingClientRect();
    var sectionRect = section.getBoundingClientRect();
    var left = (canvasRect.left - sectionRect.left) + target.sx;
    var top = (canvasRect.top - sectionRect.top) + target.sy;
    var maxLeft = section.clientWidth - tip.offsetWidth - 8;
    tip.style.left = clamp(left - tip.offsetWidth / 2, 8, Math.max(8, maxLeft)) + 'px';
    /* 卡片比原来的名字气泡高，贴近顶部的头像会把它顶出区块：改挂到头像下方 */
    var above = top - tip.offsetHeight - 12 - target.radius;
    tip.style.top = (above < 4 ? top + target.radius + 10 : above) + 'px';
    syncRelRow(target);
  }

  /**
   * 点击头像的两段式：
   * 第一次 = 以他为中心亮关系网；再点同一个 = 打开工作证。
   */
  function activateNode(node) {
    if (!node) {
      setFocus(null);
      return;
    }
    if (focusNode === node) {
      openBadge(node);
      return;
    }
    setFocus(node);
  }

  function openBadge(node) {
    if (!node || !node.card) {
      return;
    }
    if (node.trigger) {
      node.trigger.click();
      return;
    }
    if (node.card.tagName === 'A' && node.card.href) {
      window.open(node.card.href, '_blank', 'noopener');
    }
  }

  function resize() {
    var rect = canvas.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width));
    height = Math.max(1, Math.round(rect.height));
    var nextDpr = clamp(window.devicePixelRatio || 1, 1, 2);
    canvas.width = Math.round(width * nextDpr);
    canvas.height = Math.round(height * nextDpr);
    ctx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);
    focal = Math.min(width, height) * FOCAL_RATIO;
    var aspect = width / Math.max(1, height);
    xStretch = clamp(1 + (aspect - 1) * 0.62, 1, 1.78);
    if (!stars.length || starSeed === 0) {
      initStars();
    }
    // 旋屏 / 断点切换后画布宽高比变了，星图半径要跟着重排，否则边缘头像会被裁
    if (nodes.length) {
      layoutTargets();
    }
    // 断点切换（手机横竖屏 / 旋屏）会改变关系卡形态，展开高度与浮钮让位跟着重算
    syncRelOpenHeight();
    syncDockLift();
    updateDockShift();
    requestDraw();
  }

  // —— 沉浸态：进入关系网后整页切夜色，退出时恢复 ——

  /**
   * 直接落明暗主题值（不依赖 main.js 内部的 applyTheme）。
   * 只改 DOM 上的 data-theme / data-color-scheme / class，不写任何存储：
   * 主题偏好仍由用户主动操作（main.js）或服务端管理，沉浸态只是视觉上的临时覆盖，
   * 避免污染用户原始偏好、导航离开后主题错乱。
   * animate 为真时复用 main.js 的 theme-transitioning 类做整页颜色过渡。
   */
  function beginThemeTransition() {
    if (prefersReducedMotion()) {
      return;
    }
    var root = document.documentElement;
    root.classList.add('theme-transitioning');
    window.clearTimeout(themeTransitionTimer);
    themeTransitionTimer = window.setTimeout(function() {
      root.classList.remove('theme-transitioning');
    }, 480);
  }

  function forceTheme(actual, animate) {
    var root = document.documentElement;
    if (animate) {
      beginThemeTransition();
    }
    root.setAttribute('data-theme', actual);
    root.setAttribute('data-color-scheme', actual);
    root.classList.remove('light', 'dark');
    root.classList.add(actual);
    // 同步主题切换按钮的按压态（main.js 内部状态，这里手动对齐避免图标与 aria 脱节）
    var toggles = document.querySelectorAll('#themeToggle, [data-theme-toggle]');
    for (var i = 0; i < toggles.length; i++) {
      toggles[i].setAttribute('aria-pressed', String(actual === 'dark'));
    }
  }

  function enterImmersive() {
    if (immersive) {
      return;
    }
    immersive = true;
    immersivePrevTheme = document.documentElement.getAttribute('data-theme') === 'dark'
      ? 'dark' : 'light';
    // 顺序有讲究：先挂过渡类、再切主题、最后落沉浸类。
    // 反过来做的话，深空底色会在过渡生效前先跳变，进出星图各闪一下。
    beginThemeTransition();
    if (immersivePrevTheme !== 'dark') {
      forceTheme('dark', false);
    }
    document.documentElement.classList.add('is-network-immersive');
    // 沉浸态会抬高画布高度，等 CSS 生效后按新尺寸重排画布与节点投影
    window.requestAnimationFrame(function() {
      resize();
    });
  }

  // restoreTheme：退出时是否把主题恢复到进入前的值。
  // 沉浸期间主题按钮已收起，data-theme 只可能被动过（系统偏好变更），
  // 所以这里照旧只在值不同时才回写，避免无意义地重设一遍属性。
  function exitImmersive(restoreTheme) {
    if (!immersive) {
      return;
    }
    immersive = false;
    beginThemeTransition();
    if (restoreTheme && immersivePrevTheme !== document.documentElement.getAttribute('data-theme')) {
      forceTheme(immersivePrevTheme, false);
    }
    document.documentElement.classList.remove('is-network-immersive');
    window.requestAnimationFrame(function() {
      resize();
    });
  }

  var viewSwitchTimer = null;

  function setMode(mode, persist) {
    var network = mode === 'network' || mode === 'globe';
    if (network === active) {
      return;
    }
    active = network;
    if (persist) {
      storeMode(network ? 'network' : 'grid');
    }
    // 按钮按压态立即反馈，DOM 切换等退出动画播完再做
    buttons.forEach(function(button) {
      var selected = (button.getAttribute('data-member-view') === 'network') === network;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });

    window.clearTimeout(viewSwitchTimer);
    // 需要动画的旧视图：进星图时是网格列表，回网格时是全屏星图
    var leavingEl = network ? container : section;
    if (!prefersReducedMotion() && leavingEl) {
      replayEnter(leavingEl, network ? 'is-grid-leaving' : 'is-leaving');
    }

    function commit() {
      section.hidden = !network;
      if (container) {
        container.classList.toggle('is-network-view', network);
      }
      if (network) {
        canvas.setAttribute('aria-label', describeNetwork());
        // 重进星图：清掉上次的标签位置缓存，否则名字会从离开前的屏幕坐标滑过来（拖影）
        for (var li = 0; li < nodes.length; li++) {
          nodes[li].labelX = null;
          nodes[li].labelY = null;
          nodes[li].labelOX = null;
          nodes[li].labelOY = null;
          nodes[li].labelSlot = -1;
        }
        // 先让入场动画与整页明暗在同一帧起步：replayEnter 里的 offsetWidth 会强制同步布局，
        // 若排在 resize / loadAffinity / 画布循环之后，新视图首帧会被这些重活顶掉 ~200ms，
        // 观感就是「旧视图淡出后空一段才见新视图」。DOM 状态 + class 先落，重活推到下一帧。
        replayEnter(section, 'is-entering');
        enterImmersive();
        window.requestAnimationFrame(function() {
          resize();
          /* N21：补拉挂起的 AI 关系。数据先到、用户后切网格→网络时在这里触发；
             aiLoaded 幂等，重复进入不会重复请求。nodes 为空说明数据还没来，
             setCards 里 active 已是 true 会正常走 loadAffinity。 */
          if (nodes.length) {
            loadAffinity();
          }
          revealAt = now();
          schedule();
        });
      } else {
        stopLoop();
        hovered = null;
        focused = null;
        hoveredLink = null;
        hideTip();
        hideLinkTip();
        // 回网格视图时把关系卡一起收起来：下次进关系网是全新的一张图，不该带着上个人
        renderRelationDock(null);
        replayEnter(container, 'is-grid-entering');
        exitImmersive(true);
      }
    }

    if (!prefersReducedMotion()) {
      viewSwitchTimer = window.setTimeout(commit, 140);
    } else {
      commit();
    }
  }

  /**
   * 视图切换的入场动效：加一次性 class 触发 CSS animation，结束即移除。
   * 移除是必须的——否则第二次切换时 class 已存在，动画不会重播。
   */
  function replayEnter(element, className) {
    if (!element || prefersReducedMotion()) {
      return;
    }
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
    window.setTimeout(function() {
      element.classList.remove(className);
    }, 460);
  }

  function describeNetwork() {
    return t('network.ariaSummary', nodes.length) + t('network.ariaHint');
  }

  function on(target, type, handler, opts) {
    target.addEventListener(type, handler, opts);
    listeners.push(function() {
      target.removeEventListener(type, handler, opts);
    });
  }

  function localPoint(event) {
    var rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
  }

  on(canvas, 'pointerdown', function(event) {
    pointer.dragging = true;
    pointer.moved = 0;
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    pointer.id = event.pointerId;
    spinVX = 0;
    spinVY = 0;
    dragSamples.length = 0;
    dragSamples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp || Date.now() });
    localPoint(event);
    pointer.inside = true;
    hideTip();
    hideLinkTip();
    hoveredLink = null;
    canvas.style.cursor = 'grabbing';
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (error) {
      // 捕获失败不影响拖动，pointermove 仍在 canvas 上生效
    }
    schedule();
  });

  on(canvas, 'pointermove', function(event) {
    localPoint(event);
    pointer.inside = true;
    if (!pointer.dragging) {
      // 连线优先于节点：指着线问"为什么连"比指着节点更少见，命中时要先讲清楚
      var nextLink = findHoveredLink();
      if (nextLink !== hoveredLink) {
        hoveredLink = nextLink;
        renderLinkTip();
        if (nextLink) {
          hovered = null;
          hideTip();
        }
        requestDraw();
        makeSureAnimating();
        if (nextLink) {
          canvas.style.cursor = 'help';
          return;
        }
      } else if (nextLink) {
        positionFloating(linkTipEl);
        return;
      }
      var next = findHovered();
      if (next !== hovered) {
        hovered = next;
        canvas.style.cursor = next ? 'pointer' : 'grab';
        renderTip();
        requestDraw();
        makeSureAnimating();
      }
      return;
    }
    var dx = event.clientX - pointer.lastX;
    var dy = event.clientY - pointer.lastY;
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    pointer.moved += Math.abs(dx) + Math.abs(dy);
    view.yaw += dx * 0.006;
    // 与左右一致：向下拖画面就往下走（抓住画面跟着手），所以是减 dy
    view.pitch = wrapAngle(view.pitch - dy * 0.004);
    // 记录速度样本（去旧留新），松手时按窗口内真实位移算初速
    var now = event.timeStamp || Date.now();
    dragSamples.push({ x: event.clientX, y: event.clientY, t: now });
    while (dragSamples.length > 2 && now - dragSamples[0].t > DRAG_SAMPLE_WINDOW) dragSamples.shift();
    requestDraw();
  });

  function endDrag(event, cancelled) {
    if (!pointer.dragging) {
      return;
    }
    pointer.dragging = false;
    canvas.style.cursor = 'grab';
    if (pointer.id !== null) {
      try {
        canvas.releasePointerCapture(pointer.id);
      } catch (error) {
        // 指针可能已经释放
      }
      pointer.id = null;
    }
    /* 松手速度交接（Apple §5）：用窗口内首尾样本算 px/ms，再换算成与原实现同量级的
       yaw/pitch 角速度。停住再松手（样本时间跨度足够但位移为 0）自然得到 0 初速。 */
    if (!cancelled && dragSamples.length >= 2) {
      var first = dragSamples[0], last = dragSamples[dragSamples.length - 1];
      var span = last.t - first.t;
      if (span > 0) {
        // px/ms → 每毫秒角速度；0.006/0.004 与原拖动映射一致，保留方向符号
        spinVX = ((last.x - first.x) / span) * 0.006;
        spinVY = -((last.y - first.y) / span) * 0.004;
      }
    }
    dragSamples.length = 0;
    if (!cancelled && pointer.moved < 8) {
      localPoint(event);
      var node = findHovered();
      if (node) {
        activateNode(node);
      } else {
        // 点空白 = 退出聚焦
        setFocus(null);
      }
    }
    if (prefersReducedMotion()) {
      spinVX = 0;
      spinVY = 0;
      stopLoop();
      requestDraw();
    }
  }

  function makeSureAnimating() {
    if (!prefersReducedMotion() && active && inView) {
      schedule();
    }
  }

  on(canvas, 'pointerup', function(event) {
    endDrag(event, false);
  });
  on(canvas, 'pointercancel', function(event) {
    endDrag(event, true);
  });
  on(canvas, 'pointerleave', function() {
    if (pointer.dragging) {
      return;
    }
    pointer.inside = false;
    hovered = null;
    hoveredLink = null;
    canvas.style.cursor = 'grab';
    hideTipSoon();
    hideLinkTip();
    requestDraw();
    makeSureAnimating();
  });

  /* 卡片本身不挡画布（pointer-events:none），只有来源链接吃指针，
     所以这里只处理「指针进到链接上」和「从链接离开」两件事。 */
  if (tip) {
    on(tip, 'pointerenter', cancelTipHide);
    on(tip, 'pointerleave', function() {
      cancelTipHide();
      hideTip();
    });
  }

  on(canvas, 'wheel', function(event) {
    event.preventDefault();
    var factor = Math.exp(-event.deltaY * 0.0015);
    zoomTarget = clamp(zoomTarget * factor, MIN_ZOOM, MAX_ZOOM);
    view.zoom = zoomTarget;
    requestDraw();
    makeSureAnimating();
  }, { passive: false });

  on(canvas, 'keydown', function(event) {
    var step = 0.12;
    if (event.key === 'ArrowLeft') {
      view.yaw -= step;
    } else if (event.key === 'ArrowRight') {
      view.yaw += step;
    } else if (event.key === 'ArrowUp') {
      // 与「向上拖」同向：画面往上走
      view.pitch = wrapAngle(view.pitch + step * 0.6);
    } else if (event.key === 'ArrowDown') {
      view.pitch = wrapAngle(view.pitch - step * 0.6);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activateNode(hovered || focused || nodes[0]);
      return;
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setFocus(null);
      requestDraw();
      return;
    } else {
      return;
    }
    event.preventDefault();
    requestDraw();
    makeSureAnimating();
  });

  on(canvas, 'focus', function() {
    canvas.setAttribute('aria-label', describeNetwork());
  });

  buttons.forEach(function(button) {
    on(button, 'click', function() {
      setMode(button.getAttribute('data-member-view') || 'grid', true);
    });
  });

  /* 本页搜索：不跳网格、不改筛选器。输入时星图里匹配成员保持亮起，其余淡出，
     点结果或回车即以该成员为中心（关系卡同时展开）。 */
  function closeNetworkSearch() {
    if (!searchBox) {
      return;
    }
    searchBox.hidden = true;
    if (searchBtn) {
      searchBtn.setAttribute('aria-expanded', 'false');
    }
    searchQuery = '';
    searchHits = [];
    if (searchInput) {
      searchInput.value = '';
    }
    if (searchResults) {
      while (searchResults.firstChild) {
        searchResults.removeChild(searchResults.firstChild);
      }
    }
    requestDraw();
    makeSureAnimating();
  }

  function focusFromSearch(node) {
    if (!node) {
      return;
    }
    closeNetworkSearch();
    setFocus(node);
  }

  function renderSearchResults() {
    if (!searchResults) {
      return;
    }
    while (searchResults.firstChild) {
      searchResults.removeChild(searchResults.firstChild);
    }
    searchHits = searchQuery ? nodes.filter(matchesSearch) : [];
    if (!searchQuery) {
      return;
    }
    // 完全同名 > 名字以关键词开头 > 中间命中：输「八中」时先把八中万能墙排到前面
    searchHits.sort(function(x, y) {
      return searchRank(x) - searchRank(y);
    });
    if (!searchHits.length) {
      var empty = document.createElement('li');
      empty.className = 'mn-search-empty';
      empty.textContent = t('network.noMatch');
      searchResults.appendChild(empty);
      return;
    }
    searchHits.slice(0, 8).forEach(function(node) {
      var li = document.createElement('li');
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'mn-search-item' + (node === focusNode ? ' is-current' : '');
      var avatar = document.createElement('span');
      avatar.className = 'mn-search-avatar';
      avatar.textContent = node.initial || '·';
      var label = document.createElement('span');
      label.textContent = node.name;
      item.appendChild(avatar);
      item.appendChild(label);
      // 结果每次输入都重建，用原生监听即可，别堆进 destroy 的清理队列
      item.addEventListener('click', function() {
        focusFromSearch(node);
      });
      li.appendChild(item);
      searchResults.appendChild(li);
    });
  }

  if (searchBtn && searchBox && searchInput && searchResults) {
    on(searchBtn, 'click', function() {
      if (!searchBox.hidden) {
        closeNetworkSearch();
        return;
      }
      searchBox.hidden = false;
      searchBtn.setAttribute('aria-expanded', 'true');
      searchInput.value = '';
      searchQuery = '';
      renderSearchResults();
      searchInput.focus();
    });
    on(searchInput, 'input', function() {
      searchQuery = String(searchInput.value || '').trim().toLowerCase();
      renderSearchResults();
      requestDraw();
      makeSureAnimating();
    });
    on(searchInput, 'keydown', function(event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (searchHits.length) {
          focusFromSearch(searchHits[0]);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        closeNetworkSearch();
        searchBtn.focus();
      }
    });
    if (searchClose) {
      on(searchClose, 'click', function() {
        closeNetworkSearch();
        searchBtn.focus();
      });
    }
  }

  // 星图工具条：暂停/恢复自转、重置视角（同时退出聚焦）
  if (rotateBtn) {
    rotateBtn.setAttribute('aria-pressed', 'true');
    on(rotateBtn, 'click', function() {
      autoSpin = !autoSpin;
      rotateBtn.setAttribute('aria-pressed', autoSpin ? 'true' : 'false');
      rotateBtn.textContent = autoSpin ? t('members.networkRotateStop') : t('members.networkRotateStart');
      rotateBtn.classList.toggle('is-off', !autoSpin);
      if (autoSpin) {
        makeSureAnimating();
      }
    });
  }
  if (resetBtn) {
    on(resetBtn, 'click', function() {
      view.yaw = 0.42;
      view.pitch = -0.16;
      spinVX = 0;
      spinVY = 0;
      setFocus(null);
      view.zoom = 1;
      zoomTarget = 1;
      requestDraw();
      makeSureAnimating();
    });
  }

  if ('ResizeObserver' in window) {
    var resizeObserver = new ResizeObserver(function() {
      if (active) {
        resize();
      }
    });
    resizeObserver.observe(section);
    listeners.push(function() {
      resizeObserver.disconnect();
    });
  } else {
    on(window, 'resize', function() {
      if (active) {
        resize();
      }
    });
  }

  if ('IntersectionObserver' in window) {
    var visibilityObserver = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        inView = entry.isIntersecting;
        if (inView && active && !prefersReducedMotion()) {
          schedule();
        } else if (!inView) {
          stopLoop();
        }
      });
    }, { rootMargin: '120px 0px' });
    visibilityObserver.observe(section);
    listeners.push(function() {
      visibilityObserver.disconnect();
    });
  }

  on(document, 'visibilitychange', function() {
    if (document.hidden) {
      stopLoop();
    } else if (active && !prefersReducedMotion()) {
      schedule();
    }
  });

  if (reduceMotion && reduceMotion.addEventListener) {
    reduceMotion.addEventListener('change', function() {
      if (active && !prefersReducedMotion()) {
        schedule();
      } else if (prefersReducedMotion()) {
        stopLoop();
        requestDraw();
      }
    });
  }

  if (window.MutationObserver) {
    // 只关心强调色：星图配色跟着 --primary-rgb 走，主题一变就要重绘。
    // 不再维护「退出时恢复哪个主题」的中间态——沉浸期间主题按钮已收起，
    // 唯一会改 data-theme 的就是 forceTheme 自己，进入前记下的值始终可信。
    var themeObserver = new MutationObserver(function() {
      accent = readAccent();
      requestDraw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class']
    });
    listeners.push(function() {
      themeObserver.disconnect();
    });
  }

  // 初始显示方式：用户上次的选择优先，其次后台默认值
  setMode(readStoredMode() || defaultMode);

  /* 开发期自查：打印当前节点与边（学校字典命中情况、优先级、方向、标签）。
     生产构建 __DEV__ 折叠为 false，整段被 tree-shake 掉，不进包。 */
  if (__DEV__) {
    window.__netDump = function() {
      return JSON.stringify({
        nodes: nodes.map(function(n) {
          return { name: n.name, school: n.school, dict: !!n.dict, district: n.dict ? n.dict.district : '', archive: n.archive || [] };
        }),
        relations: relations.map(function(r) {
          return { a: r.a.name, b: r.b.name, cat: r.category, layer: r.layer, dir: r.direction || '', pts: r.points || [] };
        })
      });
    };
  }

  return {
    setCards: setCards,
    setMode: setMode,
    resize: resize,
    destroy: function() {
      stopLoop();
      listeners.forEach(function(off) {
        off();
      });
      listeners = [];
      if (relResizeOff) {
        relResizeOff();
      }
    }
  };
}

function createNoopNetwork() {
  return {
    setCards: function() {},
    setMode: function() {},
    resize: function() {},
    destroy: function() {}
  };
}
