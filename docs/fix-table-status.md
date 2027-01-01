# 主题修复总表状态口径（0.2.61 / 0.2.62 澄清与第四轮清零）

> 本文件仅描述 **theme-nucma** 单仓状态，用于校正 `CHANGELOG.md` 0.2.61 与 0.2.62 标题中的「清零」表述。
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
