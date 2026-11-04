import { t } from './i18n.js';
/**
 * 成员关系星图（3D 星云关系网）。
 *
 * 视觉参照「诗云星图」这类 3D 关系星图：
 * - 节点是发光星点，成员节点内嵌头像，颜色按所属学校（簇）分配；
 * - 连线是极细的彩色纤维，带流动光点，形成"星云纤维"的质感；
 * - 整张图绕 Y 轴缓慢自转，可拖动旋转、滚轮缩放；
 * - 暗底 + 星尘 + 星云，标签浮在节点旁，字号随距离与重要度变化。
 *
 * 结构语义（三级）：
 *   联盟（中心）— 学校/分组（簇）— 成员
 *   另有学校之间的 AI 关联边（红色、可悬停看判断依据）。
 *
 * 交互约定：
 * - 拖动 = 旋转视角（不是平移），松手带惯性后回归自转。
 * - 滚轮 = 缩放；方向键 = 旋转；回车 = 打开当前命中的成员。
 * - 鼠标移到关联线上 = 显示「谁和谁 · 哪类关联 · 多强 · 为什么」。
 * - 尊重 prefers-reduced-motion：不自转、无惯性，画面静止。
 *
 * 性能约束：
 * - 每帧复用投影结果，不在渲染循环里新建大量对象；
 * - 辉光用离屏精灵，避免每帧 createRadialGradient；
 * - 头像按 URL 缓存并做 LRU 淘汰；
 * - 不在视口内或标签页隐藏时停止 rAF。
 */

var TAU = Math.PI * 2;
var GOLDEN = 2.399963229728653;

var MAX_NODES = 140;
var AVATAR_LIMIT = 160;

// 相机与投影：焦距按视口短边取比例，保证不同尺寸下星图占比一致
var CAM_Z = 4.2;
var FOCAL_RATIO = 2.02;
var MIN_ZOOM = 0.55;
var MAX_ZOOM = 2.4;

// 布局半径（世界单位，1 ≈ 视野短边的一半）
var CLUSTER_RADIUS = 0.56;
var MEMBER_PUSH = 0.27;
var MEMBER_RING = 0.22;

// 自转角速度（弧度/毫秒），约 2.5°/s，比参考视频再慢一点
var AUTO_SPIN = 0.000042;

var REVEAL_DURATION = 620;
var REVEAL_STAGGER = 45;

var DEFAULT_ACCENT = '209,62,67';
// 学校关联数据由 PluginMembers 提供（服务端调用 AI Foundation 分析）
var AFFINITY_ENDPOINT = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/school-affinity';
var FONT_STACK = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

// 星点配色：按簇分配，暗底上足够亮但不刺眼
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

var LINK_MIN_ALPHA = 0.16;
var CURVE_SAMPLES = 12;

function clamp(value, min, max) {
  return value < min ? min : (value > max ? max : value);
}

