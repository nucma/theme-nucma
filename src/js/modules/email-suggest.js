/**
 * 投稿表单 · 邮箱后缀建议
 * 用户只敲前缀（如 3233）时，就在输入框下方列出常用邮箱域名，
 * 点一下 / 回车即补成完整地址；QQ 邮箱固定排第一并带「常用」标记。
 */

import { t } from './i18n.js';

var DOMAINS = [
  'qq.com',
  '163.com',
  '126.com',
  'foxmail.com',
  'sina.com',
  'sohu.com',
  'aliyun.com',
  '139.com',
  'yeah.net',
  'gmail.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com'
];

var TOP_DOMAIN = 'qq.com';

export function initEmailSuggest(input) {
  if (!input) return;

  var host = input.closest('.ff-field') || input.parentNode;
  if (!host) return;

  var box = host.querySelector('[data-email-suggest]');
  if (!box) {
    box = document.createElement('div');
    box.className = 'submit-email-suggest';
    box.setAttribute('data-email-suggest', '');
    box.setAttribute('role', 'listbox');
    box.hidden = true;
    host.appendChild(box);
  }

  var items = [];
  var active = -1;
  var isOpen = false;

  function currentValue() {
    return input.value.trim();
  }

  function buildCandidates() {
    var value = currentValue();
    if (!value) return [];

    var at = value.indexOf('@');
    var local = at < 0 ? value : value.slice(0, at);
    var typed = at < 0 ? '' : value.slice(at + 1).toLowerCase();

    if (!local) return [];

    var list;
    if (!typed) {
      list = DOMAINS.slice();
    } else {
      list = DOMAINS.filter(function (domain) {
        return domain.indexOf(typed) === 0 && domain !== typed;
      });
    }

    return list.map(function (domain) {
      return {
        domain: domain,
        filled: local + '@' + domain
      };
    });
  }

  function render(list) {
    var same = list.length === items.length && list.every(function (item, i) { return item.domain === items[i].domain; });
    items = list;

    if (!list.length) {
      close();
      return;
    }

    var local = currentValue().split('@')[0];

    if (!same || box.children.length !== list.length) {
      box.innerHTML = '';
      list.forEach(function (item, index) {
        var row = document.createElement('div');
        row.className = 'submit-email-suggest__item';
        row.setAttribute('role', 'option');
        row.setAttribute('data-index', String(index));

        var text = document.createElement('span');
        text.className = 'submit-email-suggest__text';
        text.appendChild(document.createTextNode(''));

        var domain = document.createElement('b');
        text.appendChild(domain);
        row.appendChild(text);

        if (item.domain === TOP_DOMAIN) {
          var badge = document.createElement('span');
          badge.className = 'submit-email-suggest__badge';
          badge.textContent = t('submit.email.suggestBadge');
          row.appendChild(badge);
        }

        row.addEventListener('mousedown', function (event) {
          event.preventDefault();
          pick(index);
        });

        box.appendChild(row);
      });
    }

    for (var i = 0; i < list.length; i++) {
      var row = box.children[i];
      row.firstChild.firstChild.nodeValue = local + '@';
      row.querySelector('b').textContent = list[i].domain;
    }

    if (active >= list.length) active = -1;
    paint();
    box.hidden = false;
    isOpen = true;
    input.setAttribute('aria-expanded', 'true');
  }

  function paint() {
    var rows = box.querySelectorAll('.submit-email-suggest__item');
    for (var i = 0; i < rows.length; i++) {
      if (i === active) {
        rows[i].classList.add('is-active');
        rows[i].setAttribute('aria-selected', 'true');
      } else {
        rows[i].classList.remove('is-active');
        rows[i].removeAttribute('aria-selected');
      }
    }
  }

  function close() {
    if (!isOpen) return;
    box.hidden = true;
    isOpen = false;
    active = -1;
    items = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function pick(index) {
    var item = items[index];
    if (!item) return;
    input.value = item.filled;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    close();
    input.focus();
    // 光标落到末尾，方便直接继续改
    var end = input.value.length;
    try {
      input.setSelectionRange(end, end);
    } catch (e) {
      /* 老浏览器不支持就忽略 */
    }
  }

  function refresh() {
    render(buildCandidates());
  }

  input.addEventListener('focus', refresh);
  input.addEventListener('input', refresh);

  input.addEventListener('keydown', function (event) {
    if (!isOpen) {
      if (event.key === 'ArrowDown') {
        refresh();
        if (isOpen) event.preventDefault();
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      active = active + 1 >= items.length ? 0 : active + 1;
      paint();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      active = active - 1 < 0 ? items.length - 1 : active - 1;
      paint();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      if (active < 0 && items.length) active = 0;
      if (active >= 0) {
        event.preventDefault();
        event.stopPropagation();
        pick(active);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  input.addEventListener('blur', function () {
    // 等 mousedown 跑完再关
    window.setTimeout(close, 120);
  });

  document.addEventListener('click', function (event) {
    if (!isOpen) return;
    if (event.target === input || box.contains(event.target)) return;
    close();
  });
}
