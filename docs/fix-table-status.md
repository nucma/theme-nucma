# 主题修复总表状态口径（0.2.61 / 0.2.62 / 0.2.63 澄清与第五轮处置）

> 本文件仅描述 **theme-nucma** 单仓状态，用于校正 `CHANGELOG.md` 0.2.61 / 0.2.62 / 0.2.63 标题中的「清零」表述。
> 修复总表与复检清单保存在工作区 `.local-halo/`，不随主题安装包分发。

## 口径更正

- `CHANGELOG.md` 的 0.2.61「修复总表清零收尾」**不代表 theme-nucma 单仓 232 条已全部 100% 闭合**；
  该表述指当批次整体收尾动作，主题仓当时仍有 3 条 ❌未修复、4 条 ⚠️部分修复、2 条 🔍需实测
  （后续第三轮复检新增 HALO-206～209）。
- 0.2.62 标题「主题侧清零」同样与当时 7 部分修复 + 2 需实测不符（HALO-275）；**CHANGELOG 标题口径由主代理更正**，
  本仓按分工只改代码与本文件。第四轮复检剩余 14 条已逐条处置闭合，状态与修复总表一致。

## 第四轮复检 14 条逐条处置

| 编号 | 处置 | 证据与改动 |
|---|---|---|
| HALO-007 | 已闭合 | `tools/subset-fonts.mjs` 增加 `.backup/fonts/` 无损留档与显示字体 `--no-hinting`；KuaiKanShiJieTi 709744 B → 417380 B（-41%，字形不减）；构建 `main.css` 508738 B，gzip 86086 B / brotli 68114 B，`verify-theme.mjs --built` 锁定 gzip ≤120KB、字体 ≤450KB |
| HALO-010 | 已闭合（静态/核心源码证据，实机未做） | Halo v2.27.0 `AuthorPostsRouteFactory.java:52-76` 提供 `/authors/{name}` → `DefaultTemplateEnum.AUTHOR("author")`，核心无 `/author`、`/search` 路由；补 `templates/author.html` 承接作者归档页，搜索仍由弹层提供，`verify-theme.mjs` 守卫禁止生成 `/author`、`/search` 链接 |
| HALO-011 | 已闭合（核心源码证据，实机未做） | Halo 官方 v2.27.0 / v2.27.1 `application/src/main/resources/templates/gateway_fragments/common.html:1` 均定义 `th:fragment="basicStaticResources"`；`templates/gateway_fragments/layout.html:64` 引用保持不变，`verify-theme.mjs` 锁定 |
| HALO-134 | 已闭合 | `src/js/submit.js` 把版本降级提示挂进 `loadChannels` 异步 `catch`（`onChannelsUnavailable` 回调），删同步死判断；`verify-theme.mjs` 改为行为断言；`theme.yaml` 无 `pluginDependencies` 属 ThemeSpec 平台限制，README 声明 + 点发码降级保留 |
| HALO-135 | 已闭合（静态证据，匿名实测未做） | `plugin-members/src/main/java/run/halo/members/endpoint/MemberPublicEndpoint.java:30-65` 明确 `/members`、`/membergroups` 为匿名公开 API；`src/js/modules/site-search.js:195-275` 任一分组/接口失败设 `extraFailed` → `partialData` 提示 + `console.warn`，二者必居其一 |
| HALO-136 | 已闭合（平台约束已标注） | 主题无 Java 启动钩子；靠迁移脚本 `--check`/`--apply` 检出老结构并提示，配合本文件升级说明；在线写回与退出码问题分别在 HALO-272 / 273 修复并由 `verify-theme.mjs` 锁定 |
| HALO-184 | 已闭合 | `src/js/members.js` 两处 `loadCaptcha` 校验签发响应 `data.purpose === 'claim' / 'withdraw'`，旧版忽略 purpose 返回 200 时立即判旧版并提示；对照 `plugin-members/.../MemberEndpoint.java:179-184` 的 `CaptchaResponse.purpose` 回显 |
| HALO-207 | 已闭合 | `tools/verify-theme.mjs` 用花括号配平扫描 `thymeleafLinks()` 替换 `/@\{([^{}]*)\}/`，嵌套 `${...}` 旧写法 `@{/assets/a.css(v=${theme.spec.version})}` 不再漏检；`npm run check` 注入该写法实测失败 |
| HALO-208 | 已闭合（历史数据约束已标注） | `src/js/modules/highlight.js:79-118,586-614` 留档旧短 sign 并依次试取消，`verify-theme.mjs` 锁定；0.2.61 已升级用户的旧 sign 当时未留档，属不可恢复的历史数据，主题侧无法补救，如实标注 |
| HALO-272 | 已闭合 | `tools/migrate-theme-settings.mjs` 在线 PUT 改 `{ ...current, data: nextData }`，保留 `apiVersion/kind/metadata.name/resourceVersion`；本地 mock HTTP 实测 PUT 请求体 metadata 完整 |
| HALO-273 | 已闭合 | `tools/migrate-theme-settings.mjs` 按 `detectedLegacy` 决定 `--check` 退出码：干净配置 0、检出老结构 2；离线 fixture 实测两分支 |
| HALO-274 | 已闭合 | `src/js/modules/highlight.js` `fetchRemoteMarks` 逐页 `catch` 保留已收集部分并提示、50 页触顶设 `truncated` 并提示（`hl.partialRemote` 双语 i18n） |
| HALO-275 | 已闭合（分工标注） | 本文件已与总表口径一致；`CHANGELOG.md` 0.2.62 标题由主代理更正，本轮按分工不改 CHANGELOG |
| HALO-276 | 已闭合 | `src/js/modules/highlight.js` `tryCancel` 以后端 200 JSON（`typeof result.removed === 'boolean'`）为取消成功信号；后端 `HighlightsEndpoint.java:224-253` 仅在 sign 确实移除或记录不存在时返回 200，多人划线 `removed=false` 已减计数即停试探并设 gone 标记 |

