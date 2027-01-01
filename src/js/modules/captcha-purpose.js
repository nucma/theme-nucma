/**
 * 认领/撤回图形码 purpose 回显判定（HALO-184 / HALO-278）。
 *
 * plugin-members 0.0.109 起支持 ?purpose=claim|withdraw，但响应回显 purpose
 * 直到 0.0.111 才加入。因此「回显缺失」只降级为告警，不让声明支持的
 * 0.0.109 / 0.0.110 被硬判旧版；只有回显了不同用途才是真正的用途错配。
 */
export function checkCaptchaPurpose(data, expected) {
  if (!data || typeof data !== 'object') return 'error';
  if (data.purpose === expected) return 'ok';
  if (data.purpose == null || data.purpose === '') return 'warn';
  return 'error';
}