// 带一点回弹的出场曲线，星点"亮起来"的手感更接近系统动画
function easeOutBack(t) {
  var c1 = 1.70158;
  var c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// 字符串 → 稳定的 0..1 小数：用于给每个节点派生固定的抖动，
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
  var legendEl = options.legendEl || section.querySelector('[data-member-network-legend]');
  var rotateBtn = section.querySelector('[data-member-network-rotate]');
  var resetBtn = section.querySelector('[data-member-network-reset]');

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
  var nodes = [];        // 中心 / 簇 / 成员
  var clusters = [];
  var edges = [];        // 结构性纤维 + AI 关联纤维
  var affinityLinks = [];
  var affinityLoaded = false;
  var affinityMeta = null;
  var affinityReason = '';
  var linkPaths = [];    // 只有 AI 关联边参与悬停命中
  var hoveredLink = null;
  var signature = '';
  var accent = readAccent();
  var avatarCache = new Map();
  var colorMap = new Map();   // 簇名 → 配色，跨筛选保持不变

  // —— 视图 ——
  var view = { yaw: 0.42, pitch: -0.16, zoom: 1 };
  var spinVX = 0;
  var spinVY = 0;
  var autoSpin = true;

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

  function now() {
    return window.performance && window.performance.now ? window.performance.now() : Date.now();
  }

  function readAccent() {
    var style = getComputedStyle(document.documentElement);
    var raw = (style.getPropertyValue('--primary-rgb') || '').replace(/\s+/g, '');
    return /^\d+,\d+,\d+$/.test(raw) ? raw : DEFAULT_ACCENT;
  }

  function prefersReducedMotion() {
    return reduceMotion ? reduceMotion.matches : false;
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

  // ======================= 数据 =======================

  function loadAvatar(url) {
    var cached = avatarCache.get(url);
    if (cached) {
      avatarCache.delete(url);
      avatarCache.set(url, cached);
      return cached;
    }
    var entry = { image: new Image(), ready: false };
    entry.image.decoding = 'async';
    entry.image.onload = function() {
      entry.ready = entry.image.naturalWidth > 0;
      requestDraw();
    };
    entry.image.onerror = function() {
      entry.ready = false;
      avatarCache.delete(url);
    };
    entry.image.src = url;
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

  function colorOf(key) {
    if (!colorMap.has(key)) {
      colorMap.set(key, PALETTE[colorMap.size % PALETTE.length]);
    }
    return colorMap.get(key);
  }

  // 球面均匀分布（Fibonacci），簇之间的三维间距稳定，不会挤在赤道上
  function spherePoint(index, total, radius) {
    var y = 1 - (index + 0.5) * 2 / total;
    var ring = Math.sqrt(Math.max(0, 1 - y * y));
    var phi = index * GOLDEN;
    return {
      x: Math.cos(phi) * ring * radius,
      y: y * radius,
      z: Math.sin(phi) * ring * radius
    };
  }

  // 以 dir 为主轴建一组正交基，成员沿这组基做环状散布（像卫星绕行星）
  function basisOf(dir) {
    var helper = Math.abs(dir.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    var u = {
      x: helper.y * dir.z - helper.z * dir.y,
      y: helper.z * dir.x - helper.x * dir.z,
      z: helper.x * dir.y - helper.y * dir.x
    };
    var len = Math.hypot(u.x, u.y, u.z) || 1;
    u.x /= len; u.y /= len; u.z /= len;
    var v = {
      x: dir.y * u.z - dir.z * u.y,
      y: dir.z * u.x - dir.x * u.z,
      z: dir.x * u.y - dir.y * u.x
    };
    return { u: u, v: v };
  }

  function makeNode(kind, name, x, y, z, worldR, color) {
    return {
      kind: kind,
      name: name,
      x: x,
      y: y,
      z: z,
      worldR: worldR,
      color: color,
      avatar: null,
      card: null,
      trigger: null,
      group: '',
      school: '',
      // 屏幕态
      sx: 0,
      sy: 0,
      radius: 0,
      depth: 1,
      alpha: 1,
      depthScale: 1,
      scale: 1,
      hoverEase: 0,
      reveal: 0
    };
  }

  /**
   * 构图：联盟 → 学校/分组 → 成员。
   * 簇用学名（缺省退回分组），这样颜色和"关系"都对得上真实数据。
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

    // 1. 分簇
    var buckets = {};
    var order = [];
    var cardInfo = [];
    for (var i = 0; i < list.length; i++) {
      var card = list[i];
      var nameEl = card.querySelector('.member-name');
      var img = card.querySelector('.member-avatar img');
      var group = card.getAttribute('data-group') || '';
      var school = (card.getAttribute('data-school') || '').trim();
      var key = school || group || t('members.ungrouped');
      if (!buckets[key]) {
        buckets[key] = [];
        order.push(key);
      }
      buckets[key].push(i);
      cardInfo.push({
        name: (nameEl ? (nameEl.textContent || '').trim() : '') || t('members.labelMembers'),
        avatar: img && img.getAttribute('src') ? loadAvatar(img.getAttribute('src')) : null,
        group: group,
        school: school,
        key: key,
        slot: card.closest ? card.closest('.member-card-slot') : null,
        card: card
      });
    }

    nodes = [];
    clusters = [];
    edges = [];
    linkPaths.length = 0;
    hovered = null;
    focused = null;
    hoveredLink = null;
    hideTip();
    hideLinkTip();

    // 2. 中心节点：联盟本身
    var center = makeNode('center', t('network.coreLabel'), 0, 0, 0, 0.050, accent);
    center.reveal = 0;
    nodes.push(center);

    // 3. 簇节点
    var totalClusters = order.length;
    var clusterR = totalClusters === 1 ? 0 : CLUSTER_RADIUS;
    var clusterNodes = [];
    for (var c = 0; c < totalClusters; c++) {
      var key2 = order[c];
      var point = totalClusters === 1
        ? { x: -0.58, y: 0.04, z: 0 }
        : spherePoint(c, totalClusters, clusterR);
      var node = makeNode('cluster', key2, point.x, point.y, point.z, 0.046, colorOf(key2));
      node.count = buckets[key2].length;
      node.index = c;
      clusterNodes.push(node);
      nodes.push(node);
      clusters.push({ key: key2, label: key2, color: node.color, count: node.count, node: node });
    }

    // 4. 成员节点：绕着所属簇的径向方向散开
    for (var k = 0; k < totalClusters; k++) {
      var clusterNode = clusterNodes[k];
      var members = buckets[order[k]];
      if (totalClusters === 1) {
        // 只有一所学校时，成员散在中心右侧，形成一条可读的横链
        for (var q = 0; q < members.length; q++) {
          var info1 = cardInfo[members[q]];
          var ang = q * GOLDEN;
          var mr = members.length === 1 ? 0 : 0.20;
          var node1 = makeNode(
            'member',
            info1.name,
            0.56 + Math.cos(ang) * mr,
            Math.sin(ang) * mr,
            Math.cos(ang * 0.7) * 0.14,
            0.086,
            clusterNode.color
          );
          node1.avatar = info1.avatar;
          node1.card = info1.card;
          node1.group = info1.group;
          node1.school = info1.school;
          node1.trigger = info1.slot ? info1.slot.querySelector('[data-member-preview]') : null;
          node1.initial = info1.name.slice(0, 1);
          node1.cluster = clusterNode;
          nodes.push(node1);
          edges.push(makeEdge(clusterNode, node1, 'member', 0.55, null));
          edges.push(makeEdge(center, node1, 'ray', 0.22, null));
        }
        continue;
      }
      var dir = normalize(clusterNode.x, clusterNode.y, clusterNode.z);
      if (!dir.len) {
        dir = { x: 1, y: 0, z: 0, len: 1 };
      }
      var basis = basisOf(dir);
      var reach = totalClusters === 1 ? 0.34 : CLUSTER_RADIUS + MEMBER_PUSH;
      for (var m = 0; m < members.length; m++) {
        var info = cardInfo[members[m]];
        var angle = m * GOLDEN + k * 0.9;
        var ring = members.length === 1 ? MEMBER_RING * 0.9 : MEMBER_RING;
        var jitter = (hash01(info.name) - 0.5) * 0.12;
        var px = dir.x * reach
          + (basis.u.x * Math.cos(angle) + basis.v.x * Math.sin(angle)) * ring
          + dir.x * jitter;
        var py = dir.y * reach
          + (basis.u.y * Math.cos(angle) + basis.v.y * Math.sin(angle)) * ring
          + dir.y * jitter;
        var pz = dir.z * reach
          + (basis.u.z * Math.cos(angle) + basis.v.z * Math.sin(angle)) * ring
          + dir.z * jitter;
        var memberNode = makeNode('member', info.name, px, py, pz, 0.086, clusterNode.color);
        memberNode.avatar = info.avatar;
        memberNode.card = info.card;
        memberNode.group = info.group;
        memberNode.school = info.school;
        memberNode.trigger = info.slot ? info.slot.querySelector('[data-member-preview]') : null;
        memberNode.initial = info.name.slice(0, 1);
        memberNode.cluster = clusterNode;
        nodes.push(memberNode);

        // 成员 → 所属簇（实线关系）
        edges.push(makeEdge(clusterNode, memberNode, 'member', 0.55, null));
        // 成员 → 联盟（极淡放射线，只负责让中心有"汇聚"的观感）
        edges.push(makeEdge(center, memberNode, 'ray', 0.22, null));
      }
    }

    // 5. 联盟 → 簇
    for (var e = 0; e < clusterNodes.length; e++) {
      edges.push(makeEdge(center, clusterNodes[e], 'spine', 0.4 + Math.min(0.6, clusterNodes[e].count * 0.18), null));
    }

    // 6. AI 关联边：只连簇，避免把"学校的关联"画成"成员的关联"
    rebuildAffinityEdges(clusterNodes);

    // 7. 入场延迟：中心最先亮，随后簇，最后成员
    var order2 = 0;
    for (var n = 0; n < nodes.length; n++) {
      var item = nodes[n];
      item.delay = item.kind === 'center' ? 0
        : item.kind === 'cluster' ? 90 + order2++ * REVEAL_STAGGER
          : 220 + order2++ * REVEAL_STAGGER * 0.6;
    }

    revealAt = prefersReducedMotion() ? 0 : now();
    buildLegend();
    buildFocusList();
    loadAffinity();
  }

  function normalize(x, y, z) {
    var len = Math.hypot(x, y, z);
    if (!len) {
      return { x: 0, y: 0, z: 0, len: 0 };
    }
    return { x: x / len, y: y / len, z: z / len, len: len };
  }

  /**
   * 一条纤维：三点贝塞尔，控制点在两端中点法向偏移，弧线走向随位置变化。
   * 控制点只依赖世界坐标，构图时算一次即可。
   */
  function makeEdge(a, b, kind, weight, link) {
    var mid = {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      z: (a.z + b.z) / 2
    };
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var dz = b.z - a.z;
    var length = Math.hypot(dx, dy, dz) || 1;
    // 垂直于 a→b 的随机方向（由两端坐标派生，稳定不跳）
    var seed = hash01(a.name + '>' + b.name);
    var helper = Math.abs(dy / length) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    var nx = helper.y * dz - helper.z * dy;
    var ny = helper.z * dx - helper.x * dz;
    var nz = helper.x * dy - helper.y * dx;
    var nlen = Math.hypot(nx, ny, nz) || 1;
    var bend = length * (0.14 + seed * 0.12) * (seed > 0.5 ? 1 : -1);
    return {
      a: a,
      b: b,
      kind: kind,
      weight: weight,
      link: link || null,
      ctrl: {
        x: mid.x + (nx / nlen) * bend,
        y: mid.y + (ny / nlen) * bend,
        z: mid.z + (nz / nlen) * bend
      },
      strands: kind === 'affinity' ? 5 : (kind === 'ray' ? 2 : (kind === 'spine' ? 5 : 4)),
      particles: seed > 0.35 ? [{ t: seed, speed: 0.00012 + seed * 0.00018 }] : [],
      points: []
    };
  }

  /**
   * AI 关联边只依赖簇数据，分析结果晚到时要能重新接边，所以单独拆出来。
   */
  function rebuildAffinityEdges(clusterNodes) {
    edges = edges.filter(function(edge) {
      return edge.kind !== 'affinity';
    });
    linkPaths.length = 0;
    hoveredLink = null;
    if (!affinityLinks.length || clusterNodes.length < 2) {
      return;
    }
    var byLabel = {};
    for (var i = 0; i < clusterNodes.length; i++) {
      byLabel[clusterNodes[i].name] = clusterNodes[i];
    }
    var maxStrength = 0;
    for (var m = 0; m < affinityLinks.length; m++) {
      var value = normalizedStrength(affinityLinks[m]);
      if (value > maxStrength) {
        maxStrength = value;
      }
    }
    if (!(maxStrength > 0)) {
      maxStrength = 1;
    }
    for (var k = 0; k < affinityLinks.length; k++) {
      var link = affinityLinks[k];
      var from = byLabel[link.a];
      var to = byLabel[link.b];
      if (!from || !to || from === to) {
        continue;
      }
      var edge = makeEdge(from, to, 'affinity', clamp(normalizedStrength(link) / maxStrength, 0, 1), link);
      edges.push(edge);
      linkPaths.push(edge);
    }
  }

  // ======================= 侧栏图例 =======================

  function buildLegend() {
    if (!legendEl) {
      return;
    }
    while (legendEl.firstChild) {
      legendEl.removeChild(legendEl.firstChild);
    }
    if (!clusters.length) {
      legendEl.hidden = true;
      return;
    }
    legendEl.hidden = false;
    var shown = clusters.slice(0, 8);
    for (var i = 0; i < shown.length; i++) {
      var item = document.createElement('li');
      item.className = 'mn-legend-item';
      var dot = document.createElement('i');
      dot.style.background = 'rgb(' + shown[i].color + ')';
      dot.style.boxShadow = '0 0 8px rgba(' + shown[i].color + ',.85)';
      item.appendChild(dot);
      var label = document.createElement('span');
      label.textContent = shown[i].label;
      item.appendChild(label);
      var num = document.createElement('em');
      num.textContent = String(shown[i].count);
      item.appendChild(num);
      legendEl.appendChild(item);
    }
    if (clusters.length > shown.length) {
      var rest = document.createElement('li');
      rest.className = 'mn-legend-item mn-legend-more';
      rest.textContent = '+' + (clusters.length - shown.length);
      legendEl.appendChild(rest);
    }
  }

  // ======================= AI 关联面板 =======================

  var AFFINITY_CATEGORY_LABELS = {
    cooperation: t('network.partner'),
    region: t('network.region'),
    organization: t('network.smallOrg')
  };

  function strengthLabel(value) {
    if (value >= 0.7) {
      return t('network.strong');
    }
    if (value >= 0.45) {
      return t('network.medium');
    }
    return t('network.weak');
  }

  /** 关联强度归一：缺失或非法值按 0.3 处理，避免 NaN 传进 canvas */
  function normalizedStrength(link) {
    var value = link && typeof link.strength === 'number' ? link.strength : 0.3;
    return clamp(value, 0, 1);
  }

  /**
   * 关联依据面板：把「分析了什么、凭什么连这条线」摊开给读者。
   * 关闭主题设置里的「显示分析依据」时整块不渲染。
   */
  function renderAffinityPanel() {
    if (!affinityEl || !affinityShowReason) {
      return;
    }
    while (affinityEl.firstChild) {
      affinityEl.removeChild(affinityEl.firstChild);
    }
    if (!affinityEnabled || affinityReason === 'disabled-by-admin'
      || affinityReason === 'ai-unavailable') {
      affinityEl.hidden = true;
      return;
    }

    affinityEl.hidden = false;
    var meta = affinityMeta || {};
    var aspects = Array.isArray(meta.aspects) ? meta.aspects : [];
    var aspectText = aspects.map(function(key) {
      return AFFINITY_CATEGORY_LABELS[key] || key;
    }).join(' · ');

    var head = document.createElement('div');
    head.className = 'member-network-affinity-head';
    var title = document.createElement('strong');
    title.textContent = t('network.aiAnalysis');
    head.appendChild(title);
    var summary = document.createElement('span');
    summary.textContent = (meta.schoolCount ? t('network.schools', meta.schoolCount) : t('network.schoolsInAnalysis'))
      + (aspectText ? ' · ' + aspectText : '')
      + (affinityLinks.length ? ' · ' + t('network.groups', affinityLinks.length) : ' · ' + t('network.noLink'));
    head.appendChild(summary);
    affinityEl.appendChild(head);

    if (!affinityLinks.length) {
      var empty = document.createElement('p');
      empty.className = 'member-network-affinity-empty';
      empty.textContent = affinityReason === 'not-enough-schools'
        ? t('network.tooFewSchools')
        : t('network.noPair');
      affinityEl.appendChild(empty);
      return;
    }

    var list = document.createElement('ul');
    list.className = 'member-network-affinity-list';
    affinityLinks.slice(0, 8).forEach(function(link) {
      var item = document.createElement('li');
      var pair = document.createElement('span');
      pair.className = 'member-network-affinity-pair';
      pair.textContent = link.a + ' ↔ ' + link.b;
      item.appendChild(pair);

      var tag = document.createElement('em');
      tag.className = 'member-network-affinity-tag';
      tag.textContent = (AFFINITY_CATEGORY_LABELS[link.category] || t('network.linkFallback'))
        + ' · ' + strengthLabel(normalizedStrength(link));
      item.appendChild(tag);

      if (link.reason) {
        var why = document.createElement('span');
        why.className = 'member-network-affinity-reason';
        why.textContent = link.reason;
        item.appendChild(why);
      }
      list.appendChild(item);
    });
    affinityEl.appendChild(list);

    if (affinityLinks.length > 8) {
      var more = document.createElement('p');
      more.className = 'member-network-affinity-empty';
      more.textContent = t('network.omitted', affinityLinks.length - 8);
      affinityEl.appendChild(more);
    }
  }

  /**
   * 拉取学校关联数据。AI 分析成本较高，服务端有缓存，前端只请求一次。
   */
  function loadAffinity() {
    if (affinityLoaded) {
      rebuildAffinityEdges(nodes.filter(function(node) {
        return node.kind === 'cluster';
      }));
      return;
    }
    if (!affinityEnabled) {
      affinityLoaded = true;
      return;
    }
    var schools = clusters.filter(function(cluster) {
      return !!cluster.key;
    });
    if (schools.length < 2) {
      return;
    }
    affinityLoaded = true;
    fetch(AFFINITY_ENDPOINT, { headers: { 'Accept': 'application/json' } })
      .then(function(resp) { return resp.ok ? resp.json() : null; })
      .then(function(data) {
        if (!data) {
          return;
        }
        affinityMeta = data.meta || null;
        affinityReason = data.reason || '';
        var links = Array.isArray(data.links) ? data.links : [];
        affinityLinks = links.filter(function(link) {
          if (!link || !link.a || !link.b || link.a === link.b) {
            return false;
          }
          return normalizedStrength(link) >= affinityMinStrength;
        });
        rebuildAffinityEdges(nodes.filter(function(node) {
          return node.kind === 'cluster';
        }));
        renderAffinityPanel();
        requestDraw();
      })
      .catch(function() {
        affinityLinks = [];
      });
  }

  function buildFocusList() {
    if (!listEl) {
      return;
    }
    while (listEl.firstChild) {
      listEl.removeChild(listEl.firstChild);
    }
    nodes.forEach(function(node) {
      if (node.kind !== 'member') {
        return;
      }
      var item = document.createElement('li');
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'member-network-node-button';
      button.textContent = node.group ? node.name + '（' + node.group + '）' : node.name;
      button.addEventListener('click', function() {
        openNode(node);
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

  // ======================= 3D 投影 =======================

  var focal = 0;
  // 画布通常比高宽得多：横向拉伸一点，星图才不会缩在中间一条竖带上
  var xStretch = 1;

  /**
   * 绕 Y 轴（偏航）+ X 轴（俯仰）旋转，再按透视投影到屏幕。
   * 屏幕坐标写进 node 上，避免每帧为每个节点新建对象。
   */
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
    node.sx = width / 2 + x1 * scale * xStretch;
    node.sy = height / 2 - 6 + y2 * scale;
    node.depth = depth;
    // 近大远小：以相机距离 4.2 为基准，最近 1.17、最远 0.83
    node.depthScale = clamp(1 + (CAM_Z - depth) * 0.16, 0.82, 1.18);
    node.radius = node.worldR * scale;
    node.alpha = clamp(0.30 + (5.4 - depth) * 0.30, 0.22, 1);
  }

  // ======================= 背景 =======================

  var stars = [];
  var dust3d = [];

  function initStars() {
    stars.length = 0;
    for (var i = 0; i < 220; i++) {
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
    for (var d = 0; d < 96; d++) {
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

  /**
   * 背景：深空底色 + 两团极淡星云 + 星尘。
   * 星尘只随偏航轻微横移，给出"视角在转"的视差提示。
   */
  function drawBackdrop(time) {
    ctx.fillStyle = '#06070c';
    ctx.fillRect(0, 0, width, height);

    var drift = Math.sin(view.yaw) * width * 0.02;
    var blobs = [
      { x: width * 0.36 + drift, y: height * 0.38, r: Math.max(width, height) * 0.52, rgb: accent, a: 0.11 },
      { x: width * 0.74 - drift * 1.4, y: height * 0.72, r: Math.max(width, height) * 0.46, rgb: '86,70,180', a: 0.12 },
      { x: width * 0.16 - drift, y: height * 0.82, r: Math.max(width, height) * 0.38, rgb: '24,120,150', a: 0.07 }
    ];
    for (var i = 0; i < blobs.length; i++) {
      var b = blobs[i];
      var g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      g.addColorStop(0, 'rgba(' + b.rgb + ',' + b.a + ')');
      g.addColorStop(0.55, 'rgba(' + b.rgb + ',' + (b.a * 0.32).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + b.rgb + ',0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fill();
    }

    ctx.save();
    for (var s = 0; s < stars.length; s++) {
      var star = stars[s];
      var sx = ((star.x + view.yaw * 0.018 * star.depth) % 1 + 1) % 1 * width;
      var sy = star.y * height;
      var twinkle = 0.45 + 0.55 * Math.abs(Math.sin(time * 0.0006 + star.phase));
      ctx.globalAlpha = 0.16 + twinkle * 0.42 * (0.5 + star.depth * 0.3);
      ctx.fillStyle = '#dfe6ff';
      ctx.beginPath();
      ctx.arc(sx, sy, star.size * (0.7 + star.depth * 0.25), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 边缘压暗，把视线收进中间
    var vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.28,
      width / 2, height / 2, Math.max(width, height) * 0.72);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  /** 3D 星尘：与节点共用同一套旋转与透视，随视角一起转，形成体积感 */
  function drawDust(time) {
    var cy = Math.cos(view.yaw);
    var sy = Math.sin(view.yaw);
    var cp = Math.cos(view.pitch);
    var sp = Math.sin(view.pitch);
    ctx.save();
    ctx.fillStyle = '#dfe6ff';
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
      var sx = width / 2 + x1 * scale * xStretch;
      var sy2 = height / 2 - 6 + y2 * scale;
      if (sx < -5 || sy2 < -5 || sx > width + 5 || sy2 > height + 5) {
        continue;
      }
      var twinkle = 0.65 + 0.35 * Math.sin(time * 0.0009 + d.phase);
      ctx.globalAlpha = d.alpha * twinkle;
      ctx.beginPath();
      ctx.arc(sx, sy2, d.size, 0, TAU);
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
        x: width / 2 + x1 * scale * xStretch,
        y: height / 2 - 6 + y2 * scale,
        d: depth
      };
    }

    var a = edge.a;
    var b = edge.b;
    var sa = project(a.x, a.y, a.z);
    var sb = project(b.x, b.y, b.z);
    var sc = project(edge.ctrl.x, edge.ctrl.y, edge.ctrl.z);
    var depth = (sa.d + sb.d) / 2;
    var depthAlpha = clamp((5.5 - depth) / 2.2, 0.18, 1);
    var alpha = depthAlpha * (dim ? 0.22 : 1);

    if ((sa.x < -120 && sb.x < -120) || (sa.x > width + 120 && sb.x > width + 120)) {
      return;
    }

    // 屏幕空间法向：让多条细线平行偏移，形成纤维束
    var dx = sb.x - sa.x;
    var dy = sb.y - sa.y;
    var len = Math.hypot(dx, dy) || 1;
    var nx = -dy / len;
    var ny = dx / len;

    var rgbA = edge.kind === 'affinity' ? accent : a.color;
    var rgbB = edge.kind === 'affinity' ? accent : b.color;
    var grad = ctx.createLinearGradient(sa.x, sa.y, sb.x, sb.y);
    var front = edge.kind === 'affinity' ? 0.9 : (edge.kind === 'ray' ? 0.30 : 0.62);
    grad.addColorStop(0, 'rgba(' + rgbA + ',' + (front * alpha).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(' + rgbB + ',' + (front * alpha * 0.72).toFixed(3) + ')');

    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineCap = 'round';
    var strands = edge.strands;
    var spread = edge.kind === 'affinity' ? 2.4 : 1.8;
    for (var i = 0; i < strands; i++) {
      var offset = (i - (strands - 1) / 2) * spread;
      var wobble = Math.sin(i * 2.1 + edge.weight * 6) * 1.1;
      ctx.lineWidth = edge.kind === 'affinity'
        ? 0.9 + edge.weight * 1.5
        : (edge.kind === 'ray' ? 0.5 : 0.6 + edge.weight * 0.7);
      ctx.globalAlpha = (0.55 + (i === Math.floor(strands / 2) ? 0.35 : 0)) * alpha;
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
    // 柔光层：宽而淡，让纤维有"发光"而非"铅笔线"的质感
    if (edge.kind !== 'ray') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.10 * alpha;
      ctx.strokeStyle = 'rgba(' + rgbA + ',0.55)';
      ctx.lineWidth = edge.kind === 'affinity' ? 5 : 3.4;
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.quadraticCurveTo(sc.x, sc.y, sb.x, sb.y);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // 命中检测用的折线（仅 AI 关联边需要悬停）
    if (edge.kind === 'affinity') {
      var points = edge.points;
      points.length = 0;
      for (var p = 0; p <= CURVE_SAMPLES; p++) {
        var curveT = p / CURVE_SAMPLES;
        var mt = 1 - curveT;
        points.push({
          x: mt * mt * sa.x + 2 * mt * curveT * sc.x + curveT * curveT * sb.x,
          y: mt * mt * sa.y + 2 * mt * curveT * sc.y + curveT * curveT * sb.y
        });
      }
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
      ctx.globalAlpha = 0.55 * alpha * fade;
      ctx.fillStyle = '#fff6ea';
      ctx.beginPath();
      ctx.arc(sp2.x, sp2.y, 1.1 + edge.weight * 1.1, 0, TAU);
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
    var emphasized = node.hoverEase > 0.02;
    var alpha = node.alpha;

    // 1. 外层辉光
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (node.kind === 'member' ? 0.42 : node.kind === 'center' ? 0.24 : 0.55) * alpha * (0.75 + node.hoverEase * 0.6);
    var glowR = radius * (node.kind === 'center' ? 4.6 : node.kind === 'cluster' ? 3.8 : 3.4);
    var sprite = glowSprite(node.color);
    ctx.drawImage(sprite, node.sx - glowR, node.sy - glowR, glowR * 2, glowR * 2);
    if (emphasized) {
      ctx.globalAlpha = 0.30 * node.hoverEase;
      ctx.drawImage(sprite, node.sx - glowR * 1.9, node.sy - glowR * 1.9, glowR * 3.8, glowR * 3.8);
    }
    ctx.restore();

    // 2. 本体：成员是头像，簇与中心是发光核
    if (node.kind === 'member') {
      var entry = node.avatar;
      ctx.save();
      ctx.globalAlpha = clamp(alpha + 0.18, 0, 1);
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
        // 远处压暗，近处提亮，强化纵深
        if (node.depth > CAM_Z) {
          ctx.fillStyle = 'rgba(4,6,12,' + clamp((node.depth - CAM_Z) * 0.30, 0, 0.5).toFixed(3) + ')';
          ctx.fillRect(node.sx - radius, node.sy - radius, radius * 2, radius * 2);
        }
      } else {
        ctx.fillStyle = 'rgba(' + node.color + ',0.9)';
        ctx.fillRect(node.sx - radius, node.sy - radius, radius * 2, radius * 2);
        ctx.fillStyle = 'rgba(8,10,16,0.85)';
        ctx.font = '600 ' + Math.max(9, Math.round(radius * 0.9)) + 'px ' + FONT_STACK;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(node.initial || '', node.sx, node.sy + 1);
      }
      ctx.restore();

      // 彩色描边：像一圈光晕把头像圈住
      ctx.save();
      ctx.globalAlpha = clamp(alpha + 0.1, 0, 1);
      ctx.beginPath();
      ctx.arc(node.sx, node.sy, radius, 0, TAU);
      ctx.strokeStyle = 'rgba(' + node.color + ',' + (0.75 + node.hoverEase * 0.25).toFixed(2) + ')';
      ctx.lineWidth = Math.max(1, radius * 0.10);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // 簇 / 中心：白热核 + 彩色外环
    ctx.save();
    ctx.globalAlpha = clamp(alpha + 0.2, 0, 1);
    var core = ctx.createRadialGradient(node.sx, node.sy, 0, node.sx, node.sy, radius * 1.5);
    core.addColorStop(0, 'rgba(255,255,255,0.98)');
    core.addColorStop(0.38, 'rgba(' + node.color + ',0.92)');
    core.addColorStop(1, 'rgba(' + node.color + ',0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(node.sx, node.sy, radius * 1.5, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 悬停时给个细环，明确"可以点"
    if (node.hoverEase > 0.02) {
      ctx.save();
      ctx.globalAlpha = node.hoverEase * 0.9;
      ctx.beginPath();
      ctx.arc(node.sx, node.sy, radius * 1.9, 0, TAU);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * 标签：贴在节点右侧，按重要度取字号；越靠前（离相机近）越亮。
   * 做一次简单的矩形避让，成员多的时候不会糊成一团。
   */
  var labelRects = [];

  function drawLabels() {
    labelRects.length = 0;
    // 中心 → 簇 → 成员：重要度高先占位
    var ordered = nodes.slice().sort(function(a, b) {
      var rank = { center: 0, cluster: 1, member: 2 };
      if (rank[a.kind] !== rank[b.kind]) {
        return rank[a.kind] - rank[b.kind];
      }
      return a.depth - b.depth;
    });

    // 节点自身占位：标签不允许压在别的头像/光点上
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

      if (node.kind === 'member' && node.radius < 7 && node.hoverEase < 0.4) {
        continue;
      }
      if (node.kind === 'member' && node.cluster && node.cluster.name === node.name
        && node.hoverEase < 0.4) {
        continue;
      }
      if (node.kind === 'member' && node.cluster && node.cluster.name === node.name
        && node.hoverEase < 0.4) {
        continue;
      }
      var narrow = width < 600;
      var base = node.kind === 'center' ? (narrow ? 12 : 13)
        : node.kind === 'cluster' ? (narrow ? 11.5 : 13.5)
          : (narrow ? 10.5 : 12);
      var size = base * clamp(node.depthScale, 0.9, 1.16);
      var text = node.name;
      if (!text) {
        continue;
      }
      var memberMax = narrow ? 6 : 8;
      var clusterMax = narrow ? 7 : 10;
      if (node.kind === 'member' && text.length > memberMax) {
        text = text.slice(0, memberMax - 1) + '…';
      }
      if (node.kind === 'cluster' && text.length > clusterMax) {
        text = text.slice(0, clusterMax - 1) + '…';
      }

      ctx.save();
      ctx.font = (node.kind === 'center' ? '600 ' : '500 ') + size.toFixed(1) + 'px ' + FONT_STACK;
      var textWidth = ctx.measureText(text).width;
      var gap = Math.max(6, node.radius * node.scale) + 8;
      var rect = null;
      var x = 0;
      var y = 0;
      // 四向候选：右 / 左 / 上 / 下，再加两条斜向；都被占就放弃（悬停时除外）
      var candidates = [
        { x: node.sx + gap, y: node.sy + size * 0.34, align: 'left' },
        { x: node.sx - gap - textWidth, y: node.sy + size * 0.34, align: 'left' },
        { x: node.sx - textWidth / 2, y: node.sy - gap - 4, align: 'left' },
        { x: node.sx - textWidth / 2, y: node.sy + gap + size * 1.15, align: 'left' },
        { x: node.sx + gap * 0.8, y: node.sy - gap * 0.85, align: 'left' },
        { x: node.sx - gap * 0.8 - textWidth, y: node.sy - gap * 0.85, align: 'left' }
      ];
      for (var c = 0; c < candidates.length; c++) {
        var cand = candidates[c];
        if (cand.x < 16 || cand.x + textWidth > width - 16 || cand.y < size + 10 || cand.y > height - 16) {
          continue;
        }
        var box = { x: cand.x - 3, y: cand.y - size, w: textWidth + 6, h: size * 1.45 };
        if (!hits(box, node)) {
          rect = box;
          x = cand.x;
          y = cand.y;
          break;
        }
      }
      if (!rect) {
        if (node.hoverEase < 0.4) {
          ctx.restore();
          continue;
        }
        x = clamp(node.sx + gap, 16, Math.max(16, width - textWidth - 16));
        y = node.sy + size * 0.34;
        rect = { x: x - 3, y: y - size, w: textWidth + 6, h: size * 1.45 };
      }
      labelRects.push(rect);

      var labelAlpha = clamp(node.alpha + (node.kind === 'member' ? 0.22 : 0.48), 0, 1);
      ctx.globalAlpha = labelAlpha;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 6;
      ctx.fillStyle = node.kind === 'member' ? 'rgba(233,236,245,0.94)' : 'rgba(255,255,255,0.98)';
      ctx.fillText(text, x, y);
      ctx.restore();
    }
  }

  // ======================= 主循环 =======================

  var time_now = 0;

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
      var hoverTarget = (node === hovered || node === focused) ? 1 : 0;
      if (prefersReducedMotion()) {
        node.hoverEase = hoverTarget;
      } else {
        node.hoverEase += (hoverTarget - node.hoverEase) * 0.2;
      }
      node.scale = appear * (1 + node.hoverEase * 0.22);
    }

    // 纤维：远的先画，近的后画；有悬停节点时其余压暗
    var orderedEdges = edges.slice().sort(function(a, b) {
      return (b.a.depth + b.b.depth) - (a.a.depth + a.b.depth);
    });
    for (var e = 0; e < orderedEdges.length; e++) {
      var edge = orderedEdges[e];
      var dim = false;
      if (hovered || focused) {
        var focus = hovered || focused;
        dim = edge.a !== focus && edge.b !== focus
          && !(focus.cluster && (edge.a === focus.cluster || edge.b === focus.cluster));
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

    var orderedNodes = nodes.slice().sort(function(a, b) {
      return b.depth - a.depth;
    });
    for (var n = 0; n < orderedNodes.length; n++) {
      drawNode(orderedNodes[n]);
    }

    drawLabels();

    // 没有任何成员时给一句明确的空状态；中心「联盟」还在，所以不能只看 nodes 是否为空
    var visibleMembers = 0;
    for (var mi = 0; mi < nodes.length; mi++) {
      if (nodes[mi].kind === 'member') {
        visibleMembers++;
      }
    }
    if (!visibleMembers) {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = '500 14px ' + FONT_STACK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // 有中心节点时往下让一点，避免和「联盟」标签叠在一起
      ctx.fillText(t('network.noMatch'), width / 2, height / 2 + (nodes.length ? 54 : 0));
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
      // 惯性
      if (Math.abs(spinVX) > 0.000004 || Math.abs(spinVY) > 0.000004) {
        view.yaw += spinVX * delta;
        view.pitch += spinVY * delta;
        spinVX *= 0.955;
        spinVY *= 0.955;
      } else {
        spinVX = 0;
        spinVY = 0;
      }
      if (autoSpin && !prefersReducedMotion()) {
        view.yaw += AUTO_SPIN * delta;
      }
      view.pitch = clamp(view.pitch, -1.05, 1.05);
    }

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
      if (node.depth > CAM_Z + 1.0) {
        continue;
      }
      var dx = pointer.x - node.sx;
      var dy = pointer.y - node.sy;
      var distance = Math.sqrt(dx * dx + dy * dy);
      var hit = Math.max(8, node.radius * node.scale + 6);
      if (distance <= hit && distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best;
  }

  function hideTip() {
    if (tip) {
      tip.hidden = true;
    }
  }

  function hideLinkTip() {
    if (linkTipEl) {
      linkTipEl.hidden = true;
    }
  }

  /**
   * 连线命中检测：按折线近似取点到线段的最短距离。
   * 容差随线宽走，否则粗线难点、细线一碰就中，手感是反的。
   */
  function findHoveredLink() {
    if (!linkPaths.length) {
      return null;
    }
    var best = null;
    var bestDistance = Infinity;
    for (var i = 0; i < linkPaths.length; i++) {
      var item = linkPaths[i];
      var tolerance = 5 + item.weight * 5;
      var limit = tolerance * tolerance;
      var points = item.points;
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

  /**
   * 连线提示：把"谁和谁、哪类关联、多强、模型为什么这么判断"摊在鼠标旁边。
   */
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
    pair.textContent = link.a + ' ↔ ' + link.b;
    head.appendChild(pair);
    var tag = document.createElement('em');
    tag.textContent = (AFFINITY_CATEGORY_LABELS[link.category] || t('network.linkFallback'))
      + ' · ' + strengthLabel(strength);
    head.appendChild(tag);
    linkTipEl.appendChild(head);

    var note = document.createElement('p');
    note.className = 'member-network-link-tip-reason';
    note.textContent = link.reason
      ? link.reason
      : (affinityReason === 'ai-unavailable'
        ? t('network.aiOffline')
        : t('network.noDetail'));
    linkTipEl.appendChild(note);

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

  function renderTip() {
    if (!tip) {
      return;
    }
    var target = hovered || focused;
    if (!target || !target.name) {
      hideTip();
      return;
    }
    tip.textContent = target.kind === 'member' && target.group
      ? target.name + ' · ' + target.group
      : target.name;
    tip.hidden = false;
    var canvasRect = canvas.getBoundingClientRect();
    var sectionRect = section.getBoundingClientRect();
    var left = (canvasRect.left - sectionRect.left) + target.sx;
    var top = (canvasRect.top - sectionRect.top) + target.sy;
    var maxLeft = section.clientWidth - tip.offsetWidth - 8;
    tip.style.left = clamp(left - tip.offsetWidth / 2, 8, Math.max(8, maxLeft)) + 'px';
    tip.style.top = Math.max(4, top - tip.offsetHeight - 12 - target.radius) + 'px';
  }

  function openNode(node) {
    if (!node || node.kind !== 'member') {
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
    requestDraw();
  }

  function setMode(mode, persist) {
    var network = mode === 'network' || mode === 'globe';
    if (network === active) {
      return;
    }
    active = network;
    if (persist) {
      storeMode(network ? 'network' : 'grid');
    }
    section.hidden = !network;
    if (container) {
      container.classList.toggle('is-network-view', network);
    }
    buttons.forEach(function(button) {
      var selected = (button.getAttribute('data-member-view') === 'network') === network;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    if (network) {
      canvas.setAttribute('aria-label', describeNetwork());
      resize();
      replayEnter(section, 'is-entering');
      if (!prefersReducedMotion()) {
        revealAt = now();
        schedule();
      }
    } else {
      stopLoop();
      hovered = null;
      focused = null;
      hoveredLink = null;
      hideTip();
      hideLinkTip();
      replayEnter(container, 'is-grid-entering');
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
    return t('network.ariaSummary', nodes.filter(function(node) {
      return node.kind === 'member';
    }).length) + t('network.ariaHint');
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
        canvas.style.cursor = next && next.kind === 'member' ? 'pointer' : 'grab';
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
    // 拖动 = 转视角：横向改偏航、纵向改俯仰
    view.yaw += dx * 0.006;
    view.pitch = clamp(view.pitch + dy * 0.004, -1.05, 1.05);
    spinVX = dx * 0.00028;
    spinVY = dy * 0.0002;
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
    if (!cancelled && pointer.moved < 8) {
      localPoint(event);
      openNode(findHovered());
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
    hideTip();
    hideLinkTip();
    requestDraw();
    makeSureAnimating();
  });

  on(canvas, 'wheel', function(event) {
    event.preventDefault();
    var factor = Math.exp(-event.deltaY * 0.0015);
    view.zoom = clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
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
      view.pitch = clamp(view.pitch - step * 0.6, -1.05, 1.05);
    } else if (event.key === 'ArrowDown') {
      view.pitch = clamp(view.pitch + step * 0.6, -1.05, 1.05);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openNode(hovered || focused || nodes.find(function(node) {
        return node.kind === 'member';
      }));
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

  // 星图工具条：暂停/恢复自转、重置视角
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
      view.zoom = 1;
      spinVX = 0;
      spinVY = 0;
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
