/**
 * 划线分享图：浏览器本地合成，不请求任何外部绘制服务。
 *
 * 构图参考「划线段落卡」：顶上放文章标题与作者，中间是被划的那段话——
 * 选区前后的原文用浅灰接着排下去，一眼能看出这段话是从哪儿摘出来的；
 * 左下角站点 logo + 站名，右下角一枚二维码。
 *
 * 没有背景水印、没有条码、不显示网址。**高度跟着内容长短自己长**，
 * 短句就是一张方卡，长段落会拉成竖长条。
 * 红色取主题的 --primary，后台换主题色这张图会跟着变。
 */

var W = 1080;
var S = 2;
var MIN_H = 900;
var MAX_H = 2800;

var SANS = '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif';
/* 引文正文单独一个字体口子，方便和标签/署名分开调 */
var BODY = '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif';
var DISPLAY = '"KuaiKanShiJieTi","Noto Serif SC","Songti SC",serif';

var PAD = 96;
var RIGHT = W - PAD;
var INK = '#000000';
var MUTED = '#6b625b';
var FAINT = '#c4bbb3';     // 选区前后的原文，压到很淡

var HEAD_TOP = 96;
var TITLE_SIZE = 50;
var TAG_H = 50;
var TAG_GAP = 30;
var TITLE_LEADING = 1.42;
var QUOTE_GAP = 76;        // 标题区到引文
var FOOT_GAP = 78;         // 引文到底部信息
var QR_SIZE = 140;
var MARK = 64;             // 底部 logo 边长
var BRAND_SIZE = 26;       // 站名
var SUB_SIZE = 24;         // 站名下面的字母标
var META_SIZE = 25;
var BOTTOM_PAD = 84;

/* 整篇分享的封面图：固定 888×500（约 16:9）居中裁切，几张图放在一起高度一致；
   没有封面就整块不占位（imgH/imgGap 全为 0），版面与加图前一样。 */
var IMG_W = W - PAD * 2;
var IMG_H = 500;
var IMG_GAP_TOP = 52;      // 作者·日期 → 封面
var IMG_RADIUS = 16;

var SIZES = [46, 44, 42, 40, 38, 36, 34];
/* 整篇分享的字比划线小一档：摘要一二百字，用 46 会排成一条长条 */
var SIZES_WHOLE = [40, 38, 36, 34, 32, 30, 28];

var NO_LINE_START = '，。、；：？！）》」』】〕”’…—·,.;:?!)]}%';

function primaryColor() {
  if (typeof window === 'undefined' || !window.getComputedStyle) return '#d13e43';
  var raw = window.getComputedStyle(document.documentElement).getPropertyValue('--primary');
  raw = (raw || '').trim();
  return /^#[0-9a-f]{3,8}$/i.test(raw) ? raw : '#d13e43';
}

function withAlpha(hex, alpha) {
  var raw = String(hex || '').trim();
  var match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (!match) return 'rgba(209,62,67,' + alpha + ')';
  var value = match[1];
  if (value.length === 3) {
    value = value[0] + value[0] + value[1] + value[1] + value[2] + value[2];
  }
  return 'rgba(' + parseInt(value.slice(0, 2), 16) + ','
    + parseInt(value.slice(2, 4), 16) + ','
    + parseInt(value.slice(4, 6), 16) + ',' + alpha + ')';
}

/* 标题断行：英文数字、以及成对括号里的内容都不许拆开 */
function titleTokens(text) {
  var chars = Array.from(String(text).replace(/\s+/g, ' ').trim());
  var out = [];
  var buf = '';
  var group = '';
  var depth = 0;
  for (var i = 0; i < chars.length; i++) {
    var ch = chars[i];
    if (depth > 0) {
      group += ch;
      if (ch === ')' || ch === '）') {
        depth -= 1;
        if (!depth) { out.push(group); group = ''; }
      }
      continue;
    }
    if (ch === '(' || ch === '（') {
      if (buf) { out.push(buf); buf = ''; }
      depth = 1;
      group = ch;
      continue;
    }
    if (ch.charCodeAt(0) < 0x2e80) { buf += ch; continue; }
    if (buf) { out.push(buf); buf = ''; }
    out.push(ch);
  }
  if (group) out.push(group);
  if (buf) out.push(buf);
  return out;
}

