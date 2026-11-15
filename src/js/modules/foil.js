/**
 * 金箔碎屑飘落（氛围层）。
 * ---------------------------------------------------------------------------
 * 目标：不是「彩纸屑」，也不是「雪」，是黑金工作证背后那层被气流带着走的金箔。
 *
 * 为什么用预渲染贴片而不是每帧填多边形（11-15 第二轮重做）：
 *   纯色几何填充怎么调都像剪纸 —— 真金箔的「金」来自同一片上的斜向明暗渐变
 *   （迎光面亮、背光面暗）+ 边缘那圈镜面高光 + 背面整体暗哑。
 *   这些都是静态的，没必要每帧重算：启动时一次烘成 6 形状 × 5 色调 × 3 张
 *   （正面 / 背面 / 高光）小画布，运行时只剩 drawImage。
 *   顺带解决「翻面只看到一块色块变暗」的问题：翻到背面直接换一张做工不同的贴图。
 *
 * 动势（对照 B 站 banner 实拍调）：
 *   · 每片自己一段速度，depth 越大越快越大（桌面近景约 3.4s 掠完一屏，远景约 6s）；
 *   · 速度按**屏宽归一化**（见 speedK）：同一 px/s 在手机窄屏上「相对视场」快得多，
 *     手机上整体降到 0.56 档，不然看着就是往下砸；
 *   · 全局一条缓慢起伏的余风（-8 ± 6 px/s），只给整层加一点「活气」，不能把它吹斜；
 *   · 翻滚 1.7~3.6 rad/s（1.7~3.7s 一次），看得清立起 → 变窄 → 露暗背 → 展开；
 *   · 近景高速片带一条淡金竖丝拖影（长度跟着速度走，最多 2 倍）。
 *
 * 入场的铁律（三轮踩坑换来的，别动）：
 *   任何粒子都从画面外上方生成，顶部淡入（-130 → -4）全部在屏幕之外完成，
 *   进画面的那一刻就已经是满的。**绝不能在屏内生成 + 淡入** —— 那就是「凭空冒出来」。
 *   断层只能靠「起点跨度接近一屏（-0.62H ~ -16）」解决，不能靠屏内补位。
 *
 * 性能三条硬规矩：
 *   ① 不用 shadowBlur（每个粒子带阴影是数量级差距）；
 *   ② 星芒画在 ctx.restore() 之后（画在 scaleX 里会被压成一条线）；
 *   ③ 页面切到后台必须停 rAF。
 */
