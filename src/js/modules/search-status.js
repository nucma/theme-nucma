/**
 * 搜索弹层「结果不完整」状态机与列表兼容解析（HALO-135 / 181 / 183 / 206）。
 * 纯逻辑模块，供 site-search.js 调用，并由 tools/verify-behavior.mjs 直接断言。
 */

export function createExtraState() {
  return { failed: false, truncated: false, timedOut: false };
}

/** 真实接口失败（含匿名 401/403）/ fetchAll 触顶 / 5s 兜底超时，任一成立即提示部分数据。 */
export function partialNotice(extra, key) {
  return extra && (extra.failed || extra.truncated || extra.timedOut) ? key : '';
}

export function clearTimedOut(extra) {
  if (extra) extra.timedOut = false;
}

/** fetchAll 返回数组，成员/友链接口可能返回裸数组或 {items}；统一按数组提取。 */
export function extractListItems(data) {
  return Array.isArray(data) ? data : ((data && data.items) || []);
}
