/**
 * 投稿页专用脚本：
 * 1. 邮箱复制按钮（优先推荐邮箱投稿）；
 * 2. 网站投稿在线表单提交（POST 到署名插件的公开投稿 API）。
 */
import { t } from './modules/i18n.js';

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

  // ---- 网站投稿表单 ----
  if (!formEl) return;

  var titleInput = formEl.querySelector('#submitTitle');
  var authorInput = formEl.querySelector('#submitAuthor');
  var contactInput = formEl.querySelector('#submitContact');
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

  async function submitForm() {
    var title = (titleInput.value || '').trim();
    var content = (contentInput.value || '').trim();
    var author = (authorInput.value || '').trim();
    var contact = (contactInput.value || '').trim();

    if (!title) {
      showError(t('submit.web.titleRequired'));
      titleInput.focus();
      return;
    }
    if (!author) {
      showError(t('submit.web.authorRequired'));
      authorInput.focus();
      return;
    }
    if (!contact) {
      showError(t('submit.web.contactRequired'));
      contactInput.focus();
      return;
    }
    // 联系方式已改为邮箱，前端做一次格式校验，服务端仍会二次校验兜底。
    var emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(contact)) {
      showError(t('submit.web.emailInvalid'));
      contactInput.focus();
      return;
    }
    if (!content) {
      showError(t('submit.web.contentRequired'));
      contentInput.focus();
      return;
    }

    var type = typeSelect ? typeSelect.value : 'article';
    var url = urlInput ? urlInput.value.trim() : '';
    if (URL_REQUIRED_TYPES.indexOf(type) !== -1 && !url) {
      showError(t('submit.web.urlRequired'));
      if (urlInput) urlInput.focus();
      return;
    }
    if (url && !/^https?:\/\//i.test(url)) {
      showError(t('submit.web.urlInvalid'));
      if (urlInput) urlInput.focus();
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