## 第五轮复检 17 条逐条处置

| 编号 | 处置 | 证据与改动 |
|---|---|---|
| HALO-007 | 已闭合 | 快看世界体按 `unicode-range` 分 3 片（72440 / 159416 / 195960 B，原单片 417380 B），首屏按命中字符下载；`src/css/main.css`、`src/auth/auth.css` 同步声明；gzip ≤120KB 守卫纳入默认 `npm run check`（不再仅 `--built`） |
| HALO-010 | 已闭合（核心源码证据，实机未做） | 核验本地 `halo-2.27.1.jar` 的 `AuthorPostsRouteFactory.class`（`/authors/{name}`、`author` 变量）与 `halo-api-2.27.1.jar` 的 `UrlContextListResult` / `ListResult`（`prevUrl/nextUrl/hasPrevious()/hasNext()/totalPages/page/items`），`templates/author.html` 字段与核心一致；verify 锁定 |
| HALO-011 | 已闭合（核心源码证据，实机未做） | 核验 `halo-2.27.1.jar` 的 `BOOT-INF/classes/templates/gateway_fragments/common.html:1` 定义 `th:fragment="basicStaticResources"`，主题引用保持不变 |
| HALO-134 | 已闭合（平台限制已标注） | ThemeSpec 无 `pluginDependencies`；`src/js/submit.js` 在 `loadChannels` 异步 catch 派发 `submit.web.codeUnavailable` 提示，行为断言锁定 |
| HALO-135 | 已闭合（行为断言，匿名实机未做） | `src/js/modules/search-status.js` 抽出 `createExtraState/partialNotice/extractListItems`；成员/友链 401/403、404 均设 `extra.failed` → `partialData`，`tools/verify-behavior.mjs` 断言 |
| HALO-136 | 已闭合（平台能力已标注） | `settings.yaml` 首组增加 `tools/migrate-theme-settings.mjs --check/--apply` 迁移提示；主题无 Java 启动钩子，配合脚本检测与迁移指引 |
| HALO-181 | 沿用 100% | `src/js/modules/site-search.js` 使用 `extractListItems(memberData)` 兼容裸数组与 `{items}`；行为断言覆盖两种响应 |
| HALO-183 | 沿用 100% | 超时/触顶/真实失败三态分离，`clearTimedOut` 只清超时态；行为断言覆盖 |
| HALO-184 | 已闭合 | `src/js/modules/captcha-purpose.js` 区分缺回显（0.0.109/0.0.110 → 降级告警）与用途错配（硬失败），警告版本改为 `>= 0.0.111`；行为断言覆盖 |
| HALO-208 | 已闭合（历史数据约束已标注） | `src/js/modules/highlight-cancel.js` 从本机划线记录回收旧短 sign（留档上限 5 → 10）；仅当浏览器 localStorage 已清空且无留档时历史 sign 不可恢复 |
| HALO-275 | 主题侧无法闭合（需主代理配合） | `CHANGELOG.md` 0.2.63 标题「主题侧清零」本轮约束禁改；本文件与总表口径一致，并已核验 0.2.62/0.2.63 标题复发记录 |
| HALO-276 | 已闭合 | `buildCancelCandidates` 已知身份（记录 sign、当前 sign）优先，`acceptCancelResult` 只在已知身份返回 `removed=false` 或任意候选 `removed=true` 时停试并设 gone |
| HALO-277 | 已闭合 | 猜测的历史 sign 返回 `removed=false` 不再误停，继续试正确候选；全试完未确认时用 `cancelReflectedInRemote` 按远端计数兜底，避免误标 gone；行为断言覆盖 `[错误sign, 正确sign]` 且多人划过场景 |
| HALO-278 | 已闭合（同 HALO-184） | 不改 README 前提下降级 purpose 缺回显为告警，0.0.109/0.0.110 不再被误判，警告指向 `>= 0.0.111` |
| HALO-279 | 主题侧无法闭合（需主代理配合） | 同 HALO-275：`CHANGELOG.md` 0.2.63 标题受本轮禁改约束，需主代理更正为「第四轮复检处置」类表述 |
| HALO-280 | 已闭合 | `shouldAnnouncePartialRemote(status, collectedCount)`：404 且 `collected === 0` 静默回落；已有划线后续分页失败或非 404 错误仍 announce `hl.partialRemote`；行为断言覆盖 |
| HALO-281 | 已闭合 | 完整显示源字体随仓归档至 `_archive/fonts-src/KuaiKanShiJieTi-full.woff2`（不进安装包）；`docs/font-source-archive.md` 注明 `.backup/fonts/` 不随仓与外部源获取方式；`tools/subset-fonts.mjs` 以 `SUBSET_HASHES` fail-closed 拒绝二次子集化，并提供 `--restore` / `--source-dir` |

