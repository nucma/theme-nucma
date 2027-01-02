#!/usr/bin/env node
/**
 * 第五轮复检行为回归断言（无需 Halo 实例）。
 * 直接导入生产代码中的纯判定模块，并对照源码中的调用链，逐条验证 HALO-134/135/181/183/184/
 * 206/208/276/277/278/280 的关键行为，避免只做正则「看着对」的空守卫。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCaptchaPurpose } from '../src/js/modules/captcha-purpose.js';
import {
  extractLegacySigns,
  buildCancelCandidates,
  acceptCancelResult,
  shouldAnnouncePartialRemote,
  cancelReflectedInRemote
} from '../src/js/modules/highlight-cancel.js';
import {
  createExtraState,
  partialNotice,
  clearTimedOut,
  extractListItems
} from '../src/js/modules/search-status.js';

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');
let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const membersJs = read('src/js/members.js');
const searchJs = read('src/js/modules/site-search.js');
const highlightJs = read('src/js/modules/highlight.js');
const submitJs = read('src/js/submit.js');

// HALO-134：投稿页插件缺失/旧版时，异步 loadChannels 失败即派发版本提示
check('HALO-134 投稿页 loadChannels 404 → codeUnavailable', () => {
  assert.match(submitJs, /\.catch\(function\s*\(err\)\s*\{[\s\S]*?onChannelsUnavailable\(\)/);
  assert.match(submitJs, /onChannelsUnavailable\s*=\s*function\(\)\s*\{\s*showCodeHint\(t\('submit\.web\.codeUnavailable'\)\)/);
});

// HALO-135：匿名搜索成员/友链接口 401/403 → extra.failed → partialData 提示
check('HALO-135 匿名权限失败 → partialData（不再静默为空）', () => {
  const extra = createExtraState();
  assert.equal(partialNotice(extra, 'search.partialData'), '');
  // 模拟 membersJob/linksJob 收到 401/403：fetchJson reject → catch 置 extra.failed
  assert.equal((searchJs.match(/extra\.failed = true;/g) || []).length >= 6, true);
  extra.failed = true;
  assert.equal(partialNotice(extra, 'search.partialData'), 'search.partialData');
});

// HALO-181：fetchAll 返回数组，成员组按数组解析，不依赖 res[0].items
check('HALO-181 成员组数组/分页对象两种响应均可提取', () => {
  const rows = [{ metadata: { name: 'alice' }, spec: { displayName: 'Alice' } }];
  assert.deepEqual(extractListItems(rows), rows);
  assert.deepEqual(extractListItems({ items: rows, total: 1 }), rows);
  assert.deepEqual(extractListItems(null), []);
  assert.match(searchJs, /var items = extractListItems\(memberData\);/);
});

// HALO-183 / 206：超时提示临时态，数据补齐后自动消失；真实失败与触顶不被误清
check('HALO-183/206 超时清除后不粘滞，真实失败与触顶保留', () => {
  const extra = createExtraState();
  extra.timedOut = true;
  assert.equal(partialNotice(extra, 'search.partialData'), 'search.partialData');
  clearTimedOut(extra);
  assert.equal(partialNotice(extra, 'search.partialData'), '');
  extra.timedOut = true;
  extra.truncated = true;
  clearTimedOut(extra);
  assert.equal(partialNotice(extra, 'search.partialData'), 'search.partialData');
  extra.truncated = false;
  extra.failed = true;
  clearTimedOut(extra);
  assert.equal(partialNotice(extra, 'search.partialData'), 'search.partialData');
});

// HALO-184 / 278：0.0.109/0.0.110 不回显 purpose 降级告警；回显不一致才硬失败
check('HALO-184/278 purpose 缺回显告警、错配硬失败、0.0.111 正常', () => {
  assert.equal(checkCaptchaPurpose({ challengeId: 'c1', image: 'data:image/png;base64,x' }, 'claim'), 'warn');
  assert.equal(checkCaptchaPurpose({ purpose: 'claim', challengeId: 'c1' }, 'claim'), 'ok');
  assert.equal(checkCaptchaPurpose({ purpose: 'withdraw', challengeId: 'c1' }, 'claim'), 'error');
  assert.equal(checkCaptchaPurpose({ purpose: 'apply', challengeId: 'c1' }, 'withdraw'), 'error');
  assert.equal(checkCaptchaPurpose(null, 'withdraw'), 'error');
  assert.equal((membersJs.match(/checkCaptchaPurpose\(data, '(?:claim|withdraw)'\)/g) || []).length, 2);
  assert.equal((membersJs.match(/>= 0\.0\.111/g) || []).length >= 4, true);
});

// HALO-208：本机划线记录中的旧短 sign 可回收进留档，已知身份优先试探
check('HALO-208 回收旧短 sign 并优先试探已知身份', () => {
  const legacy = extractLegacySigns([
    { sign: 'abc123' },
    { sign: 's' + 'a'.repeat(32) },
    { sign: 'old789' },
    { sign: 'abc123' }
  ], 33);
  assert.deepEqual(legacy, ['abc123', 'old789']);
  const built = buildCancelCandidates({ sign: 'rec_old' }, ['guess_old'], 's' + 'b'.repeat(32));
  assert.deepEqual(built.known, ['rec_old', 's' + 'b'.repeat(32)]);
  assert.deepEqual(built.candidates, ['rec_old', 's' + 'b'.repeat(32), 'guess_old']);
});

// HALO-276 / 277：候选顺序 [错误sign, 正确sign] 且多人划过，错误候选不误停，正确候选一次成功
check('HALO-276/277 错误候选不误停、正确候选停试且只减一次计数', () => {
  const sign = 's' + 'c'.repeat(32);
  const built = buildCancelCandidates({ sign: 'rec_sign' }, ['wrong_legacy'], sign);
  // 生产顺序：已知身份优先，正确候选一次命中即停（多人划过 removed=false 也认成功）
  assert.equal(acceptCancelResult({ removed: false }, built.candidates[0], built.known), true);
  // 验收场景：候选顺序 [错误sign, 正确sign] 且多人划过，两者都返回 removed=false
  const ordered = ['wrong_legacy', sign];
  const responses = [{ removed: false }, { removed: false }];
  let index = 0;
  let stopped = false;
  while (index < ordered.length && !stopped) {
    if (acceptCancelResult(responses[index], ordered[index], [sign])) stopped = true;
    else index += 1;
  }
  assert.equal(index, 1);
  assert.equal(stopped, true);

  // 新后端对错误候选返回 400（前端拿到 null），正确候选返回 removed=true
  assert.equal(acceptCancelResult(null, 'wrong_legacy', built.known), false);
  assert.equal(acceptCancelResult({ removed: true }, 'wrong_legacy', built.known), true);

  // 猜测的历史 sign 恰好是正确 sign 且多人划过时，试完候选由远端计数兜底
  assert.equal(cancelReflectedInRemote(2, [{ name: 'hl-1', count: 1 }], 'hl-1'), true);
  assert.equal(cancelReflectedInRemote(2, [{ name: 'hl-1', count: 2 }], 'hl-1'), false);
  assert.equal(cancelReflectedInRemote(1, [], 'hl-1'), true);
});

// HALO-276：后端若回 removedSign，以实际移除的 sign 为唯一停试信号（消除已知 sign 歧义）
check('HALO-276 removedSign 精确匹配候选，缺字段时维持旧判定', () => {
  const sign = 's' + 'd'.repeat(32);
  assert.equal(acceptCancelResult({ removedSign: sign, removed: false }, sign, [sign]), true);
  assert.equal(acceptCancelResult({ removedSign: 'other_sign', removed: true }, sign, [sign]), false);
  assert.equal(acceptCancelResult({ removedSign: '', removed: false }, sign, [sign]), false);
  assert.equal(acceptCancelResult({ removed: false }, sign, [sign]), true);
  assert.equal(acceptCancelResult({ removed: false }, 'guess', [sign]), false);
});

// HALO-319：agree.exchange 主题侧双语兜底随界面语言切换，且不影响 exchangeSelected 传值
check('HALO-319 agree.exchange 双语兜底与勾选传值不变', () => {
  const gnTpl = read('templates/page_goodnight.html');
  assert.match(gnTpl, /data-gn="agree\.exchange"\s+th:text="#\{goodnight\.agree\.exchange\}"/);
  assert.match(gnTpl, /k==='agree\.exchange'&&lang\.indexOf\('zh'\)!==0/);
  assert.match(gnTpl, /exchangeSelected:!!\(exchangeEl&&exchangeEl\.checked\)/);
  assert.match(read('i18n/default.properties'), /^goodnight\.agree\.exchange=.+/m);
  assert.match(read('i18n/en.properties'), /^goodnight\.agree\.exchange=.+/m);
});

// HALO-280：插件缺失/404 静默回落；已有划线后续分页失败或非 404 错误仍提示
check('HALO-280 404 无数据静默、分页失败或非 404 错误仍提示', () => {
  assert.equal(shouldAnnouncePartialRemote(404, 0), false);
  assert.equal(shouldAnnouncePartialRemote(404, 2), true);
  assert.equal(shouldAnnouncePartialRemote(500, 0), true);
  assert.equal(shouldAnnouncePartialRemote(undefined, 0), true);
  assert.match(highlightJs, /if \(!shouldAnnouncePartialRemote\(error && error\.status, collected\.length\)\) return collected;/);
});

console.log(`行为回归断言通过：${passed} 组`);