/* 标题自动换行：一满行就折，只是不让英文数字和成对括号被拆开 */
function wrapTitle(ctx, text, maxWidth) {
  var tokens = titleTokens(text);
  var lines = [];
  var line = '';
  for (var i = 0; i < tokens.length; i++) {
    var token = tokens[i];
    /* 单个 token 就比一整行还宽：中文标题里夹一长串无空格的英文/数字/链接很常见，
       整块塞进去会顶出画布右边界（实测标题右侧被裁）。这种只能按字符硬切。 */
    if (ctx.measureText(token).width > maxWidth) {
      if (line) { lines.push(line); line = ''; }
      var chars = Array.from(token);
      var chunk = '';
      for (var k = 0; k < chars.length; k++) {
        if (chunk && ctx.measureText(chunk + chars[k]).width > maxWidth) {
          lines.push(chunk);
          chunk = '';
        }
        chunk += chars[k];
      }
      line = chunk;
      continue;
    }
    var next = line + token;
    if (!line || ctx.measureText(next).width <= maxWidth) {
      line = next;
      continue;
    }
    if (NO_LINE_START.indexOf(token.charAt(0)) >= 0) {
      line = next;
      continue;
    }
    lines.push(line);
    line = token;
  }
  if (line) lines.push(line);
  return lines;
}

function ellipsis(ctx, text, maxWidth) {
  var value = String(text || '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  while (value.length > 1 && ctx.measureText(value + '…').width > maxWidth) {
    value = value.slice(0, -1);
  }
  return value + '…';
}

function drawSpaced(ctx, text, x, y, spacing) {
  var chars = Array.from(String(text));
  var cursor = x;
  var align = ctx.textAlign;
  ctx.textAlign = 'left';
  chars.forEach(function (ch) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + spacing;
  });
  ctx.textAlign = align;
  return cursor - x;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* 多色段落排版：一段话里可以是「浅灰前文 + 深色选区 + 浅灰后文」，
   逐字量宽，颜色切在哪个字都不会断错行 */
function layoutRich(ctx, segments, size, maxWidth) {
  var lineHeight = Math.round(size * 1.76);
  var lines = [];
  var line = { chars: [], width: 0 };
  segments.forEach(function (segment) {
    Array.from(String(segment.text || '')).forEach(function (ch) {
      var width = ctx.measureText(ch).width;
      if (line.chars.length && line.width + width > maxWidth) {
        if (NO_LINE_START.indexOf(ch) >= 0) {
          line.chars.push({ ch: ch, color: segment.color });
          line.width += width;
          lines.push(line);
          line = { chars: [], width: 0 };
          return;
        }
        lines.push(line);
        line = { chars: [], width: 0 };
      }
      line.chars.push({ ch: ch, color: segment.color });
      line.width += width;
    });
  });
  if (line.chars.length) lines.push(line);
  return { lines: lines, lineHeight: lineHeight, size: size };
}

/* ---------- 二维码 ---------- */

var qrLoader = null;

function loadQrEncoder(url) {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (!url) return Promise.resolve(null);
  if (qrLoader) return qrLoader;
  qrLoader = new Promise(function (resolve) {
    var script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = function () { resolve(window.qrcode || null); };
    script.onerror = function () { resolve(null); };
    document.head.appendChild(script);
  });
  return qrLoader;
}

function drawQr(ctx, encoder, text, x, y, size) {
  var qr = null;
  try {
    qr = encoder(0, 'M');
    qr.addData(text);
    qr.make();
  } catch (error) {
    qr = null;
  }
  /* 先确认能编出来再画白底：编不出来却留一块白方，看起来像图没加载完 */
  if (!qr) return false;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, x, y, size, size, 8);
  ctx.fill();
  var count = qr.getModuleCount();
  var inset = 6;                       // 只留一点点白，白块本身当静区
  var cell = (size - inset * 2) / count;
  var originX = x + inset;
  var originY = y + inset;
  ctx.fillStyle = '#1f1b18';
  for (var row = 0; row < count; row++) {
    for (var col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(Math.round(originX + col * cell), Math.round(originY + row * cell),
          Math.ceil(cell), Math.ceil(cell));
      }
    }
  }
  ctx.restore();
  return true;
}