## 平台硬约束与如实标注

以下项无法在不碰 Halo 实例 / 不改其它仓的前提下完成实机或后端侧验证，已给出可复现的静态与核心源码证据：

- **HALO-010 / 011（需实例实测）**：核心源码已核实路由与片段定义，主题补齐 `author.html`；登录/注册页实机点击、作者链接实机点击未执行。
- **HALO-135（需匿名实测）**：成员公开端点源码确认匿名可见、前端失败提示已接；未登录实测未执行。
- **HALO-136（平台能力）**：Halo 主题无 Java 启动钩子、不支持 `theme.yaml` 插件依赖字段（ThemeSpec 限制），采用脚本检测 + 文档提示等价缓解。
- **HALO-208（历史数据）**：0.2.61 升级前丢失的旧 sign 无法从客户端恢复，已固化后续防回归。
- **HALO-275（分工）**：CHANGELOG 标题由主代理处理。

## 复核方式

- `npm run i18n`：按脚本 `t('...')` 引用重新生成 `templates/modules/i18n-dict.html`。
- `npm run check` / `npm run build` / `npm run package`：校验字体与 gzip 体积、`author.html`、核心片段引用、迁移脚本写回与退出码、投稿/成员降级、搜索状态机、划线容错与取消判定，并生成完整 zip。
- `node tools/migrate-theme-settings.mjs --config-file <ConfigMap.json> --check`：干净配置退出 0，含老结构退出 2。
- `node tools/subset-fonts.mjs`：复现字体子集化与首次覆盖前留档。