export function createFoil(canvas, options) {
  if (!canvas || typeof canvas.getContext !== 'function') return null;

  var opts = options || {};
  var ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return null;

  /* 参数：默认值按「全屏深色背景」调 —— 全屏面积大、观看距离远，碎片要放大一档、
     密度降一档，否则铺满会糊成一片金。 */
  var SCALE = opts.scale || 1.25;        /* 碎片尺寸倍率 */
  var DENSITY = opts.density || 6;       /* 每 DENSITY 个 CSS 像素一个粒子 */
  var MAX_COUNT = opts.maxCount || 560;
  var MIN_COUNT = opts.minCount || 60;
  var SPEED_MIN = opts.speedMin || 158;  /* px/s（参考宽 900 下的值） */
  var SPEED_MAX = opts.speedMax || 322;
  var GROUP_ALPHA = opts.alpha == null ? 0.82 : opts.alpha;  /* 整层不透明度，压住别抢主体 */
  var BURST = opts.burst !== false;      /* 打开弹层时从顶部落下来（false = 直接铺满一屏） */

  /* 五档金属色：前四档是正面片（亮金 → 深金），最后一档是背光暗片（本身就不亮）。
     每档给：正面渐变两端 + 边缘高光 / 背面渐变两端 + 背面边缘。
     ⚠️ ① 别再加纯白档 —— 一屏白点就是雪；最亮也只到 #FFF2B8 这种香槟金。
        ② 背面必须是「哑金」不是黑：一半时间在露背面，压太暗（#332404）整层就是
           一片褐色小虫（11-15 实测）。哑金只比正面暗一档、降饱和，不降色相。 */
  /* i18n-ignore-start */
  var TONES = [
    { f1: '#FFF2B8', f2: '#F2C63C', e: '#FFFDF0', b1: '#C08E22', b2: '#7A5A10', be: '#D8A63C' },
    { f1: '#FFE07A', f2: '#EBB62A', e: '#FFF6D6', b1: '#B4861E', b2: '#6E4F0C', be: '#CB9A32' },
    { f1: '#F7CE58', f2: '#DFA81E', e: '#FFF0BC', b1: '#A87A18', b2: '#654A0C', be: '#BE8C28' },
    { f1: '#FFF0AC', f2: '#F6CD46', e: '#FFFCEA', b1: '#C49526', b2: '#7C5C10', be: '#DAA838' },
    { f1: '#C08C22', f2: '#8A6112', e: '#DCAE48', b1: '#8A6414', b2: '#543A08', be: '#9E7418' }
  ];
  var HI_FILL = '#FFF0C0';   /* 整片反光时用的暖白（纯白在暗底上像灯泡） */
  /* i18n-ignore-end */

  var W = 0;
  var H = 0;
  var DPR = 1;
  var SPEED_K = 1;   /* 屏宽归一化后的速度系数，measure() 里按 speedK(W) 更新 */
  /* 闪的概率按粒子总数分档：粒子数 = W/DENSITY，桌面 1065 宽有 380 片、手机 390 宽只有 139 片。
     用同一个概率，桌面同时亮着几十个星芒，整块就成了星空「满地星星」（11-15 实测两轮）。
     窄屏略高、宽屏低一档，让「单位面积上的闪光数」大致相等。
     ⚠️ 11-15 第四轮用户反馈「太闪了，都成星星了」：0.72/0.5 → 0.42/0.30，
        并且把芒缩短、去掉斜芒与白核 —— 闪要落在「片」上，不是「点」上。 */
  var SPARKLE_P = 0.42;
  var BIG_P = 0.1;
  var particles = [];
  var sprites = null;
  var raf = null;
  var running = false;
  var last = 0;

  var reduced = typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function rand(a, b) { return a + Math.random() * (b - a); }

  /* 贴片内形状的顶点（-0.5~0.5 归一化）。
     ⚠️ 原来是 8 个点、半径 0.31~0.46 —— 那其实是个「近圆」，缩到 6px 就是一颗颗
        褐色小石子（11-15 实拍确认）。金箔是砸出来的：四五个尖角、边长悬殊，
        偶尔还会有一个凹口。所以点数 4~6、半径 0.24~0.5、两成留个内凹角。 */
  function shapePts() {
    var n = 4 + ((Math.random() * 3) | 0);
    var hole = Math.random() < 0.2 ? (Math.random() * n) | 0 : -1;
    var pts = [];
    for (var i = 0; i < n; i++) {
      var ang = (i / n) * Math.PI * 2 - Math.PI / 2 + rand(-0.2, 0.2);
      var rad = i === hole ? rand(0.12, 0.2) : rand(0.25, 0.5);
      pts.push(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    return pts;
  }

  /* 烘一张贴片。back=true 出的是「背面」：整体压暗、边缘只有一丝哑光。
     正面三件事必须同时有，缺一样就退回「彩色小纸片」：
       ① 斜向明暗渐变（头亮尾暗，金属没有均匀受光）；
       ② 一道压在左上角的镜面斜光（真正让人读出「金」的是这条白亮带）；
       ③ 一圈近白细边（薄片的厚度感，也是它比纸片锐利的原因）。
     这三样都是静态的 —— 烘一次，运行时只 drawImage。 */
  function paint(pts, dust, tone, back) {
    var S = 18, D = 2;
    var c = document.createElement('canvas');
    c.width = c.height = S * D;
    var g = c.getContext('2d');
    if (!g) return c;
    g.scale(D, D);
    g.translate(S / 2, S / 2);

    g.beginPath();
    g.moveTo(pts[0] * S, pts[1] * S);
    for (var i = 2; i < pts.length; i += 2) g.lineTo(pts[i] * S, pts[i + 1] * S);
    g.closePath();

    if (dust) {
      g.fillStyle = back ? '#33240A' : '#7A5810';
      g.fill();
      return c;
    }

    var grd = g.createLinearGradient(-S * 0.45, -S * 0.45, S * 0.45, S * 0.5);
    if (back) {
      grd.addColorStop(0, tone.b1);
      grd.addColorStop(0.55, tone.b2);
      grd.addColorStop(1, tone.b1);
    } else {
      grd.addColorStop(0, tone.f1);
      grd.addColorStop(0.62, tone.f2);
      grd.addColorStop(1, tone.f1);
    }
    g.fillStyle = grd;
    g.fill();

    /* 镜面斜光：裁进本体轮廓，从左上一角扫下来。
       宽度只占本体一半 —— 盖满就成了一块淡黄板，看不出是斜的。 */
    if (!back) {
      g.save();
      g.clip();
      var sh = g.createLinearGradient(-S * 0.5, -S * 0.5, S * 0.1, S * 0.18);
      sh.addColorStop(0, 'rgba(255,250,228,0.95)');
      sh.addColorStop(0.42, 'rgba(255,240,190,0.30)');
      sh.addColorStop(1, 'rgba(255,240,190,0)');
      g.fillStyle = sh;
      g.fillRect(-S / 2, -S / 2, S, S);
      g.restore();
    }

    /* 边缘：正面近白细边（0.5 不透明度 —— 太高会糊成一圈雾，碎片看着发虚），
       背面只有一层哑光暗边。宽度 1.1 逻辑像素，缩到 6px 时还剩 0.2px，
       抗锯齿会把它糊成一条淡线 —— 不能更细，否则等于没有。 */
    g.lineWidth = back ? 0.9 : 1.1;
    g.strokeStyle = back ? tone.be : tone.e;
    g.globalAlpha = back ? 0.32 : 0.5;
    g.stroke();

    /* 背光侧压一道暗边：金属薄片的「厚度」来自一亮一暗的两条边，
       只给亮边的话缩到几像素就成了均匀色块。裁进本体，只压右下角一条。 */
    if (!back) {
      g.save();
      g.beginPath();
      g.moveTo(pts[0] * S, pts[1] * S);
      for (var j = 2; j < pts.length; j += 2) g.lineTo(pts[j] * S, pts[j + 1] * S);
      g.closePath();
      g.clip();
      var dk = g.createLinearGradient(S * 0.2, S * 0.2, S * 0.5, S * 0.5);
      dk.addColorStop(0, 'rgba(58,40,6,0)');
      dk.addColorStop(1, 'rgba(48,32,4,0.55)');
      g.fillStyle = dk;
      g.fillRect(-S / 2, -S / 2, S, S);
      g.restore();
    }
    return c;
  }

  /* 高光贴片：同一形状填暖白，专门给「唰地反光」用。
     叠加它而不是重填一遍路径，闪的时候才不会溢成一块白方块。 */
  function paintHi(pts, dust) {
    var S = 18, D = 2;
    var c = document.createElement('canvas');
    c.width = c.height = S * D;
    var g = c.getContext('2d');
    if (!g) return c;
    g.scale(D, D);
    g.translate(S / 2, S / 2);
    g.beginPath();
    g.moveTo(pts[0] * S, pts[1] * S);
    for (var i = 2; i < pts.length; i += 2) g.lineTo(pts[i] * S, pts[i + 1] * S);
    g.closePath();
    g.fillStyle = dust ? '#C79A3A' : HI_FILL;
    g.fill();
    return c;
  }

  function buildSprites() {
    var out = [];
    for (var t = 0; t < TONES.length; t++) {
      for (var i = 0; i < 6; i++) {
        var pts = shapePts();
        out.push({
          tone: t,
          f: paint(pts, false, TONES[t], false),
          b: paint(pts, false, TONES[t], true),
          h: paintHi(pts, false)
        });
      }
    }
    /* 微尘单独两张（暗金）：1~2px 的点不能带高光，否则就是雪粒 */
    var dp = shapePts();
    out.push({
      tone: 4,
      dust: true,
      f: paint(dp, true, TONES[4], false),
      b: paint(dp, true, TONES[4], true),
      h: paintHi(dp, true)
    });
    return out;
  }

  function pickSprite() {
    /* 背光暗片（第 5 档）占 16%、深金 16%：金属靠「一亮一暗」才有质感，
       全是高光片就退化成纸屑。但暗片别超过两成 —— 深色底上再加一堆暗片，
       整层会糊成褐色雪（11-15 实测）。 */
    var r = Math.random();
    var tone = r < 0.16 ? 4 : r < 0.32 ? 2 : (Math.random() * 4) | 0;
    return sprites[tone * 6 + ((Math.random() * 6) | 0)];
  }

  /* 四种形态：直条 42% / 不规则碎 38% / 短卷片 12% / 微尘 8%
     ⚠️ 11-15 用户对着 B 站 banner 复核：「我们的又弯又长」→ 收弯、收长；
        紧接着又说「像飘雪花」—— 雪花感来自「小而均匀」，不是来自「长」。
        现在靠贴片的明暗层次去区分，形态只要「不规则、别太长」即可。
        宽长比按 1:1.8 给：再细就成了「丝线」，一屏全是线会像下雨不像金箔。 */
  function makeShape() {
    var r = Math.random();
    /* 微尘只留 5%：1~2px 的暗点在深色底上不是「碎末」，是一粒粒黑点（远看像屏脏了）。 */
    if (r < 0.05) return { shape: 'dust', w: rand(1.2, 2.2), h: rand(1.3, 2.6) };
    if (r < 0.19) return { shape: 'ribbon', w: rand(3, 4.2), h: rand(5.4, 8) };
    if (r < 0.62) return { shape: 'shard', w: rand(3.4, 7), h: rand(3.2, 6.2) };
    /* 直条别再拉长：h 上限收到 7（宽长比最大 1:2.9）。
       碎片被 scaleX 压窄时会长成一根「白针」，是雪花感最后的残留。 */
    return { shape: 'rect', w: rand(2.6, 4.8), h: rand(3.6, 7) };
  }

  /* 三种入场方式：
     burst   —— 弹层刚打开：全部排在屏幕上沿之外，配一个初速倍率「喷」进来；
     respawn —— 单颗落到底后重生，从顶部外一点点进入；
     spread  —— 尺寸变化时新增的粒子，直接铺开，别让画面空一下。 */
  function place(p, mode) {
    var sp = makeShape();
    /* 景深跨度 0.45~1.5：绘制尺寸直接乘它 —— 同屏既有 3px 的远碎末、
       也有 20px 的近景大片，这个「大小差 6 倍」才是金箔的层次。
       ⚠️ 它同时控制速度与拖影门槛，不是纯粹的性能参数。 */
    var depth = rand(0.45, 1.5);
    var burst = mode === 'burst';

    p.shape = sp.shape;
    p.w = sp.w * SCALE;
    p.h = sp.h * SCALE;
    p.depth = depth;
    /* 微尘用专门的暗色贴片（不能带高光，否则 1px 的亮点就是雪粒） */
    p.spr = sp.shape === 'dust' ? sprites[sprites.length - 1] : pickSprite();
    p.x = rand(-24, W + 24);

    if (burst) {
      /* 入场时间摊到接近「一个下落周期」（现在约 3.4s）。
         一秒全进场，接下来一秒半是空窗：粒子全在下半屏、还没到底重生，上半屏整段空掉。
         摊开后顶部一直在进新的，画面才是持续的帘子。 */
      p.y = rand(-H * 0.4, -10);
      /* 六成挤在头 0.8s 冲进来 —— 那是「喷射」的冲击力；剩下四成补到 2.6s，填空窗。 */
      p.delay = Math.random() < 0.6 ? rand(0, 0.8) : rand(0.8, 2.6);
      p.boost = 1.35 + rand(0, 0.7) + depth * 0.35;
    } else {
      /* 重生一律在屏幕上方之外生成 —— 整层只有这一条铁律：画面里不会凭空多出粒子。
         跨度接近一屏（-0.62H ~ -16）：起点连续，任何高度随时有粒子流过，不会空出整段。 */
      p.y = rand(-H * 0.62, -16);
      p.delay = 0;
      p.boost = 1;
    }

    /* 速度分层 0.66~1.41 倍（近景快而大、远景慢而小）。
       雪花像雪是因为所有点同一个速度匀速落；金箔有明确的层，快慢交错。
       ⚠️ 统一乘 SPEED_K：手机窄屏降速，见 speedK()。 */
    p.vy = rand(SPEED_MIN, SPEED_MAX) * (0.74 + 0.44 * depth) * SPEED_K;
    /* 横向：金箔是「被气流捎带的薄片」，主体还是往下掉，横漂只是配菜（11-15 二次反馈：
       看着像斜着飘 —— 下落放慢之后，原来 -26~-62 的横速占比翻倍，整层就成了斜线雨）。
       现在横速压到 2~4 成，合速度与竖直夹角约 3~6°，是「落」而不是「斜飞」。
       跟着竖直一起乘 SPEED_K，夹角才不会被窄屏降速改掉。 */
    p.vx = (rand(-11, -2) - depth * 4) * SPEED_K;
    p.swayAmp = rand(1.4, 5) * (0.6 + 0.5 * depth) * (0.7 + 0.3 * SPEED_K);
    p.swaySpeed = rand(0.22, 0.68);
    p.swayPhase = rand(0, Math.PI * 2);
    /* 朝向别集中成一片竖条（满屏竖丝像雨）。-1.15~0.9 ≈ -66°~52°，
       ⚠️ 上限别超 ±1.35：假翻面是 scaleX，接近 90° 时「压窄」会被读成「变宽」。 */
    p.rot = rand(-1.15, 0.9);
    /* 翻滚要看得见但不抢速度：下落放慢之后，翻面节奏也得跟着松一档，
       否则「片片在慢慢飘、却各自转得飞快」，两种速度打架，整层就假。
       1.7~3.6 rad/s（桌面）≈ 1.7~3.7s 一次自转，亮面暗面来回切，金属感靠它。
       ⚠️ 跟 vy 同比乘 SPEED_K —— 这是「翻滚速度 = 相对下落速度」的唯一保证。 */
    p.vrot = rand(-1.15, 1.15) * SPEED_K;
    p.flip = rand(0, Math.PI * 2);
    p.vflip = rand(1.7, 3.6) * SPEED_K;
    p.alpha = rand(0.78, 1) * (0.84 + 0.16 * depth);
    p.trail = Math.random() < 0.52 && depth > 0.62;
    /* 微尘不闪：1~2px 的点打上十字星，就是一颗颗雪星 */
    p.sparkle = sp.shape !== 'dust' && Math.random() < SPARKLE_P;
    /* 每片一个闪光频率（1.1~2.3 倍）：节奏错开，一屏才一直是「这里一下、那里一下」，
       同步闪会看出是个程序，不是光。 */
    p.sparkleSpeed = rand(1.1, 2.3);
    p.sparklePhase = rand(0, Math.PI * 2);
    p.sparkleRot = rand(0, Math.PI * 2);
    /* 10%（窄屏）/ 6%（宽屏）是「大闪」：芒稍长一档。全是均等的闪，
       看着像一层统一频率的 LED；少数几片亮得扎眼，才是真金箔在光下翻面。 */
    p.sparkleBig = Math.random() < BIG_P;
    p.fade = 1;
    return p;
  }

  function targetCount() {
    var n = Math.round(W / DENSITY);
    return Math.max(MIN_COUNT, Math.min(MAX_COUNT, n));
  }

  function sync(mode) {
    var n = targetCount();
    while (particles.length < n) particles.push(place({}, mode));
    if (particles.length > n) particles.length = n;
  }

  function measure() {
    var w = canvas.clientWidth || canvas.offsetWidth;
    var h = canvas.clientHeight || canvas.offsetHeight;
    if (!w || !h) return false;
    /* 尺寸没变就别重置粒子：重置会让整层「跳一下」 */
    if (Math.abs(w - W) < 1 && Math.abs(h - H) < 1) return true;

    W = w;
    H = h;
    SPEED_K = speedK(W);
    /* 见 SPARKLE_P 的注释：窄屏略高、宽屏收一档 */
    SPARKLE_P = W < 700 ? 0.42 : 0.30;
    BIG_P = W < 700 ? 0.1 : 0.06;
    DPR = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    sync('spread');
    return true;
  }

  /* 速度按屏宽归一化。绝对 px/s 不可移植：手机 390 宽只有桌面的三分之一，
     一片 20px 金箔横穿一屏只要一秒多；碎片占视场的比例大，竖直方向也会读成「往下砸」。
     速度感知 ≈ 位移 / 视场，所以按参考宽 900 折一档：
       390（手机）→ 0.56｜768（平板）→ 0.85｜≥900（桌面）→ 1，不放大。 */
  function speedK(w) {
    return Math.min(1, Math.max(0.56, w / 900));
  }

  /* 全局余风：一条缓慢起伏、所有碎片共享的横向气流（-8 ± 6 px/s）。
     没有它，一屏碎片各飘各的，像散沙；有它，整层是「同一阵风捎着」。
     ⚠️ 但幅度必须远小于下落速度：原来 -20±16 配上慢速下落，整层斜成一道帘子
        （用户 11-15：「金箔感觉是斜着飘的」）。现在横向只占竖直的 3~5%，风只是让它「活」一点。 */
  var windPhase = rand(0, Math.PI * 2);
  /* 余风也乘 SPEED_K：不然窄屏上竖直慢了、风没慢，整层又斜回去了。 */
  function windAt(t) { return (-8 + 6 * Math.sin(t * 0.21 + windPhase)) * SPEED_K; }

  function update(p, dt, t) {
    /* 初速倍率回落到 1：指数逼近，约 0.8s 收敛 —— 「被喷出来之后散开」的观感 */
    if (p.boost > 1) {
      p.boost += (1 - p.boost) * Math.min(1, dt * 3.4);
      if (p.boost < 1.004) p.boost = 1;
    }

    p.y += p.vy * p.boost * dt;
    p.x += (p.vx + windAt(t)) * dt;
    /* 余风一直在往左推：出界后从另一侧屏外补回来，否则飘几分钟左边就空了。
       补位点在画面之外（-3w / W+3w），看不到跳变。 */
    if (p.x < -p.w * 3) p.x = W + p.w * 2;
    else if (p.x > W + p.w * 3) p.x = -p.w * 2;
    p.rot += p.vrot * dt;
    p.flip += p.vflip * dt;

    /* 底部渐隐再重生，避免「凭空消失」的硬边；顶部同理淡入，别从帘子上方硬切 */
    var fadeSpan = 64;
    var fadeStart = H - fadeSpan;
    if (p.y > fadeStart) {
      p.fade = Math.max(0, 1 - (p.y - fadeStart) / fadeSpan);
    } else if (p.y < -4) {
      /* 顶部淡入全部放在屏幕之外完成（-130 → -4），进画面的那一刻已经满不透明。
         以前是 -40 → 20，有一半淡入发生在可见区域，看上去就是「顶上突然冒出一点」。 */
      p.fade = Math.max(0, (p.y + 130) / 126);
    } else {
      p.fade = 1;
    }
    if (p.y > H + 34) place(p, 'respawn');
  }

  function draw(p, t) {
    var sway = Math.sin(t * p.swaySpeed + p.swayPhase) * p.swayAmp;
    var sx = Math.cos(p.flip);            /* -1..1 → 假 3D 翻面，省掉 3D 场景 */
    /* 翻到侧面时压窄，但留一条下限（0.16）：
       完全按 |cos| 走的话每片每两秒都会变成一根「针」，一屏全是细白线 ——
       那不是薄片，是划痕。留一点宽度，薄片才一直是个「形」。 */
    var narrow = 0.16 + 0.84 * Math.abs(sx);
    var w = p.w * p.depth;
    var h = p.h * p.depth;
    /* 贴片里形状占 ±0.46，四周留白给边缘高光 —— 绘制时放大一点补回来 */
    var PAD = 1.1;
    var dw = w * PAD;
    var dh = h * PAD;

    /* 反光不是缓慢明暗，是「瞬间一闪」：幂次把 sin 收成窄峰。
       11-15 第四轮（用户：「太闪了，都成星星了」）：概率收到 42%/30%、
       幂次回 4.2（峰更短）、频率 3.0。闪的主体永远是「整片变亮」，
       星芒只是它边上的一点余晖 —— 这条不能反过来，反过来就是一屏星星。
       ⚠️ 幂次别低于 3：那会变成常亮，整层金箔一起发白，成了「灯没关」。 */
    var flash = 0;
    if (p.sparkle) {
      var tw = Math.sin(t * 3.0 * p.sparkleSpeed + p.sparklePhase);
      if (tw > 0) flash = Math.pow(tw, 4.2);
    }

    /* 侧面变暗但别变黑：深色底上「暗片」= 一团褐斑，看着像脏东西。
       原来侧面压到 0.26，一屏总有几十片在侧面，整层就发脏。 */
    var dim = narrow < 0.4 ? 0.55 : (narrow < 0.75 ? 0.82 : 1);
    var base = p.alpha * p.fade * GROUP_ALPHA;
    /* 透视横移：真薄片绕竖轴转时，朝前的那半边会往一侧偏。
       这一点点位移（最多 0.3·w，约 2px）是「片」和「点」的分水岭。 */
    var slant = sx * w * 0.3 * (1 - narrow);
    var spr = sx >= 0 ? p.spr.f : p.spr.b;

    /* 拖影：人眼对高速物有残像，没有这条会显得「贴上去的」。
       拉成竖向长条（长度跟着速度走，最多 2 倍、alpha 只有 0.09），
       像照片里的一条淡金色竖丝。⚠️ 别拉到 2 倍以上，会变成彗星尾巴。
       ⚠️ 拖影方向必须跟「下落方向」走，不能跟片子的自转（p.rot）：
          碎片翻到 60° 时拖影也跟着斜 60°，整层就像被风斜着刮（用户 11-15 反馈）。
          运动模糊是速度的残像，碎片再怎么翻滚，印子都该是竖直的。 */
    if (p.trail) {
      var tl = 1.25 + Math.min(0.45, p.vy / 700);
      ctx.save();
      ctx.translate(p.x + sway + slant, p.y - h * (tl - 1) * 0.5);
      ctx.scale(Math.max(0.1, narrow), tl);
      ctx.globalAlpha = base * 0.09;
      ctx.drawImage(spr, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    }

    ctx.save();
    ctx.translate(p.x + sway + slant, p.y);
    ctx.rotate(p.rot);
    ctx.scale(Math.max(0.1, narrow), 1);

    ctx.globalAlpha = Math.min(1, base * dim);
    ctx.drawImage(spr, -dw / 2, -dh / 2, dw, dh);

    /* 反光扫过：整片被照亮一下。这是「亮片闪」的主体 —— 只提 alpha 只会让碎片更黄，
       看不出「闪」；金属反光是镜面的：短暂变成一片浅色高光，下一秒又落回暗金。
       贴片按本体轮廓裁好，叠上去不会溢成一个白方块。 */
    if (flash > 0.14) {
      ctx.globalAlpha = Math.min(1, base * (0.34 + dim * 0.66) * flash * 1.7);
      ctx.drawImage(p.spr.h, -dw / 2, -dh / 2, dw, dh);
    }
    ctx.restore();

    /* 星芒：必须画在 restore 之后，否则被 scaleX 压成一条线。
       ⚠️ 芒必须够粗才看得见（0.1·s ≈ 0.5px 会被抗锯齿磨平）；
          但也别太大 —— 一屏几十个亮十字就成了满地星星。
       11-15 第四轮：阈值 0.08→0.2（只有最亮那一下才出芒）、长度砍到约一半、
       去掉 45° 斜芒、去掉纯白小核 —— 那三样是「星星」感的主要来源，
       金箔真实的反光是「片上一亮、边缘一丝」，不是一颗四角星。 */
    if (flash > 0.2) {
      var sMax = Math.min(SCALE, 1.3) * (W < 700 ? 0.85 : 1) * (p.sparkleBig ? 1.3 : 1);
      var s = (1.3 + p.depth * 1.0) * (0.45 + flash * 0.85) * sMax;
      var a = Math.min(1, flash * 1.7) * base;

      ctx.save();
      ctx.translate(p.x + sway + slant, p.y);
      ctx.rotate(p.sparkleRot);        /* 每片朝向不同，否则满屏同向十字，一眼假 */
      ctx.fillStyle = '#FFE3A6';

      /* 外层淡辉光：比内层短一截就够，再长就成了一团雾 */
      ctx.globalAlpha = a * 0.26;
      ctx.fillRect(-s * 0.26, -s * 1.15, s * 0.52, s * 2.3);
      ctx.fillRect(-s * 1.15, -s * 0.22, s * 2.3, s * 0.44);

      /* 内层亮芒：竖长横短，比等臂十字更像反光 */
      ctx.globalAlpha = a;
      ctx.fillRect(-s * 0.09, -s * 0.98, s * 0.18, s * 1.96);
      ctx.fillRect(-s * 0.52, -s * 0.07, s * 1.04, s * 0.14);

      /* 亮核：给闪一个「着落点」，只有芒的话会像浮在空中的十字。
         用暖白不用纯白 —— 纯白点在黑底上就是一颗星。 */
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.16, 0, 6.28318);
      ctx.fill();
      ctx.restore();
    }
  }

  function tick(now) {
    raf = null;
    if (!running) return;
    if (!last) last = now;
    /* dt 封顶 50ms：切回前台时 now 会跳一大截，不封顶整层会「瞬移」一下 */
    var dt = Math.min((now - last) / 1000, 0.05);
    last = now;

    ctx.clearRect(0, 0, W, H);
    var t = now / 1000;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      /* 入场延迟期间不画也不动：它们还在屏幕外排队 */
      if (p.delay > 0) { p.delay -= dt; continue; }
      update(p, dt, t);
      draw(p, t);
    }
    raf = requestAnimationFrame(tick);
  }

  function onResize() {
    if (running) measure();
  }

  function onVisibility() {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = null;
    } else if (running && !raf && !reduced) {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  function start() {
    if (reduced) return;          /* 系统要求减少动效：这一层干脆不出现 */
    running = true;
    /* 贴片在第一次真正要画的时候才烘：没打开弹层的页面不该为它付这个成本 */
    if (!sprites) sprites = buildSprites();
    if (!measure()) return;       /* 弹层刚变可见，尺寸可能还没量到，下一帧再试 */

    /* 每次打开都重新「喷」一次：否则第二次打开会接着上一轮的位置，一屏都是金屑 */
    if (BURST) {
      for (var i = 0; i < particles.length; i++) place(particles[i], 'burst');
    }

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    if (!raf) {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    last = 0;
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
    /* 清屏：否则下次打开会先看到上一轮定格的一帧 */
    if (W && H) ctx.clearRect(0, 0, W, H);
  }

  return { start: start, stop: stop, resize: measure };
}
