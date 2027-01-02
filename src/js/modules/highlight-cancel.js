/**
 * 划线取消与分页提示的纯判定逻辑（HALO-208 / 276 / 277 / 280）。
 * 抽成无 DOM 依赖的模块，便于 tools/verify-behavior.mjs 直接做行为断言。
 */

export var MAX_LEGACY_SIGNS = 10;

/** 从本机划线记录里回收升级前的短 sign（0.2.61 已升级但记录里仍带旧 sign 的情况）。 */
export function extractLegacySigns(marks, signMinLength) {
  var min = signMinLength || 33;
  var out = [];
  (marks || []).forEach(function (mark) {
    var sign = mark && mark.sign;
    if (typeof sign === 'string' && sign.length >= 3 && sign.length < min && out.indexOf(sign) < 0) {
      out.push(sign);
    }
  });
  return out.slice(-MAX_LEGACY_SIGNS);
}

/**
 * 候选顺序：已知身份（记录 sign、当前 sign）优先，历史短 sign 兜底。
 * 已知身份的 removed=false 可确认「这一份计数已减」（后端 200 JSON 只在移除成功后返回）；
 * 猜测的历史 sign 返回 removed=false 时无法与 no-op 区分，必须继续试探。
 */
export function buildCancelCandidates(record, legacySigns, deviceSign) {
  var known = [];
  [record && record.sign, deviceSign].forEach(function (sign) {
    if (typeof sign === 'string' && sign && known.indexOf(sign) < 0) known.push(sign);
  });
  var candidates = known.slice();
  (legacySigns || []).forEach(function (sign) {
    if (typeof sign === 'string' && sign && candidates.indexOf(sign) < 0) candidates.push(sign);
  });
  return { known: known, candidates: candidates };
}

/** 是否可以把本次候选视为取消成功（从而停试探并设 gone 标记）。
 *  优先采纳后端可选的 removedSign：明确回报实际移除的 sign，避免「已知 sign 他端已取消、
 *  removed=false 仍被当成重复成功」的歧义（HALO-276）；旧版后端没有该字段时维持原判定。 */
export function acceptCancelResult(result, candidate, knownSigns) {
  if (!result || typeof result !== 'object') return false;
  if (typeof result.removedSign === 'string') return result.removedSign === candidate;
  if (result.removed === true) return true;
  return typeof result.removed === 'boolean' && (knownSigns || []).indexOf(candidate) >= 0;
}

/**
 * 分页失败是否要 announce「划线仅部分加载」：
 * 插件缺失 / 接口 404 且尚未收集到划线时静默回落；已有部分划线或别的错误才提示。
 */
export function shouldAnnouncePartialRemote(status, collectedCount) {
  if (status === 404 && !collectedCount) return false;
  return true;
}

/** 试完候选仍未确认时，用远端计数变化兜底判定是否真的取消成功。 */
export function cancelReflectedInRemote(beforeCount, remoteItems, name) {
  if (!name) return false;
  var matched = null;
  (remoteItems || []).forEach(function (item) {
    if (item && item.name === name) matched = item;
  });
  if (!matched) return true;
  return typeof beforeCount === 'number' && typeof matched.count === 'number' && matched.count < beforeCount;
}
