# 显示字体完整源归档与子集化说明（HALO-007 / HALO-281）

本文件说明主题字体的完整源字体存放位置、子集化分片方式与重跑前提。
`.backup/fonts/` 被 `.gitignore` 忽略，只在本机留档，不随仓分发；**换机器或新克隆时不得直接重跑 `node tools/subset-fonts.mjs`**，否则会在已删字形的子集字体上继续缩小，导致生僻字缺字风险。

## 随仓归档的完整源字体（不进安装包）

| 字体 | 完整源路径 | 大小 | SHA256 |
|---|---|---:|---|
| 快看世界体（标题/画布显示） | `_archive/fonts-src/KuaiKanShiJieTi-full.woff2` | 709744 B | `7cdc15ff00ed21c7daabb7de0fbdd1c51607bf81a86da73402f56dca87cffecb` |

`tools/pack-theme.mjs` 只暂存 `templates/**`、`i18n/**`、根 yaml 与 README/LICENSE，因此 `_archive/fonts-src/` **不会进入主题 zip**，既保证新克隆能取得完整源字体，又不增加安装包体积。

## 未随仓归档的字体

- `templates/assets/fonts/poxiao-pixel-12px-square.woff2`：当前仓内为 170532 B 子集版本，完整原始字体（约 1.26MB）未随仓归档。需要重新子集化时，请先从上游字体发布方或维护者独立备份取得完整源，放入 `.backup/fonts/templates__assets__fonts__poxiao-pixel-12px-square.woff2` 或通过 `--source-dir=DIR` / 环境变量 `FONT_SOURCE_DIR` 指定目录。

## 子集化 / 恢复命令

```bash
# 基于随仓归档完整源重新生成 3 个 unicode-range 分片
node tools/subset-fonts.mjs

# 只从完整源归档恢复（不做子集化）
node tools/subset-fonts.mjs --restore

# 指向外部完整源备份目录
node tools/subset-fonts.mjs --source-dir=/path/to/full-fonts
```

## fail-closed 防丢字形

`tools/subset-fonts.mjs` 内置 `SUBSET_HASHES`：若仓内字体已是子集版本，且找不到哈希不属于 `SUBSET_HASHES` 的完整源字体，脚本直接报错退出，**拒绝在子集字体上二次覆盖**。首次使用完整源覆盖前，自动把源字体留档到本机 `.backup/fonts/`。

## unicode-range 分片（HALO-007）

快看世界体按字符码位分成 3 片，浏览器仅下载页面实际命中字符所在分片；`font-display: swap` 保证分片外的生僻字自然回落到系统字体，不会白屏：

| 分片 | unicode-range | 大小 |
|---|---|---:|
| `KuaiKanShiJieTi.woff2` | `U+0000-007F, U+2000-206F, U+3000-303F, U+4E00-57FF, U+FF00-FFEF` | 72440 B |
| `KuaiKanShiJieTi-1.woff2` | `U+5800-71FF` | 159416 B |
| `KuaiKanShiJieTi-2.woff2` | `U+7200-9FFF` | 195960 B |

字符集 = ASCII 可打印字符 + 常用标点 + GB2312 一级汉字（3755 字）+ 主题 i18n / 模板 / 源码实际用字；显示字体使用 `--no-hinting --layout-features=`（仅大字号标题与画布使用，字形一个不减）。`@font-face` 声明同时维护在 `src/css/main.css` 与 `src/auth/auth.css`，`tools/verify-theme.mjs` 在默认 `npm run check` 中核对分片存在、上限与源码 gzip ≤120KB。