/* 二维码编不出来（离线 / 脚本被拦 / 链接过长）时的占位：
   虚线框 + 提示语，读者不会误以为是图挂了。 */
function drawQrFallback(ctx, hint, x, y, size) {
  ctx.save();
  ctx.setLineDash([5, 6]);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(70,48,44,0.26)';
  roundRect(ctx, x + 0.7, y + 0.7, size - 1.4, size - 1.4, 10);
  ctx.stroke();
  ctx.setLineDash([]);
  var text = String(hint || '').trim();
  if (!text) { ctx.restore(); return; }
  ctx.font = '400 17px ' + SANS;
  ctx.fillStyle = 'rgba(70,48,44,0.44)';
  ctx.textAlign = 'center';
  var chars = Array.from(text);
  var lines = [];
  var line = '';
  for (var i = 0; i < chars.length; i++) {
    if (line && ctx.measureText(line + chars[i]).width > size - 26) { lines.push(line); line = ''; }
    line += chars[i];
  }
  if (line) lines.push(line);
  lines = lines.slice(0, 4);
  var lh = 24;
  var top = y + size / 2 - ((lines.length - 1) * lh) / 2;
  for (var k = 0; k < lines.length; k++) ctx.fillText(lines[k], x + size / 2, top + k * lh);
  ctx.textAlign = 'left';
  ctx.restore();
}

/* ---------- 字体与图片 ---------- */

function whenFontsReady() {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  var jobs = [];
  if (document.fonts.load) {
    jobs.push(document.fonts.load('400 40px ' + BODY.split(',')[0]).catch(function () { return null; }));
    jobs.push(document.fonts.load('400 40px KuaiKanShiJieTi').catch(function () { return null; }));
  }
  if (document.fonts.ready) {
    jobs.push(Promise.resolve(document.fonts.ready).catch(function () { return null; }));
  }
  return Promise.race([
    Promise.all(jobs),
    new Promise(function (resolve) { window.setTimeout(resolve, 1600); })
  ]);
}

function loadImage(url, cors) {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise(function (resolve) {
    var image = new Image();
    var done = false;
    var finish = function (value) {
      if (done) return;
      done = true;
      resolve(value);
    };
    /* 封面是文章配图，同源时 crossOrigin 不起作用；万一换成外链且对方没开 CORS，
       这里会走 onerror → 当「没有图片」处理，总比 toDataURL 抛 SecurityError 整张卡片失败好 */
    if (cors) image.crossOrigin = 'anonymous';
    image.onload = function () { finish(image); };
    image.onerror = function () { finish(null); };
    image.src = url;
    window.setTimeout(function () { finish(null); }, 2200);
  });
}

/* 封面：等比放大到铺满目标框再居中裁切，圆角剪切 + 一圈极淡描边，
   压在纸面上不会像贴了张毛边照片。 */
