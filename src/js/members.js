/**
 * 成员页专用交互。较大的拼音与二维码依赖通过本地分包按需加载，
 * 避免成员页打开阶段等待外部 CDN，也避免增加全站主脚本体积。
 */
import { t } from './modules/i18n.js';
import { defaultQqAvatar } from './modules/avatar.js';
import { normalizeQqLink, decodeQrFromFile, qqContactLink } from './modules/qq-link.js';
import { renderBadgeShare } from './modules/badge-share.js';
import { createFoil } from './modules/foil.js';
import { scrollEdgeFade } from './modules/scroll-edge-fade.js';
import { filterGlider } from './modules/filter-glider.js';
import { checkCaptchaPurpose } from './modules/captcha-purpose.js';

(function() {
  'use strict';

  /* 模块「跑起来了」的标记，第一行就打上。
     模板里有个兜底加载器：module 版 3.2 秒内看不到这个标记，就先带时间戳重试一次，
     还不行就换「经典脚本兜底包」（members.legacy.js，同一个入口打的 iife 版）。
     起因：iOS 的 QQ、微信内置 WebView 有一类环境不执行 <script type="module"> ——
     页面照样显示，但眼睛、星图全部是死按钮。经典脚本不走模块加载那套，能跑起来。
     标记必须在 init 之前设置，否则「跑起来但某一步抛错」也会触发无意义的重拉；
     同时它兼作互斥锁：两份产物谁先执行谁干活，另一份直接退出，事件不会被绑两次。 */
  if (window.__nucmaMembersBooted) return;
  window.__nucmaMembersBooted = true;

  var pinyinLoader = null;
  var qrLoader = null;
  var REVEAL_BATCH = 24;

  // i18n-ignore-start 省市/高校关键词是匹配词典，不是界面文案
  var REGION_RULES = [
    ['北京', ['北京', '海淀', '朝阳', '清华', '北大', '人大', '北航', '北理', '北师大', '中传', '中央财', '对外经贸']],
    ['天津', ['天津', '南开', '天大']],
    ['上海', ['上海', '复旦', '同济', '华东师范', '华东理工', '上外', '上财']],
    ['重庆', ['重庆']],
    ['河北', ['河北', '石家庄', '唐山', '保定', '秦皇岛', '燕山大学']],
    ['山西', ['山西', '太原', '晋中']],
    ['内蒙古', ['内蒙古', '呼和浩特', '包头']],
    ['辽宁', ['辽宁', '沈阳', '大连', '东北大学']],
    ['吉林', ['吉林', '长春', '延边']],
    ['黑龙江', ['黑龙江', '哈尔滨', '大庆']],
    ['江苏', ['江苏', '南京', '苏州', '无锡', '常州', '徐州', '扬州', '南通']],
    ['浙江', ['浙江', '杭州', '宁波', '温州', '金华', '绍兴', '嘉兴']],
    ['安徽', ['安徽', '合肥', '芜湖', '蚌埠']],
    ['福建', ['福建', '福州', '厦门', '泉州', '漳州']],
    ['江西', ['江西', '南昌', '赣州', '九江']],
    ['山东', ['山东', '济南', '青岛', '烟台', '威海', '潍坊', '临沂']],
    ['河南', ['河南', '郑州', '洛阳', '开封', '新乡']],
    ['湖北', ['湖北', '武汉', '宜昌', '襄阳']],
    ['湖南', ['湖南', '长沙', '湘潭', '株洲', '衡阳']],
    ['广东', ['广东', '广州', '深圳', '珠海', '佛山', '东莞', '中山', '汕头', '华南理工', '暨南']],
    ['广西', ['广西', '南宁', '桂林', '柳州']],
    ['海南', ['海南', '海口', '三亚']],
    ['四川', ['四川', '成都', '绵阳', '电子科技']],
    ['贵州', ['贵州', '贵阳', '遵义']],
    ['云南', ['云南', '昆明', '大理', '丽江']],
    ['西藏', ['西藏', '拉萨']],
    ['陕西', ['陕西', '西安', '咸阳', '西北工业']],
    ['甘肃', ['甘肃', '兰州']],
    ['青海', ['青海', '西宁']],
    ['宁夏', ['宁夏', '银川']],
    ['新疆', ['新疆', '乌鲁木齐', '石河子', '喀什']],
    ['香港', ['香港']],
    ['澳门', ['澳门']],
    ['台湾', ['台湾', '台北', '高雄']]
  ];
  // i18n-ignore-end

  /* 动态 import 的失败不能缓存：Promise 一旦 rejected 就会永久保持该状态，
     不清空模块变量的话，一次网络抖动或 chunk 404 之后，本次会话里拼音搜索 /
     二维码就再也不会成功，只能刷新页面。与 loadChinaProvinces 的写法保持一致。 */
  function loadPinyin() {
    if (!pinyinLoader) {
      pinyinLoader = import('pinyin-pro')
        .then(function(module) { return module.pinyin; })
        .catch(function(error) {
          pinyinLoader = null;
          throw error;
        });
    }
    return pinyinLoader;
  }

  function loadQrCode() {
    if (!qrLoader) {
      qrLoader = import('qrcode')
        .then(function(module) { return module.default || module; })
        .catch(function(error) {
          qrLoader = null;
          throw error;
        });
    }
    return qrLoader;
  }

  function detectRegion(school) {
    if (!school) return '';
    for (var i = 0; i < REGION_RULES.length; i++) {
      var keywords = REGION_RULES[i][1];
      for (var j = 0; j < keywords.length; j++) {
        if (school.indexOf(keywords[j]) !== -1) return REGION_RULES[i][0];
      }
    }
    return '';
  }

  /* 成员页工牌弹层：挂绳、卡扣、拖拽与入场全部由 err404.js 驱动，
     这里只负责打开/关闭、把点击的成员交给工牌、以及键盘可及性。 */
  function initMemberBadge(opts) {
    var options = opts || {};
    var triggers = Array.from(document.querySelectorAll('[data-member-preview]'));
    var overlay = document.getElementById('memberBadge');
    /* 晚安计划跑马灯没有 [data-member-preview] 卡片，但同样复用工作证弹层；
       空 triggers 后面的 forEach 本就是空操作，关闭/保存/焦点绑定仍要装上。 */
    if (!overlay) return;

    /* 黑金工作证金箔设置已搬到「成员管理插件」后台（前台展示分组）。
       异步 fetch 插件配置覆盖模板默认值，失败则保留模板值。 */
    (function loadFoilFromMembersPlugin() {
      var api = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers/config';
      fetch(api, { credentials: 'same-origin' })
        .then(function(r) { return r.ok ? r.json() : null; })
        .then(function(cfg) {
          if (!cfg || !cfg.display) return;
          var modes = { video: 1, canvas: 1, none: 1 };
          var d = cfg.display.badgeFoilDesktop, m = cfg.display.badgeFoilMobile;
          if (modes[d]) overlay.setAttribute('data-foil-desktop', d);
          if (modes[m]) overlay.setAttribute('data-foil-mobile', m);
        })
        .catch(function() {});
    })();
    if (!document.getElementById('badge') || typeof window.__badgeSetMember !== 'function') return;

    /* 电脑卡顿优化：弹层没打开时物理+织带循环纯属空转（笔记本集显每帧白烧一个核）。
       默认让它休眠，open() 同步唤醒，close() 淡出后再睡回去。404 整页不走 members.js，
       那边循环照常运行，不受影响。 */
    if (typeof window.__badgeSleep === 'function') window.__badgeSleep();

    var closeButton = overlay.querySelector('.member-badge-back');
    var saveButton = overlay.querySelector('[data-member-badge-save]');
    var saveLabel = overlay.querySelector('[data-member-badge-save-label]');
    var saveStatus = overlay.querySelector('[data-member-badge-save-status]');
    var withdrawButton = overlay.querySelector('[data-member-badge-withdraw]');
    var conf = window.__ERR404__ || {};
    var currentCard = null;

    /* 触屏端「申请下架」入口在工牌底栏（替代原卡片先选中露垃圾桶）：点开哪个成员工牌就带谁的参数。
       withdrawModal 读取参数是在它自己的 click 里，本监听器用捕获阶段先同步，确保永远读到当前成员。 */
    function syncBadgeWithdraw(memberCard) {
      if (!withdrawButton || !memberCard) return;
      var slot = memberCard.closest('.member-card-slot') || memberCard.parentNode;
      var src = slot ? slot.querySelector('[data-withdraw-open]') : null;
      var keys = ['data-withdraw-member', 'data-withdraw-name', 'data-withdraw-qq', 'data-withdraw-mail', 'data-withdraw-avatar'];
      keys.forEach(function(k) {
        if (src && src.hasAttribute(k)) withdrawButton.setAttribute(k, src.getAttribute(k));
        else if (k !== 'data-withdraw-mail') withdrawButton.removeAttribute(k);
      });
    }
    if (withdrawButton) {
      withdrawButton.addEventListener('click', function() { syncBadgeWithdraw(currentCard); }, true);
    }
    var saving = false;
    var saveTimer = 0;
    var lastFocus = null;
    var pendingScroll = null;
    /* 弹窗打开时锁背景滚动：给 body 记 scrollY 并置 fixed，避免 overflow:hidden
       破坏内页 sticky 吸顶页头（页头会被顶出视口，表现为 header 消失）。 */
    var bodyScrollY = 0;

    /* 金箔氛围层：黑金工牌弹层背景上的碎屑飘落（src/js/modules/foil.js）。
       只在弹层打开期间跑，关掉就停 —— 这个层铺满全屏、几百个粒子，
       挂在页面上一路空跑是最容易被忽略的耗电点。
       11-16 按用户要求「照 B 站 banner 的效果」重做：小而密的小方亮片铺满全屏。
       density 2.8 → 1.5（密度近翻倍）、scale 1.6 → 1.2（单片收小）、alpha 0.95 保持亮。 */
    var foilCanvas = overlay.querySelector('.member-badge-foil');
    var foil = foilCanvas ? createFoil(foilCanvas, { density: 1.5, scale: 1.55, alpha: 0.95 }) : null;

    /* 11-16 性能方案：同一版金箔原画质预录成 10s 透明循环片（VP9 + alpha、无损封装），
       浏览器硬解码，主线程不再逐帧画几百片碎屑，帧预算全留给卡片光源与吊带物理。
       canvas 先照常建好（只建不跑），WebM 不可用/自动播放被拒时原样回退。
       ⚠️ 视频不随拖动暂停 —— 用户 11-16 明确：「拖动工作证不要停止后面的金箔」。 */
    var foilVideo = overlay.querySelector('.member-badge-foil-video');
    var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    /* 金箔实现方式由后台决定（主题设置 → 成员页）：电脑、手机各一项，取值 video｜canvas｜none。
       窄屏（<1024px）或触摸设备走「手机」那项。11-16 用户口径：手机上 32MB 的片子对流量
       用户太重，弱网还会缓冲卡顿，所以手机默认 Canvas（0 请求）；电脑默认视频（主线程零开销）。 */
    var FOIL_MODES = { video: 1, canvas: 1, none: 1 };
    function foilSetting(attr, fallback) {
      var v = (overlay.getAttribute(attr) || '').trim();
      return FOIL_MODES[v] ? v : fallback;
    }
    var mqNarrow = window.matchMedia ? window.matchMedia('(max-width: 1023px)') : null;
    var mqCoarse = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
    function isSmallScreen() {
      return !!((mqNarrow && mqNarrow.matches) ||
        (mqCoarse && mqCoarse.matches && (window.innerWidth || 0) < 1024));
    }
    var foilMode = 'none';        /* 打开弹层时才判定，见 resolveFoilMode */
    var videoMode = false;
    var videoArmed = false;
    var videoBroken = false;      /* 解码/自动播放被拒后永久退 canvas，别再反复试 */
    function canPlayWebm() {
      return !videoBroken && !!foilVideo && typeof foilVideo.canPlayType === 'function' &&
        !!foilVideo.canPlayType('video/webm; codecs="vp9"');
    }
    /* 设备兜底：后台设置是「上限」，这段逻辑只能把它往低调，绝不往高抬。
       原因很具体 —— 屏幕大不等于网好、机器强，笔记本插手机热点时按 1920 判成「电脑」
       就会静悄悄吃掉 33MB 流量。所以只在「明显不该给视频」时改成现场绘制的 Canvas：
         · 省流量模式（saveData）：用户已经明说要省，33MB 直接免谈；
         · 2G/3G：实测 8Mbps 下视频播 3.4s 就缓冲见底，反复停顿比 Canvas 掉帧更难看；
         · 4 核及以下：VP9 解码常回退软件解码，同时还要跑吊带/光源物理，容易长卡顿。
       三层都拿不到数据（老浏览器/隐私模式）就当设备正常，不做任何降级。 */
    var WEAK_NET = { 'slow-2g': 1, '2g': 1, '3g': 1 };
    function leanDevice() {
      try {
        var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (conn) {
          if (conn.saveData === true) return true;
          if (conn.effectiveType && WEAK_NET[conn.effectiveType]) return true;
        }
        var cores = navigator.hardwareConcurrency;
        if (cores && cores <= 4) return true;
      } catch (e) {}
      return false;
    }
    /* 每次打开都重算：后台改设置、旋屏、缩放窗口之后不需要重载页面 */
    function resolveFoilMode() {
      /* 系统「减少动效」优先于后台设置：整层飘落就是纯装饰动画 */
      if (reduceMotion) return 'none';
      var mode = isSmallScreen()
        ? foilSetting('data-foil-mobile', 'canvas')
        : foilSetting('data-foil-desktop', 'video');
      /* 管理员明确选「关闭」是最终决定，不许被自动逻辑改回 Canvas */
      if (mode === 'none') return 'none';
      if (mode === 'video' && leanDevice()) return 'canvas';
      return mode;
    }
    /* 懒赋 src：模板里刻意不写 src。选 Canvas / 关闭时，页面连元数据都不请求。 */
    function armVideo() {
      if (!videoMode || !foilVideo) return;
      if (videoArmed) return;
      var url = foilVideo.getAttribute('data-src');
      if (!url) { fallbackToFoilCanvas(); return; }
      videoArmed = true;
      foilVideo.src = url;
      foilVideo.load();
    }
    function fallbackToFoilCanvas() {
      if (!videoMode) return;
      videoMode = false;
      videoBroken = true;
      foilMode = 'canvas';
      overlay.classList.remove('is-foil-video');
      if (foilVideo) foilVideo.pause();
      if (foil && overlay.classList.contains('is-open') && overlay.classList.contains('is-gold')) foil.start();
    }
    if (foilVideo) foilVideo.addEventListener('error', fallbackToFoilCanvas);

    /* 分享图预览层：点「保存工作证」先出图，不直接下载 */
    var preview = document.getElementById('badgePreview');
    var previewImg = preview ? preview.querySelector('[data-badge-preview-img]') : null;
    var previewState = preview ? preview.querySelector('[data-badge-preview-state]') : null;
    var previewDownload = preview ? preview.querySelector('[data-badge-preview-download]') : null;
    var previewTip = preview ? preview.querySelector('[data-badge-preview-tip]') : null;
    var previewStage = preview ? preview.querySelector('.badge-preview-stage') : null;
    var previewCloseBtn = preview ? preview.querySelector('.badge-preview-close') : null;
    var previewOpen = false;
    var previewSeq = 0;
    var previewReturnFocus = null;
    var previewCloseTimer = 0;
    /* 淡出时长与 .badge-preview.is-closing 的 0.22s 对齐；多留一点收尾余量 */
    var PREVIEW_FADE_MS = 240;
    var poolIndex = {};
    Array.prototype.forEach.call(document.querySelectorAll('#err404MemberData .err404-member'), function(node, index) {
      var mid = node.getAttribute('data-mid');
      if (mid) poolIndex[mid] = index;
    });

    function badgeShareData(card) {
      var text = function(selector) {
        var el = card.querySelector(selector);
        return el ? el.textContent.trim() : '';
      };
      var avatarImg = card.querySelector('.member-avatar img');
      /* 链接与工牌二维码 #badgeQr 保持同一张：err404.js 画码与 #badgeAdd href 用的是同一份 link；
         桌面端卡片 href 已被换成 tencent:// 电脑协议，不能直接拿卡片 href 当二维码链接。 */
      var badgeAddEl = document.getElementById('badgeAdd');
      var link = badgeAddEl ? (badgeAddEl.getAttribute('href') || '') : '';
      if (!/^https?:\/\//i.test(link)) link = card.getAttribute('data-contact-mobile') || '';
      if (!/^https?:\/\//i.test(link) && card.tagName === 'A') {
        link = card.getAttribute('href') || '';
      }
      var introEl = document.getElementById('backIntro');
      var statusEl = document.getElementById('badgeStatus');
      var badgeEl = document.getElementById('badge');
      return {
        name: text('.member-name'),
        school: card.getAttribute('data-school') || '',
        group: card.getAttribute('data-group') || '',
        joined: card.getAttribute('data-created') || '',
        qq: card.getAttribute('data-qq') || '',
        link: /^https?:\/\//i.test(link) ? link : '',
        avatar: avatarImg ? avatarImg.currentSrc || avatarImg.src : '',
        intro: introEl ? introEl.textContent.trim() : '',
        status: statusEl ? statusEl.textContent.trim() : '',
        verified: card.classList.contains('member-card-verified'),
        qr: document.getElementById('badgeQr'),
        logo: conf.siteLogo || '',
        siteTitle: conf.siteTitle || document.title,
        /* 金色工牌由 err404.js 按成员自己的 spec.badgeStyle 决定，挂在卡面上；分享图直接读这个类，
           保证两张图（页面工牌 / 保存的 PNG）永远同一套配色 */
        gold: !!(badgeEl && badgeEl.classList.contains('is-gold')),
        strapColor: conf.strapColor || '#cf3538'
      };
    }

    function resetSave() {
      clearTimeout(saveTimer);
      if (!saveButton) return;
      saving = false;
      saveButton.disabled = false;
      if (saveLabel) saveLabel.textContent = t('members.badgeSave');
      if (saveStatus) saveStatus.textContent = '';
    }

    var returnMarked = null;

    function clearBadgeReturn() {
      if (!returnMarked) return;
      returnMarked.classList.remove('is-badge-return');
      returnMarked = null;
    }

    function markBadgeReturn(card) {
      clearBadgeReturn();
      if (!card || !card.classList.contains('member-card')) return;
      card.classList.add('is-badge-return');
      returnMarked = card;
      ['pointerdown', 'keydown'].forEach(function(type) {
        document.addEventListener(type, clearBadgeReturn, { once: true, capture: true });
      });
      /* 悬停也要撤：撤掉之后二维码浮层才回到主题原来的 hover 行为 */
      card.addEventListener('pointerenter', clearBadgeReturn, { once: true });
    }

    function open(memberCard, trigger, opts) {
      var silentFocus = !!(opts && opts.silentFocus);
      clearBadgeReturn();
      lastFocus = trigger || document.activeElement;
      currentCard = memberCard;
      syncBadgeWithdraw(memberCard);
      resetSave();
      var mid = trigger.getAttribute('data-member-id') || '';
      var idx = Object.prototype.hasOwnProperty.call(poolIndex, mid) ? poolIndex[mid] : 0;
      /* 必须先唤醒物理循环再摆起手位：休眠时 last 是旧时间戳，直接 drop 第一帧 dt 会跳 */
      if (typeof window.__badgeWake === 'function') window.__badgeWake();
      window.__badgeSetMember(idx);

      /* 弹层里的按钮跟着卡色走：金卡时「保存工作证 / 返回」一起换金色皮肤（见 main.css
         的 #memberBadge.is-gold）。必须在 __badgeSetMember 之后读 —— 金色标志是那一步挂的。 */
      var badgeElNow = document.getElementById('badge');
      overlay.classList.toggle('is-gold', !!(badgeElNow && badgeElNow.classList.contains('is-gold')));

      /* 插件成员池不带简介、认证状态，用成员卡片上的原文补上 */
      var descriptionEl = memberCard.querySelector('[data-member-description]');
      var description = descriptionEl ? descriptionEl.textContent.trim() : '';
      var introEl = document.getElementById('backIntro');
      if (introEl) {
        introEl.textContent = description;
        introEl.classList.toggle('is-empty', !description);
        /* 换人后简介长度不同：滚回顶部并重判「还有下文」的渐隐 */
        introEl.scrollTop = 0;
        if (typeof window.__badgeSyncIntro === 'function') window.__badgeSyncIntro();
      }
      var statusBadge = memberCard.querySelector('.member-status-badge');
      var statusEl = document.getElementById('badgeStatus');
      if (statusBadge && statusEl) {
        statusEl.textContent = statusBadge.textContent.trim();
        statusEl.classList.toggle('is-vip', memberCard.classList.contains('member-card-verified'));
      }

      if (typeof window.__badgeRest === 'function') window.__badgeRest();
      /* ⚠️ 必须在 is-open 之前就把物理放到「画外起手位」：
         __badgeRest() 把 r 设回静息位（= 卡片已经落好），而入场原本排在两层 rAF 之后，
         这中间 overlay 已经可见 —— iPhone 上就表现为「先闪一帧掉落完毕的画面，再从头掉」。
         __badgeDrop() 自带 140ms 起手延迟，这段时间卡片停在屏幕上方之外，肉眼看到的是空场。 */
      if (typeof window.__badgeMeasure === 'function') window.__badgeMeasure();
      if (typeof window.__badgeDrop === 'function') window.__badgeDrop();
      overlay.removeAttribute('inert');
      overlay.classList.add('is-open');
      /* 拖拽引导要等 is-open 才能排期（err404.js 的 hintHostOpen 以此为判据）。
         __badgeDrop() 为了修 iPhone 首帧闪烁挪到了 is-open 之前，引导排期因此被跳过，
         这里补上 —— 404 整页不走这条，它由 startDrop 自己排。 */
      if (typeof window.__badgeHintArm === 'function') window.__badgeHintArm();
      /* 金箔层跟着开场一起亮起来；放在 is-open 之后，此时容器已有可视尺寸。
         ⚠️ 只有黑金卡（is-gold）才飘 —— 用户 11-15 口径「只有黑金工作证才飘金箔」。
         普通卡（.member-badge-shade 是 0.78 的深底）也能看见金絮，但那套配色下金箔只是
         无来由的噪声；动画该不该跑由这里定，CSS 的 .is-open.is-gold 只负责兜样式。 */
      if (overlay.classList.contains('is-gold')) {
        foilMode = resolveFoilMode();
        videoMode = foilMode === 'video' && canPlayWebm();
        if (!videoMode && foilMode === 'video') foilMode = 'canvas';   /* 不支持 WebM 就直接 Canvas */
        if (videoMode) {
          armVideo();
          overlay.classList.remove('is-foil-ready');   /* 重开时重新走一遍「从上往下揭开」 */
          overlay.classList.add('is-foil-video');
          try { foilVideo.currentTime = 0; } catch (e) {}
          var playPromise = foilVideo.play();
          if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(fallbackToFoilCanvas);
          /* 揭开动画（1.35s）跑完就摘 mask：带 mask 的图层每一帧视频都要重做遮罩混合，
             拖动时等于白烧一份合成预算。摘掉后视频层就是普通图层。 */
          window.setTimeout(function() {
            if (overlay.classList.contains('is-open') && overlay.classList.contains('is-foil-video')) {
              overlay.classList.add('is-foil-ready');
            }
          }, 1450);
        } else if (foilMode === 'canvas' && foil) {
          /* 万一上一次是用视频打开的（后台刚改成 Canvas），把视频层撤掉再起 canvas */
          overlay.classList.remove('is-foil-video');
          if (foilVideo) foilVideo.pause();
          foil.start();
        }
        /* foilMode === 'none'：什么都不起，只留 .member-badge-shade 的暗底 */
      }
      /* 先记下当前滚动量，再加 member-badge-open（该 class 会让 body 变 fixed、scrollY 归零），
         否则后读 scrollY 恒为 0，header 冻结位置就错了。 */
      bodyScrollY = window.scrollY || document.documentElement.scrollTop || 0;
      document.documentElement.classList.add('member-badge-open');
      /* 冻结背景滚动位置：body 置 fixed 时用 top 偏移抵消当前滚动量，
         让 header 与内容停在原视觉位置，不随 sticky 失效而「消失」。 */
      document.body.style.top = -bodyScrollY + 'px';
      /* preventScroll：弹层是 fixed 的，但浏览器为了「把焦点元素纳入视口」照样会滚底层页面，
         半透明遮罩下就表现为一进页面就下滑。
         silentFocus：深链落地时页面还没有任何键鼠交互，程序化 focus 一律按 :focus-visible
         画环，所以焦点交给弹层容器（不画环）而不是返回按钮；手动点眼睛时维持原来的焦点位置。 */
      function focusInside() {
        (silentFocus ? overlay : closeButton).focus({ preventScroll: true });
      }
      focusInside();
      /* 打开后滚动条消失、视口变宽：重量一次尺寸。
         ⚠️ 只量不重播 —— 入场已经在 is-open 之前起跑了，这里再调 __badgeDrop()
            会把 r 拽回画外、入场重新计时，卡片白闪一下（比原来的问题更难看）。 */
      requestAnimationFrame(function() {
        /* 首帧兜底：样式刚切到可见时 focus() 可能落空，焦点必须在弹层里 */
        if (!overlay.contains(document.activeElement)) focusInside();
        if (typeof window.__badgeMeasure === 'function') window.__badgeMeasure();
      });
    }

    /* 晚安计划跑马灯复用同一套打开流程：必须走 open()，否则 currentCard /
       bodyScrollY / 返回焦点都没设好，关闭、保存、返回三件事都会失效。 */
    window.__nucmaOpenBadge = function (card, trigger) {
      if (!card || !trigger) return;
      open(card, trigger);
    };

    function close() {
      if (!overlay.classList.contains('is-open')) return;
      if (saveButton) saveButton.classList.remove('is-hint');
      if (previewOpen) closePreview();
      overlay.classList.remove('is-open');
      overlay.classList.remove('is-previewing');   /* 关弹层时别把操作条留在透明态 */
      overlay.classList.remove('is-foil-ready');   /* 下次打开重新从 mask 揭开开始 */
      overlay.setAttribute('inert', '');
      document.documentElement.classList.remove('member-badge-open');
      /* 金箔层等淡出跑完再停：立刻 cancel 会让满屏彩带「定格」一下再消失，
         而 .member-badge-foil 的淡出是 0.45s + 0.08s 延迟，留 560ms 余量。 */
      if (foil) {
        window.setTimeout(function() {
          if (!overlay.classList.contains('is-open')) foil.stop();
        }, 560);
      }
      if (videoMode) {
        window.setTimeout(function() {
          if (!overlay.classList.contains('is-open')) {
            foilVideo.pause();
            overlay.classList.remove('is-foil-video');
          }
        }, 560);
      }
      /* 金箔淡出后把物理循环也睡回去：此时卡片已不可见，没必要继续每帧算钟摆+织带 */
      window.setTimeout(function() {
        if (!overlay.classList.contains('is-open') && typeof window.__badgeSleep === 'function') {
          window.__badgeSleep();
        }
      }, 560);
      /* 还原背景滚动：先清掉 body 的 fixed 与 top，等重排完成后再回到原滚动位置
         （body 从 fixed 变回 relative 需要一帧，否则 scrollTo 落在 fixed 状态上不生效）。 */
      document.body.style.top = '';
      requestAnimationFrame(function() {
        /* behavior:'instant'：全局 html{scroll-behavior:smooth} 会让 scrollTo 变成平滑滚动，
           关闭弹窗时背景会「自动滑动」回原位，观感像 bug。这里要瞬时归位。 */
        window.scrollTo({ top: bodyScrollY, left: 0, behavior: 'instant' });
      });
      /* 关闭后高亮跟着那张卡，不再让卡右上角的眼睛带环；未补全的 div 卡片靠 tabindex="-1" 才接得住焦点。
         高亮写在 .is-badge-return 上而不是等 :focus-visible：主题原有的卡片高亮挂在 :focus-visible，
         鼠标点「返回成员列表」时程序化 focus 不算键盘交互、判不出环，只有键盘路径会亮，
         补一个类让深链 / 鼠标 / 键盘三条路径表现一致；任何真实交互（点、键、悬停）就撤。 */
      var returnTarget = currentCard && document.contains(currentCard) ? currentCard : lastFocus;
      if (returnTarget && document.contains(returnTarget)) returnTarget.focus({ preventScroll: true });
      lastFocus = null;
      markBadgeReturn(returnTarget);
      /* 深链带进来的那张卡等弹层真关掉了再滚，打开期间底层一动不动；
         slot 早被 revealAll 放行过，这里只负责滚进视口。 */
      if (pendingScroll && document.contains(pendingScroll)) {
        pendingScroll.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      pendingScroll = null;
    }

    overlay.querySelectorAll('[data-member-badge-close]').forEach(function(el) {
      el.addEventListener('click', close);
    });

    /* ---------------- 分享图预览 ---------------- */

    function setPreviewState(text, isError) {
      if (!previewState) return;
      previewState.hidden = !text;
      previewState.textContent = text || '';
      previewState.classList.toggle('is-error', !!isError);
      /* 生成中给一个等比例骨架，别让面板先塌再撑 */
      if (previewStage) previewStage.classList.toggle('is-loading', !!text && !isError);
    }

    function clearPreviewArt() {
      if (previewImg) {
        previewImg.hidden = true;
        previewImg.removeAttribute('src');
      }
      if (previewDownload) {
        previewDownload.hidden = true;
        previewDownload.removeAttribute('href');
      }
      if (previewTip) previewTip.hidden = true;
    }

    function openPreview(returnTo) {
      if (!preview) return 0;
      previewSeq += 1;
      previewOpen = true;
      previewReturnFocus = returnTo || document.activeElement;
      /* 从淡出过程中抢回来：撤掉 is-closing 会让淡入动画重播 */
      clearTimeout(previewCloseTimer);
      previewCloseTimer = 0;
      preview.classList.remove('is-closing');
      /* 预览期间把工牌那条操作条淡掉：预览层没有黑底，不淡会露出两排按钮 */
      overlay.classList.add('is-previewing');
      /* 预览层是透明的（工牌本体与操作条都淡掉，只剩遮罩），金箔必须继续飘 ——
         它就在分享图背后，停了会出现「一点下去金屑全定格」的断层。 */
      /* 黑金卡：预览层自己也换皮肤 —— 出图是深色的，下面却挂一颗红「保存到本地」，
         和其它按钮一样跟着卡色走（见 main.css 的 #badgePreview.is-gold）。 */
      var previewBadge = document.getElementById('badge');
      preview.classList.toggle('is-gold', !!(previewBadge && previewBadge.classList.contains('is-gold')));
      clearPreviewArt();
      setPreviewState(t('members.badgeSaving'));
      preview.hidden = false;
      if (previewCloseBtn) previewCloseBtn.focus();
      return previewSeq;
    }

    function closePreview() {
      if (!preview || !previewOpen) return;
      previewOpen = false;
      previewSeq += 1;        /* 作废进行中的生成，别让它把图写回已关掉的层 */
      if (saveStatus) saveStatus.textContent = '';

      var target = previewReturnFocus;
      previewReturnFocus = null;

      function finish() {
        previewCloseTimer = 0;
        preview.classList.remove('is-closing');
        preview.hidden = true;
        overlay.classList.remove('is-previewing');
        clearPreviewArt();
        setPreviewState('');
        /* 「保存工作证」在生成期间是 disabled，聚焦不了，退回「返回成员列表」 */
        if (target && document.contains(target) && !target.disabled) {
          target.focus();
        } else if (closeButton && document.contains(closeButton)) {
          closeButton.focus();
        }
      }

      /* 淡出跑完再藏；关了动效偏好就立刻收 */
      var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) { finish(); return; }
      preview.classList.add('is-closing');
      clearTimeout(previewCloseTimer);
      previewCloseTimer = setTimeout(finish, PREVIEW_FADE_MS);
    }

    if (preview) {
      preview.querySelectorAll('[data-badge-preview-close]').forEach(function(el) {
        el.addEventListener('click', closePreview);
      });
    }

    function shareFileName(data) {
      var safe = String(data.name || data.siteTitle || 'member').replace(/[\\/:*?"<>|\s]+/g, '-');
      return 'NUCMA-' + safe + '-' + t('members.badgeFileName') + '.png';
    }

    /* 转成 data URL 再交给 <img>：iOS Safari 长按 blob: 图片不一定给「存储图像」，
       data: 则一定出现在长按菜单里，手机存相册才不会落空。 */
    function blobToDataUrl(blob) {
      return new Promise(function(resolve) {
        var reader = new FileReader();
        reader.onload = function() { resolve(String(reader.result || '')); };
        reader.onerror = function() { resolve(''); };
        reader.readAsDataURL(blob);
      });
    }

    /* 兜底：预览层缺失时仍按老路直接下载，不让「保存」变成死按钮 */
    function downloadBlob(blob, name) {
      var href = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = href;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function() { URL.revokeObjectURL(href); }, 6000);
    }

    if (saveButton) {
      saveButton.addEventListener('click', function() {
        if (saving || !currentCard) return;
        saveButton.classList.remove('is-hint');   /* 用户已经点到，呼吸光收工 */
        saving = true;
        clearTimeout(saveTimer);
        saveButton.disabled = true;
        if (saveLabel) saveLabel.textContent = t('members.badgeSaving');
        if (saveStatus) saveStatus.textContent = '';
        var data = badgeShareData(currentCard);
        var seq = openPreview(saveButton);
        renderBadgeShare(data).then(function(blob) {
          if (!seq) {
            downloadBlob(blob, shareFileName(data));
            if (saveLabel) saveLabel.textContent = t('members.badgeSaved');
            if (saveStatus) saveStatus.textContent = t('members.badgeSavedHint');
            saveTimer = setTimeout(function() {
              if (saveLabel) saveLabel.textContent = t('members.badgeSave');
              if (saveStatus) saveStatus.textContent = '';
            }, 2600);
            return;
          }
          return blobToDataUrl(blob).then(function(url) {
            if (!url) throw new Error('badge data url failed');
            if (seq !== previewSeq) return;      /* 预览已被关掉，丢弃这次结果 */
            if (previewImg) {
              previewImg.src = url;
              previewImg.hidden = false;
            }
            if (previewDownload) {
              previewDownload.href = url;
              previewDownload.download = shareFileName(data);
              previewDownload.hidden = false;
            }
            if (previewTip) previewTip.hidden = false;
            setPreviewState('');
          });
        }).catch(function() {
          if (seq && seq !== previewSeq) return;
          if (seq) {
            setPreviewState(t('members.badgeSaveFailed'), true);
          } else if (saveStatus) {
            saveStatus.textContent = t('members.badgeSaveFailed');
          }
        }).then(function() {
          saving = false;
          if (saveButton) saveButton.disabled = false;
          /* 进了预览层的分支要复位文案；兜底下载分支保留「已保存」 */
          if (seq && saveLabel) saveLabel.textContent = t('members.badgeSave');
        });
      });
    }

    /* 本地验证钩子（仅开发构建保留，生产构建被 esbuild define 树除）：
       直接拿到当前成员的分享图 Blob，不触发下载 */
    if (__DEV__) {
      window.__badgeShare = function() {
        if (!currentCard) return Promise.reject(new Error('no member'));
        return renderBadgeShare(badgeShareData(currentCard));
      };
    }

    /* 精准命中：按下点在卡片 / 吊带 / 卡扣上才交给物理引擎，
       其余位置的「点击」关闭弹层；拖拽（位移超过 8px）不算点击。 */
    var press = null;
    overlay.addEventListener('pointerdown', function(event) {
      if (!overlay.classList.contains('is-open') || event.button) { press = null; return; }
      press = {
        x: event.clientX,
        y: event.clientY,
        hit: typeof window.__badgeHit === 'function' &&
          window.__badgeHit(event.target, event.clientX, event.clientY),
        chrome: !!(event.target.closest &&
          event.target.closest('[data-member-badge-close], [data-member-badge-save], .member-badge-actions'))
      };
    }, true);
    overlay.addEventListener('pointerup', function(event) {
      if (!press || event.button) { press = null; return; }
      var start = press;
      press = null;
      if (start.chrome || start.hit) return;
      if (Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) > 8) return;
      close();
    }, true);
    overlay.addEventListener('pointercancel', function() { press = null; }, true);

    document.addEventListener('keydown', function(event) {
      /* 预览层在上面：Esc 只关预览，Tab 也只在这一层里循环 */
      if (previewOpen) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closePreview();
          return;
        }
        if (event.key !== 'Tab' || !preview) return;
        var pvList = Array.from(preview.querySelectorAll('a[href], button'))
          .filter(function(el) { return !el.hidden && el.offsetParent !== null; });
        if (!pvList.length) return;
        var pvFirst = pvList[0];
        var pvLast = pvList[pvList.length - 1];
        if (!preview.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? pvLast : pvFirst).focus();
        } else if (event.shiftKey && document.activeElement === pvFirst) {
          event.preventDefault();
          pvLast.focus();
        } else if (!event.shiftKey && document.activeElement === pvLast) {
          event.preventDefault();
          pvFirst.focus();
        }
        return;
      }
      if (!overlay.classList.contains('is-open')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      var focusable = Array.from(overlay.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])'))
        .filter(function(el) { return !el.hidden && el.offsetParent !== null; });
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (!overlay.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    triggers.forEach(function(trigger) {
      var memberCard = trigger.closest('.member-card-slot')?.querySelector('.member-card');
      if (!memberCard) return;
      /* 触屏上「一次点不弹」的老毛病（11-15）：按钮在 <a> 里，点了会顺带触发卡片的
         :hover（卡片上抬 4px、露出二维码浮层）。iOS 的规矩是「一次点击只给悬停，
         第二次才派 click」；安卓个别内核也会先把这次点当成 hover。结果就是用户得点两下。
         所以触摸直接走 pointerdown 开弹层 —— 手指按下就出，不等 click。
         鼠标/键盘仍走 click（键盘触发 pointerdown 的 button 是 0，用 pointerType 区分）。 */
      var touchOpenedAt = 0;
      trigger.addEventListener('pointerdown', function(event) {
        if (event.pointerType === 'mouse' || event.button) return;
        touchOpenedAt = Date.now();
        event.preventDefault();       /* 别让这次触摸落到卡片的 hover / 链接跳转上 */
        event.stopPropagation();
        open(memberCard, trigger);
      });
      trigger.addEventListener('click', function(event) {
        event.preventDefault();
        event.stopPropagation();
        if (Date.now() - touchOpenedAt < 800) return;   /* 触摸已在 pointerdown 开过，别重开 */
        open(memberCard, trigger);
      });
    });

    /* 站内搜索的成员卡片带 ?badge=<成员ID> 跳过来，就直接弹那张工牌。
       信息流是分批放行的（没放行的 slot 是 display:none，滚不动），页面也可能停在星图视图，
       所以先切回网格、放行全部匹配卡，再开弹层；ID 查不到就当普通落地。
       那张卡的位置留到关弹层时才滚（pendingScroll），打开期间底层不跳。 */
    if (!options.badgeId) return;
    var target = triggers.filter(function(trigger) {
      return trigger.getAttribute('data-member-id') === options.badgeId;
    })[0];
    if (!target) return;
    var targetSlot = target.closest('.member-card-slot');
    var targetCard = targetSlot ? targetSlot.querySelector('.member-card') : null;
    if (!targetCard) return;
    if (options.filters) options.filters.revealAll();
    pendingScroll = targetSlot;
    requestAnimationFrame(function() { open(targetCard, target, { silentFocus: true }); });
    /* 邮件按钮带 share=1：落地先把工牌打开，等入场跑完再给「保存工作证」点一圈呼吸光，
       告诉用户下一步点哪里。
       ⚠️ 不要在这里替用户点保存 —— 页面刚加载就同步渲染 1080×1920 的分享图会在低端机上卡死主线程
       （实测 390 宽下 evaluate 直接超时，桌面正常）。引导点击比自动执行安全。 */
    if (deepLinkShare) {
      window.setTimeout(function() {
        if (saveButton) saveButton.classList.add('is-hint');
      }, 2600);
    }
  }

  function initMemberFilters(cards, onFilterChange) {
    if (!cards.length) return;
    var searchInput = document.getElementById('memberSearchInput');
    if (!searchInput) return;

    var groups = Array.from(document.querySelectorAll('.member-group'));
    var searchEmpty = document.getElementById('memberSearchEmpty');
    var sentinel = document.querySelector('[data-member-feed-sentinel]');
    var sentinelStatus = document.querySelector('[data-member-feed-status]');
    // 拼音资源加载失败的三态提示与重试入口（页头搜索框下方，默认隐藏）
    var pinyinHint = document.querySelector('[data-member-pinyin-hint]');
    var pinyinRetryBtn = document.querySelector('[data-member-pinyin-retry]');
    // 页头标题右侧的成员总数徽标，与友链页、分组小标题后的计数同款
    var totalBadge = document.getElementById('memberTotalCount');

    /* 分组胶囊 = 吸顶锚点导航：点胶囊平滑滚动到对应分组区块（所有分组保持显示，不再只留一组），
       地址栏用 pushState 记 ?group= 支持直达与前进后退；分组标签顺序与下方分组区块顺序均由服务端统一排好。
       老插件没有 allGroups 时 nav 上没有 data-all-groups，点击退回普通跳转 /members?group=。 */
    var filterNav = document.querySelector('.member-filters');
    var groupLinks = filterNav ? Array.prototype.slice.call(filterNav.querySelectorAll('[data-member-group-link]')) : [];
    var inPageGroupSwitch = !!(filterNav && filterNav.getAttribute('data-all-groups') === '1' && groupLinks.length > 1);
    var listRoot = document.querySelector('.members-list');
    var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    var activeGroupLink = groupLinks.filter(function(link) { return link.classList.contains('is-active'); })[0] || groupLinks[0] || null;
    var activeGroup = activeGroupLink ? (activeGroupLink.getAttribute('data-group-label') || '') : '';

    var textCache = new WeakMap();
    var pinyin = null;
    var pinyinFailed = false;
    var searchTimer = null;
    var searchRevision = 0;
    var tokens = [];
    var revealed = cards.length;
    var matchedCards = [];
    // sentinel 是否还在视口下方 200px 内。只在 recompute 写完 DOM 后统一读一次 rect，
    // 供 scheduleReveal 逐帧判断，避免「写 display → 读 rect」交替触发布局抖动。
    var sentinelInView = false;

    function cardText(card) {
      if (!textCache.has(card)) {
        var name = card.querySelector('.member-name')?.textContent?.trim() || '';
        // 卡片上 .member-school 显示的是简名（有简名时）或全称；data-school 恒为全称。
        // 两者合并进索引，保证按全称或简名都能搜到成员。
        var schoolShown = card.querySelector('.member-school')?.textContent?.trim() || '';
        var schoolFull = (card.getAttribute('data-school') || '').trim();
        var school = (schoolShown + ' ' + schoolFull).trim();
        var group = (card.getAttribute('data-group') || '').trim();
        var qq = (card.getAttribute('data-qq') || '').trim();
        var cache = {
          name: name.toLowerCase(),
          school: school.toLowerCase(),
          group: group.toLowerCase(),
          qq: qq.toLowerCase(),
          region: detectRegion(school),
          pinyin: '',
          initials: ''
        };
        if (pinyin) {
          cache.pinyin = pinyin(name + ' ' + school + ' ' + group, { toneType: 'none', type: 'array' }).join('').toLowerCase();
          cache.initials = pinyin(name + ' ' + school + ' ' + group, { pattern: 'first', type: 'array' }).join('').toLowerCase();
        }
        textCache.set(card, cache);
      }
      return textCache.get(card);
    }

    function tokenMatches(card, token) {
      var data = cardText(card);
      // i18n-ignore 匹配后台提交的字段名，属于内容解析而非界面文案
      var fieldMatch = /^(学校|school|分组|group|qq|地区|region)[:：](.+)$/i.exec(token);
      if (fieldMatch) {
        var field = fieldMatch[1].toLowerCase();
        var value = fieldMatch[2].trim();
        if (!value) return true;
        if (field === t('members.school') || field === 'school') return data.school.indexOf(value) !== -1;
        if (field === t('members.labelGroups') || field === 'group') return data.group.indexOf(value) !== -1;
        if (field === 'qq') return data.qq.indexOf(value) !== -1;
        return data.region.toLowerCase().indexOf(value) !== -1;
      }
      if (data.name.indexOf(token) !== -1) return true;
      if (data.school.indexOf(token) !== -1) return true;
      if (data.group.indexOf(token) !== -1) return true;
      if (data.region.toLowerCase().indexOf(token) !== -1) return true;
      if (data.qq.indexOf(token) !== -1 && /^\d+$/.test(token)) return true;
      if (!pinyin) return false;
      return data.pinyin.indexOf(token) !== -1 || data.initials.indexOf(token) !== -1;
    }

    function matchesKeyword(card) {
      if (!tokens.length) return true;
      for (var i = 0; i < tokens.length; i++) {
        if (!tokenMatches(card, tokens[i])) return false;
      }
      return true;
    }

    function cardMatchesFilters(card) {
      return matchesKeyword(card);
    }

    function updateSentinel() {
      if (!sentinel) return;
      var remaining = matchedCards.length - revealed;
      sentinel.hidden = remaining <= 0;
      if (sentinelStatus) {
        sentinelStatus.textContent = remaining > 0
          ? t('members.feedMore', remaining)
          : t('members.feedDone');
      }
    }

    // 分组索引只建一次：recompute 每次按键都会跑，querySelectorAll 放在里面就是 O(n·组数)
    var groupIndex = groups.map(function(group) {
      return {
        group: group,
        cards: Array.from(group.querySelectorAll('.member-card')),
        count: group.querySelector('.member-group-count')
      };
    });

    function recompute() {
      // 先算后写：胶囊点击已改为锚点滚动定位（不再隐藏其它分组），这里只按搜索关键词过滤；
      // 命中卡片一次性全部显示，保证点击任意分组标签跳转时目标分组和成员卡片都已就位
      matchedCards = cards.filter(cardMatchesFilters);
      var matchedSet = new Set(matchedCards);
      var shownSet = new Set(matchedCards);

      var slotStates = cards.map(function(card) {
        var slot = card.closest('.member-card-slot') || card;
        return [slot, shownSet.has(card)];
      });
      var groupStates = groupIndex.map(function(entry) {
        var matched = 0;
        var shown = false;
        entry.cards.forEach(function(card) {
          if (matchedSet.has(card)) matched++;
          if (shownSet.has(card)) shown = true;
        });
        return [entry, matched, shown];
      });

      slotStates.forEach(function(state) {
        state[0].style.display = state[1] ? '' : 'none';
      });
      groupStates.forEach(function(state) {
        state[0].group.style.display = state[2] ? '' : 'none';
        /* 有关键词时挂 .is-filtering：CSS 里「收起分组」的规则随即让位，
           命中的成员哪怕在收起的分组里也照样显示；清空关键词后仍回到收起的原状 */
        state[0].group.classList.toggle('is-filtering', tokens.length > 0);
        if (state[0].count) state[0].count.textContent = String(state[1]);
      });

      if (searchEmpty) searchEmpty.hidden = matchedCards.length > 0;
      if (totalBadge) {
        /* 顶部只显示成员总数（全部成员合计），切分组、搜关键词都不改它 */
        var totalCount = cards.length;
        totalBadge.textContent = String(totalCount);
        totalBadge.title = t('members.totalCount', totalCount);
        totalBadge.hidden = false;
      }
      updateSentinel();
      // 所有 display / 计数写入已结束，这里统一读一次 rect：读写不再交错，一次强制布局就能拿到最终位置
      sentinelInView = !!(sentinel && !sentinel.hidden
        && sentinel.getBoundingClientRect().top < window.innerHeight + 200);
      if (onFilterChange) onFilterChange(matchedCards);
    }

    var filterBar = document.querySelector('.member-filter-bar');
    // 本主题吸顶页头是外壳 .nh-hd-shell（z-index:70），兼容兜底 .site-header
    var siteHeader = document.querySelector('.nh-hd-shell') || document.querySelector('.site-header');

    function setActiveCapsule(link) {
      if (!link) return;
      var changed = link !== activeGroupLink || !link.classList.contains('is-active');
      activeGroupLink = link;
      activeGroup = link.getAttribute('data-group-label') || '';
      if (!changed) return;
      groupLinks.forEach(function(item) {
        var on = item === link;
        item.classList.toggle('is-active', on);
        if (on) item.setAttribute('aria-current', 'location');
        else item.removeAttribute('aria-current');
      });
    }

    // 站点页头是 sticky(top:0)，把筛选条的吸顶 top 同步为页头实际底边（减 1px 重叠，不露滚动缝隙）
    function syncStickyTopOffset() {
      if (!filterBar || !siteHeader) return;
      var h = siteHeader.getBoundingClientRect().height;
      if (h > 0) {
        var topPx = Math.max(0, Math.round(h) - 1);
        filterBar.style.setProperty('--members-filter-sticky-top', topPx + 'px');
        /* 供 body::before 共用毛玻璃底板在吸顶时延伸到标签栏底边（body::before 只继承根节点变量，故写到 documentElement） */
        document.documentElement.style.setProperty('--members-filter-stuck-bottom', (topPx + filterBar.offsetHeight) + 'px');
      }
    }

    function getStickyOffsetTop() {
      if (filterBar) {
        var cs = window.getComputedStyle(filterBar);
        if (cs.position === 'sticky') {
          var topVal = parseFloat(cs.top);
          if (!isNaN(topVal)) return topVal;
        }
      }
      return siteHeader ? siteHeader.getBoundingClientRect().height : 70;
    }

    function findGroupSection(link) {
      if (!link) return null;
      var gname = link.getAttribute('data-group-name') || '';
      if (!gname) return null; // 「全部」不对应单一分组
      for (var i = 0; i < groups.length; i++) {
        if ((groups[i].getAttribute('data-group-name') || '') === gname) return groups[i];
      }
      var label = link.getAttribute('data-group-label') || '';
      for (var j = 0; j < groups.length; j++) {
        var title = groups[j].querySelector('.member-group-toggle');
        if (title && label && title.textContent.indexOf(label) !== -1) return groups[j];
      }
      return null;
    }

    /* 滚动到某个标签对应的分组区块：落点正好停在吸顶标签栏下方 10px 处，分组标题不被吸顶条盖住；
       「全部」回到页面顶部。instant=true 用于带 ?group= 直达时立即跳准。 */
    function scrollToGroupLink(link, instant) {
      if (!link) return;
      var behavior = (instant || reduceMotion.matches) ? 'auto' : 'smooth';
      var section = findGroupSection(link);
      var targetY = 0;
      if (section) {
        // 若该组之前被手动收起，落地前自动展开，保证看到成员卡片
        if (section.classList.contains('is-folded')) {
          section.classList.remove('is-folded');
          var toggle = section.querySelector('[data-member-group-toggle]');
          if (toggle) toggle.setAttribute('aria-expanded', 'true');
        }
        var offsetTop = getStickyOffsetTop() + (filterBar ? filterBar.offsetHeight : 48) + 10;
        targetY = section.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop) - offsetTop;
      }
      if (targetY < 0) targetY = 0;
      try { window.scrollTo({ top: targetY, behavior: behavior }); }
      catch (_) { window.scrollTo(0, targetY); }
      scrollCapsuleIntoView(link);
    }

    /* 点标签：只更新高亮 + 平滑滚到对应分组，不再隐藏其它分组（搜索关键词过滤不受影响） */
    function applyGroupLink(link, scrollPage) {
      if (!link) return false;
      setActiveCapsule(link);
      if (scrollPage !== false) scrollToGroupLink(link, false);
      return true;
    }

    // 本页切换：列表先淡出（.is-group-switching）约 160ms，趁淡出时换内容，再淡回来
    /* 列表内容更换（切分组 / 搜索结果变化）统一走「淡出 → 换内容 → 淡入」，避免结果硬切一闪。
       同一时间只保留最后一次切换：后一次进来会取消前一次还没执行的计时；
       淡出类已经挂着时不重复摘挂，免得中途闪回不透明再重新淡出 */
    var listSwapTimer = 0;
    var listSwapSeq = 0;
    function swapList(className, delay, commit) {
      if (!listRoot || reduceMotion.matches) { commit(); return; }
      window.clearTimeout(listSwapTimer);
      var seq = ++listSwapSeq;
      if (!listRoot.classList.contains(className)) {
        listRoot.classList.remove('is-group-switching', 'is-search-switching');
        listRoot.classList.add(className);
      }
      listSwapTimer = window.setTimeout(function() {
        if (seq !== listSwapSeq) return;
        commit();
        requestAnimationFrame(function() {
          requestAnimationFrame(function() {
            if (seq === listSwapSeq) listRoot.classList.remove(className);
          });
        });
      }, delay);
    }

    /* 横向胶囊栏：只横向滚动容器自身，把目标胶囊挪进可见区（不动页面纵向滚动条） */
    function scrollCapsuleIntoView(link) {
      if (!filterNav || !link) return;
      var maxScroll = filterNav.scrollWidth - filterNav.clientWidth;
      if (maxScroll <= 1) return;
      var navRect = filterNav.getBoundingClientRect();
      var linkRect = link.getBoundingClientRect();
      var relLeft = linkRect.left - navRect.left + filterNav.scrollLeft;
      var relRight = relLeft + linkRect.width;
      var target = filterNav.scrollLeft;
      var pad = 46; /* 36px 渐隐带宽 + 10px 余量，避免聚焦/激活胶囊停在渐隐区里 */
      if (relLeft < filterNav.scrollLeft + pad) {
        target = relLeft - pad;
      } else if (relRight > filterNav.scrollLeft + filterNav.clientWidth - pad) {
        target = relRight - filterNav.clientWidth + pad;
      } else {
        return;
      }
      target = Math.max(0, Math.min(maxScroll, target));
      if (reduceMotion.matches) filterNav.scrollLeft = target;
      else {
        try { filterNav.scrollTo({ left: target, behavior: 'smooth' }); }
        catch (_) { filterNav.scrollLeft = target; }
      }
    }

    /* 桌面鼠标悬停在胶囊栏上时，纵向滚轮转为横向滚动；
       滚到最左/最右后自动交还给页面纵向滚动，避免「卡住页面」 */
    if (filterNav) {
      filterNav.addEventListener('wheel', function(event) {
        if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        var maxScroll = filterNav.scrollWidth - filterNav.clientWidth;
        if (maxScroll <= 1) return;
        var current = filterNav.scrollLeft;
        if ((event.deltaY > 0 && current < maxScroll - 1) || (event.deltaY < 0 && current > 1)) {
          event.preventDefault();
          filterNav.scrollLeft = Math.max(0, Math.min(maxScroll, current + event.deltaY));
        }
      }, { passive: false });
      window.requestAnimationFrame(function() {
        if (activeGroup) scrollCapsuleIntoView(activeGroupLink);
      });
    }

    function switchGroup(link) {
      if (!link) return;
      applyGroupLink(link, true);
      if (window.history && history.pushState) {
        try { history.pushState({ memberGroup: link.getAttribute('data-group-name') || '' }, '', link.getAttribute('href')); } catch (_) {}
      }
    }

    if (inPageGroupSwitch) {
      filterNav.addEventListener('click', function(event) {
        // 修饰键/中键/新窗口打开等照旧交给浏览器
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        var link = event.target && event.target.closest ? event.target.closest('[data-member-group-link]') : null;
        if (!link || !filterNav.contains(link)) return;
        event.preventDefault();
        switchGroup(link);
      });
      // 浏览器前进/后退：按地址里的 ?group= 还原到对应胶囊（不刷新页面）
      window.addEventListener('popstate', function() {
        var name = '';
        try { name = new URLSearchParams(window.location.search).get('group') || ''; } catch (_) {}
        var link = null;
        for (var i = 0; i < groupLinks.length; i++) {
          if ((groupLinks[i].getAttribute('data-group-name') || '') === name) { link = groupLinks[i]; break; }
        }
        if (!link) link = groupLinks[0];
        if (link) applyGroupLink(link, true);
      });
    }

    function scheduleReveal() {
      revealed += REVEAL_BATCH;
      // recompute 内部已经把 DOM 写完并读过一次 rect，这里直接按结果排队，不再在 rAF 里读布局
      recompute();
      if (sentinelInView) requestAnimationFrame(scheduleReveal);
    }

    if (sentinel && 'IntersectionObserver' in window) {
      var observer = new IntersectionObserver(function(entries) {
        entries.forEach(function(entry) {
          if (entry.isIntersecting) scheduleReveal();
        });
      }, { rootMargin: '400px 0px' });
      observer.observe(sentinel);
    }

    /* 关键词切分：空格分多个词；中文词按单字拆开 —— 搜「重庆一中」等于同时要求含
       「重」「庆」「一」「中」，比要求整串连续命中面更广，模糊搜更容易搜到；
       英文 / 数字整段保留（拼音、首字母与 QQ 号照旧整串匹配），
       「学校:xxx」这类带字段前缀的词也不拆，保持精确过滤 */
    var CJK_CHAR = /[\u3400-\u9fff\uf900-\ufaff]/;
    function tokenize(raw) {
      var parts = raw.toLowerCase().split(/\s+/).filter(Boolean);
      var out = [];
      parts.forEach(function(part) {
        // i18n-ignore 匹配后台提交的字段名，属于内容解析而非界面文案
        if (/^(学校|school|分组|group|qq|地区|region)[:：]/.test(part)) { out.push(part); return; }
        var latin = '';
        for (var i = 0; i < part.length; i++) {
          var ch = part.charAt(i);
          if (CJK_CHAR.test(ch)) {
            if (latin) { out.push(latin); latin = ''; }
            out.push(ch);
          } else {
            latin += ch;
          }
        }
        if (latin) out.push(latin);
      });
      return out;
    }

    /* 搜索结果真的变了（关键词变了）才播过渡；拼音资源重试这类关键词没变的重算直接刷新 */
    function applySearchTokens(next) {
      var changed = next.length !== tokens.length
        || next.some(function(token, index) { return token !== tokens[index]; });
      tokens = next;
      revealed = cards.length;
      updatePinyinHint();
      if (!changed) { recompute(); return; }
      swapList('is-search-switching', 130, recompute);
    }

    async function updateKeyword() {
      var revision = ++searchRevision;
      var raw = searchInput ? searchInput.value.trim() : '';
      var nextTokens = tokenize(raw);

      if (nextTokens.length && !pinyin && /[a-z]/i.test(raw)) {
        try {
          var resolved = await loadPinyin();
          if (revision !== searchRevision) return;
          pinyin = resolved;
          pinyinFailed = false;
          textCache = new WeakMap();
        } catch (_) {
          if (revision !== searchRevision) return;
          pinyinFailed = true;
        }
      } else if (!nextTokens.length || !/[a-z]/i.test(raw)) {
        // 关键词不含字母时不判成败，避免残留上一次的失败提示
        if (revision !== searchRevision) return;
        pinyinFailed = false;
      }
      if (revision !== searchRevision) return;
      applySearchTokens(nextTokens);
    }

    function updatePinyinHint() {
      if (!pinyinHint) return;
      pinyinHint.hidden = !(pinyinFailed && !pinyin && tokens.length > 0);
    }

    if (pinyinRetryBtn) {
      pinyinRetryBtn.addEventListener('click', function() {
        // loadPinyin 失败时不缓存 rejected Promise，这里直接触发一次新搜索即可重试
        window.clearTimeout(searchTimer);
        updateKeyword();
      });
    }

    function resetFilters() {
      if (searchInput) searchInput.value = '';

      tokens = [];
      revealed = cards.length;
      updatePinyinHint();
      recompute();
    }

    if (searchInput) {
      searchInput.addEventListener('input', function() {
        window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(updateKeyword, 160);
      });
    }

    revealed = cards.length;
    recompute();

    /* 吸顶阴影 + 滚动高亮联动（scroll-spy）：下滑经过哪一组就把对应胶囊点亮并横向挪进视野 */
    var spyFrame = 0;
    function updateScrollSpy() {
      spyFrame = 0;
      if (!filterBar) return;
      var stickyTop = getStickyOffsetTop();
      var barRect = filterBar.getBoundingClientRect();
      filterBar.classList.toggle('is-stuck', barRect.top <= stickyTop + 1.5);
      var currentSection = null;
      var threshold = stickyTop + (filterBar.offsetHeight || 48) + 24;
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        if (g.style.display === 'none') continue;
        if (g.getBoundingClientRect().top <= threshold) currentSection = g;
        else break;
      }
      var nearBottom = (window.innerHeight + (window.pageYOffset || document.documentElement.scrollTop))
        >= document.documentElement.scrollHeight - 24;
      if (nearBottom) {
        for (var j = groups.length - 1; j >= 0; j--) {
          if (groups[j].style.display !== 'none') { currentSection = groups[j]; break; }
        }
      }
      var nextLink = groupLinks[0] || null; // 还没滑进第一组时亮「全部」
      if (currentSection) {
        var secName = currentSection.getAttribute('data-group-name') || '';
        for (var k = 0; k < groupLinks.length; k++) {
          var lk = groupLinks[k];
          if (secName && (lk.getAttribute('data-group-name') || '') === secName) { nextLink = lk; break; }
          var lbl = lk.getAttribute('data-group-label') || '';
          var tg = currentSection.querySelector('.member-group-toggle');
          if (!secName && tg && lbl && tg.textContent.indexOf(lbl) !== -1) { nextLink = lk; break; }
        }
      }
      if (nextLink && nextLink !== activeGroupLink) {
        setActiveCapsule(nextLink);
        scrollCapsuleIntoView(nextLink);
      }
    }
    function scheduleScrollSpy() {
      if (spyFrame) return;
      spyFrame = window.requestAnimationFrame(updateScrollSpy);
    }

    syncStickyTopOffset();
    if (siteHeader && 'ResizeObserver' in window) {
      try { new ResizeObserver(function() { syncStickyTopOffset(); }).observe(siteHeader); } catch (_) {}
    }
    window.addEventListener('scroll', scheduleScrollSpy, { passive: true });
    window.addEventListener('resize', function() { syncStickyTopOffset(); scheduleScrollSpy(); }, { passive: true });
    scheduleScrollSpy();

    // 带 ?group= 进入：直接定位到对应分组区块，不隐藏其它分组
    var initialGroupParam = '';
    try { initialGroupParam = new URLSearchParams(window.location.search).get('group') || ''; } catch (_) {}
    if (initialGroupParam) {
      var initialLink = null;
      for (var m = 0; m < groupLinks.length; m++) {
        if ((groupLinks[m].getAttribute('data-group-name') || '') === initialGroupParam) { initialLink = groupLinks[m]; break; }
      }
      if (initialLink) {
        setActiveCapsule(initialLink);
        window.setTimeout(function() { scrollToGroupLink(initialLink, true); }, 60);
        window.setTimeout(function() { scrollToGroupLink(initialLink, true); }, 350);
      }
    }

    return {
      revealAll: function() {
        revealed = cards.length;
        recompute();
      }
    };
  }

  function initMemberQrPopups() {
    var canvases = Array.from(document.querySelectorAll('[data-member-qr]'));
    if (!canvases.length) return;
    /* ⚠️ 必须带 pointer: fine：iPad 的 Safari / 夸克会把 hover 报成 hover（尤其接了触控板时），
       但那些设备上没有真正的鼠标悬停，一次触摸就会被浏览器留在 :hover 上 ——
       浮层显示了、画布却因为别的原因没生成，卡片中间永远挂着一块「生成中」。
       断点与 CSS 里 .member-qr-popup 的显示条件保持一致。 */
    var desktopMedia = window.matchMedia('(min-width: 901px) and (hover: hover) and (pointer: fine)');

    // 成员卡数量可能上百：退让位置统一走一个 resize 监听 + rAF 合帧，
    // 避免每张卡各挂一个监听、每次 resize 触发上百次 getBoundingClientRect。
    var placementUpdaters = new Set();
    var placementFrame = 0;

    function runPlacementUpdates() {
      placementFrame = 0;
      placementUpdaters.forEach(function(update) { update(); });
    }

    function schedulePlacementUpdates() {
      if (placementFrame) return;
      placementFrame = window.requestAnimationFrame(runPlacementUpdates);
    }

    window.addEventListener('resize', schedulePlacementUpdates, { passive: true });
    desktopMedia.addEventListener('change', schedulePlacementUpdates);

    async function renderQr(canvas) {
      if (!desktopMedia.matches || !canvas || canvas.dataset.qrState) return;
      var text = canvas.dataset.qrText;
      var popup = canvas.closest('[data-member-qr-popup]');
      var status = popup?.querySelector('[data-member-qr-status]');
      if (!text || !popup) return;

      canvas.dataset.qrState = 'loading';
      popup.classList.add('is-loading');
      try {
        var QRCode = await loadQrCode();
        await QRCode.toCanvas(canvas, text, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
          /* 透明底：码点单独成 alpha，goo 滤镜才能把它们糊成液滴（白底垫在
             .member-qr-sheet::before 上，暗色下也不会变成深底深码） */
          color: { dark: '#111827FF', light: '#00000000' },
        });
        canvas.style.removeProperty('width');
        canvas.style.removeProperty('height');
        canvas.dataset.qrState = 'ready';
        popup.classList.remove('is-loading', 'is-error');
        popup.classList.add('is-ready');
        if (status) status.textContent = t('members.qrReady');
      } catch (_) {
        delete canvas.dataset.qrState;
        popup.classList.remove('is-loading', 'is-ready');
        popup.classList.add('is-error');
        if (status) status.textContent = t('members.qrFailed');
      }
    }

    canvases.forEach(function(canvas) {
      var card = canvas.closest('.member-card');
      var popup = canvas.closest('[data-member-qr-popup]');
      if (!card || !popup) return;

      function setPopupVisible(visible) {
        popup.setAttribute('aria-hidden', visible && desktopMedia.matches ? 'false' : 'true');
      }

      function updatePlacement() {
        popup.classList.remove('is-flipped', 'is-inside');
        if (!desktopMedia.matches) {
          popup.setAttribute('aria-hidden', 'true');
          return;
        }
        var cardRect = card.getBoundingClientRect();
        var popupWidth = popup.offsetWidth || 0;
        if (!popupWidth) return;
        var rightSpace = window.innerWidth - cardRect.right - 20;
        var leftSpace = cardRect.left - 20;
        if (rightSpace >= popupWidth) return;
        if (leftSpace >= popupWidth) {
          popup.classList.add('is-flipped');
        } else {
          popup.classList.add('is-inside');
        }
      }

      var pourTimer = null;
      /* goo 滤镜只在弹出的 0.6 秒里挂着：常驻会把二维码和文字一起糊掉。
         同时把二维码本体那条 SMIL 融化动画拉回起点（滤镜里的 <animate> 是
         begin="indefinite"，不手动 beginElement 就一直停在收干后的静态值）。 */
      function pour() {
        card.classList.add('is-qr-pouring');
        var melts = document.querySelectorAll('#memberQrMelt animate');
        for (var i = 0; i < melts.length; i += 1) {
          if (typeof melts[i].beginElement === 'function') melts[i].beginElement();
        }
        window.clearTimeout(pourTimer);
        pourTimer = window.setTimeout(function() { card.classList.remove('is-qr-pouring'); }, 720);
      }

      setPopupVisible(false);
      card.addEventListener('pointerenter', function() {
        updatePlacement();
        setPopupVisible(true);
        pour();
        renderQr(canvas);
      }, { passive: true });
      card.addEventListener('pointerleave', function() { setPopupVisible(false); }, { passive: true });
      card.addEventListener('focusin', function() {
        updatePlacement();
        setPopupVisible(true);
        pour();
        renderQr(canvas);
      });
      card.addEventListener('focusout', function(event) {
        if (!card.contains(event.relatedTarget)) setPopupVisible(false);
      });
      placementUpdaters.add(updatePlacement);
    });
  }

  function initClaimModal() {
    var modal = document.getElementById('claimModal');
    if (!modal) return;

    var API_BASE = '/apis/api.plugin.halo.run/v1alpha1';
    var CLAIM_ENDPOINT = API_BASE + '/plugins/PluginMembers/claim';
    var SEND_CODE_ENDPOINT = API_BASE + '/plugins/PluginMembers/claim/send-code';
    var VERIFY_CONFIG_ENDPOINT = API_BASE + '/plugins/PluginMembers/verification-config';
    // 老插件只有认领那一支模式接口；新接口 404 时回退，避免主题先升、插件后升时表单全白
    var LEGACY_VERIFY_MODE_ENDPOINT = API_BASE + '/plugins/PluginMembers/claim/verification-mode';
    // 图形验证码挂在 MemberEndpoint 的 groupVersion 下，与 claim 端点前缀不同
    var CAPTCHA_ENDPOINT = '/apis/api.member.plugin.halo.run/v1alpha1/membersubmits/-/captcha';
    var openBtns = document.querySelectorAll('[data-claim-modal-open]');
    var closeBtns = modal.querySelectorAll('[data-claim-modal-close]');
    // 退场动画计时器：非空表示正在关，用来挡住重复的关闭请求
    var closingTimer = null;
    var step1 = modal.querySelector('[data-claim-step="1"]');
    var step2 = modal.querySelector('[data-claim-step="2"]');
    var successBox = modal.querySelector('#claimSuccess');
    var errorBox = modal.querySelector('#claimError');
    var errorMsg = modal.querySelector('[data-claim-error-message]');
    var retryBtn = modal.querySelector('[data-claim-retry]');
    var submitBtn = modal.querySelector('[data-claim-submit]');
    var submitText = modal.querySelector('[data-claim-submit-text]');
    var submitLoading = modal.querySelector('[data-claim-submit-loading]');
    var qqInput = modal.querySelector('#claimQq');
    var qqDisplay = modal.querySelector('[data-claim-qq-display]');
    var nameInput = modal.querySelector('#claimName');
    var schoolInput = modal.querySelector('#claimSchool');
    var linkInput = modal.querySelector('#claimLink');
    var codeInput = modal.querySelector('#claimCode');
    var emailField = modal.querySelector('[data-claim-email-field]');
    var sendCodeBtn = modal.querySelector('[data-send-code]');
    var sendCodeText = modal.querySelector('[data-send-code-text]');
    var sendCodeLoading = modal.querySelector('[data-send-code-loading]');
    var codeHint = modal.querySelector('#claimCodeHint');
    var captchaField = modal.querySelector('[data-claim-captcha]');
    var captchaInput = modal.querySelector('#claimCaptchaCode');
    var captchaImg = modal.querySelector('[data-claim-captcha-img]');
    var captchaRefresh = modal.querySelector('[data-claim-captcha-refresh]');
    var captchaHint = modal.querySelector('[data-claim-captcha-hint]');
    var avatarPreview = modal.querySelector('[data-claim-avatar-preview]');
    var avatarFallback = modal.querySelector('[data-claim-avatar-fallback]');

    var countdownTimer = null;
    var defaultAvatarUrl = '';
    // 本次弹窗是从哪张卡片的补全按钮打开的，提交成功后回写该按钮状态
    var currentButton = null;
    var claimed = false;
    // 邮箱验证码是认领凭据；图形验证码只在发码前限流，不参与认领凭据判断。
    var claimEmailRequired = true;
    var claimCaptchaRequired = true;
    var claimConfigSeq = 0;
    var captchaChallengeId = '';

    function legacyClaimConfig() {
      return fetch(LEGACY_VERIFY_MODE_ENDPOINT, { headers: { 'Accept': 'application/json' } })
        .then(function(resp) { return resp.ok ? resp.json() : {}; })
        .then(function(data) {
          return {
            emailRequired: !(data && data.emailRequired === false),
            captchaRequired: !(data && data.sendCaptcha === false)
          };
        })
        .catch(function() { return { emailRequired: true, captchaRequired: true }; });
    }

    function fetchClaimConfig() {
      var seq = ++claimConfigSeq;
      return fetch(VERIFY_CONFIG_ENDPOINT, { headers: { 'Accept': 'application/json' } })
        .then(function(resp) {
          if (!resp.ok) throw new Error('verification-config');
          return resp.json();
        })
        .then(function(data) {
          var flow = data && data.claim ? data.claim : {};
          return {
            emailRequired: !(flow.emailRequired === false),
            captchaRequired: !(flow.captchaRequired === false)
          };
        })
        .catch(legacyClaimConfig)
        .then(function(config) {
          // 上一轮弹窗还没拿到配置就又打开一次：旧响应不能盖掉新一轮的表单状态
          if (seq !== claimConfigSeq) return null;
          return config;
        });
    }

    function loadCaptcha() {
      if (!captchaImg) return;
      // 这行只在加载失败时才有内容：常驻的长句说明（发码闸门/防刷）已经从表单里去掉
      captchaHint.classList.remove('text-error');
      captchaHint.textContent = '';
      captchaChallengeId = '';
      fetch(CAPTCHA_ENDPOINT + '?purpose=claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      })
        .then(function(resp) {
          if (!resp.ok) {
            // 旧版 members 不认 purpose 参数：400/404/405 直接给出最低版本提示，别让用户反复重试
            if (resp.status === 400 || resp.status === 404 || resp.status === 405) {
              throw new Error('purpose-unsupported');
            }
            throw new Error('captcha');
          }
          return resp.json();
        })
        .then(function(data) {
          /* 0.0.111 起回显 purpose；0.0.109/0.0.110 支持 purpose 参数但不回显，
             缺回显降级为告警而非硬失败，避免按声明安装却被误判旧版（HALO-184 / 278）。 */
          var purposeState = checkCaptchaPurpose(data, 'claim');
          if (purposeState === 'error') throw new Error('purpose-unsupported');
          if (purposeState === 'warn' && window.console && console.warn) {
            console.warn('[nucma-members] purpose=claim echo missing (plugin-members 0.0.109/0.0.110); >= 0.0.111 recommended');
          }
          captchaChallengeId = data.challengeId || '';
          if (data.image) captchaImg.src = data.image;
          // 消费后端 purpose 降级 warning；无 warning 时不写说明文字（HALO-150）
          captchaHint.textContent = typeof data.warning === 'string' ? data.warning : '';
          captchaHint.classList.remove('text-error');
        })
        .catch(function(err) {
          captchaChallengeId = '';
          var outdated = err && err.message === 'purpose-unsupported';
          captchaHint.textContent = t(outdated ? 'members.captchaVersionOutdated' : 'members.captchaFailed');
          captchaHint.classList.add('text-error');
          if (outdated && window.console && console.warn) {
            console.warn('[nucma-members] purpose=claim requires plugin-members >= 0.0.111', err);
          }
        });
    }

    /**
     * 按后台开关决定邮箱验证码区与发码图形码区是否出现。
     *
     * <p>邮箱码关闭时整块收起，提交不再带码；图形码只挡发码这一步，
     * 它随邮箱码开关一起联动，不会单独成为认领凭据。
     */
    function applyClaimConfig(config) {
      if (!config) return;
      claimEmailRequired = config.emailRequired !== false;
      claimCaptchaRequired = claimEmailRequired && config.captchaRequired !== false;
      if (emailField) emailField.hidden = !claimEmailRequired;
      // 图码字段默认收起：只有点「发送验证码」时才拉取并展开，它挡的是发信这一步。
      // 这里只记下 claimCaptchaRequired，绝不在打开弹窗时预取图码。
      if (captchaField) captchaField.hidden = true;
    }

    if (captchaRefresh) {
      captchaRefresh.addEventListener('click', function() { loadCaptcha(); });
    }

    function setAvatarPreview(url) {
      if (url) {
        avatarPreview.src = url;
        avatarPreview.hidden = false;
        avatarFallback.hidden = true;
      } else {
        avatarPreview.removeAttribute('src');
        avatarPreview.hidden = true;
        avatarFallback.hidden = false;
      }
    }

    function openModal(btn) {
      // 上一轮退场还没播完又被打开：取消收尾，按当前状态重新入场
      if (closingTimer) {
        clearTimeout(closingTimer);
        closingTimer = null;
      }
      modal.classList.remove('is-closing');
      if (typeof modal.showModal === 'function') {
        if (!modal.open) modal.showModal();
      } else {
        modal.setAttribute('open', '');
      }
      resetForm();
      currentButton = btn || null;
      claimed = false;
      fetchClaimConfig().then(applyClaimConfig);

      var claimQq = btn ? btn.getAttribute('data-claim-qq') || '' : '';
      defaultAvatarUrl = defaultQqAvatar(claimQq);

      qqInput.value = claimQq;
      if (qqDisplay) qqDisplay.textContent = claimQq;
      nameInput.value = btn ? btn.getAttribute('data-claim-name') || '' : '';
      schoolInput.value = btn ? btn.getAttribute('data-claim-school') || '' : '';
      // 头像只读：统一展示 QQ 头像，忽略成员资料里可能残留的自定义头像
      setAvatarPreview(defaultAvatarUrl);
      // 桌面端替用户落光标；触屏不聚焦输入框（一打开就顶键盘），把焦点收到弹窗容器上
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        linkInput.focus();
      } else {
        modal.setAttribute('tabindex', '-1');
        modal.focus({ preventScroll: true });
      }
    }

    /* 关闭先播退场再真正 close()：原生 dialog 一 close 就整块消失，没有退场会跟入场不对称。
       等待时间取 200ms 而不是贴着动画的 160ms：动画是加类后下一帧才开始跑的，
       卡 170ms 会在透明度还剩 0.1 时就 close()，遮罩最后一下是「跳掉」而不是淡出。
       ESC 走的是浏览器默认的 cancel 事件、不经过这里，所以下面单独拦一条，
       保证三种关法（按钮 / ESC / 打开后自动关）节奏一致。 */
    function closeModal() {
      if (!modal.open) return;
      if (closingTimer) return;
      modal.classList.add('is-closing');
      closingTimer = setTimeout(function() {
        closingTimer = null;
        modal.classList.remove('is-closing');
        modal.close();
      }, 200);
    }

    modal.addEventListener('cancel', function(event) {
      if (closingTimer) return;
      event.preventDefault();
      closeModal();
    });

    function resetForm() {
      step1.hidden = false;
      step2.hidden = true;
      successBox.hidden = true;
      errorBox.hidden = true;
      retryBtn.hidden = true;
      qqInput.value = '';
      if (qqDisplay) qqDisplay.textContent = '';
      nameInput.value = '';
      schoolInput.value = '';
      linkInput.value = '';
      codeInput.value = '';
      defaultAvatarUrl = '';
      setAvatarPreview('');
      submitBtn.disabled = false;
      submitText.hidden = false;
      submitLoading.hidden = true;
      sendCodeBtn.disabled = false;
      sendCodeText.hidden = false;
      sendCodeLoading.hidden = true;
      codeHint.textContent = t('members.claimCodeHint');
      codeHint.classList.remove('text-error');
      // 邮箱区默认显示、异步配置到了再按后台开关收起；图码区一律默认收起，
      // 无论开关如何都只在点「发送验证码」时才展开（见 sendCode）。
      claimEmailRequired = true;
      claimCaptchaRequired = true;
      if (emailField) emailField.hidden = false;
      if (captchaField) captchaField.hidden = true;
      if (captchaInput) captchaInput.value = '';
      captchaChallengeId = '';
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
    }

    // 提交失败后的「重试」：只清验证码与错误状态，保留已填的姓名/学校/链接，
    // 不能走 resetForm() 把用户填了一半的表单一并清掉。
    function retryForm() {
      step1.hidden = false;
      step2.hidden = true;
      successBox.hidden = true;
      errorBox.hidden = true;
      retryBtn.hidden = true;
      codeInput.value = '';
      if (captchaInput) captchaInput.value = '';
      captchaChallengeId = '';
      codeHint.classList.remove('text-error');
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      submitBtn.disabled = false;
      submitText.hidden = false;
      submitLoading.hidden = true;
      sendCodeBtn.disabled = false;
      sendCodeText.hidden = false;
      sendCodeLoading.hidden = true;
      // 图码不预取：下次点「发送验证码」时再现场拉取
      if (captchaField) captchaField.hidden = true;
    }

    function startCountdown(seconds) {
      sendCodeBtn.disabled = true;
      var remaining = seconds;
      sendCodeText.textContent = t('members.resendIn', remaining);
      countdownTimer = setInterval(function() {
        remaining--;
        if (remaining <= 0) {
          clearInterval(countdownTimer);
          countdownTimer = null;
          sendCodeBtn.disabled = false;
          sendCodeText.textContent = t('members.claimSendCode');
        } else {
          sendCodeText.textContent = t('members.resendIn', remaining);
        }
      }, 1000);
    }

    async function sendCode() {
      if (!claimEmailRequired) return;
      var qq = qqInput.value.trim();
      if (!qq) {
        linkInput.focus();
        return;
      }
      // 图码只在点「发送验证码」时现场拉取并展开：还没取过 challengeId 时先取图，
      // 本次不发信，让用户输入图码后再点一次发送。它挡的是发邮件这一步。
      if (claimCaptchaRequired && !captchaChallengeId) {
        if (captchaField) captchaField.hidden = false;
        loadCaptcha();
        codeHint.textContent = t('members.captchaRequired');
        codeHint.classList.add('text-error');
        if (captchaInput) captchaInput.focus();
        return;
      }
      // 图形验证码是发码闸门：没过这一关就不发请求，省得白占一次限流额度
      var captchaCode = captchaInput ? captchaInput.value.trim() : '';
      if (claimCaptchaRequired && !captchaCode) {
        if (captchaInput) captchaInput.focus();
        codeHint.textContent = t('members.captchaRequired');
        codeHint.classList.add('text-error');
        return;
      }

      sendCodeBtn.disabled = true;
      sendCodeText.hidden = true;
      sendCodeLoading.hidden = false;

      try {
        var codePayload = { qq: qq };
        if (claimCaptchaRequired) {
          codePayload.captchaChallengeId = captchaChallengeId;
          codePayload.captchaCode = captchaCode;
        }
        var resp = await fetch(SEND_CODE_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(codePayload)
        });

        var data = await resp.json();

        if (!resp.ok) {
          throw new Error(data.detail || data.message || t('members.sendFailed'));
        }

        codeHint.textContent = data.message || t('members.sent');
        codeHint.classList.remove('text-error');
        codeInput.focus();
        startCountdown(60);
      } catch (err) {
        codeHint.textContent = err.message || t('members.sendFailedRetry');
        codeHint.classList.add('text-error');
        sendCodeBtn.disabled = false;
      } finally {
        sendCodeText.hidden = false;
        sendCodeLoading.hidden = true;
        // 图形验证码一次性：无论成功失败都已消费，必须换一张才能再发
        if (claimCaptchaRequired) loadCaptcha();
      }
    }

    async function submitClaim() {
      var qq = qqInput.value.trim();
      var name = nameInput.value.trim();
      var school = schoolInput.value.trim();
      var link = normalizeQqLink(linkInput.value);
      var code = codeInput.value.trim();

      if (!qq) { linkInput.focus(); return; }
      if (!name) { nameInput.focus(); return; }
      if (!link) {
        linkInput.focus();
        if (qrStatus) {
          qrStatus.textContent = t('members.linkInvalid');
          qrStatus.style.color = 'var(--color-error)';
        }
        return;
      }
      // 归一化后再回填，用户看到的就是最终会存进数据库的那一条
      linkInput.value = link;
      // 邮箱验证码开启时它仍是唯一凭据；管理员关闭后不再要求输入
      if (claimEmailRequired && !code) { codeInput.focus(); return; }

      submitBtn.disabled = true;
      submitText.hidden = true;
      submitLoading.hidden = false;

      try {
        var payload = {
          qq: qq,
          qqFriendLink: link,
          displayName: name,
          school: school
        };
        if (claimEmailRequired) payload.code = code;

        var resp = await fetch(CLAIM_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        var data = await resp.json();

        if (!resp.ok) {
          throw new Error(data.detail || data.message || t('claim.submitFailed'));
        }

        // 后端会区分「直接生效」与「待审核」，文案由它给出，前端不再另写一套。
        var messageEl = successBox.querySelector('[data-claim-success-message]');
        if (messageEl && data && data.message) {
          messageEl.textContent = data.message;
        }
        // 提交成功后立刻把入口按钮置为已提交，避免用户关掉弹窗后对着
        // 仍是「待补全」的卡片重复提交。
        if (currentButton) {
          currentButton.disabled = true;
          currentButton.textContent = t('members.submitted');
        }
        claimed = true;

        step1.hidden = true;
        step2.hidden = false;
        successBox.hidden = false;
        errorBox.hidden = true;
      } catch (err) {
        step1.hidden = true;
        step2.hidden = false;
        successBox.hidden = true;
        errorBox.hidden = false;
        errorMsg.textContent = err.message || t('claim.submitFailedRetry');
        retryBtn.hidden = false;
      } finally {
        submitBtn.disabled = false;
        submitText.hidden = false;
        submitLoading.hidden = true;
      }
    }

    openBtns.forEach(function(btn) {
      btn.addEventListener('click', function(event) {
        // 小胶囊可能放在 <a> 兜底跳转卡内部：必须 preventDefault + stopPropagation，
        // 否则点「点击补全」会连带触发卡片跳 QQ；preventDefault 同时拦掉 <a> 默认跳转。
        if (event) { event.preventDefault(); event.stopPropagation(); }
        if (btn.disabled) return;
        openModal(btn);
      });
      if (btn.tagName !== 'BUTTON') {
        btn.addEventListener('keydown', function(event) {
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
            event.preventDefault();
            event.stopPropagation();
            if (!btn.disabled) openModal(btn);
          }
        });
      }
    });
    closeBtns.forEach(function(btn) { btn.addEventListener('click', closeModal); });
    sendCodeBtn.addEventListener('click', sendCode);
    submitBtn.addEventListener('click', submitClaim);
    retryBtn.addEventListener('click', function() {
      retryForm();
    });

    // 二维码上传：识别成功后直接填入链接输入框
    var qrUploadBtn = modal.querySelector('[data-qr-upload-btn]');
    var qrInput = modal.querySelector('[data-qr-input]');
    var qrStatus = modal.querySelector('[data-qr-status]');

    if (qrUploadBtn && qrInput) {
      qrUploadBtn.addEventListener('click', function() { qrInput.click(); });
      qrInput.addEventListener('change', async function(e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;

        qrStatus.textContent = t('members.qrParsing');
        qrStatus.style.color = '';

        try {
          var decoded = await decodeQrFromFile(file);
          var normalized = normalizeQqLink(decoded);
          if (normalized) {
            linkInput.value = normalized;
            qrStatus.textContent = t('members.qrSuccess');
            qrStatus.style.color = 'var(--color-success)';
          } else if (decoded) {
            qrStatus.textContent = t('members.qrNotQq');
            qrStatus.style.color = 'var(--color-error)';
          } else {
            qrStatus.textContent = t('members.qrNoCode');
            qrStatus.style.color = 'var(--color-error)';
          }
        } catch (error) {
          qrStatus.textContent = t('members.qrRetry');
          qrStatus.style.color = 'var(--color-error)';
        } finally {
          qrInput.value = '';
          setTimeout(function() { qrStatus.textContent = ''; }, 4000);
        }
      });
    }

    modal.addEventListener('keydown', function(e) {
      // 焦点在按钮（关闭/发送验证码等）或 textarea 上时 Enter 交给原语义，
      // 不能全局抢成提交表单。
      var tag = document.activeElement ? document.activeElement.tagName : '';
      if (tag === 'BUTTON' || tag === 'TEXTAREA' || tag === 'A') return;
      if (e.key === 'Enter' && !step1.hidden) {
        e.preventDefault();
        submitClaim();
      }
    });
  }

  /* ===== 申请下架弹窗 =====
     顺序是硬要求：图形验证码先过 → 后端才允许发邮箱验证码 → 填理由 → 二次确认 → 提交。
     图形验证码在「发码」那一步就被后端消费掉（一次性），所以提交时不再带 captcha，
     只带邮箱验证码；刷新图形验证码只在发码失败后重新拉一张。 */
  function initWithdrawModal() {
    var modal = document.getElementById('withdrawModal');
    if (!modal) return;
    var openBtns = document.querySelectorAll('[data-withdraw-open]');
    if (!openBtns.length) return;
    // 退场动画计时器：非空表示正在关，用来挡住重复的关闭请求
    var closingTimer = null;

    var API_BASE = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginMembers';
    // 图形验证码挂在 MemberEndpoint 的 groupVersion 下，与 membersubmits 前缀不同
    var CAPTCHA_ENDPOINT = '/apis/api.member.plugin.halo.run/v1alpha1/membersubmits/-/captcha';
    var SEND_CODE_ENDPOINT = API_BASE + '/membersubmits/-/send-verification-code';
    var SUBMIT_ENDPOINT = API_BASE + '/membersubmits/-/withdraw';
    var VERIFY_CONFIG_ENDPOINT = API_BASE + '/verification-config';

    var stepForm = modal.querySelector('[data-withdraw-step="form"]');
    var stepConfirm = modal.querySelector('[data-withdraw-step="confirm"]');
    var stepDone = modal.querySelector('[data-withdraw-step="done"]');
    var closeBtns = modal.querySelectorAll('[data-withdraw-close]');
    var reasonInput = modal.querySelector('#withdrawReason');
    var reasonCount = modal.querySelector('[data-withdraw-count]');
    var captchaInput = modal.querySelector('#withdrawCaptchaCode');
    var captchaImg = modal.querySelector('[data-withdraw-captcha-img]');
    var captchaLoading = modal.querySelector('[data-withdraw-captcha-loading]');
    var captchaHint = modal.querySelector('[data-withdraw-captcha-hint]');
    var captchaRefresh = modal.querySelector('[data-withdraw-captcha-refresh]');
    var captchaSheet = modal.querySelector('[data-withdraw-captcha-sheet]');
    var captchaOk = modal.querySelector('[data-withdraw-captcha-ok]');
    var captchaCancel = modal.querySelector('[data-withdraw-captcha-cancel]');
    var captchaError = modal.querySelector('[data-withdraw-captcha-error]');
    var codeInput = modal.querySelector('#withdrawCode');
    var emailField = modal.querySelector('[data-withdraw-email-field]');
    var codeHint = modal.querySelector('[data-withdraw-code-hint]');
    var sendBtn = modal.querySelector('[data-withdraw-send-code]');
    var sendText = modal.querySelector('[data-withdraw-send-text]');
    var sendLoading = modal.querySelector('[data-withdraw-send-loading]');
    var submitBtn = modal.querySelector('[data-withdraw-submit]');
    var confirmBtn = modal.querySelector('[data-withdraw-confirm]');
    var backBtn = modal.querySelector('[data-withdraw-back]');
    var errorEl = modal.querySelector('[data-withdraw-error]');
    var avatarEl = modal.querySelector('img[data-withdraw-avatar]');
    var nameEl = modal.querySelector('[data-withdraw-name]');
    var qqEl = modal.querySelector('[data-withdraw-qq]');
    var confirmMailEl = modal.querySelector('[data-withdraw-confirm-mail]');
    var doneMailEl = modal.querySelector('[data-withdraw-done-mail]');

    var targetMember = '';
    var targetQq = '';
    var mailAddress = '';
    var hasMailbox = true;
    var challengeId = '';
    var countdownTimer = null;
    var submitting = false;
    // 邮箱验证码是下架申请的凭据；图形验证码只在发码前限流，可独立关闭。
    var withdrawEmailRequired = true;
    var withdrawCaptchaRequired = true;
    var withdrawConfigSeq = 0;

    function fetchVerificationConfig() {
      var seq = ++withdrawConfigSeq;
      return fetch(VERIFY_CONFIG_ENDPOINT, { headers: { 'Accept': 'application/json' } })
        .then(function(resp) {
          if (!resp.ok) throw new Error('verification-config');
          return resp.json();
        })
        .then(function(data) {
          var flow = data && data.withdraw ? data.withdraw : {};
          return {
            emailRequired: !(flow.emailRequired === false),
            captchaRequired: !(flow.captchaRequired === false)
          };
        })
        .catch(function() { return { emailRequired: true, captchaRequired: true }; })
        .then(function(config) {
          if (seq !== withdrawConfigSeq) return null;
          return config;
        });
    }

    function applyEmailGate() {
      if (emailField) emailField.hidden = !withdrawEmailRequired;
      if (!withdrawEmailRequired) {
        setError('');
        if (codeHint) codeHint.hidden = true;
        if (sendBtn) sendBtn.disabled = false;
        if (submitBtn) submitBtn.disabled = false;
        return;
      }
      if (codeHint) codeHint.hidden = false;
      if (!hasMailbox) {
        setError(t('members.withdrawNoMailbox'));
        if (sendBtn) sendBtn.disabled = true;
        if (submitBtn) submitBtn.disabled = true;
        if (codeHint) codeHint.hidden = true;
      }
    }

    function applyVerificationConfig(config) {
      if (!config) return;
      withdrawEmailRequired = config.emailRequired !== false;
      withdrawCaptchaRequired = withdrawEmailRequired && config.captchaRequired !== false;
      applyEmailGate();
    }

    function setError(message) {
      if (!errorEl) return;
      if (message) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      } else {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
    }

    /* 图形验证码二层弹窗：错误只显示在它自己那一层，别让「图形码错了」
       跑到表单底部去 —— 那儿离输入框隔了大半屏，用户会以为是邮箱码错了。 */
    function setCaptchaError(message) {
      if (!captchaError) return;
      if (message) {
        captchaError.textContent = message;
        captchaError.hidden = false;
      } else {
        captchaError.hidden = true;
        captchaError.textContent = '';
      }
    }

    /* 退场计时器：closeCaptchaSheet 先播 160ms 动画再置 hidden。
       快速「取消→再点发送」时要能抢回来，否则会卡在 is-closing 的透明态。 */
    var captchaCloseTimer = null;

    function openCaptchaSheet() {
      if (!withdrawEmailRequired) return;
      // 后台关掉发码图码时直接发信，不再弹一层空验证码给用户
      if (!withdrawCaptchaRequired) { requestCode(''); return; }
      if (!captchaSheet) return;
      if (captchaCloseTimer) { clearTimeout(captchaCloseTimer); captchaCloseTimer = null; }
      captchaSheet.classList.remove('is-closing');
      setCaptchaError('');
      captchaSheet.hidden = false;
      if (captchaOk) captchaOk.disabled = false;
      loadCaptcha();
      if (captchaInput) {
        captchaInput.value = '';
        window.setTimeout(function() { captchaInput.focus(); }, 30);
      }
    }

    function closeCaptchaSheet() {
      if (!captchaSheet || captchaSheet.hidden) return;
      if (captchaCloseTimer) return; // 退场中，不重复排定时器
      captchaSheet.classList.add('is-closing');
      captchaCloseTimer = window.setTimeout(function() {
        captchaCloseTimer = null;
        captchaSheet.hidden = true;
        captchaSheet.classList.remove('is-closing');
        setCaptchaError('');
        if (captchaOk) captchaOk.disabled = false;
      }, 160);
    }

    function setStep(name) {
      if (stepForm) stepForm.hidden = name !== 'form';
      if (stepConfirm) stepConfirm.hidden = name !== 'confirm';
      if (stepDone) stepDone.hidden = name !== 'done';
    }

    function stopCountdown() {
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
    }

    function startCountdown(seconds) {
      stopCountdown();
      if (!sendBtn) return;
      var remaining = seconds;
      sendBtn.disabled = true;
      if (sendText) sendText.textContent = t('members.resendIn', remaining);
      countdownTimer = setInterval(function() {
        remaining--;
        if (remaining <= 0) {
          stopCountdown();
          sendBtn.disabled = false;
          if (sendText) sendText.textContent = t('members.claimSendCode');
        } else if (sendText) {
          sendText.textContent = t('members.resendIn', remaining);
        }
      }, 1000);
    }

    function loadCaptcha() {
      if (!captchaImg) return;
      challengeId = '';
      if (captchaLoading) captchaLoading.hidden = false;
      if (captchaHint) {
        captchaHint.classList.remove('text-error');
        captchaHint.textContent = t('members.claimCaptchaHint');
      }
      fetch(CAPTCHA_ENDPOINT + '?purpose=withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      })
        .then(function(resp) {
          if (!resp.ok) {
            if (resp.status === 400 || resp.status === 404 || resp.status === 405) {
              throw new Error('purpose-unsupported');
            }
            throw new Error('captcha');
          }
          return resp.json();
        })
        .then(function(data) {
          /* 同上：0.0.109/0.0.110 不回显 purpose 时降级告警，回显不一致才硬失败（HALO-184 / 278） */
          var purposeState = checkCaptchaPurpose(data, 'withdraw');
          if (purposeState === 'error') throw new Error('purpose-unsupported');
          if (purposeState === 'warn' && window.console && console.warn) {
            console.warn('[nucma-members] purpose=withdraw echo missing (plugin-members 0.0.109/0.0.110); >= 0.0.111 recommended');
          }
          challengeId = data.challengeId || '';
          if (data.image) captchaImg.src = data.image;
          if (captchaHint && typeof data.warning === 'string') {
            captchaHint.textContent = data.warning;
            captchaHint.classList.remove('text-error');
          }
          if (captchaLoading) captchaLoading.hidden = true;
        })
        .catch(function(err) {
          challengeId = '';
          if (captchaLoading) captchaLoading.hidden = true;
          if (captchaHint) {
            var outdated = err && err.message === 'purpose-unsupported';
            captchaHint.textContent = t(outdated ? 'members.captchaVersionOutdated' : 'members.captchaFailed');
            captchaHint.classList.add('text-error');
            if (outdated && window.console && console.warn) {
              console.warn('[nucma-members] purpose=withdraw requires plugin-members >= 0.0.111', err);
            }
          }
        });
    }

    function resetForm() {
      setStep('form');
      setError('');
      closeCaptchaSheet();
      if (reasonInput) reasonInput.value = '';
      if (reasonCount) reasonCount.textContent = '0 / 200';
      if (codeInput) codeInput.value = '';
      if (captchaInput) captchaInput.value = '';
      // 先按默认「需要邮箱码」铺好，异步配置到了再按后台开关收起
      withdrawEmailRequired = true;
      withdrawCaptchaRequired = true;
      if (emailField) emailField.hidden = false;
      if (codeHint) {
        codeHint.classList.remove('text-error');
        codeHint.hidden = false;
        codeHint.textContent = t('members.withdrawCodeHint');
      }
      if (sendBtn) sendBtn.disabled = false;
      if (sendText) sendText.textContent = t('members.claimSendCode');
      if (sendLoading) sendLoading.hidden = true;
      if (submitBtn) submitBtn.disabled = false;
      if (confirmBtn) confirmBtn.disabled = false;
      submitting = false;
      stopCountdown();
    }

    function openModal(btn) {
      targetMember = (btn.getAttribute('data-withdraw-member') || '').trim();
      targetQq = (btn.getAttribute('data-withdraw-qq') || '').trim();
      // 只读服务端给的 0/1：成员邮箱不写进页面
      hasMailbox = btn.getAttribute('data-withdraw-mail') !== '0';
      var name = (btn.getAttribute('data-withdraw-name') || '').trim();
      var avatar = (btn.getAttribute('data-withdraw-avatar') || '').trim();
      // 收件地址以服务端发码响应为准（含脱敏），不在前端用 QQ 号瞎猜——
      // 成员登记的邮箱未必是 QQ 邮箱，猜错会把用户指到错的信箱查验证码。
      mailAddress = '';

      resetForm();
      applyEmailGate();
      fetchVerificationConfig().then(applyVerificationConfig);
      if (avatarEl) {
        if (avatar) avatarEl.src = avatar;
        else avatarEl.removeAttribute('src');
        // 没头像时整块收起，别留一个空框占位
        avatarEl.hidden = !avatar;
      }
      if (nameEl) nameEl.textContent = name;
      if (qqEl) qqEl.textContent = targetQq ? 'QQ ' + targetQq : '';

      // 上一轮退场还没播完又被打开：取消收尾，按当前状态重新入场
      if (closingTimer) {
        clearTimeout(closingTimer);
        closingTimer = null;
      }
      modal.classList.remove('is-closing');
      if (typeof modal.showModal === 'function') {
        if (!modal.open) modal.showModal();
      } else {
        modal.setAttribute('open', '');
      }
      /* 图形验证码不再预取：用户点「发送验证码」时才拉第一张（见 openCaptchaSheet） */
      // showModal() 会把焦点丢给弹窗里第一个可聚焦控件（下架理由），手机上等于一打开就顶键盘；
      // 桌面替用户落光标，触屏把焦点收到弹窗容器本身，用户点哪个再进哪个
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        if (reasonInput) reasonInput.focus();
      } else {
        modal.setAttribute('tabindex', '-1');
        modal.focus({ preventScroll: true });
      }
    }

    /* 与「补全链接」弹窗同一套：先播退场再真正 close()（200ms > 160ms 动画，别在残余透明度上收尾），
       ESC 走 cancel 事件转进来。两者都是成员卡上点出来的表单，动效必须一致。 */
    function closeModal() {
      stopCountdown();
      if (typeof modal.close !== 'function') {
        modal.removeAttribute('open');
        return;
      }
      if (!modal.open || closingTimer) return;
      modal.classList.add('is-closing');
      closingTimer = setTimeout(function() {
        closingTimer = null;
        modal.classList.remove('is-closing');
        modal.close();
      }, 200);
    }

    modal.addEventListener('cancel', function(event) {
      if (closingTimer) return;
      event.preventDefault();
      /* ESC 先关最上面那层：二层验证码开着时，别一下把整个下架弹窗关掉 */
      if (captchaSheet && !captchaSheet.hidden) { closeCaptchaSheet(); return; }
      closeModal();
    });

    /* 发码闸门可关：开着时先过图形码再发信（图形码一次性，失败必须换一张）；
       关掉时直接走 requestCode('')，二层弹窗不会出现。 */
    function sendCode() {
      if (!withdrawCaptchaRequired) return;
      var captchaCode = captchaInput ? captchaInput.value.trim() : '';
      if (!captchaCode) {
        setCaptchaError(t('members.withdrawCaptchaRequired'));
        if (captchaInput) captchaInput.focus();
        return;
      }
      requestCode(captchaCode);
    }

    function requestCode(captchaCode) {
      if (!withdrawEmailRequired) return;
      if (!targetMember && !targetQq) return;
      if (!hasMailbox) {
        setCaptchaError(t('members.withdrawNoMailbox'));
        return;
      }
      setCaptchaError('');
      if (captchaOk) captchaOk.disabled = true;
      sendBtn.disabled = true;
      if (sendText) sendText.hidden = true;
      if (sendLoading) sendLoading.hidden = false;

      var payload = { member: targetMember, qq: targetQq };
      if (withdrawCaptchaRequired) {
        payload.captchaChallengeId = challengeId;
        payload.captchaCode = captchaCode;
      }

      fetch(SEND_CODE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      })
        .then(function(resp) {
          return resp.json().catch(function() { return {}; }).then(function(data) {
            if (!resp.ok) throw new Error(data.detail || data.message || t('members.sendFailed'));
            return data;
          });
        })
        .then(function(data) {
          // 收件地址以服务端为准：成员登记过邮箱时收件地址不是 QQ 号邮箱，
          // 前端瞎猜一个「QQ号@qq.com」会把人指到错的信箱去查验证码
          if (data && data.mail) mailAddress = data.mail;
          if (codeHint) {
            codeHint.classList.remove('text-error');
            // 服务端 message 自带脱敏地址；没有时用通用文案，不再拿前端猜的地址兜底。
            codeHint.textContent = (data && data.message) || t('members.sent');
          }
          closeCaptchaSheet();
          setError('');
          if (codeInput) codeInput.focus();
          startCountdown(60);
        })
        .catch(function(err) {
          var message = err && err.message ? err.message : t('members.sendFailedRetry');
          if (withdrawCaptchaRequired) {
            setCaptchaError(message);
            // 图形验证码已随请求消费，失败后必须换一张再试
            loadCaptcha();
            if (captchaInput) {
              captchaInput.value = '';
              captchaInput.focus();
            }
          } else {
            setError(message);
          }
          sendBtn.disabled = false;
        })
        .then(function() {
          if (sendText) sendText.hidden = false;
          if (sendLoading) sendLoading.hidden = true;
          if (captchaOk) captchaOk.disabled = false;
        });
    }

    function goConfirm() {
      var reason = reasonInput ? reasonInput.value.trim() : '';
      var code = codeInput ? codeInput.value.trim() : '';
      if (!reason) {
        setError(t('members.withdrawReasonRequired'));
        if (reasonInput) reasonInput.focus();
        return;
      }
      if (withdrawEmailRequired && !code) {
        setError(t('members.withdrawCodeRequired'));
        if (codeInput) codeInput.focus();
        return;
      }
      setError('');
      if (confirmMailEl) confirmMailEl.textContent = mailAddress
        ? t('members.withdrawConfirmMail', mailAddress)
        : t('members.withdrawConfirmMailNoAddr');
      setStep('confirm');
      if (confirmBtn) confirmBtn.focus();
    }

    function submit() {
      if (submitting) return;
      var reason = reasonInput ? reasonInput.value.trim() : '';
      var code = codeInput ? codeInput.value.trim() : '';
      submitting = true;
      if (confirmBtn) confirmBtn.disabled = true;

      var payload = { member: targetMember, qq: targetQq, reason: reason };
      if (withdrawEmailRequired) payload.code = code;
      fetch(SUBMIT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      })
        .then(function(resp) {
          return resp.json().catch(function() { return {}; }).then(function(data) {
            if (!resp.ok) throw new Error(data.detail || data.message || t('members.withdrawSubmitFailed'));
            return data;
          });
        })
        .then(function() {
          stopCountdown();
          if (doneMailEl) doneMailEl.textContent = mailAddress
            ? t('members.withdrawDoneMail', mailAddress)
            : t('members.withdrawDoneMailNoAddr');
          setStep('done');
          // 入口按钮标记为已提交，关掉弹窗后不会对着同一张卡重复点
          var current = targetMember
            ? document.querySelector('[data-withdraw-open][data-withdraw-member="' + targetMember + '"]')
            : document.querySelector('[data-withdraw-open][data-withdraw-qq="' + targetQq + '"]');
          if (current) current.disabled = true;
        })
        .catch(function(err) {
          setError(err && err.message ? err.message : t('members.withdrawSubmitFailed'));
          setStep('form');
        })
        .then(function() {
          submitting = false;
          if (confirmBtn) confirmBtn.disabled = false;
        });
    }

    openBtns.forEach(function(btn) {
      btn.addEventListener('click', function() { openModal(btn); });
    });
    closeBtns.forEach(function(btn) { btn.addEventListener('click', closeModal); });
    if (captchaRefresh) captchaRefresh.addEventListener('click', loadCaptcha);
    /* 「发送验证码」不再直接发信：先弹二层验证码弹窗，填对才真的发 */
    if (sendBtn) sendBtn.addEventListener('click', openCaptchaSheet);
    if (captchaOk) captchaOk.addEventListener('click', sendCode);
    if (captchaCancel) captchaCancel.addEventListener('click', closeCaptchaSheet);
    /* 点遮罩空白处关掉这一层（不关整个下架弹窗） */
    if (captchaSheet) {
      captchaSheet.addEventListener('click', function(event) {
        if (event.target === captchaSheet) closeCaptchaSheet();
      });
    }
    if (submitBtn) submitBtn.addEventListener('click', goConfirm);
    if (backBtn) backBtn.addEventListener('click', function() { setStep('form'); });
    if (confirmBtn) confirmBtn.addEventListener('click', submit);
    if (reasonInput && reasonCount) {
      reasonInput.addEventListener('input', function() {
        reasonCount.textContent = reasonInput.value.length + ' / 200';
      });
    }
    // 输入验证码时按回车 = 提交申请（不要直接提交，仍走二次确认）；
    // 二层弹窗里的图形码回车 = 验证并发送
    [captchaInput, codeInput].forEach(function(input) {
      if (!input) return;
      input.addEventListener('keydown', function(event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (input === captchaInput) sendCode();
          else goConfirm();
        }
      });
    });
  }

  /** 工牌深链参数读一次就用 replaceState 抹掉，刷新或转发都不会再弹一次。 */
  /* ?badge=<id>&share=1：邮件里「点击获取工作证分享图」的落地。
     打开工作证之后替用户按一次「保存工作证」，直接落在分享图预览上。 */
  var deepLinkShare = false;
  function badgeDeepLink() {
    var params = new URLSearchParams(window.location.search);
    var badgeId = params.get('badge') || '';
    if (!badgeId) return '';
    deepLinkShare = params.get('share') === '1';
    params.delete('badge');
    params.delete('share');
    var query = params.toString();
    window.history.replaceState({}, '', window.location.pathname +
      (query ? '?' + query : '') + window.location.hash);
    return badgeId;
  }

  /* 分步执行：某一步抛错只废掉它自己。
     以前是串行裸调用 —— 星图初始化一旦在某个 WebView 上抛异常，后面的筛选、工牌弹层、
     二维码全都不执行：页面照样渲染（服务端出的 HTML），但「眼睛」和「星图切换」双双
     变成死按钮，用户看到的就是「点了完全没反应」。 */
  function safeStep(name, fn, fallback) {
    try {
      return fn();
    } catch (error) {
      if (window.console && console.warn) {
        console.warn('[members] ' + name + ' init failed', error);
      }
      return fallback;
    }
  }

  /* 兜底好友链接：成员没有 qm.qq.com 主链接、但有 QQ 号时，卡片 href 先由模板输出
     手机端 ti.qq.com 中转页；桌面端在这里换成 NTQQ 协议（tencent://ntqq-open），
     点卡片直接打开对方资料卡。有 qm 主链接的卡不带 data-qq-fallback，完全不碰。 */
  function initContactLinks() {
    var isMobile = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile|MicroMessenger/i.test(navigator.userAgent || '');
    if (isMobile) return;
    var cards = document.querySelectorAll('.member-card[data-qq-fallback]');
    Array.prototype.forEach.call(cards, function(card) {
      if (card.tagName !== 'A') return;
      /* 优先用插件 0.0.96+ 直接输出的电脑端链接（data-contact-pc），老插件才用 JS 自己拼 */
      var link = card.getAttribute('data-contact-pc')
        || qqContactLink(card.getAttribute('data-qq') || '', false);
      if (!link) return;
      card.setAttribute('href', link);
      /* 新标签页打开自定义协议只会留一个空白页；桌面上改成本页唤起，浏览器弹「要打开腾讯QQ吗」 */
      card.removeAttribute('target');
      card.removeAttribute('rel');
    });
  }

  // 页头搜索的 Gooey 动效：圆钮点开拉伸成搜索框（宽度回弹 + 过渡期间给底层胶囊挂 SVG goo 滤镜）。
  // 只负责开合与焦点；筛选逻辑仍在 initMemberFilters 里监听同一个 #memberSearchInput。
  function initGooeySearch() {
    var root = document.querySelector('[data-gooey-search]');
    if (!root) return;
    var trigger = root.querySelector('[data-gooey-open]');
    var input = root.querySelector('#memberSearchInput');
    var clearBtn = root.querySelector('[data-gooey-close]');
    if (!trigger || !input || !clearBtn) return;
    var morphTimer = null;
    var mobileMq = window.matchMedia('(max-width: 640px)');

    var headerRow = root.closest('.page-header-row');

    /* 手机端展开不能靠 width:auto（CSS 无法从 46px 过渡到 auto，会瞬间撑开）。
       打开时左侧标题同步淡出收起（.is-search-open），搜索框按整行最终可用像素宽度
       写成内联 px，从 46px 平滑拉伸到约 330px；关闭时撤回 46px，标题再展开回来。 */
    function mobileTargetWidth() {
      var tools = root.parentElement;
      if (!tools) return 260;
      var rowEl = headerRow || tools;
      var rowStyles = window.getComputedStyle(rowEl);
      var rowPadX = (parseFloat(rowStyles.paddingLeft) || 0) + (parseFloat(rowStyles.paddingRight) || 0);
      var rowGap = parseFloat(rowStyles.columnGap || rowStyles.gap) || 0;
      /* 终态下左侧标题宽度收为 0，工具区占满整行剩余（若工具区是行内兄弟则扣除一次行 gap） */
      var toolsFinalW = rowEl.getBoundingClientRect().width - rowPadX
        - (tools.parentElement === rowEl ? rowGap : 0);
      var tStyles = window.getComputedStyle(tools);
      var tPadX = (parseFloat(tStyles.paddingLeft) || 0) + (parseFloat(tStyles.paddingRight) || 0);
      var toolsGap = parseFloat(tStyles.columnGap || tStyles.gap) || 8;
      var siblingSpace = 0;
      Array.prototype.forEach.call(tools.children, function(child) {
        if (child === root || window.getComputedStyle(child).display === 'none') return;
        siblingSpace += child.getBoundingClientRect().width + toolsGap;
      });
      return Math.max(160, Math.floor(toolsFinalW - tPadX - siblingSpace - 2));
    }
    function syncInlineWidth() {
      var isOpen = root.classList.contains('is-open');
      if (headerRow) headerRow.classList.toggle('is-search-open', mobileMq.matches && isOpen);
      if (mobileMq.matches && isOpen) {
        root.style.width = mobileTargetWidth() + 'px';
      } else if (root.style.width) {
        root.style.width = '';
      }
    }

    /* goo 滤镜只在拉伸那 0.6 秒里挂着：常驻会把输入框文字和图标一起糊成团 */
    function morph() {
      root.classList.add('is-morphing');
      window.clearTimeout(morphTimer);
      morphTimer = window.setTimeout(function() { root.classList.remove('is-morphing'); }, 640);
    }
    function fireInput() {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function open() {
      if (root.classList.contains('is-open')) return;
      morph();
      root.classList.add('is-open');
      syncInlineWidth();
      trigger.setAttribute('aria-expanded', 'true');
      window.setTimeout(function() {
        if (root.classList.contains('is-open')) input.focus({ preventScroll: true });
      }, 200);
    }
    function close(clear) {
      if (!root.classList.contains('is-open')) return;
      morph();
      root.classList.remove('is-open');
      if (headerRow) headerRow.classList.remove('is-search-open');
      root.style.width = '';
      trigger.setAttribute('aria-expanded', 'false');
      if (clear && input.value) {
        input.value = '';
        fireInput();
      }
      trigger.focus({ preventScroll: true });
    }

    trigger.addEventListener('click', open);
    clearBtn.addEventListener('click', function() { close(true); });
    window.addEventListener('resize', syncInlineWidth, { passive: true });
    if (mobileMq.addEventListener) mobileMq.addEventListener('change', syncInlineWidth);
    input.addEventListener('keydown', function(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    });
    /* 点外面：有关键词时不自动收起，免得结果一闪没了；空着才收 */
    document.addEventListener('pointerdown', function(event) {
      if (!root.classList.contains('is-open')) return;
      if (root.contains(event.target)) return;
      if (input.value.trim()) return;
      close(false);
    });
  }

  function init() {
    var badgeId = badgeDeepLink();
    var cards = safeStep('cards', function() {
      return Array.from(document.querySelectorAll('.member-card'));
    }, []);
    var filters = safeStep('filters', function() {
      return initMemberFilters(cards, function() {});
    }, null);
    safeStep('badge', function() {
      initMemberBadge({ filters: filters, badgeId: badgeId });
    });
    safeStep('contact', initContactLinks);
    safeStep('gooey', initGooeySearch);
    safeStep('qr', initMemberQrPopups);
    safeStep('claim', initClaimModal);
    safeStep('withdraw', initWithdrawModal);
    safeStep('search', initSearchPlaceholder);
    safeStep('groupToggle', initGroupToggles);
    safeStep('pick', initCardPick);
    safeStep('filterEdgeFade', initFilterEdgeFade);
    safeStep('filterGlider', initFilterGlider);
  }

  /* 标签栏边缘渐隐：36px 渐隐宽度、200ms 过渡；独立挂载在 safeStep 里，失败不影响标签点击与内容显示 */
  function initFilterEdgeFade() {
    var nav = document.querySelector('.member-filter-bar .member-filters');
    if (!nav) return;
    var fade = scrollEdgeFade(nav, { fadeSize: 36, duration: 200 });
    /* 胶囊栏点击锚点后滚动页面期间位置不变，但分组折叠/窗口宽度变化可能改变胶囊溢出量，补一次同步 */
    if (fade) {
      window.addEventListener('load', fade.update, { once: true });
    }
  }

  /* 红色高亮共享滑块：切换分组时红底在胶囊间平滑滑动伸缩，不再生硬瞬移；失败时保留原 CSS 选中红底 */
  function initFilterGlider() {
    var nav = document.querySelector('.member-filter-bar .member-filters');
    if (!nav) return;
    var glider = filterGlider(nav);
    if (glider) {
      window.addEventListener('load', glider.update, { once: true });
    }
  }

  /* 触屏端交互标识（.is-touch）维护：
     - 触屏点卡片本体「一下直接跳转」，不再拦截第一次 click（旧「先选中露出垃圾桶、第二次才跳」已移除）；
     - 右上角眼睛常显，一点直接看工牌；「申请下架」改放在工牌底栏，卡片上不常驻两个图标；
     - 桌面（能 hover）保持原有悬停显隐，鼠标移动时撤掉 .is-touch 交回鼠标逻辑。 */
  function initCardPick() {
    var mq = window.matchMedia('(hover: none), (max-width: 640px)');
    var root = document.documentElement;

    if (mq.matches) root.classList.add('is-touch');
    document.addEventListener('touchstart', function() {
      root.classList.add('is-touch');
    }, { once: true, capture: true, passive: true });
    /* 触屏笔记本、平板接鼠标的用户一旦真用鼠标，就交回悬停显隐那套 */
    document.addEventListener('pointermove', function(event) {
      if (event.pointerType === 'mouse' && root.classList.contains('is-touch')) {
        root.classList.remove('is-touch');
      }
    }, { passive: true });

    function isTouch() { return mq.matches || root.classList.contains('is-touch'); }
    /* 无联系方式的卡是 <div>（本身无跳转目标）：点它一下露出卡片上的下架小图标，不拦截任何跳转；
       所有 <a> 跳转卡片一律不在此拦截，单击直接跳。 */
    document.addEventListener('click', function(event) {
      if (!isTouch()) return;
      var t = event.target;
      if (!t || !t.closest) return;
      if (t.closest('.member-withdraw-trigger, [data-claim-modal-open], .member-preview-trigger')) return;
      var card = t.closest('.member-card');
      if (card && card.tagName !== 'A') {
        var slot = card.closest('.member-card-slot');
        var wasPicked = slot && slot.classList.contains('is-picked');
        document.querySelectorAll('.member-card-slot.is-picked').forEach(function(el) { el.classList.remove('is-picked'); });
        if (slot && !wasPicked) slot.classList.add('is-picked');
      } else {
        document.querySelectorAll('.member-card-slot.is-picked').forEach(function(el) { el.classList.remove('is-picked'); });
      }
    });

    var clear = function() { if (!mq.matches) root.classList.remove('is-touch'); };
    if (mq.addEventListener) mq.addEventListener('change', clear);
    else if (mq.addListener) mq.addListener(clear);
  }

  /* 分组标题当折叠开关：点一下给 .member-group 切 .is-folded（CSS 藏掉该组网格、
     小三角转方向），aria-expanded 同步；折叠状态只活在当前页面，刷新即回展开 */
  function initGroupToggles() {
    var buttons = document.querySelectorAll('[data-member-group-toggle]');
    Array.prototype.forEach.call(buttons, function(btn) {
      btn.addEventListener('click', function() {
        var group = btn.closest('.member-group');
        if (!group) return;
        var folded = group.classList.toggle('is-folded');
        btn.setAttribute('aria-expanded', folded ? 'false' : 'true');
      });
    });
  }

  // 搜索框占位文字按端切换：桌面端用完整提示，手机端用精简提示。
  function initSearchPlaceholder() {
    var input = document.getElementById('memberSearchInput');
    if (!input) return;
    var full = input.getAttribute('data-ph-full') || '';
    var short = input.getAttribute('data-ph-short') || '';
    if (!full || !short) return;
    var mq = window.matchMedia('(max-width: 640px)');
    var apply = function() { input.placeholder = mq.matches ? short : full; };
    apply();
    if (mq.addEventListener) mq.addEventListener('change', apply);
    else if (mq.addListener) mq.addListener(apply);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
