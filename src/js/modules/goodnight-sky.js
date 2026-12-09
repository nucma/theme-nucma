/* Goodnight hero: one single backdrop (sky + skyline + river) drawn in SVG */
(function () {
  var svg = document.querySelector('.gn-sky');
  if (!svg) return;
  var NS = 'http://www.w3.org/2000/svg';
  var H = 900; // fixed design grid; SVG stretches to the hero box
  svg.setAttribute('viewBox', '0 0 1200 ' + H);

  function E(t, a, p) {
    var n = document.createElementNS(NS, t);
    for (var k in a) n.setAttribute(k, a[k]);
    if (p) p.appendChild(n);
    return n;
  }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function ri(a, b) { return Math.floor(rnd(a, b + 1)); }
  function pick(a) { return a[ri(0, a.length - 1)]; }
  var WARM = ['#ffd89a', '#ffe6b8', '#ffcf8a', '#fff0cc'], COOL = ['#a9d8ff', '#bcd4ff'];
  function wc() { return Math.random() < .88 ? pick(WARM) : pick(COOL); }

  var defs = E('defs', {}, svg);
  function grad(id, stops) {
    var g = E('linearGradient', { id: id, x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    stops.forEach(function (s) { E('stop', { offset: s[0], 'stop-color': s[1] }, g); });
  }

  var riverH = Math.round(H * 0.11);
  var base = H - riverH;

  // one continuous dusk sky
  grad('gnSky3', [['0', '#2b2a5e'], ['.42', '#6b4a7a'], ['.72', '#c8786a'], ['1', '#e8a878']]);
  var glow = E('radialGradient', { id: 'gnGlow', cx: '74%', cy: '20%', r: '60%' }, defs);
  E('stop', { offset: '0', 'stop-color': 'rgba(255,214,158,.32)' }, glow);
  E('stop', { offset: '1', 'stop-color': 'rgba(255,214,158,0)' }, glow);
  var side = E('linearGradient', { id: 'gnSide', x1: '0', y1: '0', x2: '1', y2: '0' }, defs);
  E('stop', { offset: '0', 'stop-color': 'rgba(28,22,58,.42)' }, side);
  E('stop', { offset: '.62', 'stop-color': 'rgba(28,22,58,.10)' }, side);
  E('stop', { offset: '1', 'stop-color': 'rgba(28,22,58,0)' }, side);
  grad('gnRiverG', [['0', '#5a3f66'], ['1', '#1a1636']]);
  E('rect', { x: 0, y: 0, width: 1200, height: H, fill: 'url(#gnSky3)' }, svg);
  E('rect', { x: 0, y: 0, width: 1200, height: H, fill: 'url(#gnGlow)' }, svg);
  E('rect', { x: 0, y: 0, width: 1200, height: H, fill: 'url(#gnSide)' }, svg);

  var narrow = window.innerWidth < 720;
  var hiMin = narrow ? .05 : .08, hiMax = narrow ? .1 : .21;
  // distant soft skyline
  var bf = E('linearGradient', { id: 'gnBldgFade', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
  E('stop', { offset: '0', 'stop-color': '#9e616a', 'stop-opacity': '0' }, bf);
  E('stop', { offset: '.5', 'stop-color': '#6b4a7a', 'stop-opacity': '.52' }, bf);
  E('stop', { offset: '1', 'stop-color': '#111c40', 'stop-opacity': '.92' }, bf);
  var haze = E('g', { opacity: '.55' }, svg), x = -10;
  while (x < 1220) {
    var hw = ri(48, 96), hh = ri(Math.round(H * hiMin), Math.round(H * (narrow ? .13 : .2))), ht = base - hh;
    E('rect', { x: x, y: ht, width: hw, height: hh, fill: 'url(#gnBldgFade)' }, haze);
    x += hw + ri(8, 18);
  }

  // distant translucent buildings
  var far = E('g', { opacity: '.28' }, svg); x = -10;
  while (x < 1220) {
    var w = ri(32, 56), h = ri(Math.round(H * .04), Math.round(H * (narrow ? .08 : .13))), top = base - h;
    E('rect', { x: x, y: top, width: w, height: h, fill: '#3b2a52' }, far);
    var rows = Math.floor(h / 26), cols = Math.max(1, Math.floor((w - 16) / 36));
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++)
      if (Math.random() < .42) E('rect', { x: x + 8 + c * 36, y: top + 18 + r * 26, width: 8, height: 11, fill: '#ffd8a0', fillOpacity: '.6' }, far);
    x += w + ri(6, 16);
  }

  // main skyline (used as reflection source)
  var city = E('g', { id: 'gnDuskCity' }, svg); x = -10;
  while (x < 1220) {
    var bw = ri(38, 72), bh = ri(Math.round(H * hiMin), Math.round(H * hiMax)), bt = base - bh;
    E('rect', { x: x, y: bt, width: bw, height: bh, fill: '#111c40' }, city);
    var rows2 = Math.floor((bh - 8) / 11), cols2 = Math.floor((bw - 6) / 8);
    for (var r2 = 0; r2 < rows2; r2++) {
      var lr = Math.random() < .3 ? rnd(.85, 1) : (Math.random() < .5 ? rnd(.4, .6) : rnd(.02, .12));
      for (var c2 = 0; c2 < cols2; c2++) if (Math.random() < lr) {
        /* 每户灯光独立随机闪烁：各自周期与相位，避免整片同步明灭。
           前景 clone 与江面镜像 use 都会继承同一节点，方向自然一致。 */
        var lit = E('rect', {
          x: x + 3 + c2 * 8, y: bt + 5 + r2 * 11, width: 3, height: 5,
          fill: wc(), opacity: rnd(.55, .98).toFixed(2), 'class': 'gn-winlit'
        }, city);
        lit.style.animationDelay = (-rnd(0, 9)).toFixed(2) + 's';
        lit.style.animationDuration = rnd(2.6, 7.4).toFixed(2) + 's';
      }
    }
    x += bw + ri(4, 12);
  }
  /* Freeze per-window flicker on a clone: CSS animations inside a filtered/shadow
     subtree force the browser to re-run the whole displacement filter every frame.
     Only the in-sky copy keeps flickering; foreground + reflection are static. */
  function freezeWindows(group) {
    var wins = group.querySelectorAll('.gn-winlit');
    for (var i = 0; i < wins.length; i++) {
      wins[i].classList.remove('gn-winlit');
      wins[i].style.animation = 'none';
    }
  }

  /* 主楼栋复制一份到前景层，盖在烟花 canvas 之上：烟花从楼后升起。
     前景不参与闪烁，避免与倒影各带一份 484 盏动画灯重复重绘。 */
  var front = document.querySelector('.gn-city-front');
  if (front) {
    front.setAttribute('viewBox', '0 0 1200 ' + H);
    var cp = city.cloneNode(true);
    cp.removeAttribute('id');
    freezeWindows(cp);
    front.appendChild(cp);
  }

  // river with static rippled reflection of a frozen skyline snapshot
  var clip = E('clipPath', { id: 'gnRclip' }, defs);
  E('rect', { x: 0, y: base, width: 1200, height: riverH }, clip);
  /* Static displacement over a STATIC source: computed once, not per frame.
     Animated feTurbulence / flickering source windows re-ran this every frame. */
  var fw = E('filter', { id: 'gnRwave', x: '-10%', y: '-10%', width: '120%', height: '120%' }, defs);
  E('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.012 0.07', numOctaves: '1', seed: '5', result: 'noise' }, fw);
  E('feDisplacementMap', { in: 'SourceGraphic', in2: 'noise', scale: '7', xChannelSelector: 'R', yChannelSelector: 'G' }, fw);
  var fg = E('linearGradient', { id: 'gnRfade', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
  E('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '.85' }, fg);
  E('stop', { offset: '1', 'stop-color': '#000' }, fg);
  var rm = E('mask', { id: 'gnRmask' }, defs);
  E('rect', { x: 0, y: base, width: 1200, height: riverH, fill: 'url(#gnRfade)' }, rm);
  var riverRect = E('rect', { x: 0, y: base, width: 1200, height: riverH, fill: 'url(#gnRiverG)' }, svg);
  var ref = E('g', { 'clip-path': 'url(#gnRclip)', mask: 'url(#gnRmask)', opacity: '.72' }, svg);
  var mirror = city.cloneNode(true);
  mirror.removeAttribute('id');
  freezeWindows(mirror);
  var mirrorUse = E('g', { transform: 'translate(0,' + (2 * base) + ') scale(1,-1)', filter: 'url(#gnRwave)' }, ref);
  mirrorUse.appendChild(mirror);

  /* ripple highlights: plain thin strokes, no per-line blur filter */
  for (var i = 0; i < 20; i++) {
    E('rect', {
      x: ri(0, 1200), y: ri(base, H - 4), width: ri(10, 44), height: 1.2,
      fill: Math.random() < .6 ? 'rgba(255,190,140,.4)' : 'rgba(180,150,220,.3)',
      opacity: rnd(.1, .26).toFixed(2)
    }, svg);
  }
  // crisp small stars (no big soft grey dots that read as blur)
  var dots = E('g', { fill: '#fff' }, svg);
  for (var d = 0; d < 30; d++)
    E('circle', { cx: ri(0, 1200), cy: ri(10, Math.round(H * .82)), r: rnd(.7, 1.5).toFixed(1), opacity: rnd(.45, .9).toFixed(2) }, dots);

  var box = document.querySelector('.gn-petals');
  var reflect = document.querySelector('.gn-petals-reflect');
  if (box) {
    /* 流星：细长条 + 斜向划过 + 彗尾，色相偏暖，与江城暮色一致。
       数量 12、更长拖影(64-118px)、更快(3.2-6.2s)、分布更广(2-96%)，相位打散避免扎堆。
       江面倒影层用同一组参数但走镜像动画(gnMeteorReflect)，方向与实景垂直相反。 */
    var colors = ['#fff4dc', '#ffd8a0', '#ffe9bd', '#ffcf8a'];
    for (var p = 0; p < 12; p++) {
      var len = rnd(64, 118), left = rnd(2, 96), color = pick(colors),
          dur = rnd(3.2, 6.2), delay = rnd(0, 12);
      var el = document.createElement('i');
      el.style.cssText = 'left:' + left.toFixed(1) + '%;height:' + len.toFixed(0) + 'px' +
        ';color:' + color + ';animation-duration:' + dur.toFixed(1) + 's;animation-delay:-' + delay.toFixed(1) + 's';
      box.appendChild(el);
      if (reflect) {
        var re = document.createElement('i');
        re.style.cssText = 'left:' + left.toFixed(1) + '%;height:' + len.toFixed(0) + 'px' +
          ';color:' + color + ';animation-duration:' + dur.toFixed(1) + 's;animation-delay:-' + delay.toFixed(1) + 's';
        reflect.appendChild(re);
      }
    }
  }
  /* 前景层只保留楼体，用于让烟花从楼后升起；不再克隆不透明江面矩形，
     否则江面从楼底往上盖住楼房下半，看起来像被一块遮罩截掉一半。 */
})();