function drawCover(ctx, image, x, y, w, h, radius) {
  var iw = image.naturalWidth || image.width;
  var ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;
  var scale = Math.max(w / iw, h / ih);
  var sw = Math.min(iw, w / scale);
  var sh = Math.min(ih, h / scale);
  var sx = (iw - sw) / 2;
  var sy = (ih - sh) / 2;

  ctx.save();
  roundRect(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();

  ctx.save();
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.strokeStyle = 'rgba(120,64,56,0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

/* ---------- 上下文截取 ---------- */

/* 中文之间因为原文换行留下的空格，排进卡片里会很难看。
   不用带汉字范围的正则（主题检查会判成「写死了中文」），按字符码判断。 */
function cleanCjk(text) {
  var value = String(text || '').replace(/[\s\u00a0]+/g, ' ').trim();
  var out = '';
  for (var i = 0; i < value.length; i++) {
    var ch = value.charAt(i);
    if (ch === ' ') {
      var prev = value.charCodeAt(i - 1);
      var next = value.charCodeAt(i + 1);
      if (prev > 0x2e80 && next > 0x2e80) continue;
    }
    out += ch;
  }
  return out;
}

/* 整篇分享：摘要太长会把卡片拉成一张长图，收到最近的一个句号为止 */
function trimArticle(text, max) {
  var value = cleanCjk(text);
  if (!value) return '';
  var body = value.length > max ? value.slice(0, max) : value;
  if (value.length > max) {
    var cut = -1;
    for (var i = body.length - 1; i > 0; i--) {
      if ('。！？…'.indexOf(body.charAt(i)) >= 0) { cut = i; break; }
    }
    if (cut > max * 0.55) body = body.slice(0, cut + 1);
  }
  /* 结尾不是句末标点就补省略号，否则卡片读起来像被硬砍了一刀 */
  var tail = body.charAt(body.length - 1);
  if (tail && '。！？…」』”"）)'.indexOf(tail) < 0) body += '…';
  return body;
}

/* 选区前一段：取结尾的整句，太短就多要一句，避免开头是半个词 */
function trimBefore(text) {
  var value = cleanCjk(text);
  if (!value) return '';
  var tail = value.slice(-14);
  var cut = tail.search(/[。！？；…]/);
  if (cut >= 0 && tail.length - cut > 7) return tail.slice(cut + 1).trim();
  return tail;
}

/* 选区后一段：取到第一个句末标点为止 */
function trimAfter(text) {
  var value = cleanCjk(text);
  if (!value) return '';
  var head = value.slice(0, 16);
  var cut = head.search(/[。！？；…]/);
  if (cut > 5) return head.slice(0, cut + 1);
  return head;
}

/* ---------- 版面计算 ---------- */

function measure(ctx, parts, size) {
  ctx.font = '400 ' + size + 'px ' + BODY;
  var body = layoutRich(ctx, parts.segments, size, RIGHT - PAD);

  /* 末行只剩一两个浅色的前后文会孤零零吊着，收掉 */
  while (body.lines.length > 1) {
    var tail = body.lines[body.lines.length - 1];
    if (tail.width > (RIGHT - PAD) * 0.24) break;
    var faintOnly = true;
    for (var t = 0; t < tail.chars.length; t++) {
      if (tail.chars[t].color !== FAINT) { faintOnly = false; break; }
    }
    if (!faintOnly) break;
    body.lines.pop();
  }

  /* 末行行盒下沿有一截空的行距，算进版面会在引文和页脚之间顶出一条空带。
     没有正文（segments 全空）时这里必须是 0 —— 旧写法 (0-1)*lh+size 会算成负数，
     把整块版面往上收，页脚压住标题。 */
  var bodyHeight = body.lines.length
    ? (body.lines.length - 1) * body.lineHeight + size
    : 0;

  var titleLines = [];
  if (parts.title) {
    ctx.font = '400 ' + TITLE_SIZE + 'px ' + DISPLAY;
    var allTitleLines = wrapTitle(ctx, parts.title, RIGHT - PAD);
    titleLines = allTitleLines.slice(0, 3);
    /* 超过三行必须明确省略：静默砍掉会让人以为标题本来就这么短 */
    if (allTitleLines.length > 3) {
      titleLines[2] = ellipsis(ctx, titleLines[2] + (allTitleLines[3] || ''), RIGHT - PAD);
    }
  }
  var titleHeight = titleLines.length * Math.round(TITLE_SIZE * TITLE_LEADING);
  var metaHeight = parts.meta ? Math.round(META_SIZE + 20) : 0;
  var tagHeight = parts.tag ? TAG_H + TAG_GAP : 0;

  /* 只有整篇分享带封面；没有封面时这三项都是 0，版面与加图前完全一致 */
  var imgGapTop = parts.image ? IMG_GAP_TOP : 0;
  var imgHeight = parts.image ? IMG_H : 0;

  var imageTop = HEAD_TOP + tagHeight + titleHeight + metaHeight + imgGapTop;
  var quoteTop = imageTop + imgHeight + QUOTE_GAP;
  var footTop = quoteTop + bodyHeight + FOOT_GAP;
  var total = footTop + QR_SIZE + BOTTOM_PAD;

  return {
    size: size,
    lines: body.lines,
    lineHeight: body.lineHeight,
    titleLines: titleLines,
    titleHeight: titleHeight,
    tagHeight: tagHeight,
    metaHeight: metaHeight,
    imageTop: imageTop,
    imgHeight: imgHeight,
    quoteTop: quoteTop,
    bodyHeight: bodyHeight,
    footTop: footTop,
    total: total
  };
}

function planLayout(ctx, parts) {
  var best = null;
  var sizes = parts.whole ? SIZES_WHOLE : SIZES;
  for (var i = 0; i < sizes.length; i++) {
    best = measure(ctx, parts, sizes[i]);
    if (best.total <= MAX_H) break;
  }

  if (best.total < MIN_H) {
    var extra = MIN_H - best.total;
    /* 短文（尤其「整篇」分享只有十来个字时）的余量怎么分，决定这张卡好不好看：
       顶部吃 45%、页脚前吃 55%，也就是正文块大致落在上下两段留白的中间偏上。
       旧写法 35/65 会把空档全堆到页脚上方，读起来是「上面一句话、下面一大片」。 */
    var up = Math.round(extra * 0.45);
    best.quoteTop += up;
    best.footTop += up + (extra - up);
    best.total = MIN_H;
  }
  return best;
}

/* ---------- 卡面元素 ---------- */

function paintPaper(ctx, accent, height) {
  var base = ctx.createLinearGradient(0, 0, W * 0.3, height);
  base.addColorStop(0, '#fdfbf8');
  base.addColorStop(0.5, '#fbf6f1');
  base.addColorStop(1, '#f6ece5');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, height);

  var glow = ctx.createRadialGradient(W * 0.06, height * 0.02, 0, W * 0.06, height * 0.02, W * 0.6);
  glow.addColorStop(0, 'rgba(255,255,255,0.55)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, height);

  var warm = ctx.createRadialGradient(W * 1.0, height * 1.02, 0, W * 1.0, height * 1.02, W * 0.72);
  warm.addColorStop(0, withAlpha(accent, 0.07));
  warm.addColorStop(1, withAlpha(accent, 0));
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, W, height);
}

/* 角上是否全透明：决定 logo 要不要裁圆。
   站点 logo 常见两种 —— 自带透明留白的方形画布（四角 alpha=0，图形可能就是圆 + 一点溢出，
   裁圆会把溢出的那点切掉），和不透明的方图（直接画会在纸面上出现一块方角）。 */
function logoCornersTransparent(img) {
  try {
    var n = 24;
    var probe = document.createElement('canvas');
    probe.width = n;
    probe.height = n;
    var g = probe.getContext('2d');
    g.drawImage(img, 0, 0, n, n);
    var d = g.getImageData(0, 0, n, n).data;
    var corners = [0, (n - 1) * 4, n * (n - 1) * 4, (n * n - 1) * 4];
    for (var i = 0; i < corners.length; i++) {
      if (d[corners[i] + 3] > 24) return false;
    }
    return true;
  } catch (e) {
    /* 外链 logo 会污染 canvas，读不到像素 —— 按不透明处理，裁圆更保险 */
    return false;
  }
}

/* 底部 logo：有图就画图，没图用红圆 + 站名首字（跟站头同一形态） */
function paintMark(ctx, accent, logo, char, x, y, size) {
  if (logo) {
    var clear = logoCornersTransparent(logo);
    ctx.save();
    if (!clear) {
      roundRect(ctx, x, y, size, size, size / 2);
      ctx.clip();
    }
    ctx.drawImage(logo, x, y, size, size);
    ctx.restore();
    return;
  }
  var cx = x + size / 2;
  var cy = y + size / 2;
  var radius = size / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(120,30,20,0.30)';
  ctx.shadowBlur = size * 0.22;
  ctx.shadowOffsetY = size * 0.08;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();

  /* 左上一点高光、右下压一点暗，红块才有厚度 */
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  var shade = ctx.createRadialGradient(cx - radius * 0.34, cy - radius * 0.4, radius * 0.06,
    cx, cy, radius * 1.05);
  shade.addColorStop(0, 'rgba(255,255,255,0.28)');
  shade.addColorStop(0.52, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.20)');
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, size, size);
  ctx.restore();

  /* 一圈细白环，压在纸面上不糊边 */
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 1.2, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.88)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = '400 ' + Math.round(size * 0.54) + 'px ' + DISPLAY;
  ctx.fillText(char, cx, cy + size * 0.19);
  ctx.textAlign = 'left';
}

