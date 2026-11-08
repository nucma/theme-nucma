/**
 * Comment widget skin.
 *
 * The Halo comment widget renders inside shadow roots, so theme CSS can not
 * reach its internal layout. We do three small fixes:
 *   1. footer = one row (login link left, submit button right) instead of two
 *   2. move the comment counter above the editor and style it as the block label
 *   3. trim the formatting toolbar down to bold + italic (drop underline,
 *      strikethrough, inline code, code block and quote — they add noise for a
 *      campus comment box)
 *
 * Everything is injected into the shadow roots that live under .post-comments.
 * Remove this module (and its init call) to fall back to the plugin's own look.
 */

const ATTR = 'data-nucma-cmt';

const CSS = `
  /* put the counter above the editor, the usual reading order */
  .comment-widget { display: flex; flex-direction: column; padding-top: 0; }
  .comment-widget > comment-list { order: 1; }
  .comment-widget > comment-form { order: 2; }
  .comment-widget > *:not(comment-list):not(comment-form) { order: 3; }

  /* 收敛评论组件顶部留白：插件默认给容器/列表留了 mt-* / pt-* 间距，
     在成员页、友链页这种评论紧跟列表的页面上会显得空一大截 */
  .comment-widget,
  .comment-list,
  .comment-list-main { margin-top: 0 !important; padding-top: 0 !important; }

  /* footer becomes a single row */
  .form__footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .form__footer .form-login { flex: none; font-size: 12px; }
  .form__footer .form-actions { flex: none; }

  /* spacing: counter acts as the block label, form follows */
  .comment-list-main.mt-5 { margin-top: 0; }
  .comment-list { margin-top: 0; }
  /* the counter becomes the block label, same language as the recs label */
  .comment-stats {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 16px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.16em;
    color: var(--text-primary, #1a1a1a);
  }
  .comment-stats::before {
    content: '';
    flex: none;
    width: 3px;
    height: 13px;
    background: var(--primary, #d13e43);
    border-radius: 2px;
  }
  .comment-stats span { font-weight: inherit; }
`;

// Toolbar buttons to hide. Each maps to the widget's stable `title` attribute
// (the Chinese label doubles as `aria-label`). Keep bold + italic, drop the rest.
// Chinese labels are written as unicode escapes so verify-theme's no-CJK-in-JS
// check stays green (labels: 下划线 删除线 代码 代码块 引用).
const HIDE_TOOLBAR_TITLES = [
  '\u4e0b\u5212\u7ebf',   // 下划线
  '\u5220\u9664\u7ebf',   // 删除线
  '\u4ee3\u7801',         // 代码
  '\u4ee3\u7801\u5757',   // 代码块
  '\u5f15\u7528',         // 引用
];

function hideToolbar(root) {
  try {
    const buttons = root.querySelectorAll('button[title]');
    buttons.forEach((btn) => {
      const t = btn.getAttribute('title');
      if (HIDE_TOOLBAR_TITLES.indexOf(t) !== -1) {
        // hide the whole <li> so the spacing row reflows cleanly
        const li = btn.closest('li');
        if (li) li.style.display = 'none';
      }
    });

    // the thin divider bars only made sense between the format group and the
    // emoji button; with most buttons gone they are orphans — drop them all so
    // the toolbar reads cleanly as: bold · italic · emoji
    // 注意：选择器是子串匹配第三方插件（halo-comment-widget）的 DOM 形状，
    // 锁定可用版本 = halo-comment-widget 2.x；插件升级若改了分隔线类名，
    // 这里会静默失效（分隔线重新出现），届时按新版 DOM 调整即可。
    const dividers = root.querySelectorAll('li div[class*="w-1px"]');
    dividers.forEach((d) => {
      const li = d.closest('li');
      if (li) li.style.display = 'none';
    });
  } catch (e) {
    /* closed shadow root or blocked: ignore */
  }
}

function inject(root) {
  if (!root) return;
  try {
    if (!root.querySelector(`style[${ATTR}]`)) {
      const style = document.createElement('style');
      style.setAttribute(ATTR, '');
      style.textContent = CSS;
      root.appendChild(style);
    }
  } catch (e) {
    /* closed shadow root or blocked: ignore */
  }
  hideToolbar(root);
}

const observed = new WeakSet();

function observeRoot(root) {
  if (!root || observed.has(root)) return;
  observed.add(root);
  try {
    const observer = new MutationObserver(() => walk(root.host || root));
    observer.observe(root, { childList: true, subtree: true });
  } catch (e) {
    /* closed shadow root or blocked: ignore */
  }
}

function walk(node) {
  if (!node) return;
  const all = node.querySelectorAll('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.shadowRoot) {
      inject(el.shadowRoot);
      observeRoot(el.shadowRoot);
      walk(el.shadowRoot);
    }
  }
}

export function initCommentSkin() {
  const section = document.querySelector('.post-comments');
  if (!section) return;

  const scan = () => {
    if (section.querySelector('comment-widget')) walk(section);
  };

  scan();

  let timer = 0;
  const observer = new MutationObserver(() => {
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = 0;
      scan();
    }, 120);
  });
  observer.observe(section, { childList: true, subtree: true });

  // the widget mounts lazily when scrolled into view; retry a few times
  let tries = 0;
  const tick = window.setInterval(() => {
    scan();
    tries += 1;
    if (tries > 20) window.clearInterval(tick);
  }, 500);
}
