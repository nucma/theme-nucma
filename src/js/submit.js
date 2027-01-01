/**
 * 投稿页专用脚本：
 * 1. 邮箱复制按钮（优先推荐邮箱投稿）；
 * 2. 网站投稿在线表单提交（POST 到署名插件的公开投稿 API）。
 */
import { t } from './modules/i18n.js';
import { initEmailSuggest } from './modules/email-suggest.js';

(function() {
  'use strict';

  var API_BASE = '/apis/api.plugin.halo.run/v1alpha1/plugins/PluginPostSignature';

  var copyBtn = document.querySelector('[data-copy-email]');
  var formEl = document.getElementById('submitForm');
  var successEl = document.getElementById('submitSuccess');

  // ---- 邮箱复制 ----
  if (copyBtn) {
    copyBtn.addEventListener('click', function() {
      var email = copyBtn.getAttribute('data-email') || '';
      var textSpan = copyBtn.querySelector('[data-copy-text]');
      if (!email) return;

      function fallback() {
        // 兜底：老浏览器或非安全上下文用 execCommand
        var ta = document.createElement('textarea');
        ta.value = email;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        return ok;
      }

      function done(ok) {
        if (textSpan) {
          textSpan.textContent = ok ? t('submit.email.copied') : t('submit.email.copyFailed');
        }
        setTimeout(function() {
          if (textSpan) textSpan.textContent = t('submit.email.copy');
        }, 2000);
      }

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(email)
          .then(function() { done(true); })
          .catch(function() { done(fallback()); });
      } else {
        done(fallback());
      }
    });
  }

  // ---- 投稿方式开关 ----
  // 「署名」插件后台可以分别关掉邮箱投稿 / 网站投稿。这里拉一次公开的开关状态，
  // 隐藏被关掉的卡片，并把剩下卡片的序号按显示顺序重排为 01 / 02。
  // 接口 404（插件没装）、网络错误、超时、JSON 解析失败、字段缺失 —— 一律当作
  // 两者都开：投稿页宁可多显示一张卡，也不能因为插件状态把页面搞成白屏。
  function applyChannels(channels) {
    var cards = document.querySelectorAll('[data-submit-channel]');
    var shown = 0;

    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      // 只有明确返回 false 才算关闭；其余情况（含响应体异常）都按开放处理。
      var opened = !channels || channels[card.getAttribute('data-submit-channel')] !== false;
      card.hidden = !opened;
      if (!opened) continue;

      shown++;
      var noEl = card.querySelector('.submit-card__no');
      if (noEl) noEl.textContent = (shown < 10 ? '0' : '') + shown;
    }

    var closedEl = document.querySelector('[data-submit-closed]');
    if (closedEl) closedEl.hidden = shown !== 0;
  }

  /* 插件缺失或版本过低时主动给出版本提示，避免投稿者直到点了「发送验证码」才知道原因（HALO-134）；
     loadChannels 是异步的，提示必须在 catch 里触发，同步判断会因竞态恒不生效。 */
  var channelsUnavailable = false;
  var onChannelsUnavailable = null;

  function loadChannels() {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = 0;
    if (controller) {
      // 接口再慢也不能拖住投稿页：2.5s 直接放弃，按「都开」渲染。
      timer = window.setTimeout(function() { controller.abort(); }, 2500);
    }

    var options = {
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    };
    if (controller) options.signal = controller.signal;

    fetch(API_BASE + '/submit-channels', options)
      .then(function(res) {
        window.clearTimeout(timer);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }, function(error) {
        window.clearTimeout(timer);
        throw error;
      })
      .then(function(data) {
        applyChannels(data && typeof data === 'object' ? data : null);
      })
      .catch(function(err) {
        channelsUnavailable = !!(err && /^HTTP (404|405)$/.test(err.message));
        // 静默回退：保持两张卡原样，不弹任何错误提示。
        applyChannels({ email: true, web: true });
        // 版本提示在异步 catch 中派发，注册早于/晚于 fetch 返回都能命中（HALO-134）。
        if (channelsUnavailable && typeof onChannelsUnavailable === 'function') {
          onChannelsUnavailable();
        }
      });
  }

  loadChannels();

  // ---- 网站投稿表单 ----
  if (!formEl) return;

  var titleInput = formEl.querySelector('#submitTitle');
  var authorInput = formEl.querySelector('#submitAuthor');
  var contactInput = formEl.querySelector('#submitContact');
  initEmailSuggest(contactInput);
  var contentInput = formEl.querySelector('#submitContent');
  var typeSelect = formEl.querySelector('[data-submit-type]');
  var urlField = formEl.querySelector('[data-submit-url-field]');
  var urlInput = formEl.querySelector('#submitUrl');
  var submitErrorEl = formEl.querySelector('[data-submit-error]');
  var submitButton = formEl.querySelector('[data-submit-button]');
  var submitText = formEl.querySelector('[data-submit-text]');
  var submitLoading = formEl.querySelector('[data-submit-loading]');
  var againBtn = document.querySelector('[data-again]');

  // 链接推荐 / 资源推荐需要填 URL：随类型切换显隐。
  var URL_REQUIRED_TYPES = ['link', 'resource'];
  function syncUrlField() {
    if (!typeSelect || !urlField) return;
    var needUrl = URL_REQUIRED_TYPES.indexOf(typeSelect.value) !== -1;
    urlField.hidden = !needUrl;
    // 切回不需要 URL 的类型时，把它的红框和提示一起收掉，别留在隐藏字段里
    if (!needUrl && urlInput) clearInvalid(urlInput);
  }
  if (typeSelect) {
    typeSelect.addEventListener('change', syncUrlField);
    syncUrlField();
  }

  function showError(message) {
    if (!submitErrorEl) return;
    submitErrorEl.textContent = message || t('submit.web.errorRetry');
    submitErrorEl.hidden = false;
  }

  function clearError() {
    if (!submitErrorEl) return;
    submitErrorEl.hidden = true;
    submitErrorEl.textContent = '';
  }

  function showSuccess() {
    formEl.hidden = true;
    if (successEl) successEl.hidden = false;
  }

  function showForm() {
    if (successEl) successEl.hidden = true;
    formEl.hidden = false;
    clearError();
  }

  if (againBtn) {
    againBtn.addEventListener('click', function() {
      formEl.reset();
      showForm();
    });
  }

  // ---- 投稿类型下拉（自绘） ----
  // 原生 select 的选项列表是系统画的，改不动；这里把 select 当数据源藏起来，
  // 显示的是一枚按钮 + 一块圆角面板。值仍然写回 select 并派发 change，
  // 所以 syncUrlField / 提交逻辑完全不用改。
  function initSelect() {
    var root = formEl.querySelector('[data-submit-select]');
    if (!root) return;
    var select = formEl.querySelector('[data-submit-type]');
    var trigger = root.querySelector('[data-submit-select-trigger]');
    var valueEl = root.querySelector('[data-submit-select-value]');
    var list = root.querySelector('[data-submit-select-list]');
    if (!select || !trigger || !valueEl || !list) return;

    var TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"'
      + ' stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
    var EXIT_MS = 200;
    var items = [];
    var activeIndex = select.selectedIndex < 0 ? 0 : select.selectedIndex;
    var isOpen = false;
    var exitTimer = 0;

    for (var i = 0; i < select.options.length; i++) {
      var option = select.options[i];
      var item = document.createElement('li');
      item.className = 'submit-select__option';
      item.id = 'submitTypeOpt' + i;
      item.setAttribute('role', 'option');
      item.setAttribute('data-index', String(i));

      var label = document.createElement('span');
      label.textContent = String(option.textContent || '').trim();
      item.appendChild(label);

      var tick = document.createElement('span');
      tick.className = 'submit-select__tick';
      tick.setAttribute('aria-hidden', 'true');
      tick.innerHTML = TICK;
      item.appendChild(tick);

      list.appendChild(item);
      items.push(item);
    }

    function syncFromSelect() {
      var index = select.selectedIndex < 0 ? 0 : select.selectedIndex;
      var current = select.options[index];
      valueEl.textContent = current ? String(current.textContent || '').trim() : '';
      setActive(index);
    }

    function setActive(index) {
      activeIndex = Math.max(0, Math.min(index, items.length - 1));
      for (var i = 0; i < items.length; i++) {
        items[i].classList.toggle('is-active', i === activeIndex);
        items[i].setAttribute('aria-selected',
          i === select.selectedIndex ? 'true' : 'false');
      }
      if (isOpen && items[activeIndex]) {
        trigger.setAttribute('aria-activedescendant', items[activeIndex].id);
        items[activeIndex].scrollIntoView({ block: 'nearest' });
      }
    }

    function open() {
      if (isOpen) return;
      window.clearTimeout(exitTimer);
      exitTimer = 0;
      isOpen = true;
      list.hidden = false;
      void list.offsetWidth;          // 先落一帧，否则过渡不触发
      root.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      setActive(select.selectedIndex < 0 ? 0 : select.selectedIndex);
    }

    function close(focusBack) {
      if (!isOpen) return;
      isOpen = false;
      root.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
      window.clearTimeout(exitTimer);
      exitTimer = window.setTimeout(function() {
        exitTimer = 0;
        if (!isOpen) list.hidden = true;
      }, EXIT_MS);
      if (focusBack) trigger.focus();
    }

    function choose(index) {
      if (index < 0 || index >= select.options.length) return;
      select.selectedIndex = index;
      syncFromSelect();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    items.forEach(function(item, index) {
      item.addEventListener('mouseenter', function() { setActive(index); });
      item.addEventListener('click', function() {
        choose(index);
        close(true);
      });
    });

    trigger.addEventListener('click', function() {
      if (isOpen) close(true); else open();
    });

    trigger.addEventListener('keydown', function(event) {
      var key = event.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault();
        if (!isOpen) { open(); return; }
        setActive(activeIndex + (key === 'ArrowDown' ? 1 : -1));
        return;
      }
      if (key === 'Home' || key === 'End') {
        if (!isOpen) return;
        event.preventDefault();
        setActive(key === 'Home' ? 0 : items.length - 1);
        return;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        if (!isOpen) { open(); return; }
        choose(activeIndex);
        close(true);
        return;
      }
      if (key === 'Escape' && isOpen) {
        event.preventDefault();
        close(true);
        return;
      }
      if (key === 'Tab' && isOpen) close(false);
    });

    document.addEventListener('click', function(event) {
      if (isOpen && !root.contains(event.target)) close(false);
    });
    root.addEventListener('focusout', function(event) {
      if (!root.contains(event.relatedTarget)) close(false);
    });

    // 「再投一篇」走 form.reset()：下拉文字回第一项，之前的红框和提示也要一起清掉
    formEl.addEventListener('reset', function() {
      window.setTimeout(function() {
        syncFromSelect();
        clearAllInvalid();
      }, 0);
    });

    syncFromSelect();
  }

  initSelect();

  // ---- 字段级错误 ----
  // 校验失败不再把一句话丢到表单底部，而是标红出问题的那一栏、提示贴在它下面，
  // 并且只弹「按表单顺序的第一个问题」——一次指出一处，改完再提交下一处。
  var EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var errorSeq = 0;

  function errorSlotFor(input) {
    var field = input && input.closest ? input.closest('.submit-field') : null;
    if (!field) return null;
    // 提示挂在字段末尾：label 现在是框内浮动标签（绝对定位），
    // 把错误 span 塞进 label 会被绝对定位带飞，所以直接挂在字段容器下。
    var host = field;
    var slot = host.querySelector('[data-field-error]');
    if (!slot) {
      slot = document.createElement('span');
      slot.className = 'submit-field__error';
      slot.setAttribute('data-field-error', '');
      slot.id = 'submitFieldError' + (++errorSeq);
      slot.hidden = true;
      host.appendChild(slot);
    }
    return slot;
  }

  function markInvalid(input, message) {
    if (!input) return;
    var slot = errorSlotFor(input);
    if (slot) {
      slot.textContent = message;
      slot.hidden = false;
      input.setAttribute('aria-describedby', slot.id);
    }
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
  }

  function clearInvalid(input) {
    if (!input) return;
    // 没标过红就别动 DOM：这个函数会在输入、重置、切类型时被频繁调用，
    // 顺手给字段挂一个空的提示节点没必要。
    if (!input.classList.contains('is-invalid') && !input.hasAttribute('aria-invalid')) return;
    var slot = errorSlotFor(input);
    if (slot) {
      slot.hidden = true;
      slot.textContent = '';
    }
    input.classList.remove('is-invalid');
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }

  function clearAllInvalid() {
    var marked = formEl.querySelectorAll('.submit-field .is-invalid');
    for (var i = 0; i < marked.length; i++) clearInvalid(marked[i]);
  }

  function focusInvalid(input) {
    if (!input) return;
    input.focus({ preventScroll: true });
    var rect = input.getBoundingClientRect();
    if (rect.top < 90 || rect.bottom > window.innerHeight - 90) {
      input.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  var codeInput = formEl.querySelector('#submitEmailCode');
  var sendCodeBtn = formEl.querySelector('#submitSendCode');
  var codeHint = formEl.querySelector('#submitCodeHint');

  [urlInput, titleInput, authorInput, contactInput, contentInput, codeInput].forEach(function(input) {
    if (!input) return;
    input.addEventListener('input', function() { clearInvalid(input); });
  });

  var codeCountdown = 0;
  function showCodeHint(text) {
    if (!codeHint) return;
    codeHint.textContent = text || '';
    codeHint.hidden = !text;
  }
  onChannelsUnavailable = function() { showCodeHint(t('submit.web.codeUnavailable')); };
  if (channelsUnavailable) onChannelsUnavailable();
  if (sendCodeBtn) {
    sendCodeBtn.addEventListener('click', async function() {
      if (codeCountdown > 0) return;
      var email = (contactInput.value || '').trim();
      if (!email || !EMAIL_PATTERN.test(email)) {
        markInvalid(contactInput, t('submit.web.emailInvalid'));
        focusInvalid(contactInput);
        return;
      }
      sendCodeBtn.disabled = true;
      showCodeHint('');
      try {
        var response = await fetch(API_BASE + '/submissions/send-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ email: email })
        });
        if (!response.ok) {
          if (response.status === 404 || response.status === 405) {
            throw new Error(t('submit.web.codeUnavailable'));
          }
          var errBody = await response.json().catch(function() { return {}; });
          throw new Error(errBody.message || t('submit.web.errorRetry'));
        }
        showCodeHint(t('submit.web.codeSent'));
        if (codeInput) codeInput.focus();
        codeCountdown = 60;
        var timer = window.setInterval(function() {
          codeCountdown -= 1;
          if (codeCountdown <= 0) {
            window.clearInterval(timer);
            codeCountdown = 0;
            sendCodeBtn.disabled = false;
            sendCodeBtn.textContent = t('submit.web.codeSend');
          } else {
            sendCodeBtn.textContent = codeCountdown + 's';
          }
        }, 1000);
        sendCodeBtn.textContent = '60s';
      } catch (error) {
        var sendMessage = (error && error.message) || '';
        if (!sendMessage || /^HTTP \d+$/.test(sendMessage) || /Failed to fetch|NetworkError|Load failed|network/i.test(sendMessage)) {
          sendMessage = t('submit.web.codeUnavailable');
        }
        showCodeHint(sendMessage);
        sendCodeBtn.disabled = false;
      }
    });
  }

  async function submitForm() {
    clearAllInvalid();

    var title = (titleInput.value || '').trim();
    var content = (contentInput.value || '').trim();
    var author = (authorInput.value || '').trim();
    var contact = (contactInput.value || '').trim();
    var type = typeSelect ? typeSelect.value : 'article';
    var url = urlInput ? urlInput.value.trim() : '';

    // 顺序＝表单里从上到下的顺序（推荐链接只在链接/资源类型时出现，排最前）
    var firstInvalid = null;
    if (URL_REQUIRED_TYPES.indexOf(type) !== -1 && !url) {
      firstInvalid = { input: urlInput, message: t('submit.web.urlRequired') };
    } else if (url && !/^https?:\/\//i.test(url)) {
      firstInvalid = { input: urlInput, message: t('submit.web.urlInvalid') };
    } else if (!title) {
      firstInvalid = { input: titleInput, message: t('submit.web.titleRequired') };
    } else if (!author) {
      firstInvalid = { input: authorInput, message: t('submit.web.authorRequired') };
    } else if (!contact) {
      firstInvalid = { input: contactInput, message: t('submit.web.contactRequired') };
    } else if (!EMAIL_PATTERN.test(contact)) {
      // 联系方式已改为邮箱，前端做一次格式校验，服务端仍会二次校验兜底。
      firstInvalid = { input: contactInput, message: t('submit.web.emailInvalid') };
    } else if (!codeInput || !/^\d{6}$/.test((codeInput.value || '').trim())) {
      firstInvalid = { input: codeInput, message: t('submit.web.codeInvalid') };
    } else if (!content) {
      firstInvalid = { input: contentInput, message: t('submit.web.contentRequired') };
    }

    if (firstInvalid) {
      markInvalid(firstInvalid.input, firstInvalid.message);
      focusInvalid(firstInvalid.input);
      return;
    }

    submitButton.disabled = true;
    submitText.hidden = true;
    submitLoading.hidden = false;
    clearError();

    try {
      var response = await fetch(API_BASE + '/submissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          title: title,
          content: content,
          author: author,
          contact: contact,
          emailCode: (codeInput.value || '').trim(),
          type: type,
          url: url || undefined
        })
      });
      if (!response.ok) {
        var errBody = await response.json().catch(function() { return {}; });
        throw new Error(errBody.message || ('HTTP ' + response.status));
      }
      showSuccess();
    } catch (error) {
      showError(error && error.message ? error.message : t('submit.web.errorRetry'));
    } finally {
      submitButton.disabled = false;
      submitText.hidden = false;
      submitLoading.hidden = true;
    }
  }

  formEl.addEventListener('submit', function(e) {
    e.preventDefault();
    submitForm();
  });
})();