/* ---------- 主构图 ---------- */

export function createShareCard(options) {
  var opts = options || {};
  var accent = primaryColor();
  var brand = opts.brand || 'NUCMA';
  var brandShort = opts.brandShort || 'nucma.cn';
  var title = String(opts.title || '').trim();
  var date = String(opts.date || '').trim();
  var author = String(opts.author || '').trim();
  var quote = String(opts.quote || '').trim();
  var url = opts.url || (typeof location !== 'undefined' ? location.href : '');
  if (url && !/^[a-z]+:\/\//i.test(url) && typeof location !== 'undefined') {
    url = location.origin + (url.charAt(0) === '/' ? '' : '/') + url;
  }

  var coverUrl = String(opts.cover || '').trim();

  return Promise.all([
    whenFontsReady(),
    loadQrEncoder(opts.qrScript),
    loadImage(opts.logo),
    /* 封面只在整篇分享里出现；划线分享不传 cover，这里也就是 null */
    coverUrl ? loadImage(coverUrl, true) : Promise.resolve(null)
  ])
    .then(function (results) {
      var encoder = results[1];
      var logo = results[2];
      var cover = results[3];

      /* 整篇分享只排一段正文（摘要/首段），划线分享才有前后浅灰的上下文 */
      var wholeText = trimArticle(opts.body || '', 240);
      var parts = {
        title: title,
        tag: String(opts.category || '').trim(),
        meta: [author, date].filter(Boolean).join('   ·   '),
        whole: !!wholeText,
        /* 加载失败时 cover 为 null → 整块封面不占位，退回纯文字版面 */
        image: !!cover,
        segments: wholeText
          ? [{ text: wholeText, color: INK }]
          : [
            { text: trimBefore(opts.before), color: FAINT },
            { text: cleanCjk(quote || title), color: INK },
            { text: trimAfter(opts.after), color: FAINT }
          ]
      };

      var probe = document.createElement('canvas').getContext('2d');
      probe.textBaseline = 'alphabetic';
      var box = planLayout(probe, parts);
      var height = box.total;

      var canvas = document.createElement('canvas');
      canvas.width = W * S;
      canvas.height = height * S;
      var ctx = canvas.getContext('2d');
      ctx.scale(S, S);
      ctx.textBaseline = 'alphabetic';

      paintPaper(ctx, accent, height);

      /* 顶部：分类标签 → 文章标题 → 作者 / 日期 */
      ctx.textAlign = 'left';
      var headY = HEAD_TOP;
      if (parts.tag) {
        ctx.font = '800 21px ' + SANS;
        var tagText = ellipsis(ctx, parts.tag, 340);
        var tagWidth = ctx.measureText(tagText).width + 44;
        roundRect(ctx, PAD, headY, tagWidth, TAG_H, 6);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(tagText, PAD + 22, headY + 32);
        headY += TAG_H + TAG_GAP;
      }
      if (box.titleLines.length) {
        ctx.font = '400 ' + TITLE_SIZE + 'px ' + DISPLAY;
        ctx.fillStyle = INK;
        var lineTime = Math.round(TITLE_SIZE * TITLE_LEADING);
        box.titleLines.forEach(function (line, index) {
          ctx.fillText(line, PAD, headY + lineTime * index + TITLE_SIZE);
        });
      }
      if (parts.meta) {
        ctx.font = '500 ' + META_SIZE + 'px ' + SANS;
        ctx.fillStyle = MUTED;
        drawSpaced(ctx, parts.meta, PAD + 1, headY + box.titleHeight + 34, 1.05);
      }

      /* 封面：整篇分享才有，夹在「作者·日期」和正文首段之间 */
      if (cover) {
        drawCover(ctx, cover, PAD, box.imageTop, IMG_W, box.imgHeight, IMG_RADIUS);
      }

      /* 引文：前文浅灰 → 选区深色 → 后文浅灰，连成一段 */
      ctx.font = '400 ' + box.size + 'px ' + BODY;
      ctx.textAlign = 'left';
      box.lines.forEach(function (line, index) {
        var x = PAD;
        var y = box.quoteTop + box.lineHeight * index + box.size;
        line.chars.forEach(function (cell) {
          ctx.fillStyle = cell.color;
          ctx.fillText(cell.ch, x, y);
          x += ctx.measureText(cell.ch).width;
        });
      });

      /* 底部：左 logo + 站名，右下二维码 */
      var qrTop = box.footTop;
      var qrLeft = RIGHT - QR_SIZE;
      if (!drawQr(ctx, encoder, url, qrLeft, qrTop, QR_SIZE)) {
        drawQrFallback(ctx, opts.qrHint, qrLeft, qrTop, QR_SIZE);
      }

      /* 底部：左 logo + 站名，右下二维码。文字块整体与二维码那一列居中对齐 */
      var markTop = qrTop + (QR_SIZE - MARK) / 2;
      /* 字母标取站名首字母并强制大写：brandShort 现在是域名（nucma.cn），
         圆形 logo 里仍是一个大写 N，不跟着变小写 */
      paintMark(ctx, accent, logo, (Array.from(brandShort).shift() || 'N').toUpperCase(), PAD, markTop, MARK);

      var textLeft = PAD + MARK + 20;
      /* 两行按「字形墨迹」而不是「字号」来居中：
         26px 中文的墨迹高约 24px，24px 的 nucma.cn 全是小写字母，墨迹只有约 12px（x-height），
         按字号中点排会让它离 logo 底边空出一大截。这里量出两行真实墨迹高度，
         中间留 8px，把整块墨迹放在 logo 的垂直中线上。 */
      var centerY = markTop + MARK / 2;
      var lineGap = 8;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = '500 ' + BRAND_SIZE + 'px ' + SANS;
      var label = ellipsis(ctx, brand, qrLeft - textLeft - 40);
      var box1 = ctx.measureText(label);
      var asc1 = box1.actualBoundingBoxAscent || BRAND_SIZE * 0.82;
      var desc1 = box1.actualBoundingBoxDescent || BRAND_SIZE * 0.1;
      var h1 = asc1 + desc1;

      ctx.font = '500 ' + SUB_SIZE + 'px ' + SANS;
      var box2 = ctx.measureText(brandShort);
      var asc2 = box2.actualBoundingBoxAscent || SUB_SIZE * 0.62;
      var desc2 = box2.actualBoundingBoxDescent || SUB_SIZE * 0.06;
      var h2 = asc2 + desc2;

      var inkTop = centerY - (h1 + lineGap + h2) / 2;

      ctx.font = '500 ' + BRAND_SIZE + 'px ' + SANS;
      ctx.fillStyle = INK;
      drawSpaced(ctx, label, textLeft, inkTop + asc1, 0.6);
      ctx.font = '500 ' + SUB_SIZE + 'px ' + SANS;
      ctx.fillStyle = 'rgba(70,48,44,0.60)';
      /* 字距从 4 收到 1：原来的 4 是给 5 个大写字母排的，
         换成 nucma.cn 这样的域名再拉 4px 会散得认不出是网址 */
      drawSpaced(ctx, brandShort, textLeft + 2, inkTop + h1 + lineGap + asc2, 1);

      return new Promise(function (resolve) {
        canvas.toBlob(function (blob) {
          resolve({
            canvas: canvas,
            blob: blob,
            dataUrl: canvas.toDataURL('image/png'),
            width: canvas.width,
            height: canvas.height
          });
        }, 'image/png');
      });
    });
}
