import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as yaml from 'js-yaml';
import { collectKeys, render, DICT_PATH } from './gen-i18n-dict.mjs';
import { LEGACY_GROUP, LEGACY_FIELD_MAP } from './legacy-settings-map.mjs';

const root = process.cwd();
const failures = [];
const built = process.argv.includes('--built');

function read(path) {
  // 换行符归一：Windows 下 core.autocrlf=true 会把工作区检出为 CRLF，
  // 而契约里有多行精确匹配，不归一就会把「内容正确」误判成失败。
  return readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
}

function fail(message) {
  failures.push(message);
}

/** 按花括号配平提取 Thymeleaf @{...} 链接；内层 ${...} 不会再让正则漏匹配（HALO-207）。 */
function thymeleafLinks(source) {
  const out = [];
  let i = 0;
  while ((i = source.indexOf('@{', i)) >= 0) {
    let depth = 1;
    let j = i + 2;
    while (j < source.length && depth > 0) {
      if (source[j] === '{') depth += 1;
      else if (source[j] === '}') depth -= 1;
      j += 1;
    }
    if (depth === 0) out.push({ raw: source.slice(i, j), expr: source.slice(i + 2, j - 1) });
    i = j;
  }
  return out;
}

function walk(directory, extension) {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walk(path, extension);
    return entry.name.endsWith(extension) ? [path] : [];
  });
}

const packageJson = JSON.parse(read('package.json'));
const theme = yaml.load(read('theme.yaml'));
const settings = yaml.load(read('settings.yaml'));
const gitignore = read('.gitignore');
const packageLock = read('package-lock.json');
const ciWorkflow = read('.github/workflows/ci.yaml');
const postcssConfig = read('postcss.config.js');
const viteConfig = read('vite.config.ts');

const packageCliVersion = packageJson.devDependencies?.['@halo-dev/theme-package-cli'];
if (!/^\d+\.\d+\.\d+$/.test(packageCliVersion || '')) {
  fail('主题打包工具必须使用固定版本');
}
// 打包必须走 tools/pack-theme.mjs：它负责资源指纹注入（见脚本头部说明），
// 直接调 theme-package 会跳过指纹，同版本重装时浏览器继续吃旧缓存。
const packageScript = packageJson.scripts?.package || '';
if (!packageScript.includes('node tools/pack-theme.mjs') || packageScript.includes('npx ')) {
  fail('主题打包必须走 node tools/pack-theme.mjs，且不得用 npx 拉取未锁定的打包工具');
}
if (!existsSync(join(root, 'tools/pack-theme.mjs'))) {
  fail('缺少打包脚本：tools/pack-theme.mjs');
} else {
  const packTool = read('tools/pack-theme.mjs');
  for (const marker of ['@halo-dev/theme-package-cli', '/assets/']) {
    if (!packTool.includes(marker)) fail(`打包脚本缺少 ${marker}`);
  }
}
if (packageLock.includes('registry.npmmirror.com')) {
  fail('package-lock.json 不得固化第三方镜像下载地址');
}
for (const [name, version] of [
  ['tailwindcss', '4.3.3'],
  ['@tailwindcss/postcss', '4.3.3'],
  ['daisyui', '5.7.16'],
]) {
  if (packageJson.devDependencies?.[name] !== version) {
    fail(`${name} 必须锁定为 ${version}`);
  }
}
if (!postcssConfig.includes("'@tailwindcss/postcss'")) {
  fail('PostCSS 未使用 Tailwind CSS 4 官方适配器');
}
if (!viteConfig.includes("base: './'")) {
  fail('Vite 必须使用相对资源基址，避免主题字体被构建为站点根路径');
}
if (existsSync(join(root, 'tailwind.config.js'))) {
  fail('Tailwind CSS 4 不应保留旧版 tailwind.config.js');
}
for (const obsoletePackageManagerFile of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock']) {
  if (existsSync(join(root, obsoletePackageManagerFile))) {
    fail(`项目统一使用 npm，不应保留第二套包管理器文件：${obsoletePackageManagerFile}`);
  }
}
for (const marker of ['actions/setup-node@v6', 'npm ci', 'npm run package']) {
  if (!ciWorkflow.includes(marker)) fail(`主题 CI 缺少 ${marker}`);
}

const groups = settings.spec?.forms || [];
const groupNames = groups.map((form) => form.group);
if (new Set(groupNames).size !== groupNames.length) {
  fail('settings.yaml 存在重复设置分组');
}
// 组的顺序即后台看到的分区顺序（2026-11-05 分组瘦身，12 组 → 8 组）：
//   全站外观与分享（含 SEO、末尾是高级自定义代码）→ 页头与导航 → 首页（首屏 / 区块）
//   → 专题页 → 文章页与侧边栏 → 页脚 → 独立页面（关于 / 成员 / 投稿 / 友链）→ 系统页面（404、登录注册）。
// 顺序照着一个访客从上往下看站点的次序排：先定长相，再看页头，进首页，再进各类页面，最后才碰代码。
// 合并规则：SEO 并进 appearance、首页区块并回 home_hero、关于页与投稿页并进 pages。
// 改动顺序要同步改这里，避免两份真相。
const expectedGroups = ['appearance', 'navigation', 'home_hero', 'categories_page', 'sidebar', 'footer', 'pages', 'system_pages'];
if (JSON.stringify(groupNames) !== JSON.stringify(expectedGroups)) {
  fail(`设置分组顺序异常：${groupNames.join(', ')}`);
}

// 后台两列的包裹层把字段套进了 $el 的 children 里，所以「按名字取字段」一律走递归。
// 直接 formSchema.find 会漏掉被包起来的字段（2026-11-13 两列改造时踩过）。
function fieldOf(form, name) {
  let hit = null;
  walkSchema(form?.formSchema, (node) => { if (!hit && node.name === name) hit = node; });
  return hit;
}
function fieldMap(form) {
  const map = new Map();
  walkSchema(form?.formSchema, (node) => { if (node.name) map.set(node.name, node); });
  return map;
}
function hasField(form, name) {
  return !!fieldOf(form, name);
}

const appearanceForm = groups.find((form) => form.group === 'appearance');
const navigationForm = groups.find((form) => form.group === 'navigation');
if (hasField(appearanceForm, 'visual_style')) {
  fail('全站视觉风格开关已下线，外观组不应再包含 visual_style 字段');
}

function walkSchema(nodes, visitor) {
  for (const node of nodes || []) {
    visitor(node);
    walkSchema(node.children, visitor);
  }
}

// 后台设置样式（2026-12-31 起恢复 Halo 默认）：settings.yaml 不再注入 console.css 与 nc-console 脚本；
// 下方对 src/console/console.css 的规则检查保留，防止遗留样式日后被重新引入。
//   - 竖排是 Halo 的默认：formSchema 顶层节点是 <form> 的直接子元素，一列到底；
//   - 想要分栏只能自己搭 $el（FormKit schema 的公开能力，不碰 Halo 后台的组件与样式表，
//     Halo 升级最坏是外观退回原生，不会报错、不会丢配置）；
//   - 样式只写一份，八个分组各自用一句 @import 引进来：写八份会走样，
//     改配色时还要改八处（2026-11-13 之前就是那样，settings.yaml 154KB）；
//   - 栅格必须是 repeat(auto-fit, minmax(320px, 1fr))：容器窄了自动退回单列，
//     写死 1fr 1fr 在小窗口上会挤成两条细缝。列数上限靠 minmax 的下限控制
//     （minmax(320px, 1fr) 在 920px 容器里最多 2 列）；
//   - 每个 .nc-grid 只能装 .nc-cell，一个单元格只装一个字段：
//     Halo 给相邻的 .formkit-outer 加 padding-top，直接当兄弟会被顶下去（实测 16px），
//     套一层单元格就没有兄弟关系了；
//   - 样式一律挂在 .nc 前缀下，不许漏到 Halo 自己的界面上。
//     例外是「设置页外壳」那一节（标签条 / 纸卡片 / 保存栏 / 侧栏 / 顶栏）：
//     那些元素用的是 Halo 自己的类名，改不了也躲不开，所以统一加 html.nc-console
//     闸门 —— 这个类由 console.js 在页面加载时挂到 <html> 上，脚本没跑到就一条都不生效，
//     将来 Halo 改类名也只是匹配不到、退回原样（本节只改颜色/圆角/内边距，不改布局）。
const CONSOLE_CSS_IMPORT = "assets/console/console.css";
// Halo 自己的界面元素：命中这些词的规则必须带 nc-console 闸门
const HALO_CHROME = /tabbar|card-wrapper|card-header|card-body|sticky-element|sidebar|page-header|rounded-b-base|\.btn\b/;
{
  // 后台设置只做配色，不改 Halo 框架布局：表单字段必须直接挂在 formSchema 下，
  // 不许再套 nc / nc-card / nc-grid / nc-cell / nc-head 这些自定义卡片与栅格。
  const LAYOUT_CLASSES = ['nc', 'nc-card', 'nc-grid', 'nc-cell', 'nc-head', 'nc-h', 'nc-sub'];
  for (const form of groups) {
    let styleCount = 0;
    let inlineBootCount = 0;
    walkSchema(form.formSchema, (node) => {
      const cls = String(node.attrs?.class || '');
      if (node.$el && LAYOUT_CLASSES.includes(cls)) {
        fail(`${form.group} 仍在使用自定义布局包裹 .${cls}（后台设置须恢复 Halo 默认布局）`);
      }
      if (node.$el === 'style' && String(node.children || '').includes(CONSOLE_CSS_IMPORT)) styleCount++;
      if (node.$el === 'script' && String(node.children || '').includes('__NC_CONSOLE_BOOT__')) inlineBootCount++;
    });
    // 后台设置恢复 Halo 默认样式：不得注入主题自定义 console.css / nc-console 脚本
    if (styleCount !== 0) {
      fail(`${form.group} 不得注入 console.css（后台设置须恢复 Halo 默认样式），实际 ${styleCount} 段`);
    }
    if (inlineBootCount !== 0) {
      fail(`${form.group} 不得注入 nc-console 即时挂载脚本，实际 ${inlineBootCount} 段`);
    }
  }

  const consoleCssRaw = read('src/console/console.css');
  const cssVersions = [...read('settings.yaml').matchAll(/console\.css\?v=([^'")]+)/g)].map((m) => m[1]);
  if (cssVersions.length !== 0) {
    fail(`settings.yaml 不得引用 console.css?v=（后台设置须恢复 Halo 默认样式），实际 ${cssVersions.length} 处`);
  }
  // 注释先剥掉，否则注释里的字样会让检查误判
  const consoleCss = consoleCssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
  // 布局属性只许出现在主题自建的夜间按钮上；Halo 自己的元素只改颜色/圆角/边框。
  const LAYOUT_PROPS = /\b(display|position|float|flex|flex-direction|flex-wrap|align-items|justify-content|grid|grid-template|grid-template-columns|grid-gap|gap|width|height|min-width|max-width|min-height|max-height|margin|padding|inset|top|right|bottom|left|overflow|z-index|transform)\s*:/;
  let currentSel = '';
  for (const [, , sel] of consoleCss.matchAll(/(^|\n)([^@{}\n][^{}\n]*)\{/g)) {
    const s = sel.trim();
    currentSel = s;
    // @font-face / @media 这类 at-rule 不算选择器；其余必须带 nc-console 闸门
    if (s && !s.startsWith('@') && !s.includes('nc-console')) {
      fail(`console.css 里有未挂 nc-console 闸门的选择器，会漏到 Halo 其它页面：${s.slice(0, 60)}`);
    }
    if (s && !s.startsWith('@') && HALO_CHROME.test(s) && !s.includes('nc-console')) {
      fail(`console.css 里改 Halo 外壳的规则必须加 html.nc-console 闸门：${s.slice(0, 70)}`);
    }
  }
  // 逐规则块检查布局属性。例外仅两类：
  //   1) 夜间按钮是主题自己 createElement 的，允许定位；
  //   2) details/summary 折叠分组是 formkit schema 自建元素，折叠标题条需要少量布局属性
  //      （箭头定位 / 内边距），仍须带 nc-console 闸门、不碰 Halo 原生元素。
  const isFoldRule = (s) => /details|summary/.test(s) && s.includes('nc-console');
  // 填写框只限最大宽度，不再左右充满上级容器；这是用户明确要求的唯一宽度例外。
  const isFieldWidthRule = (s) => /\.formkit-inner/.test(s) && s.includes('nc-console');
  for (const m of consoleCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith('@') || sel.includes('nc-console-toggle') || sel.includes('@media')) continue;
    if (isFoldRule(sel)) continue;
    if (isFieldWidthRule(sel)) {
      const bad = m[2].match(/\b(display|position|float|flex|grid|height|margin|padding|inset|top|right|bottom|left|overflow|z-index|transform)\s*:/);
      if (bad) fail(`console.css 的 ${sel.slice(0, 60)} 除宽度外还改了布局属性：${bad[0]}`);
      continue;
    }
    if (LAYOUT_PROPS.test(m[2])) {
      fail(`console.css 的 ${sel.slice(0, 60)} 含布局属性（后台设置只改颜色/圆角/边框）`);
    }
  }
  // 主题自建元素（折叠条 / 夜间按钮）的间距与固定尺寸走 8px 网格：
  // 4 / 8 / 12 / 16 / 24 / 32 / 48 …（8 的整数倍不封顶），不许 13px/15px/26px。
  // 只查间距与尺寸属性；阴影、圆角、边框、字号的 px 不属于网格，不在这里拦。
  const GRID_PROPS = /^(?:margin|padding)(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$|^(?:row-|column-)?gap$|^inset(?:-(?:block|inline|block-start|block-end|inline-start|inline-end))?$|^(?:top|right|bottom|left)$|^(?:min-|max-)?(?:width|height)$/;
  for (const m of consoleCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith('@')) continue;
    for (const decl of m[2].split(';')) {
      const dm = decl.match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
      if (!dm || !GRID_PROPS.test(dm[1])) continue;
      for (const px of dm[2].matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
        const n = Math.abs(Number(px[1]));
        if (n === 0 || n === 4 || n === 12 || n % 8 === 0) continue;
        fail(`console.css 的 ${sel.slice(0, 50)} 把 ${dm[1]} 设为 ${px[0]}，不合 8px 网格（只允许 4/8/12/16/24/32/48…）`);
      }
    }
  }
  // 折叠动效回归：三角旋转与容器半径都要过渡，不能展开时半径突变
  const ruleFor = (sel) => [...consoleCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .find((m) => m[1].trim() === sel)?.[2] || '';
  const foldRule = ruleFor('html.nc-console details');
  const foldOpenRule = ruleFor('html.nc-console details[open]');
  const arrowRule = ruleFor('html.nc-console details > summary::before');
  const arrowOpenRule = ruleFor('html.nc-console details[open] > summary::before');
  if (!/transition:[^;]*border-radius/.test(foldRule) || !/border-radius:\s*16px/.test(foldOpenRule)) {
    fail('折叠容器的圆角必须在展开时过渡（12px -> 16px）');
  }
  if (!/transition:\s*transform/.test(arrowRule) || !/rotate\(45deg\)/.test(arrowOpenRule)) {
    fail('折叠三角必须使用 transform 过渡，展开旋到 45deg');
  }
  // 卡片底色、主色必须是变量，改配色才能只改一处
  for (const v of ['--nr', '--nf', '--nl', '--nc']) {
    const hits = consoleCssRaw.match(new RegExp(`${v}\\s*:`, 'g')) || [];
    if (hits.length < 2) {
      fail(`console.css 的 ${v} 要在亮色与暗色两套里各定义一次`);
    }
  }
  // 打开设置页样式必须立即生效：禁止 800ms 轮询，改用同批节点快照 + MutationObserver。
  const consoleJs = read('src/console/console.js');
  if (/setInterval\s*\(/.test(consoleJs)) fail('console.js 不应再用 setInterval 轮询挂载状态');
  if (!/MutationObserver\s*\(/.test(consoleJs) || !/syncConsoleState\s*\(\s*\)/.test(consoleJs)) {
    fail('console.js 应在同步挂载后由 MutationObserver 跟进样式节点增删');
  }
}
for (const form of groups) {
  // 字段名要取到两列包裹层里面（那才是顶层字段），但**不进数组**：
  // 数组的 children 是每一行的子字段，多行同名是正常的。
  const fieldNames = [];
  const collectTopFields = (nodes) => {
    for (const node of nodes || []) {
      if (node.$formkit === 'array') continue;
      if (node.name) fieldNames.push(node.name);
      collectTopFields(node.children);
    }
  };
  collectTopFields(form.formSchema);
  walkSchema(form.formSchema, (node) => {
    if (node.$formkit === 'array' && (!node.itemLabels || node.itemLabels.length === 0)) {      fail(`${form.group}.${node.name} 数组缺少折叠列表显示字段`);
    }
    if (node.if && !node.key) {
      fail(`${form.group}.${node.name || node.$el || 'schema'} 条件节点缺少唯一 key`);
    }
  });
  const duplicates = fieldNames.filter((name, index) => fieldNames.indexOf(name) !== index);
  if (duplicates.length) fail(`${form.group} 设置存在重复字段：${[...new Set(duplicates)].join(', ')}`);
}

// 首页区块曾在 2026-11-04 独立成 home_sections 组，2026-11-05 分组瘦身时又并回 home_hero，
// 所以它的地址是 theme.config.home_hero.section_blocks。
// 注意：sidebar 组也有一个同名 section_blocks（文章页侧边栏），所以必须按组取，不能全局 find。
const homeSectionsForm = groups.find((form) => form.group === 'home_hero');
const homeSections = fieldOf(homeSectionsForm, 'section_blocks');
if (!homeSections) fail('首页组缺少 section_blocks（首页区块）');
const homeSectionDefaults = new Map((homeSections?.value || []).map((item) => [item.type, item]));
const homeSectionChildren = new Map((homeSections?.children || []).map((item) => [item.name, item]));
for (const type of ['news', 'members', 'links']) {
  if (!homeSectionDefaults.has(type)) fail(`首页区块默认值缺少 ${type}`);
}
for (const [name, expr] of [
  ['news_limit', "$value.type === 'news' && $value.display_style !== 'columns'"],
  ['category_blocks', "$value.display_style === 'columns'"],
  ['member_limit', "$value.type === 'members'"], ['member_pinned', "$value.type === 'members'"],
  ['link_limit', "$value.type === 'links'"], ['link_pinned', "$value.type === 'links'"],
]) {
  const child = homeSectionChildren.get(name);
  if (!child) fail(`首页区块子表单缺少 ${name}`);
  if ((child?.if || '').replace(/\s+/g, ' ') !== expr) fail(`首页区块子表单 ${name} 条件异常：${child?.if}`);
  if (!child?.key) fail(`首页区块子表单 ${name} 缺少唯一 key`);
}
// 文章显示样式的三个选项是「卡片网格 / 紧凑列表 / 分类分栏」，
// 卡片细分项（卡片样式、标题行数、行数）只在 grid 下出现，分类栏只在 columns 下出现。
const displayStyle = homeSectionChildren.get('display_style');
const displayStyleValues = displayStyle?.options?.map((option) => option.value) || [];
if (JSON.stringify(displayStyleValues) !== JSON.stringify(['grid', 'list', 'columns'])) {
  fail(`文章显示样式选项异常：${displayStyleValues.join(', ')}`);
}
for (const [name, expr] of [
  ['card_style', "$value.display_style === 'grid'"],
  ['title_lines', "$value.display_style === 'grid'"],
  ['news_rows', "$value.type === 'news' && $value.display_style === 'grid'"],
]) {
  const child = homeSectionChildren.get(name);
  if ((child?.if || '').replace(/\s+/g, ' ') !== expr) fail(`文章显示样式细分项 ${name} 条件异常：${child?.if}`);
  if (!child?.key) fail(`文章显示样式细分项 ${name} 缺少唯一 key`);
}
if (homeSectionChildren.get('category_blocks')?.$formkit !== 'array') {
  fail('首页文章分类栏必须使用内层 array');
}
for (const name of ['member_pinned', 'link_pinned']) {
  const field = homeSectionChildren.get(name);
  if (field?.multiple !== true || field?.sortable !== true) {
    fail(`首页内容排序 ${name} 必须支持多选和拖动`);
  }
}

// 首屏：每种版式只露出自己会读的字段，别把 11 套版式的设置全平铺在一屏里。
// 这张表是「版式 → 字段」的唯一真相，改模板里某个字段的显示条件时同步改这里。
const homeForm = groups.find((form) => form.group === 'home_hero');
const heroFields = fieldMap(homeForm);
const heroPickers = new Map((heroFields.get('blocks')?.children || []).map((node) => [node.name, node]));
for (const [name, label] of [['post', '关联文章（可选）'], ['category', '关联分类 / 专栏（可选）']]) {
  const picker = heroPickers.get(name);
  if (!picker) fail(`首屏三块内容缺少选取器 ${name}`);
  if (picker?.label !== label) fail(`首屏三块内容 ${name} 的标签异常：${picker?.label}`);
  if (!picker?.action) fail(`首屏三块内容 ${name} 缺少远程数据源 action`);
  if (picker?.requestOption?.valueField !== 'status.permalink') {
    fail(`首屏三块内容 ${name} 应直接存永久链接（valueField: status.permalink）`);
  }
}
const HERO_SCOPED = ['eyebrow', 'stats', 'blocks', 'cover_image', 'member_limit', 'member_pinned', 'member_names', 'footnote', 'bg_carousel', 'carousel_interval', 'bg_overlay', 'full_width', 'min_height'];
for (const name of HERO_SCOPED) {
  const field = heroFields.get(name);
  if (!field) fail(`首屏设置缺少字段：${name}`);
  if (!field?.if) fail(`首屏设置 ${name} 必须按版式条件显示（if）`);
  if (!field?.key) fail(`首屏设置 ${name} 的条件缺少唯一 key`);
}
for (const name of ['title_line1', 'title_accent', 'lead', 'primary_text', 'primary_url', 'secondary_text', 'secondary_url']) {
  if (!heroFields.has(name)) fail(`首屏设置缺少通用字段：${name}`);
}
// 三块内容的跳转规则在 1 / 8 / 11 号版式里各写一条（Thymeleaf 没有 map），
// 5 处都必须以 nhHref 变量出现，漏一处就会出现「有的版式点不动」
const heroTpl = read('templates/modules/home-hero.html');
const nhHrefCount = (heroTpl.match(/nhHref=/g) || []).length;
if (nhHrefCount !== 5) {
  fail(`首屏三块内容的跳转规则应共用 5 处 nhHref（1/8 号各 1 处、11 号 3 处），实际 ${nhHrefCount} 处`);
}

// 关于页的字段（about_blocks / stat_items / timeline_items / ...）2026-11-05 起住在 pages 组
const aboutForm = groups.find((form) => form.group === 'pages');
const aboutBlocks = fieldOf(aboutForm, 'about_blocks');
const aboutBlockTypes = new Set(aboutBlocks?.children
  ?.find((node) => node.name === 'type')?.options?.map((option) => option.value) || []);
for (const type of ['content', 'stats', 'latest', 'categories', 'timeline', 'services', 'projects', 'members', 'links', 'faq']) {
  if (!aboutBlockTypes.has(type)) fail(`关于页区块类型缺少 ${type}`);
}
const aboutDefaultTypes = (aboutBlocks?.value || []).map((item) => item.type);
if (new Set(aboutDefaultTypes).size !== aboutDefaultTypes.length) {
  fail('关于页默认区块排序不得包含重复类型');
}
for (const type of aboutDefaultTypes) {
  if (!aboutBlockTypes.has(type)) fail(`关于页默认区块类型未出现在选项中：${type}`);
}
for (const name of ['timeline_items', 'service_items']) {
  const field = fieldOf(aboutForm, name);
  if (field?.$formkit !== 'array') fail(`关于页 ${name} 必须使用 array`);
}

if (/^templates\/$/m.test(gitignore)) {
  fail('.gitignore 不得排除整个 templates 目录，否则主题源码无法完整提交');
}

if (packageJson.version !== theme.spec.version) {
  fail(`版本不一致：package.json=${packageJson.version}，theme.yaml=${theme.spec.version}`);
}
if (theme.spec.requires !== '^2.27.0') {
  fail(`Halo 兼容范围未经预期维护：${theme.spec.requires}`);
}
if (theme.metadata.name !== packageJson.name) {
  fail('theme.yaml metadata.name 必须与 package.json name 一致');
}
if (theme.spec.settingName !== settings.metadata.name) {
  fail('theme.yaml settingName 必须与 settings.yaml metadata.name 一致');
}

const templates = walk('templates', '.html');
const layoutUsers = templates.filter((path) =>
  path !== join('templates', 'layout.html') &&
  !path.startsWith(join('templates', 'modules')) &&
  read(path).includes('~{modules/layout :: html('),
);
for (const path of layoutUsers) {
  const source = read(path);
  for (const parameter of ['description=', 'canonical=', 'image=', 'pageType=', 'robots=']) {
    if (!source.includes(parameter)) fail(`${relative(root, path)} 缺少 SEO 参数 ${parameter}`);
  }
}

const requiredH1 = [
  'templates/index.html', 'templates/post.html', 'templates/page.html',
  'templates/archives.html', 'templates/categories.html', 'templates/tags.html',
  'templates/links.html', 'templates/members.html',
];
for (const path of requiredH1) {
  if (!/<h1\b/i.test(read(path))) fail(`${path} 缺少 H1`);
}

for (const path of templates) {
  const imageTags = read(path).match(/<img\b[\s\S]*?>/gi) || [];
  imageTags.forEach((tag, index) => {
    if (!/\b(?:alt|th:alt)=/i.test(tag)) fail(`${path} 第 ${index + 1} 个 img 缺少 alt`);
    if (!/\bwidth=/i.test(tag) || !/\bheight=/i.test(tag)) fail(`${path} 第 ${index + 1} 个 img 缺少稳定尺寸`);
  });
}

const allTemplates = templates.map(read).join('\n');

// 设置项必须真的被消费：后台能填、模板与脚本都不读的字段就是「死设置」，
// 用户改完不会有任何效果（date_format 就是这么被发现的：声明了四年没人用）。
// 判定语料 = 全部模板 + src 下的脚本与样式（构建前的源码）。
// 匹配形态要求是**属性访问**（`.name` / `?.name`），避免子串误判
// （例如把 date_format 改成 date_formatX 仍然「包含」date_format）。
const sourceCorpus = walk('src', '.js').concat(walk('src', '.ts')).concat(walk('src', '.css'));
const consumptionCorpus = allTemplates + sourceCorpus.map(read).join('\n');
const unconsumedSettings = [];
for (const form of groups) {
  walkSchema(form.formSchema, (node) => {
    const name = node.name;
    if (!name || typeof name !== 'string') return;
    const pattern = new RegExp('[.?]\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    if (!pattern.test(consumptionCorpus)) {
      unconsumedSettings.push(`${form.group}.${name}`);
    }
  });
}
for (const item of unconsumedSettings) {
  fail(`设置项声明后没有任何模板或脚本消费（死设置）：${item}`);
}

// 资源版本参数只保留一种机制：源码模板不手写 v=（避免与 Halo 自动追加的版本叠加），
// 由 tools/pack-theme.mjs 打包时统一给 @{/assets/...} 注入内容指纹。
// HALO-207：旧写法有两类 —— 查询串 ?v= 与 Thymeleaf 参数 (v=${...}) / (v='...')；
// 且只约束资源链接（/assets/），合法非资源业务链接带 ?v= 不应误报。
const vParamInAssetLink = /(?:(?:[?&]v=)|(?:\(\s*v\s*=)|(?:,\s*v\s*=))[^"'&\s)]*/;
for (const path of templates) {
  const source = read(path);
  for (const link of thymeleafLinks(source)) {
    if (!link.expr.includes('/assets/')) continue;
    const match = link.expr.match(vParamInAssetLink);
    if (match) {
      fail(path + ' 源码模板不得手写 v= 资源版本参数，交由打包脚本注入指纹：' + link.raw);
    }
  }
}
if (/href=["']javascript:/i.test(allTemplates)) {
  fail('模板不得使用 javascript: 链接');
}
if (/\b(?:onmouseover|onmouseout|th:onclick|onclick)=/i.test(allTemplates)) {
  fail('模板不得使用内联鼠标或导航事件');
}
for (const retiredCdn of [
  'cdnjs.cloudflare.com',
  'cdn.bootcdn.net',
  'cdn.jsdelivr.net',
  'unpkg.com',
]) {
  if (allTemplates.includes(retiredCdn)) fail(`模板仍引用高延迟 CDN：${retiredCdn}`);
}

for (const staleKey of [
  'enable_search', 'enable_theme_toggle', 'enable_back_to_top',
  'enable_post_comment', 'enable_page_comment', 'enable_links_comment',
  'enable_members_comment', 'hero_background', 'hero_backgrounds',
  'hero_bg_interval', 'hero_full_width', 'hero_overlay', 'hero_height',
  'navigation.header_links', 'footer.custom_items', 'footer.custom_title',
]) {
  if (allTemplates.includes(staleKey)) fail(`模板仍引用旧设置字段：${staleKey}`);
}

// 老配置组 content：已于 2026-11-03 完成迁移（生产站 configmap 已清空该组），
// 模板里的回落表达式全部撤掉，这里改成「出现即失败」，防止老组死灰复燃。
// 映射表仍保留：它是 scripts/migrate-theme-settings.mjs 搬数据的依据，
// 也记录了「老字段 → 现分组字段」的对应关系，供未迁移的站点使用。
const declaredFields = new Set();
for (const form of groups) {
  walkSchema(form.formSchema, (node) => {
    if (node.name && typeof node.name === 'string') declaredFields.add(node.name);
  });
}
for (const [legacyField, target] of Object.entries(LEGACY_FIELD_MAP)) {
  if (!declaredFields.has(target.field)) {
    fail(`老配置映射表指向了不存在的设置字段：${target.group}.${target.field}（来自 content.${legacyField}）`);
  }
}
// 只禁止从老组读字段的回落表达式；layout 里的 `theme.config.content != null` 是 HALO-136 启动检测，允许保留。
if (new RegExp(`theme\\.config\\.${LEGACY_GROUP}\\s*\\??\\.[A-Za-z_]`).test(allTemplates)) {
  fail(`模板仍引用已迁移的老配置组 ${LEGACY_GROUP}：迁移完成后必须撤掉回落表达式`);
}

// 已从 settings.yaml 移除的组与字段：继续回退只会读到永久空值，等于死分支。
// 匹配时要求后面不再是标识符字符，避免 footer_menu 命中 footer_menus。
const hasRemovedFallback = (marker) =>
  new RegExp(`${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`).test(allTemplates);

for (const removedFallback of [
  'theme.config.hero',
  'theme.config.carousel',
  'theme.config.navigation?.footer_menu',
  'theme.config.footer?.footer_menu',
  'theme.config.home?.section_order',
  'theme.config.home?.category_blocks',
  'theme.config.home?.news_limit',
  'theme.config.home?.member_limit',
  'theme.config.home?.member_pinned',
  'theme.config.home?.link_limit',
  'theme.config.home?.link_pinned',
  'theme.config.sidebar?.section_order',
  // sidebar_menu 只属于 sidebar 组；navigation 组从未声明它，回落永远是空串
  'theme.config.navigation?.sidebar_menu',
]) {
  if (hasRemovedFallback(removedFallback)) {
    fail(`模板仍在回退已删除的设置项：${removedFallback}`);
  }
}

const contracts = [
  ['PluginMembers', "pluginFinder.available('PluginMembers')", 'memberFinder.listApprovedMembers()'],
  ['PluginLinks', "pluginFinder.available('PluginLinks')", 'simpleGroups', 'groups'],
  // PluginLinks 2.5 的访客申请走 api.link.halo.run 的 POST 接口：
  // 验证码 /link-applications/captcha，提交 /link-applications。
  // 旧检查要求 /links/apply/submit 与 /links/apply/captcha，这两个地址在插件里并不存在。
  ['PluginLinks 官方申请', 'data-official-link-apply-open', 'officialLinkApplyDialog', 'officialLinkApplyForm', '/apis/api.link.halo.run/v1alpha1/link-applications', 'officialLinkApplyCaptcha'],
  // 站内搜索界面由主题自带（templates/modules/search-overlay.html + src/js/modules/site-search.js），
  // 不再依赖 PluginSearchWidget 的前端界面；数据走核心索引接口，由 JS 请求。
  ['站内搜索', 'data-search-open', 'id="nucma-search"', 'modules/search-overlay :: overlay'],
];
for (const [name, ...markers] of contracts) {
  for (const marker of markers) {
    if (!allTemplates.includes(marker)) fail(`${name} 契约缺少标记：${marker}`);
  }
}

// Halo 官方《与插件集成》要求：评论区域使用核心注入的组合条件 haloCommentEnabled，
// 不能绑定到某一个评论插件。该变量由 CommentEnabledVariableProcessor 结合
// 「站点评论开关」与「已启用的 CommentWidget 扩展」计算，主题自行判断会与之冲突。
if (!allTemplates.includes('haloCommentEnabled')) {
  fail('评论区域必须使用 Halo 组合条件 haloCommentEnabled');
}
if (/pluginFinder\.available\(\s*'PluginCommentWidget'/.test(allTemplates)) {
  fail('评论区域不得绑定到具体评论插件 PluginCommentWidget，应使用 haloCommentEnabled');
}

for (const marker of ['LinkSubmitWidget', 'data-link-application-enabled']) {
  if (allTemplates.includes(marker) || read('src/js/main.js').includes(marker)) {
    fail(`link-submit-next 已收缩为表单增强插件，主题不得再依赖其弹窗入口：${marker}`);
  }
}

const layout = read('templates/modules/layout.html');
// 全站页头只有一份标记：modules/site-header.html；layout 的 siteHeader 片段只负责套作用域。
// 首屏不内置页头（0.0.8 起），所以首页与内页用的是同一个粘性外壳。
const siteHeader = read('templates/modules/site-header.html');
// 死模板 templates/layout.html 已删除，全站唯一布局为 templates/modules/layout.html
const pageLayout = '';
// Halo 注入的 head 标签不得由主题重复输出（开发者指南「主题 SEO」）
for (const [file, content] of [['templates/modules/layout.html', layout]]) {
  if (/<link[^>]*rel="icon"/.test(content)) {
    fail(`${file} 不得输出 favicon，DefaultFaviconHeadProcessor 已注入`);
  }
  // robots 只有两条合法来源：调用方显式传参（错误页），或后台「首页 / 归档 noindex」开关。
  // 不允许按页面类型自行推导——Halo 的「屏蔽搜索引擎」已经会注入 noindex。
  if (/<meta[^>]*name="robots"[^>]*seoRobots/.test(content) && !content.includes('theme.config.appearance?.noindex_')) {
    fail(`${file} 的 robots 只能由「SEO 与分享 → 首页 / 归档 noindex」开关显式驱动，不得按页面类型推导`);
  }
}
// SEO 契约：所有日期 <time> 必须带机器可读 datetime；首屏 LCP 首图必须立即加载
for (const file of walk('templates', '.html')) {
  if (file.includes('/assets/')) continue;
  for (const line of read(file).split('\n')) {
    if (/<time\b/.test(line) && /#temporals\.format\((post|moment|recent)\./.test(line) && !/datetime=/.test(line)) {
      fail(`${file} 的 <time> 缺少 datetime 属性：${line.trim().slice(0, 90)}`);
    }
  }
}
for (const file of [
  'templates/post.html',
  'templates/category-list.html',
  'templates/fragments/post-special.html',
  'templates/fragments/category-special.html',
  'templates/index.html',
]) {
  if (!read(file).split('\n').some((l) => /loading="eager"/.test(l) && /fetchpriority="high"/.test(l))) {
    fail(`${file} 缺少首屏 LCP 图片的 loading="eager" + fetchpriority="high"`);
  }
}
// 全局图片兜底：layout 注入占位图 URL，main.js 引入兜底模块；二者缺一图片失败时只会留空白
if (!layout.includes('placeholder:') || !layout.includes('/assets/placeholder.svg')) {
  fail('modules/layout.html 必须向 NUCMA_RUNTIME 注入 placeholder 占位图 URL');
}
if (!existsSync(join(root, 'templates/assets/placeholder.svg'))) {
  fail('主题内置占位图 assets/placeholder.svg 缺失');
}
if (!read('src/js/main.js').includes("from './modules/image-fallback.js'")) {
  fail('main.js 必须引入 image-fallback 兜底模块');
}
// 图片数据优先：含 ~/.halo2/ 的路径在生产可直接 200 访问，服务端不得一律替换成占位图；
// 只有图片真正加载失败时才由前端 image-fallback.js 的 error 探测换占位。
for (const file of ['templates/modules/home-hero.html', 'templates/index.html', 'templates/modules/cards.html']) {
  const tpl = read(file);
  if (tpl.includes("'~/.halo2/'")) {
    fail(`${file} 仍把含 ~/.halo2/ 的真实图片强制替换成占位图（有图应优先用图）`);
  }
  // Thymeleaf 变量赋值里 @{...} 不能套 ${...}，否则 SpEL 抛 EL1059E，页面渲染到一半截断
  if (/\$\{@\{/.test(tpl)) {
    fail(`${file} 的 th:with 误用 美元符号{@{}：@{...} 会被当 SpEL 解析，整页渲染截断`);
  }
}
if (/<meta[^>]*name="description"/.test(layout) && !(layout.includes('coreSeoDescription') && layout.includes('seoMetaDescription'))) {
  fail('description 必须用 coreSeoDescription / seoMetaDescription 让位给 Halo 注入，否则会重复');
}
// keywords：Halo 的 IndexSeoProcessor 只在首页按站点关键词注入，文章页由 modules/seo.html 独占，
// 布局里的 keywords 必须同时受这两条判据约束，避免与核心或文章片段重复
if (/<meta[^>]*name="keywords"/.test(layout) && !(layout.includes('coreSeoKeywords') && layout.includes('seoKeywordsOwner'))) {
  fail('keywords 必须用 coreSeoKeywords / seoKeywordsOwner 让位，避免与 Halo 或文章片段重复');
}
// SEO 开关：canonical/OG/Twitter 与结构化数据必须可关闭（可能由插件提供）
for (const marker of ['enable_metadata', 'enable_structured_data']) {
  if (!read('settings.yaml').includes(marker)) {
    fail(`SEO 设置缺少可关闭开关：${marker}`);
  }
}
if (!layout.includes('theme.config.appearance?.enable_metadata') || !layout.includes('theme.config.appearance?.enable_structured_data')) {
  fail('SEO 标签必须受 theme.config.appearance（原 seo 组）开关保护');
}
// SEO 可自定义项：每个 key 都必须真的被模板消费，否则后台会出现「改了没反应」的空设置
// SEO 字段 2026-11-05 起并入 appearance 组，取整组即可（下面只按字段名查在不在）
const seoForm = groups.find((form) => form.group === 'appearance');
const seoFields = fieldMap(seoForm);
for (const [name, where] of [
  ['title_suffix', '站点标题后缀'],
  ['default_description', '默认描述'],
  ['default_keywords', '默认关键词'],
  ['share_image', '社交分享图'],
  ['twitter_card', 'Twitter 卡片类型'],
  ['enable_canonical', 'canonical 开关'],
  ['noindex_home', '首页 noindex 开关'],
  ['noindex_archives', '归档 noindex 开关'],
]) {
  if (!seoFields.has(name)) fail(`SEO 设置缺少${where}：${name}`);
  if (!layout.includes(`theme.config.appearance?.${name}`)) fail(`SEO 设置 ${name} 没有任何模板消费`);
}
// 版本敏感能力必须带版本范围，避免低版本插件下露出失效入口
if (!allTemplates.includes("pluginFinder.available('PluginLinks', '>=2.5.0')")) {
  fail('友链申请能力必须用插件版本范围守卫（PluginLinks >=2.5.0）');
}
const mainCss = read('src/css/main.css');
// HALO-007：main.css 按页拆分；内容契约看全量样式，首屏体积守卫只看 layout 必载的 main.css
const splitCssPaths = [
  'src/css/pages/members.css',
  'src/css/pages/claim.css',
  'src/css/pages/submit.css',
  'src/css/pages/topics.css',
  'src/css/pages/archive.css',
  'src/css/pages/post.css',
];
const allCss = [mainCss, ...splitCssPaths.map(read)].join('\n');
if (/transition:\s*all\b/i.test(allCss)) {
  fail('样式不得使用 transition: all');
}
// 竖向基线：画框（页头页脚）必须比版心（正文）宽，两者不得合一
const heroCss = read('src/css/home-hero.css');
const cssPx = (name, css) => {
  const m = css.match(new RegExp(`${name}\\s*:\\s*([0-9.]+)px`));
  return m ? Number(m[1]) : null;
};
const contentMax = cssPx('--content-max', mainCss);
const frameMax = cssPx('--frame-max', mainCss);
if (contentMax == null || frameMax == null) {
  fail('缺少竖向基线变量：--content-max / --frame-max 必须显式声明像素值');
} else if (frameMax <= contentMax) {
  fail(`画框必须比版心宽：--frame-max(${frameMax}) 应大于 --content-max(${contentMax})`);
}
for (const [selector, css] of [
  ['.site-header .container', allCss],
  ['.site-footer .container', allCss],
]) {
  const rule = css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`, 's'))?.[0] || '';
  if (!rule.includes('max-width: var(--content-max)')) {
    fail(`${selector} 必须与正文版心同宽（var(--content-max)）`);
  }
}
for (const marker of ['--nh-hx:', '.nh--hd-plain .nh-hd { height: 70px; top: 0; padding: 0 var(--nh-hx)']) {
  if (!heroCss.includes(marker)) fail(`首屏页头必须贴在画框线上，缺少：${marker}`);
}
// 8 号版式的品牌与导航都是绝对定位，工具区必须在流里右对齐，否则会掉到行首压在品牌下面
const cardsHeadRule = heroCss.match(/\.nh--hd-cards \.nh-hd \{[^}]*\}/s)?.[0] || '';
if (!cardsHeadRule.includes('justify-content: flex-end')) {
  fail('8 号版式页头必须 justify-content: flex-end（否则明暗切换按钮压在品牌下面）');
}
if (heroCss.includes('.nh-brand b, .nh-brand u { display: none; }')) {
  fail('窄屏不得隐藏站点标题与英文小标（站名必须显示）');
}
const hd1023Rule = heroCss.match(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
if (!/\.nh-cta-group \{ display: none; \}/.test(hd1023Rule)) {
  fail('窄屏必须隐藏页头 CTA-group（CTA 只在抽屉出现，给站名腾空间）');
}
// 层叠顺序防线：cqxql 融合带入的无媒体限定 .nh-cta-group{display:inline-flex}
// 若排在隐藏规则之后会反覆盖 display:none，真机上页头 CTA 重现、站名被截断。
// 注入验证用 !important 会掩盖这个 bug，必须在源码层面断言顺序。
const ctaBasePos = heroCss.indexOf('.nh-cta-group { display: inline-flex;');
const ctaHidePos = heroCss.lastIndexOf('.nh-cta-group { display: none; }');
if (ctaBasePos >= 0 && ctaHidePos >= 0 && ctaHidePos < ctaBasePos) {
  fail('窄屏 CTA 隐藏规则必须排在 .nh-cta-group{display:inline-flex} 基础规则之后（否则被覆盖）');
}
if (!heroCss.includes('.nh--hd-cards .nh-tools { margin-right: 42px; }')) {
  fail('8 号版式窄屏必须给工具区让出汉堡宽度（.nh--hd-cards .nh-tools { margin-right: 42px; }）');
}
if (allTemplates.includes('data-priority') || read('src/js/main.js').includes('initPrioritySort')) {
  fail('主题不得继续依赖已移除的成员 priority 排序字段');
}

for (const marker of [
  'linkApplicationEnabled',
]) {
  if (!allTemplates.includes(marker)) fail(`官方友链申请契约缺少标记：${marker}`);
}
for (const marker of ['about-timeline-section', 'timeline_items', 'about-services-section', 'about-projects-section', 'project_items', 'about_blocks']) {
  if (!allTemplates.includes(marker)) fail(`关于页区块逻辑缺少标记：${marker}`);
}
for (const marker of [
  "#lists.contains(theme.config.pages.about_blocks.![type], 'timeline')",
  "#lists.contains(theme.config.pages.about_blocks.![type], 'services')",
  "#lists.contains(theme.config.pages.about_blocks.![type], 'projects')",
  '旧排序中没有服务入口',
  '旧版本已保存的区块排序',
]) {
  if (allTemplates.includes(marker)) fail(`关于页不应保留自动追加区块逻辑：${marker}`);
}
for (const marker of ['value: projects', 'name: project_items', 'about-project-list', 'about-project-cover']) {
  if (!read('settings.yaml').includes(marker) && !allTemplates.includes(marker)) fail(`关于页项目展示契约缺少：${marker}`);
}
if (allTemplates.includes('allLinkGroups = ${linkFinder?.groupBy()}')) {
  fail('友链筛选应使用 simpleGroups，不能重复加载完整链接分组');
}
if (allTemplates.includes("#vars.get('simpleGroups')") ||
    allTemplates.includes("#vars.get('linkApplicationEnabled')") ||
    allTemplates.includes("#vars.get('csrfToken')")) {
  fail('官方 PluginLinks 变量必须使用直接变量引用，不能调用 WebEngineContext.get');
}
if (!mainCss.includes('@media (prefers-reduced-motion: reduce)')) {
  fail('动效缺少 prefers-reduced-motion 兜底');
}
for (const marker of [
  "font-family: 'KuaiKanShiJieTi'",
  "url('../fonts/KuaiKanShiJieTi.woff2')",
  "url('../fonts/KuaiKanShiJieTi-1.woff2')",
  "url('../fonts/KuaiKanShiJieTi-2.woff2')",
  'unicode-range: U+0000-007F, U+2000-206F, U+3000-303F, U+4E00-57FF, U+FF00-FFEF',
  'unicode-range: U+5800-71FF',
  'unicode-range: U+7200-9FFF',
  "--font-display: 'KuaiKanShiJieTi'",
]) {
  if (!mainCss.includes(marker)) fail(`快看世界体源码声明缺少：${marker}`);
}
const authCssSource = read('src/auth/auth.css');
for (const marker of [
  'assets/css/KuaiKanShiJieTi.woff2',
  'assets/css/KuaiKanShiJieTi-1.woff2',
  'assets/css/KuaiKanShiJieTi-2.woff2',
  'unicode-range:U+5800-71FF',
  'unicode-range:U+7200-9FFF',
]) {
  if (!authCssSource.includes(marker)) fail(`认证页字体分片声明缺少：${marker}`);
}
// HALO-007：默认 check 也守住主 CSS 的 gzip 体积，不再只在 --built 时生效
const srcCssGzip = gzipSync(Buffer.from(mainCss, 'utf8')).length;
if (srcCssGzip > 120 * 1024) {
  fail(`src/css/main.css gzip 体积 ${srcCssGzip} B 超过 120KB 上限`);
}
// 字体分片不做全站 preload：@font-face + font-display:swap 按字符按需加载；
// 全站预载会白耗带宽，并触发 Chrome「preloaded but not used」提示。
if (pageLayout.includes('as="font"') || pageLayout.includes('assets/css/KuaiKanShiJieTi.woff2')) {
  fail('快看世界体不得做全站 preload（应按 unicode-range 按需加载）');
}
for (const marker of [
  '@import "tailwindcss" source(none)',
  '@plugin "daisyui"',
  'themes: false',
  '--color-base-100: var(--bg-primary)',
  '--color-primary: var(--primary)',
]) {
  if (!mainCss.includes(marker)) fail(`DaisyUI 设计系统缺少 ${marker}`);
}
for (const marker of [
  '--shadow-low:',
  '--shadow-mid:',
  '--shadow-high:',
  '.banner-bg-indicator:focus-visible',
]) {
  if (!mainCss.includes(marker)) fail(`视觉层级声明缺少 ${marker}`);
}
for (const [path, markers] of [
  ['templates/modules/site-header.html', ['btn btn-ghost btn-circle', 'menu menu-sm login-dropdown']],
  ['templates/members.html', ['data-gooey-search', 'id="memberSearchInput"', 'btn btn-primary apply-btn']],
  ['templates/links.html', ['input input-bordered page-search', 'btn btn-primary apply-btn']],
  // 成员卡/友链卡的组件 class 已随卡片抽到公共模板
  ['templates/modules/cards.html', ['card card-border member-card', 'card card-border link-card']],
  ['templates/post.html', ['card card-border sidebar-card']],
]) {
  const template = read(path);
  for (const marker of markers) {
    if (!template.includes(marker)) fail(`${path} 缺少 DaisyUI 组件 ${marker}`);
  }
}
if (!layout.includes('data-visual-style="portal"')) {
  fail('layout 缺少固定的 data-visual-style="portal" 数据属性');
}
if (layout.includes('th:data-visual-style')) {
  fail('layout 不应再动态读取 visual_style（该开关已下线）');
}
if (!layout.includes("setProperty('--primary-rgb'")) {
  fail('自定义主色未同步 primary-rgb');
}
for (const style of ['youth', 'civic', 'editorial']) {
  if (allCss.includes(`[data-visual-style="${style}"]`)) {
    fail(`主样式不应再包含已下线的视觉预设 ${style}`);
  }
}
for (const marker of ['rel="canonical"', 'property="og:title"', 'name="twitter:card"', 'application/ld+json']) {
  if (!layout.includes(marker)) fail(`统一 SEO Head 缺少 ${marker}`);
}
for (const marker of ['name="theme-color"', 'rawSeoImage=', 'class="skip-link"', 'id="mainContent"']) {
  if (!layout.includes(marker)) fail(`统一页面基线缺少 ${marker}`);
}
for (const marker of [
  'class="mobile-nav-section mobile-nav-section--menu"',
  'aria-label="菜单导航"',
  'class="mobile-nav-section mobile-nav-section--custom"',
  'aria-label="自定义链接"',
]) {
  if (!layout.includes(marker)) fail(`移动端导航缺少分区标记：${marker}`);
}
if (!layout.includes('class="mobile-nav-link mobile-nav-link--custom"\n                   th:href="${link.url}"')) {
  fail('mobile custom links must keep their configured URL');
}
if (/<th:block[^>]*th:with="mobileHeaderLinks[^>]*th:if=/s.test(layout)) {
  fail('移动端自定义链接不得在同一节点用 th:if 读取 th:with 局部变量');
}
if (!mainCss.includes('.mobile-nav-section + .mobile-nav-section')) {
  fail('移动端菜单导航与自定义链接之间缺少分隔样式');
}
// 窄屏抽屉必须自带页头两枚 CTA（投稿 / 加入联盟）：≤1023px 页头 CTA 被收起，
// cards/cover 造型更是 display:none，抽屉是这两项在窄屏的唯一入口。
if (!layout.includes('class="mobile-nav-section mobile-nav-section--cta"')) {
  fail('移动端抽屉缺少 CTA 分区（投稿文章 / 加入联盟）');
}
if (!layout.includes('class="mobile-cta mobile-cta--submit" th:href="@{/submit}" th:text="#{submit.title}"')) {
  fail('移动端抽屉 CTA 缺少投稿文章入口（固定 /submit）');
}
if (!layout.includes('class="mobile-cta mobile-cta--join"')) {
  fail('移动端抽屉 CTA 缺少加入联盟入口');
}
if (!mainCss.includes('.mobile-cta {\n  display: inline-flex;')) {
  fail('移动端抽屉 CTA 缺少样式（.mobile-cta）');
}
const mobileCustomLinkRule = mainCss.match(/\.mobile-nav-link--custom\s*\{[^}]*\}/s)?.[0] || '';
if (/\b(?:border|background)\s*:/.test(mobileCustomLinkRule)) {
  fail('移动端自定义链接不得使用卡片边框或背景');
}

const mainScript = read('src/js/main.js');
if (mainScript.includes('fallbackSelector') || mainScript.includes('link-application--hidden')) {
  fail('主题不得保留旧的友链申请回退脚本');
}
if (allTemplates.includes('id="link-application-form"')) {
  fail('旧版友链表单不得与官方 PluginLinks 原生申请契约并存');
}
for (const marker of [
  "document.readyState === 'loading'",
  "dataset.nucmaInitialized === 'true'",
  "wrap.classList.add('is-authenticated')",
  "user.metadata?.name === 'anonymousUser'",
  "user.spec?.disabled === true",
]) {
  if (!mainScript.includes(marker)) fail(`主题初始化或登录状态契约缺少：${marker}`);
}
for (const marker of [
  '.login-entry-wrap.is-authenticated .login-icon',
  '.category-cols-wrapper',
  '.category-cols--c3',
  '.home-sections > .section[data-home-section="members"] .member-grid',
  'transition-property: color, background-color, border-color, outline-color, box-shadow, fill, stroke, opacity',
  // 明暗切换必须给整页颜色属性补过渡，且图标动画不能被这条通配规则吃掉
  'html.theme-transitioning [data-theme-toggle] * {',
  '::view-transition-new(root)',
]) {
  if (!mainCss.includes(marker)) fail(`主题响应式或切换契约缺少：${marker}`);
}
if (!read('templates/index.html').includes("'category-cols--c' + catCols")) {
  fail('首页分类栏缺少确定性列数标记');
}
for (const [path, markers] of [
  ['templates/archives.html', ['class="join pagination"', 'join-item page-btn']],
  ['templates/category-grid.html', ['class="join pagination"', 'join-item page-btn']],
]) {
  const template = read(path);
  for (const marker of markers) {
    if (!template.includes(marker)) fail(`${path} 分页缺少 DaisyUI 语义：${marker}`);
  }
}
// 首页已改为卡片网格（便当格/门户条目流等），不再输出列表分页；反向守住，防止回退成旧分页按钮
if (read('templates/index.html').includes('join-item page-btn')) {
  fail('首页不应再输出列表分页（已改为卡片网格）');
}
if (!mainScript.includes('initWidgetOpeners')) {
  fail('插件 Widget 入口缺少统一事件适配');
}
const officialApplyScript = read('src/js/links.js');
for (const marker of ['initOfficialLinkApplication', 'showModal()', 'challengeId', 'X-XSRF-TOKEN', 'data-captcha-refresh', 'officialLinkApplyResult']) {
  if (!officialApplyScript.includes(marker)) fail(`官方友链申请交互缺少 ${marker}`);
}
const notFoundTemplate = read('templates/error/404.html');
if (!notFoundTemplate.includes('th:href="@{/}"') || !notFoundTemplate.includes('data-history-back')) {
  fail('404 页面返回链接必须提供首页回退');
}
// 404 工牌版：资源只在该页加载，配置全部走 theme.config.system_pages（404 与登录注册合并成「系统页面」组）
for (const marker of ['/assets/err404/err404.css', '/assets/err404/err404.js', '/assets/err404/qrcode.js', 'window.__ERR404__', 'error404_style']) {
  if (!notFoundTemplate.includes(marker)) fail(`404 模板缺少 ${marker}`);
}
const errorPageForm = groups.find((form) => form.group === 'system_pages');
if (!errorPageForm) {
  fail('设置缺少「系统页面」分组');
} else {
  const errorFields = [...fieldMap(errorPageForm).keys()];
  for (const name of ['error404_style', 'error404_title', 'error404_title_accent', 'error404_subtitle', 'error404_show_badge', 'error404_badge_members', 'error404_badge_flip', 'error404_animation', 'error404_strap_color']) {
    if (!errorFields.includes(name)) fail(`404 设置缺少字段：${name}`);
  }
  const styleNode = fieldOf(errorPageForm, 'error404_style');
  const styleValues = styleNode?.options?.map((option) => option.value) || [];
  if (JSON.stringify(styleValues) !== JSON.stringify(['badge', 'classic'])) {
    fail(`404 页面风格选项异常：${styleValues.join(', ')}`);
  }
  const animNode = fieldOf(errorPageForm, 'error404_animation');
  const animValues = animNode?.options?.map((option) => option.value) || [];
  if (JSON.stringify(animValues) !== JSON.stringify(['full', 'lite', 'off'])) {
    fail(`404 入场动画选项异常：${animValues.join(', ')}`);
  }
}
// 404 样式必须独立成包，且不得引用主题里不存在的 --header-height
const errCssPath = 'src/err404/err404.css';
if (!existsSync(join(root, errCssPath))) {
  fail('404 样式源文件缺失：src/err404/err404.css');
} else if (read(errCssPath).includes('var(--header-height')) {
  fail('404 样式引用了不存在的 var(--header-height)，应改用 --err404-h');
}
if (!mainScript.includes('initHistoryBackLinks')) {
  fail('主脚本缺少历史返回链接增强逻辑');
}
// 认证页：覆盖 Halo gateway 布局做外形，样式独立成包，配置走 theme.config.system_pages。
// 表单必须原样交给 Halo —— 自己重写字段名或 action 会直接登不上。
const gatewayLayoutPath = 'templates/gateway_fragments/layout.html';
if (!existsSync(join(root, gatewayLayoutPath))) {
  fail('缺少认证页布局模板：templates/gateway_fragments/layout.html');
} else {
  const gatewayLayout = read(gatewayLayoutPath);
  for (const marker of [
    'th:fragment="layout (title, head, body)"',
    'gateway_fragments/common::basicStaticResources',
    '/assets/auth/auth.css',
    'theme.config.system_pages',
    'th:replace="${body}"',
  ]) {
    if (!gatewayLayout.includes(marker)) fail(`认证页布局缺少 ${marker}`);
  }
  if (/name="(username|password|plainPassword)"/.test(gatewayLayout)) {
    fail('认证页布局不得自行重写表单字段，表单必须由 Halo 模板渲染');
  }
  // 暗色判定脚本必须在 body 里（#auth-ui 渲染完成后）执行。
  // 放 head 里同步执行时 getElementById('auth-ui') 恒为 null，暗色模式永远不生效。
  const darkScriptIdx = gatewayLayout.indexOf("setAttribute('data-scheme', 'dark')");
  if (darkScriptIdx < 0) {
    fail('认证页布局缺少明暗模式判定脚本');
  } else {
    const bodyIdx = gatewayLayout.indexOf('<body');
    const headEndIdx = gatewayLayout.indexOf('</head>');
    if (bodyIdx < 0 || headEndIdx < 0 || darkScriptIdx < bodyIdx) {
      fail('明暗模式脚本必须放在 <body> 内（#auth-ui 渲染完成后才存在）');
    }
  }
}
const authPageForm = groups.find((form) => form.group === 'system_pages');
if (!authPageForm) {
  fail('设置缺少「system_pages」分组（认证页字段）');
} else {
  // 2026-11-13 起字段按小节装进卡片，不再平铺在 formSchema 顶层，按名递归取
  const authFields = [...fieldMap(authPageForm).keys()];
  if (!authFields.includes('auth_polish')) fail('认证页设置缺少字段：auth_polish');
  // 认证页已收敛为「只留美化开关，其余读取站点数据 / 默认文案」
  for (const name of [
    'auth_layout', 'auth_primary_color', 'auth_radius', 'auth_story_show', 'auth_story_quote',
    'auth_story_note', 'auth_story_contact', 'auth_site_name', 'auth_brand_note', 'auth_logo',
    'auth_foot_text', 'auth_show_back', 'auth_motion', 'auth_dark_follow', 'auth_show_switch',
    'auth_title_login', 'auth_title_signup', 'auth_title_reset', 'auth_title_logout',
    'auth_lead_login', 'auth_lead_signup', 'auth_lead_reset',
  ]) {
    if (authFields.includes(name)) fail(`认证页设置不应再包含 ${name}（已改为读取站点数据）`);
  }
}
const authCssPath = 'src/auth/auth.css';
if (!existsSync(join(root, authCssPath))) {
  fail('认证页样式源文件缺失：src/auth/auth.css');
} else {
  const authCssSource = read(authCssPath);
  // 认证页刻意做成与线上 auth-ui 设计（auth-template-cfinccog）同构，
  // 这里守的是「结构骨架不能退化」：一旦类名漂移，整段样式就失效了。
  for (const marker of ['#auth-ui', '.auth-shell', '.auth-story', '.auth-card', '.auth-slot-header', '--auth-primary']) {
    if (!authCssSource.includes(marker)) fail(`认证页样式缺少 ${marker}`);
  }
  for (const marker of ['drawer-story', 'drawer-card', 'KuaiKanShiJieTi']) {
    if (!authCssSource.includes(marker)) fail(`认证页样式缺少线上设计特征 ${marker}`);
  }
  if (authCssSource.includes('var(--header-height')) {
    fail('认证页样式引用了不存在的 var(--header-height)');
  }
}
const sidebarRule = read('src/css/pages/post.css').match(/^\.post-sidebar\s*\{[^}]*\}/m)?.[0] || '';
if (!sidebarRule.includes('position: sticky') || !sidebarRule.includes('top: 86px') || !sidebarRule.includes('overflow: visible') || !sidebarRule.includes('max-height: none')) {
  fail('桌面文章侧栏必须保持粘性定位，且不得创建独立滚动容器');
}
if (allCss.includes('.post-sidebar.post-sidebar--flow') || mainScript.includes('initPostSidebar()')) {
  fail('文章侧栏不得因内容高度自动取消粘性定位');
}
if (mainScript.includes('initPostSidebarSizing') || mainScript.includes('--post-sidebar-sticky-top')) {
  fail('文章侧栏不得用脚本动态改写 sticky top');
}
if (!mainCss.includes('[data-visual-style="portal"] .home-sections > .section') || !mainCss.includes('padding-block: var(--space-lg)')) {
  fail('标准门户首页必须使用紧凑区块间距');
}
for (const style of ['portal']) {
  for (const marker of ['.banner-content', '.news-item', '.member-card', '.page-header', '.intro-stat', '.link-group-title', '.pagination', '.site-footer']) {
    if (!mainCss.includes(`[data-visual-style="${style}"] ${marker}`)) {
      fail(`视觉风格 ${style} 缺少结构差异 ${marker}`);
    }
  }
}
const membersScript = read('src/js/members.js');
const qqLinkScript = read('src/js/modules/qq-link.js');
const linksScript = read('src/js/links.js');
const linksTemplate = read('templates/links.html');
const submitTemplate = read('templates/submit.html');
const membersTemplate = read('templates/members.html');
// 投稿表单已改回普通填写框：标签在框上方，不再用 ff-field / ff-label 浮动定位。
if (/class="[^"]*\bff-(?:field|label)\b/.test(submitTemplate)) {
  fail('submit.html 仍在使用 ff-field / ff-label 浮动标签，应改为普通填写框');
}
// 成员页弹层（认领弹窗 / 工牌场景）抽到 modules/member-overlays.html，成员页与首页共用
const memberOverlaysTemplate = read('templates/modules/member-overlays.html');
// 成员卡与友链卡已抽到 modules/cards.html，三处页面共用；卡片内的字段标记要在这里查
const cardsTemplate = read('templates/modules/cards.html');
const postTemplate = read('templates/post.html');
const claimTemplate = read('templates/page_claim.html');
const claimScript = read('src/js/claim.js');
for (const [feature, source, markers] of [
  ['文章阅读进度', layout + mainScript, ['id="readingProgress"', 'initReadingProgress']],
  ['移动端文章目录', layout + mainScript, ['id="mobileTocDrawer"', 'id="mobileToc"', 'initArticleToc']],
  ['文章移动操作', layout + mainScript, ['id="articleMobileActions"', 'data-article-share', 'data-article-copy', 'initArticleActions']],
  ['文章图片可访问性', layout + mainScript, ['initImageAccessibility', "setAttribute('alt'"]],
  ['文章图片查看器', layout + mainScript, ['id="articleImageViewer"', 'initArticleImageViewer']],
  ['友链拼音搜索', linksTemplate + linksScript, ['data-link-search', 'id="linkSearchEmpty"', 'initLinkSearch', "import('pinyin-pro')", "pattern: 'first'", 'assets/js/links.js']],
  ['成员本地搜索', membersTemplate + memberOverlaysTemplate + membersScript, ['id="memberSearchInput"', "import('pinyin-pro')", 'initMemberFilters', 'recompute', 'assets/js/members.js']],
  ['成员本地二维码', membersTemplate + cardsTemplate + membersScript, ['data-member-qr', 'data-qr-text', "import('qrcode')", 'initMemberQrPopups', "removeProperty('width')", "removeProperty('height')", "setAttribute('aria-hidden'", 'pointerleave', 'focusout']],
  ['弹窗滚动条稳定', allCss, ['scrollbar-gutter: stable']],
  ['认领弹窗表单节奏', membersTemplate + memberOverlaysTemplate + allCss, ['claim-modal-form', 'claim-modal-field', 'claim-modal-label', 'claim-modal-input', 'claim-modal-actions', 'id="claimCodeHint"']],
  ['认领资料编辑与只读 QQ 头像', membersTemplate + memberOverlaysTemplate + claimTemplate + membersScript + claimScript + allCss,
    ['claim-profile', 'data-claim-avatar-preview', 'defaultQqAvatar',
     'setAvatarPreview', 'claim-mini-btn', 'id="claimName"', 'id="claimDisplayName"',
     'id="claimSchool"']],
  // 卡片不再放「补全」按钮：有 qm 链接用它，没有则用 QQ 号拼兜底链接（PC tencent://、手机 ti.qq.com）
  ['成员卡片 QQ 兜底链接', membersTemplate + cardsTemplate + membersScript + allCss,
    ['memberQqFallback', 'ti.qq.com/open_qq/index2.html', 'data-qq-fallback', 'qqContactLink', 'member-claim-pill']],
  ['成员默认 QQ 头像', membersTemplate + cardsTemplate, ['q1.qlogo.cn', 'member-avatar-default']],
  ['成员状态徽章', membersTemplate + cardsTemplate + allCss, ['member-status-badge--verified', 'member-status-badge--pending', '.member-name-row']],
  ['成员加入时间', membersTemplate + cardsTemplate + membersScript, ['spec.joinedAt', 'memberJoinedAt']],
  ['QQ 加好友链接校验', membersScript + claimScript + qqLinkScript,
    ['normalizeQqLink', 'qm.qq.com', 'cgi-bin/qm/qr', 'decodeQrFromFile']],
  // /cgi-bin/qm/qr 的 path 恰好等于前缀，token 在 k 参数里：不能再拿"路径比前缀长"当判据，
  // 否则 QQ 客户端导出的二维码链接会整批被判成非法链接。
  ['QQ 二维码链接形态', qqLinkScript, ['isOfficialPath', 'QR_PATH', 'k=']],
]) {
  for (const marker of markers) {
    if (!source.includes(marker)) fail(`${feature} 缺少标记：${marker}`);
  }
}
// 卡片上的「补全链接」按钮已撤掉（入口改由审核通过邮件里的按钮 + /claim?token=）
// 现在改为「点击补全」小胶囊按钮（members.claimPill）：点胶囊开补全弹窗，点兜底卡空白处跳 QQ；
// 卡片外观与正常卡一致（虚线 member-card-incomplete 不再使用）。
const claimBtnLeak = ['member-claim-btn', 'member-info-with-claim']
  .filter((marker) => (cardsTemplate + allCss).includes(marker));
if (claimBtnLeak.length) fail(`成员卡片不应再有独立补全按钮：${claimBtnLeak.join(', ')}`);
for (const marker of ['data-claim-modal-open', 'data-claim-name', 'data-claim-school']) {
  if (!cardsTemplate.includes(marker)) fail(`「点击补全」小胶囊缺少打开补全弹窗属性：${marker}`);
}
if (cardsTemplate.includes('member-card-incomplete') || (cardsTemplate + allCss).includes('member-card-incomplete')) {
  fail('卡片不应再使用虚线 member-card-incomplete 整卡按钮样式');
}
if (!cardsTemplate.includes('members.claimPill')) fail('补全小胶囊文案必须使用 members.claimPill（点击补全）');

// 成员关系网已整体下线：主题不得再残留星图 DOM、脚本、样式、入口或设置项
for (const goneFile of ['src/js/modules/network.js', 'src/js/modules/schools.js']) {
  if (existsSync(join(root, goneFile))) fail(`关系网模块应已删除：${goneFile}`);
}
const networkLeaks = [
  'data-member-network', 'data-member-view', 'member-network', 'member-view-toggle',
  'createMemberNetwork', 'initMemberNetwork', 'is-network-immersive', 'is-network-view',
  'school-affinity', 'globe_affinity', 'globe_default_view', 'mn-rel', 'members.network', 'members.viewNetwork',
].filter((marker) => (membersTemplate + membersScript + mainCss + read('settings.yaml')).includes(marker));
if (networkLeaks.length) fail(`成员关系网产物未删净：${networkLeaks.join(', ')}`);

// 高德地图接入已移除：主题源码与设置里不得再残留 Key/脚本引用
const amapLeak = ['data-amap-key', 'amap_key', 'webapi.amap.com', 'AMapSecurityConfig']
  .filter((marker) => (membersTemplate + membersScript + read('settings.yaml')).includes(marker));
if (amapLeak.length) fail(`高德地图接入应已移除：${amapLeak.join(', ')}`);
// 脱敏邮箱只在提示行回显一次；独立红字节点会让同一地址显示两遍且像报错。
if (membersTemplate.includes('data-claim-target-email') || membersScript.includes('targetEmail')) {
  fail('认领弹窗脱敏邮箱回显必须只保留一行');
}
const literalLinkAttrs = templates
  .filter((path) => /(?:^|\s)(?:data-[a-z-]+|src|href)="@\{/.test(read(path)))
  .map((path) => relative(root, path).replaceAll('\\', '/'));
if (literalLinkAttrs.length) {
  fail(`Thymeleaf 链接表达式写在普通属性里会原样输出：${literalLinkAttrs.join(', ')}`);
}
if (postTemplate.includes('目录生成脚本')) {
  fail('标准文章模板仍包含旧的内联目录脚本');
}
for (const externalMemberResource of [
  'cdn.staticfile.net/pinyin-pro',
  'api.qrserver.com',
  'uapis.cn/api/v1/image/qrcode',
]) {
  if (membersTemplate.includes(externalMemberResource)) {
    fail(`成员页不得依赖外部搜索或二维码资源：${externalMemberResource}`);
  }
}
for (const dependency of ['pinyin-pro', 'qrcode']) {
  if (!packageJson.dependencies?.[dependency]) fail(`成员页本地能力缺少依赖：${dependency}`);
}
if (mainScript.includes('pinyin-pro') || mainScript.includes("import('qrcode')")) {
  fail('页面专用依赖不得打入全站主脚本');
}
for (const dependency of ['alpinejs', '@alpinejs/collapse', 'gsap']) {
  if (packageJson.dependencies?.[dependency] || packageJson.devDependencies?.[dependency]) {
    fail(`全站交互已改用原生 API，不得重新引入：${dependency}`);
  }
}
for (const marker of [
  'initMobileMenu',
  'initLoginMenu',
  'IntersectionObserver',
  'requestAnimationFrame',
  'Element.prototype.animate',
]) {
  if (!mainScript.includes(marker)) fail(`原生交互实现缺少标记：${marker}`);
}
for (const forbiddenMarker of ['alpinejs', '@alpinejs/collapse', "from 'gsap'", 'ScrollTrigger', 'window.gsap', 'Alpine.start']) {
  if ((mainScript + allTemplates).includes(forbiddenMarker)) {
    fail(`源码仍残留旧交互库标记：${forbiddenMarker}`);
  }
}
for (const alpineDirective of ['x-data=', 'x-show=', 'x-if=', 'x-init=', 'x-collapse', 'x-cloak', '@click=', '@mouseenter=', '@mouseleave=']) {
  if (allTemplates.includes(alpineDirective)) fail(`模板仍残留 Alpine 指令：${alpineDirective}`);
}
for (const marker of ['id="mobileMenuToggle"', 'data-mobile-menu-close', 'aria-hidden="true"']) {
  if (!(layout + siteHeader).includes(marker)) fail(`移动菜单原生交互缺少标记：${marker}`);
}
for (const marker of ['<details class="collapse collapse-arrow faq-item"', '<summary class="collapse-title faq-question"']) {
  if (!read('templates/page_about.html').includes(marker)) fail(`关于页 FAQ 缺少原生折叠标记：${marker}`);
}
for (const [pageName, template] of [['成员页', membersTemplate], ['友链页', linksTemplate]]) {
  for (const marker of ['page-header-row--with-tools', 'page-header-tools']) {
    if (!template.includes(marker)) fail(`${pageName}页头搜索工具栏缺少标记：${marker}`);
  }
}
// 成员页搜索是 Gooey Search（圆钮拉伸成搜索框）：模板 / CSS / JS 三处必须同时在位
for (const marker of ['data-gooey-search', 'id="memberSearchInput"', 'gooeySearchGoo', 'gooey-search-blob--pill']) {
  if (!membersTemplate.includes(marker)) fail(`成员页 Gooey 搜索缺少标记：${marker}`);
}
for (const marker of ['.gooey-search.is-open', 'transition: width 520ms', 'url(#gooeySearchGoo)']) {
  if (!allCss.includes(marker)) fail(`Gooey 搜索样式缺少标记：${marker}`);
}
if (!membersScript.includes('initGooeySearch')) fail('成员页 Gooey 搜索缺少初始化函数');
if (linksTemplate.indexOf('data-link-search') > linksTemplate.indexOf('class="link-filters"')) {
  fail('友链搜索框应与成员页一致放在页头工具栏');
}
if (!allCss.includes('.page-search input:focus-visible')) {
  fail('page search input focus style is not isolated');
}
const footerForm = groups.find((form) => form.group === 'footer');
const footerMenus = fieldOf(footerForm, 'footer_menus');
const footerMenuField = footerMenus?.children?.find((node) => node.name === 'menu');
if (
  footerMenus?.$formkit !== 'array' ||
  footerMenuField?.$formkit !== 'select' ||
  footerMenuField.action !== '/api/v1alpha1/menus' ||
  footerMenuField.requestOption?.labelField !== 'spec.displayName'
) {
  fail('footer menus must be an array with a menu select that resolves labels from /api/v1alpha1/menus');
}
if (hasField(footerForm, 'footer_menu')) {
  fail('legacy footer menu must not remain visible in the settings form');
}
if (!layout.includes('theme.config.footer?.footer_menus')) {
  fail('footer menu rendering must include multi-column settings');
}
for (const marker of [
  '.footer-inner {',
  'flex-wrap: nowrap;',
  'flex: 1 1 0;',
  '.footer-col > * { width: 100%; text-align: center; }',
  '.footer-nav { display: flex; flex-direction: column; gap: 0.45rem; align-items: center; }',
  '.footer-custom-items { display: flex; flex-wrap: wrap; gap: var(--space-md); justify-content: center; }',
]) {
  if (!mainCss.includes(marker)) fail(`页脚分栏对齐契约缺少：${marker}`);
}
const customLinks = fieldOf(navigationForm, 'custom_links');
if (!customLinks?.itemLabels?.some((label) => label.type === 'image' && label.label === '$value.image')) {
  fail('custom navigation links must show configured images in the list label');
}
// 返回顶部已整体移除（页脚上方那块山丘造型）：模板、脚本、样式都不应再出现
const allScripts = ['src/js/main.js', 'src/js/members.js', 'src/js/links.js', 'src/js/claim.js']
  .map((path) => read(path)).join('\n');
for (const retired of ['back-to-top-mountain', 'back-to-top-wrap', 'id="backToTop"', 'back_to_top_enabled']) {
  if (layout.includes(retired) || mainCss.includes(retired) || allScripts.includes(retired)) {
    fail(`返回顶部已移除，但仍残留：${retired}`);
  }
}
const faqRule = mainCss.match(/\.faq-item\s*\{[^}]*\}/s)?.[0] || '';
const faqInteractiveCss = mainCss.match(/\.faq-item:hover\s*\{[^}]*\}[\s\S]*?\.faq-item\[open\],[\s\S]*?\{[^}]*\}/s)?.[0] || '';
if (!faqRule.includes('border-left: 4px solid var(--border-color)') || !faqInteractiveCss.includes('.faq-item[open],') || faqInteractiveCss.includes('border-left-color: var(--primary)') || faqInteractiveCss.includes('border-left-color: var(--primary-light)')) {
  fail('FAQ 必须保持常驻左侧边框，展开或聚焦时不得播放红色边框动画');
}
if (mainCss.includes('[data-visual-style="portal"] .member-card:hover { border-top') ||
    mainCss.includes('[data-visual-style="portal"] .link-card:hover { border-top')) {
  fail('标准门户的成员与友链卡片不得在聚焦时出现顶部边框');
}

for (const marker of [
  '--member-card-height',
  'width: var(--member-card-height)',
  'height: var(--member-card-height)',
]) {
  if (!allCss.includes(marker)) fail(`成员二维码等高尺寸缺少样式：${marker}`);
}

// ===== i18n 契约：文案只住在 i18n/*.properties，模板与脚本不得写死中文 =====
const CJK = /[\u4e00-\u9fff]/;
for (const path of ['i18n/default.properties', 'i18n/en.properties']) {
  if (!existsSync(join(root, path))) fail(`主题 i18n 资源缺失：${path}`);
}

function parseProperties(path) {
  const map = new Map();
  for (const rawLine of read(path).split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (map.has(key)) fail(`${path} 存在重复键：${key}`);
    map.set(key, line.slice(eq + 1));
  }
  return map;
}

if (existsSync(join(root, 'i18n/default.properties'))) {
  const zhMessages = parseProperties('i18n/default.properties');
  const enMessages = parseProperties('i18n/en.properties');
  for (const [key, value] of zhMessages) {
    if (!value.trim()) fail(`中文包为空值：${key}`);
    if (!enMessages.has(key)) fail(`英文包缺少 key：${key}`);
    else if (!enMessages.get(key).trim()) fail(`英文包为空值：${key}`);
  }
  for (const key of enMessages.keys()) {
    if (!zhMessages.has(key)) fail(`英文包多出 key：${key}`);
  }

  // 模板里 #{...} 与 #messages.msg('...') 引用的 key 必须都有译文
  const templateText = templates.map((path) => read(path)).join('\n');
  const referenced = new Set();
  for (const match of templateText.matchAll(/#\{([A-Za-z0-9_.]+)/g)) referenced.add(match[1]);
  for (const match of templateText.matchAll(/#messages\.msg\('([A-Za-z0-9_.]+)'/g)) referenced.add(match[1]);
  const missingInTemplate = [...referenced].filter((key) => !zhMessages.has(key));
  if (missingInTemplate.length) fail(`模板引用了未定义的 i18n key：${missingInTemplate.join(', ')}`);

  // 脚本侧字典由 properties 生成，必须与脚本引用保持同步
  const scriptKeys = collectKeys(root);
  const unknownScriptKeys = scriptKeys.filter((key) => !zhMessages.has(key));
  if (unknownScriptKeys.length) fail(`脚本引用了未定义的 i18n key：${unknownScriptKeys.join(', ')}`);
  if (!existsSync(join(root, DICT_PATH)) || read(DICT_PATH) !== render(scriptKeys)) {
    fail(`${DICT_PATH} 已过期，请运行 node tools/gen-i18n-dict.mjs`);
  }
  if (!read('templates/modules/layout.html').includes('modules/i18n-dict :: dict')) {
    fail('layout 没有引入 i18n 字典片段，脚本将拿不到译文');
  }

  // 模板文本节点 / 可读属性 / SpEL 字面量都不得出现中文
  const maskBlocks = (source) =>
    source
      .replace(/<!--[\s\S]*?-->/g, (block) => block.replace(/[^\n]/g, ' '))
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (block) => block.replace(/[^\n]/g, ' '));
  /* 晚安计划是插件驱动的独立活动页：可见文案全部由插件后台 texts 下发
     （data-gn / data-gn-html / data-gn-ph 覆盖），主题 i18n 里没有对应 key，
     也不应该在这里再存一份；因此对该页整体豁免文本与属性检查。 */
  const i18nExemptPages = new Set([
    'templates/page_goodnight.html',
  ]);
  for (const path of templates) {
    if (i18nExemptPages.has(path.replaceAll('\\', '/'))) continue;
    const source = maskBlocks(read(path));
    const lineOf = (position) => source.slice(0, position).split('\n').length;
    const tagBefore = (position) => {
      const start = source.lastIndexOf('<', position);
      return start < 0 ? '' : source.slice(start, position);
    };

    for (const match of source.matchAll(/>([^<>]*[\u4e00-\u9fff][^<>]*)</g)) {
      if (tagBefore(match.index).includes('th:text')) continue;
      fail(`${path}:${lineOf(match.index)} 文本未走 i18n：${match[1].trim().slice(0, 40)}`);
    }
    for (const match of source.matchAll(
      /(?<![-\w:])(placeholder|aria-label|title|alt|aria-roledescription|label)="([^"]*[\u4e00-\u9fff][^"]*)"/g,
    )) {
      const start = source.lastIndexOf('<', match.index);
      const end = source.indexOf('>', match.index);
      const tag = start >= 0 && end > 0 ? source.slice(start, end) : '';
      if (tag.includes(`th:${match[1]}=`)) continue;
      fail(`${path}:${lineOf(match.index)} 属性 ${match[1]} 未走 i18n：${match[2].trim().slice(0, 40)}`);
    }
    // 内容匹配词白名单：这些「中文字面量」不是界面文案，
    // 而是拿页面输入做判断的匹配词（照抄会误伤，删了功能就坏）。
    const spelAllow = {
      // 认证页用 Halo 网关传入的 title 判断当前视图（退出/注册/登录），
      // Halo 输出的标题语言决定这里必须逐字匹配
      'templates/gateway_fragments/layout.html': ['退出', '注册', '创建', '登录'],
    };
    const allow = spelAllow[path.replaceAll('\\', '/')] ?? [];
    for (const match of source.matchAll(/'([^'\n\u0020]*[\u4e00-\u9fff][^'\n]*)'/g)) {
      if (allow.includes(match[1])) continue;
      fail(`${path}:${lineOf(match.index)} SpEL 字面量含中文：${match[1].trim().slice(0, 40)}`);
    }
  }

  // 内容图（宽度 >= 160 的封面/照片）必须声明 sizes，交给 Halo 注入 srcset；
  // 头像、logo、验证码这类固定小图不需要。
  const smallImageAllow = ['avatar', 'logo', 'captcha', 'claim-', 'articleImageViewerImage'];
  for (const path of templates) {
    const source = maskBlocks(read(path)).replace(/<!--[\s\S]*?-->/g, '');
    for (const match of read(path).matchAll(/<img\b[^>]*>/g)) {
      const tag = match[0];
      if (!tag.includes('th:src')) continue;
      const width = Number((tag.match(/\bwidth="(\d+)"/) || [])[1] || 0);
      if (width < 160) continue;
      if (tag.includes('sizes=')) continue;
      if (smallImageAllow.some((marker) => tag.includes(marker))) continue;
      fail(`${path} 内容图缺少 sizes 响应式声明：${tag.slice(0, 70)}`);
    }
    // 唯一允许写 srcset 的地方是 <picture><source>：PC 与手机用两张不同裁切的图时，靠它按 media 分流，
    // 浏览器只会下载命中的那一张（<img> 做不到这件事）。但同样不许拼变体列表 —— 缩略图交给 Halo 注入。
    const withoutSource = source.replace(/<source\b[^>]*>/g, '');
    if (/\bsrcset=/.test(withoutSource) || /\bsrcset="[^"]*\d+w/.test(source)) {
      fail(`${path} 不应手写 srcset，Halo 会按缩略图自动注入`);
    }
  }

  // 晚安首屏采用 cqxql 视觉四件套：heytea 开屏 / 静态真月 / 右下角黑胶 / CSS 流星。
  // 首屏 #gnFx canvas 保持 display:none（流星走 DOM 彗尾，画布只在报名成功庆祝层短暂出现），
  // 不允许回到逐帧全屏 canvas + 超宽合成层（真机 GPU 纹理 16MB+ 掉帧）。
  const goodnight = read('templates/page_goodnight.html');
  // 晚安页样式已外置到 src/goodnight/page.css（构建复制到 assets/css/goodnight-page.css）。
  // MCP Server 1.4.1 的 halo_get_theme_template 读取模板有 256KiB（262,144 字节）上限：
  // 模板本体必须留在此上限内，大段样式/字体 base64 一律放外置 CSS。
  const goodnightBytes = Buffer.byteLength(goodnight, 'utf8');
  if (goodnightBytes > 262144) {
    fail(`page_goodnight.html 体积 ${goodnightBytes} 字节，超过 MCP 模板读取上限 262,144；请把大段样式外置到 src/goodnight/page.css`);
  }
  if (!goodnight.includes('assets/css/goodnight-page.css')) {
    fail('page_goodnight.html 必须外链 assets/css/goodnight-page.css');
  }
  const goodnightAll = `${goodnight}\n${read('src/goodnight/page.css')}`;
  for (const needle of [
    // 开屏：月亮升起 + 跳过 + 每会话一次
    'id="gnIntro"', 'id="gnIntroSkip"', '@keyframes giMoonRise',
    'gn-intro-moon', 'gn-intro-on', 'sessionStorage.setItem(SKIP_KEY',
    // 静态真月图（不再是月亮即开关）
    "background:url('/themes/theme-nucma/assets/css/gn-moon-real.png')",
    // 黑胶播放器 + 后台音乐地址/开关
    'id="gnBgmDisc"', 'gn-bgm-disc', 'gn-bgm-arm', 'th:src="${bgmUrl}"', 'th:if="${bgmOn}"',
    // CSS 流星彗尾引擎 + 首屏容器
    'window.gnMeteorEngine', 'id="gnHeroMeteors"', 'class="gn-meteors"',
    // 首屏画布隐藏，庆祝层仍用 canvas
    '<canvas id="gnFx" aria-hidden="true" style="display:none"></canvas>',
    "makeFireworks('gnCelebrateFx'",
  ]) {
    if (!goodnightAll.includes(needle)) fail(`page_goodnight.html 缺少 cqxql 视觉契约：${needle}`);
  }
  // 回归防线：bgmOn/bgmUrl/moonPhase 必须定义在真正渲染的 content 片段上。
  // 本页走 layout 装饰器（th:replace），外层 <body> 会被替换；把 th:with 挂 body 上
  // 会让四个变量在片段内取不到，黑胶与月相设置被静默裁掉（0.2.33 事故）。
  const contentTag = /<th:block[^>]*th:fragment="content"[^>]*>/.exec(goodnight)?.[0] ?? '';
  if (!contentTag.includes('th:with=') || !contentTag.includes('bgmOn=')) {
    fail('page_goodnight.html 的 bgmOn/bgmUrl/moonPhase 变量必须定义在 th:fragment="content" 上（不能挂外层 body，会被 layout 替换）');
  }
  if (/<body[^>]*th:with=/.test(goodnight)) {
    fail('page_goodnight.html 外层 body 不得带 th:with（layout 装饰会替换 body，变量取不到）');
  }
  // 回归防线：烟花控制器只从 window 上取；裸读未声明的 heroFx 会让提交成功回调抛 ReferenceError，小票出不来。
  const heroTotal = goodnight.split('heroFx').length - 1;
  const heroScoped = goodnight.split('window.heroFx').length - 1;
  if (heroTotal !== heroScoped) fail('page_goodnight.html 的 heroFx 必须全部写成 window.heroFx');
  // 回归防线：验证码输满自动提交 + 成功后滚到小票机，两项都要保留。
  const autoSubmitCalls = goodnight.split('maybeAutoSubmit();').length - 1;
  if (!goodnight.includes('function maybeAutoSubmit') || autoSubmitCalls < 2) {
    fail('page_goodnight.html 缺少验证码输满自动提交（输入与粘贴都要触发）');
  }
  if (goodnight.includes('id="gnVerify"') || goodnight.includes('verifyBtn')) {
    fail('page_goodnight.html 不应保留手动确认提交按钮');
  }
  if (!goodnight.includes('function scrollToTicket') || !goodnight.includes('scrollToTicket();')) {
    fail('page_goodnight.html 缺少报名成功后滚动到小票机');
  }
  // 禁止超宽合成层 / 旧序列帧残留
  for (const forbidden of ['width:2500%', 'width:1700%', 'translate3d(-96%', 'translate3d(-94.12%', 'gnFxSprite', 'gn-fx-sprite', 'gnFxMirror', 'paintReflection', 'clearReflection']) {
    if (goodnight.includes(forbidden)) fail(`page_goodnight.html 残留旧烟花实现（真机掉帧）：${forbidden}`);
  }
  // 报名成功小票机 + 分享海报（cqxql 713ab9f 移植，按 main 的开屏/烟花实现适配）
  for (const needle of [
    "font-family:'PoXiaoPixel'",
    'poxiao-pixel-12px-square.woff2',
    '<div class="gn-machine" id="gnMachine">',
    '<div class="gn-ticket" id="gnTicket">',
    'id="gnTkNo"',
    'id="gnTkCode"',
    'id="gnPosterBtn"',
    'id="gnPosterMask"',
    '<canvas id="gnPosterCv"></canvas>',
    'window.gnShowSuccess=showSuccess',
    'window.openPoster=openPoster',
    'qr-encoder.js',
  ]) {
    if (!goodnightAll.includes(needle)) fail(`page_goodnight.html 缺少小票/海报契约：${needle}`);
  }
  for (const asset of [
    'fonts/poxiao-pixel-12px-square.woff2',
    'img/gn-poster-bg.jpg',
    'img/nucma-logo.png',
  ]) {
    if (!existsSync(join(root, 'templates/assets', asset))) fail(`缺少小票/海报素材：${asset}`);
  }
  // 采用 cqxql CSS 流星后不再依赖预烘焙序列帧 webp；素材文件保留不强制存在。

  // 脚本里不得留中文字面量；匹配词典 / 内容解析正则用 i18n-ignore 注释圈出例外
  for (const path of walk('src/js', '.js')) {
    const raw = read(path);
    const ignored = [];
    let inBlock = false;
    raw.split('\n').forEach((line, index) => {
      if (line.includes('i18n-ignore-start')) { inBlock = true; ignored[index] = true; return; }
      if (line.includes('i18n-ignore-end')) { inBlock = false; ignored[index] = true; return; }
      if (inBlock) ignored[index] = true;
      // 单行注释形式的 i18n-ignore 作用于「本行与其下一行」，让说明能写在被豁免代码上方
      if (line.includes('i18n-ignore')) {
        ignored[index] = true;
        ignored[index + 1] = true;
      }
    });
    const masked = raw
      .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
      .replace(/\/\/[^\n]*/g, '');
    masked.split('\n').forEach((line, index) => {
      if (ignored[index]) return;
      if (CJK.test(line)) fail(`${path}:${index + 1} 脚本写死了中文：${line.trim().slice(0, 50)}`);
    });
  }
}

if (built) {
  for (const path of ['templates/assets/css/main.css', 'templates/assets/css/KuaiKanShiJieTi.woff2', 'templates/assets/css/KuaiKanShiJieTi-1.woff2', 'templates/assets/css/KuaiKanShiJieTi-2.woff2', 'templates/assets/js/main.js', 'templates/assets/js/members.js', 'templates/assets/js/links.js', 'templates/assets/build-info.json', 'templates/assets/placeholder.svg']) {
    if (!existsSync(join(root, path))) fail(`构建产物不存在：${path}`);
  }
  // HALO-007：字体按 unicode-range 分片后，任一单片不得超过 220KB
  for (const name of ['KuaiKanShiJieTi.woff2', 'KuaiKanShiJieTi-1.woff2', 'KuaiKanShiJieTi-2.woff2']) {
    const p = join(root, 'templates/assets/css', name);
    if (existsSync(p) && statSync(p).size > 220 * 1024) {
      fail(`字体分片 ${name} 超过 220KB 上限，请重新执行 tools/subset-fonts.mjs`);
    }
  }
  // 404 专用资源：模板按文件名引用，缺一个页面就整块失效
  for (const path of ['templates/assets/err404/err404.css', 'templates/assets/err404/err404.js', 'templates/assets/err404/qrcode.js', 'templates/assets/err404/duck.png', 'templates/assets/err404/foil-loop.webm']) {
    if (!existsSync(join(root, path))) fail(`404 资源未构建：${path}`);
  }
  // 页脚样式一 / 样式三：模板按固定文件名引用，缺文件只会静默少样式，必须显式检查
  for (const path of ['templates/assets/footer/style12.css', 'templates/assets/footer/style12.js', 'templates/assets/footer/style33.css', 'templates/assets/footer/style33.js']) {
    if (!existsSync(join(root, path))) fail(`页脚样式资源未构建：${path}`);
  }
  if (existsSync(join(root, 'templates/assets/err404/err404.js'))) {
    const builtErrScript = read('templates/assets/err404/err404.js');
    for (const marker of ['__ERR404__', 'strapCanvas', 'badgeQr']) {
      if (!builtErrScript.includes(marker)) fail(`404 脚本缺少标记：${marker}`);
    }
  }
  if (!existsSync(join(root, 'templates/assets/auth/auth.css'))) {
    fail('认证页样式未构建：templates/assets/auth/auth.css');
  } else if (!read('templates/assets/auth/auth.css').includes('#auth-ui')) {
    fail('构建后的认证页样式缺少 #auth-ui');
  }
  for (const bundle of ['page-members', 'page-claim', 'page-submit', 'page-topics', 'page-archive', 'page-post']) {
    const p = join(root, `templates/assets/css/${bundle}.css`);
    if (!existsSync(p)) fail(`按页分包未构建：templates/assets/css/${bundle}.css（HALO-007）`);
    else if (gzipSync(read(`templates/assets/css/${bundle}.css`)).length > 60 * 1024) fail(`${bundle}.css 构建体积超过 60KB gzip 上限`);
  }
  // HALO-007 回归：成员卡片二维码浮层样式只放在 page-post 时，/members 等页卡片会被浮层撑成方形且二维码空白
  if (existsSync(join(root, 'templates/assets/css/page-members.css'))) {
    const membersBundleCss = read('templates/assets/css/page-members.css');
    for (const marker of ['.member-qr-popup{', '.member-qr-sheet{', '.member-qr-status{', 'memberQrPour', 'memberQrMelt']) {
      if (!membersBundleCss.includes(marker)) fail(`page-members.css 缺少成员卡片二维码浮层样式：${marker}（HALO-007 回归）`);
    }
  }
  if (existsSync(join(root, 'templates/assets/css/main.css'))) {
    const builtCss = read('templates/assets/css/main.css');
    if (!builtCss.includes('@font-face') || !builtCss.includes('KuaiKanShiJieTi.woff2')) {
      fail('构建样式缺少快看世界体声明');
    }
    for (const marker of ['--shadow-low:', '--shadow-mid:', '--shadow-high:']) {
      if (!builtCss.includes(marker)) fail(`构建样式缺少层级变量：${marker}`);
    }
    if (/url\(["']?\/css\/KuaiKanShiJieTi\.woff2/.test(builtCss)) {
      fail('快看世界体被错误构建为站点根路径');
    }
    // HALO-007：确认构建压缩产物口径（Vite 已 minify，gzip 后约 86KB），不按未压缩体积误判
    const gzipBytes = gzipSync(Buffer.from(builtCss, 'utf8')).length;
    if (gzipBytes > 120 * 1024) {
      fail(`构建后的 main.css gzip 体积 ${gzipBytes} B 超过 120KB 上限，请检查 CSS 拆分或压缩配置`);
    }
  }
  if (existsSync(join(root, 'templates/assets/build-info.json'))) {
    const info = JSON.parse(read('templates/assets/build-info.json'));
    if (info.version !== packageJson.version) fail('build-info.json 版本与 package.json 不一致');
  }
  if (existsSync(join(root, 'templates/assets/js/main.js'))) {
    const builtScript = read('templates/assets/js/main.js');
    for (const marker of ['readingProgress', 'mobileTocDrawer', 'articleImageViewer']) {
      if (!builtScript.includes(marker)) fail(`构建脚本缺少阅读体验标记：${marker}`);
    }
  }
  if (existsSync(join(root, 'templates/assets/js/members.js'))) {
    const builtMembersScript = read('templates/assets/js/members.js');
    for (const marker of ['memberSearchInput', 'data-member-qr']) {
      if (!builtMembersScript.includes(marker)) fail(`成员页构建脚本缺少标记：${marker}`);
    }
    if (!walk('templates/assets/js/chunks', '.js').length) fail('成员页按需依赖分包不存在');
  }
  if (existsSync(join(root, 'templates/assets/js/links.js'))) {
    const builtLinksScript = read('templates/assets/js/links.js');
    for (const marker of ['linkSearchInput', 'linkSearchResults']) {
      if (!builtLinksScript.includes(marker)) fail(`友链页构建脚本缺少标记：${marker}`);
    }
  }
  // 分享图二维码编码器：只在生成分享图时按需加载，独立成文件，不算死分包。
  if (existsSync(join(root, 'templates/assets/js/qr-encoder.js'))) {
    const builtQrEncoder = read('templates/assets/js/qr-encoder.js');
    for (const marker of ['var qrcode', 'createSvgTag']) {
      if (!builtQrEncoder.includes(marker)) fail(`二维码编码器构建产物缺少标记：${marker}`);
    }
  }
  // members.legacy.js 是成员页的经典脚本兜底包（同一个入口打的 iife），
  // 模板里按需注入，属于合法产物，不是上一轮遗留的死分包。
  // goodnight-sky.js / goodnight-foil.js / goodnight-moon-phase.js 是晚安活动页直接引用的独立脚本（由 closeBundle 复制/生成），
  // 不是打包入口，但模板里按文件名引用，属于合法产物。
  const knownEntries = ['main.js', 'members.js', 'members.legacy.js', 'links.js', 'claim.js',
    'submit.js', 'qr-encoder.js', 'goodnight-sky.js', 'goodnight-foil.js', 'goodnight-moon-phase.js'];
  const strayScripts = readdirSync(join(root, 'templates/assets/js'), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js') && !knownEntries.includes(entry.name))
    .map((entry) => entry.name);
  if (strayScripts.length) fail(`构建产物残留上一轮的死分包：${strayScripts.join(', ')}`);
  const maps = walk('templates/assets', '.map');
  if (maps.length) fail(`主题包不得包含 Sourcemap：${maps.join(', ')}`);
}

// ── layout fragment 参数一致性 ───────────────────────────────
// 事故复盘（v3.34.70）：给 modules/layout 的 html fragment 加了 headExtra 参数，
// 但 4 个错误页模板没同步，Thymeleaf 的严格签名校验直接抛
// 「declares parameter "headExtra", which is not specified at the fragment selection」。
// 错误页本身是异常兜底 → 兜底也炸 → 任何异常都升级成整站 500，只能回退主题。
// 所以把「签名 vs 所有调用点」的一致性做成构建期硬校验：加/删/改参数必须全量同步，
// 漏一个就在 npm run check 阶段报出来，而不是等到线上整站挂掉。
const layoutSource = read('templates/modules/layout.html');
const layoutSignature = layoutSource.match(/th:fragment="html\s*\(([^)]*)\)"/);
const signatureParams = layoutSignature
  ? layoutSignature[1].split(',').map((item) => item.trim()).filter(Boolean)
  : [];
if (!signatureParams.length) fail('modules/layout.html 未声明 html fragment 签名');

/** 从 '(' 开始做括号平衡扫描，按顶层逗号切开 fragment 实参。 */
function splitFragmentArgs(source, openIndex) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = openIndex + 1;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '|') {
      quote = char;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) {
        parts.push(source.slice(start, index));
        return parts;
      }
    } else if (char === ',' && depth === 1) {
      parts.push(source.slice(start, index));
      start = index + 1;
    }
  }
  return parts;
}

const layoutCallMarker = 'modules/layout :: html';
for (const file of walk('templates', '.html')) {
  const source = read(file);
  let cursor = 0;
  while (true) {
    const hit = source.indexOf(layoutCallMarker, cursor);
    if (hit === -1) break;
    cursor = hit + layoutCallMarker.length;
    let open = hit + layoutCallMarker.length;
    while (open < source.length && source[open] !== '(' && source[open] !== '}') open += 1;
    if (source[open] !== '(') continue;
    const pieces = splitFragmentArgs(source, open);
    const passed = pieces
      .map((piece) => piece.match(/^\s*([A-Za-z_]\w*)\s*=/)?.[1])
      .filter(Boolean);
    const line = source.slice(0, hit).split('\n').length;
    const missing = signatureParams.filter((name) => !passed.includes(name));
    const unknown = passed.filter((name) => !signatureParams.includes(name));
    if (missing.length) {
      fail(`${file}:${line} 调用 layout :: html 缺少参数 ${missing.join(', ')}（签名要求：${signatureParams.join(', ')}）`);
    }
    if (unknown.length) {
      fail(`${file}:${line} 调用 layout :: html 传了签名里没有的参数 ${unknown.join(', ')}（签名要求：${signatureParams.join(', ')}）`);
    }
    // headExtra 指向的片段必须真的存在，否则同样在渲染期抛异常。
    // 允许带参数（如 modules/seo :: article(post=${post})），参数会作为 fragment 的形参传入。
    const headPiece = pieces.find((piece) => /^\s*headExtra\s*=/.test(piece));
    if (headPiece) {
      // 片段可以带参数：~{modules/seo :: article(post=${post})}
      const local = headPiece.match(/~\{\s*::\s*([\w-]+)\s*(?:\([^)]*\))?\s*\}/);
      const external = headPiece.match(/~\{\s*([\w./-]+)\s*::\s*([\w-]+)\s*(?:\([^)]*\))?\s*\}/);
      if (local) {
        if (!source.includes(`th:fragment="${local[1]}`)) {
          fail(`${file}:${line} 的 headExtra 引用了本模板不存在的片段 ${local[1]}`);
        }
      } else if (external) {
        const targetPath = `templates/${external[1]}.html`;
        if (!existsSync(join(root, targetPath))) {
          fail(`${file}:${line} 的 headExtra 指向不存在的模板 ${targetPath}`);
        } else if (!read(targetPath).includes(`th:fragment="${external[2]}`)) {
          fail(`${file}:${line} 的 headExtra 指向 ${targetPath} 里不存在的片段 ${external[2]}`);
        }
      } else {
        fail(`${file}:${line} 的 headExtra 值无法解析：${headPiece.trim()}`);
      }
    }
  }
}

/* ==========================================================================
   定向审查回归契约（2026-11-04）
   只锁「已被后台单项/组合切换实测证伪」的链路，防止以后把无效配置、
   死回落、固定列模板或与首屏下沿重合的分界线改回来。不扩大到无关模块。
   ========================================================================== */
const indexTpl = read('templates/index.html');

// ① 标题最多行数：后台默认 '0'=不限，前台必须真的不裁（不写 --title-lines / 不挂 clamp）
if (!indexTpl.includes("#lists.contains({'0', '1', '2', '3'}")) {
  fail('标题最多行数的合法值必须包含 0（后台默认「不限」）');
}
if (indexTpl.includes(": '2'}")) {
  fail('标题最多行数不得把 0 回退成 2 行截断');
}
if (!indexTpl.includes("newsTitleLines != '0' ? '--title-lines:' + newsTitleLines : null")) {
  fail('前台必须只在 title_lines 非 0 时写 --title-lines');
}
if (!indexTpl.includes("newsTitleLines != '0' ? ' article-grid--clamp' : ''")) {
  fail('前台必须只在 title_lines 非 0 时挂 article-grid--clamp');
}

// ② 每行列数只在卡片网格下可见：分类分栏的列数由 category_blocks 条目数决定，
//    columns 在 columns 样式下读不到、也不该露出（否则是「可设但无效」）。
const columnsChild = homeSectionChildren.get('columns');
if ((columnsChild?.if || '').replace(/\s+/g, ' ') !== "$value.type === 'news' && $value.display_style === 'grid'") {
  fail(`首页区块 columns 条件异常：分类分栏不读 columns，必须收窄到 grid`);
}
if (!columnsChild?.key) fail('首页区块子表单 columns 缺少唯一 key');

// ③ 12 号页脚：品牌栏按内容宽 max-content（不参与 fr 分配，避免过宽），其余 1fr + 二维码 max-content；
// 轨道按实际渲染出来的 .footer-col 逐个生成（品牌/关注 max-content、菜单 1fr），
// 任一栏没配置时该轨随之消失、其余栏重新分布——不再写死轨数，也不再只在 n>4 时才重算。
// 样式与脚本已外置到 src/footer/（layout.html 只留开关与数据注入），断言跟着搬家。
const footerStyle12 = read('src/footer/style12.css') + read('src/footer/style12.js');
if (!footerStyle12.includes('max-content 1fr 1fr max-content')) {
  fail('12 号页脚兜底列必须是「品牌 max-content + 1fr + 1fr + 二维码 max-content」');
}
const footer12Js = read('src/footer/style12.js');
if (!footer12Js.includes('function relayout()')) {
  fail('12 号页脚必须有 relayout() 按实际栏目生成轨道');
}
if (!footer12Js.includes("f-brand')) desk+='max-content '")) {
  fail('12 号页脚品牌栏必须按内容宽 max-content');
}
if (!footer12Js.includes("l-qr')){ desk+='max-content '; tab+='max-content '")) {
  fail('12 号页脚关注栏必须按内容宽 max-content');
}
if (/if\(n>4\)/.test(footer12Js)) {
  fail('12 号页脚不得用 n>4 限制重算：任一栏缺失时其余栏也要重新分布');
}

// ④ hero → 正文：细线不能压在首屏下沿，否则形成一条全宽硬分界
const heroSeamRule = heroCss.match(/\.nh \+ \.home-sections::before \{[^}]*\}/s)?.[0] || '';
if (/top:\s*0\s*;/.test(heroSeamRule)) {
  fail('首屏→正文的细线不得放在 top:0（与首屏下沿重合会变成全宽硬分界）');
}

// ⑤ 字体 728KB 不做全站 preload：@font-face + font-display:swap 按需加载即可。
//    全站预载会白耗带宽，并触发 Chrome「preloaded using link preload but not used」提示。
for (const tpl of ['templates/modules/layout.html', 'templates/gateway_fragments/layout.html']) {
  if (read(tpl).includes('as="font"')) {
    fail(`${tpl} 不得对 KuaiKanShiJieTi 做全站 preload（728KB 应交给 @font-face 按需加载）`);
  }
}

// ⑥ 设置项的条件显示：`if` 必须真的能用。
//    两个坑会让整组条件静默失效（所有带条件的项一律被隐藏）：
//    ① `$get(layout)` 参数裸写——FormKit 取不到名字，返回 undefined；
//    ② 被引用的字段没有显式 `id`——节点 id 是自动生成的，按 name 查不到。
//    另外条件节点必须带唯一 `key`，否则切换时会复用组件实例、出现显示错乱。
{
  const settingsRaw = read('settings.yaml');
  const badGet = [...settingsRaw.matchAll(/\$get\(\s*([A-Za-z_][\w]*)\s*\)/g)].map((m) => m[1]);
  if (badGet.length) {
    fail(`settings.yaml 的 $get 参数必须加引号（${[...new Set(badGet)].join(', ')}）`);
  }
  const conditionalNodes = [];
  const allNodes = [];
  for (const group of settings?.spec?.forms ?? []) {
    const walk = (nodes) => {
      for (const node of nodes ?? []) {
        if (!node || typeof node !== 'object') continue;
        if (node.name) allNodes.push(node);
        if (node.if) conditionalNodes.push({ group: group.group, node });
        if (Array.isArray(node.children)) walk(node.children);
      }
    };
    walk(group.formSchema);
  }
  const ids = new Set(allNodes.filter((n) => n.id).map((n) => n.id));
  const names = new Set(allNodes.filter((n) => n.name).map((n) => n.name));
  const referenced = new Set();
  for (const { node } of conditionalNodes) {
    for (const m of String(node.if).matchAll(/\$get\(\s*['"]([^'"]+)['"]\s*\)/g)) referenced.add(m[1]);
  }
  for (const ref of referenced) {
    if (!names.has(ref)) fail(`settings.yaml 的条件引用了不存在的字段：${ref}`);
    else if (!ids.has(ref)) fail(`settings.yaml 的字段 ${ref} 被条件引用，必须加显式 id: ${ref}`);
  }
  const keyCount = new Map();
  for (const { node } of conditionalNodes) {
    const k = node.key ?? node.name;
    keyCount.set(k, (keyCount.get(k) ?? 0) + 1);
    if (!node.key) fail(`settings.yaml 条件节点 ${node.name} 缺少唯一 key`);
  }
  for (const [k, n] of keyCount) if (n > 1) fail(`settings.yaml 条件节点的 key 重复：${k}`);
}

/* ==========================================================================
   头像尺寸统一（2026-12-09）：qlogo 头像一律 s=160。
   48px 卡片头像在 2 倍屏只需 96px；s=640 单张约 117KB，全量成员首屏能吃 4MB+。
   模板层必须先把插件写入的 s=640 归一到 s=160（不能只改模板拼的 fallback，
   因为 member.spec.avatar 本身就是带 s=640 的完整 URL）；JS 生成点也直接用 s=160。
   ========================================================================== */
const seoTpl = read('templates/modules/seo.html');
const overlaysTpl = read('templates/modules/member-overlays.html');
const avatarScript = read('src/js/modules/avatar.js');
const searchScript = read('src/js/modules/site-search.js');
const err404Script = read('src/err404/err404.js');
for (const [label, src] of [['成员卡', cardsTemplate], ['SEO 结构化数据', seoTpl], ['工牌成员池', overlaysTpl]]) {
  if (!src.includes("'s=160'")) fail(`${label}头像 fallback 必须直接用 s=160`);
  if (!src.includes("#strings.replace(") || !src.includes("'qlogo.cn'")) {
    fail(`${label}必须先把已存 avatar 里的 qlogo s=640 归一为 s=160`);
  }
}
/* 站内搜索弹层改为首次打开懒加载公开接口，头像归一从模板搬到 site-search.js */
if (!searchScript.includes("'s=160'") || !searchScript.includes("'qlogo.cn'") || !searchScript.includes("'s=640'")) {
  fail('站内搜索脚本必须把 qlogo 头像 s=640 归一为 s=160');
}
if (!avatarScript.includes("'&s=160'")) fail('defaultQqAvatar 必须产出 s=160');
if (!err404Script.includes("'&s=160'") || !err404Script.includes('s=640/g')) {
  fail('工牌头像必须产出 s=160，并把成员池已存的 s=640 归一');
}

/* ==========================================================================
   首页成员区服务端裁剪（2026-12-09）：无 pinned 且限数量时只渲染 member_limit 张，
   不再把全量成员（38 张卡 + 工牌数据）塞进 HTML 靠 CSS/JS 隐藏。
   有 pinned / 不限数量时仍全量输出，由 initGridLimit 重排置顶 + 补足。
   ========================================================================== */
if (!indexTpl.includes('memberHasPinned = ${memberPinned != null and !#lists.isEmpty(memberPinned)}')) {
  fail('首页成员区缺少 pinned 判定，无法区分「服务端裁剪」与「JS 重排」两条路径');
}
if (!indexTpl.includes('memberNoLimit = ${memberLimit <= 0}')) {
  fail('首页成员区缺少不限数量判定');
}
if (!indexTpl.includes('groupOffset + mStat.index) < memberLimit')) {
  fail('首页成员区必须按跨分组全局序号裁剪到 member_limit');
}
if (!indexTpl.includes('memberHasPinned or memberNoLimit or (groupOffset + mStat.index) < memberLimit')) {
  fail('首页成员区有 pinned / 不限数量时必须保留全量输出交给 JS');
}
if (!mainScript.includes('it.el.style.display = i >= remain ? \'none\' : \'\'')) {
  fail('initGridLimit 的 pinned 补足逻辑被改动，服务端裁剪的兼容前提不再成立');
}

// 模板安全门禁（借鉴 Sky Blog Theme SITE-PBT）：高发 Thymeleaf 异常与样式注入静态拦截
for (const file of walk('templates', '.html')) {
  if (file.includes('/assets/')) continue;
  read(file).split('\n').forEach((line, idx) => {
    const at = `${file}:${idx + 1}`;
    if (/th:[\w-]+="[^"]*#[a-z]+\./.test(line) && !/th:[\w-]+="[^"]*\$\{/.test(line)) {
      fail(`${at} Thymeleaf 工具对象调用必须包在 \${} 内：${line.trim().slice(0, 90)}`);
    }
    if (/th:with="[^"]*<!--/.test(line)) {
      fail(`${at} th:with 属性内不得含 HTML 注释`);
    }
    if (/style="[^"]*url\(\$\{/.test(line)) {
      fail(`${at} 内联 style 的 url() 不得直接插值变量：${line.trim().slice(0, 90)}`);
    }
  });
}

/* ==========================================================================
   第三轮复检残留清零契约（HALO-007/010/011/013/134/135/183/184/206/207/208/209/226）
   ========================================================================== */
{
  const readme = read('README.md');
  const searchJs = read('src/js/modules/site-search.js');
  const highlightJs = read('src/js/modules/highlight.js');
  const submitJs = read('src/js/submit.js');
  const membersJs = read('src/js/members.js');
  const zhMessages = read('i18n/default.properties');
  const enMessages = read('i18n/en.properties');

  // HALO-007 / 281：显示字体按 unicode-range 分片，单片 < 220KB；未使用的大字体不得回归
  if (existsSync(join(root, 'src/fonts/GnWenKai.woff2')) || existsSync(join(root, 'templates/assets/css/GnWenKai.woff2'))) {
    fail('未使用的 GnWenKai.woff2（1.8MB）应移除，不得再随包分发');
  }
  for (const fontPath of [
    'src/fonts/KuaiKanShiJieTi.woff2',
    'src/fonts/KuaiKanShiJieTi-1.woff2',
    'src/fonts/KuaiKanShiJieTi-2.woff2',
  ]) {
    if (existsSync(join(root, fontPath)) && statSync(join(root, fontPath)).size > 220 * 1024) {
      fail(`${fontPath} 超过分片上限 220KB，请重新执行 tools/subset-fonts.mjs`);
    }
  }
  if (existsSync(join(root, 'templates/assets/fonts/poxiao-pixel-12px-square.woff2'))
      && statSync(join(root, 'templates/assets/fonts/poxiao-pixel-12px-square.woff2')).size > 200 * 1024) {
    fail('poxiao-pixel 字体超过 200KB 上限，请重新执行 tools/subset-fonts.mjs');
  }
  // 完整源字体随仓归档（不进安装包）+ 子集脚本 fail-closed 防二次子集化
  const subsetScript = read('tools/subset-fonts.mjs');
  for (const marker of ['SUBSET_HASHES', 'findFullSource', '_archive', 'fonts-src', '--restore', '拒绝二次子集化']) {
    if (!subsetScript.includes(marker)) fail(`tools/subset-fonts.mjs 缺少完整源防丢/恢复逻辑：${marker}（HALO-281）`);
  }
  if (!existsSync(join(root, '_archive/fonts-src/KuaiKanShiJieTi-full.woff2'))
      || !existsSync(join(root, 'docs/font-source-archive.md'))) {
    fail('缺少完整源字体随仓归档与说明文档（HALO-281）');
  }

  // HALO-010：Halo 2.27 核心 AuthorPostsRouteFactory 提供 /authors/{name} → author.html，
  // 但核心没有 /author、/search 这两个页面路由；主题自带 author.html 承接作者归档、搜索弹层承担搜索。
  if (!existsSync(join(root, 'templates/author.html'))) {
    fail('缺少 templates/author.html：Halo 核心 /authors/{name} 路由会回落到无样式默认模板');
  } else {
    // Halo v2.27.1 halo-api.jar: UrlContextListResult(prevUrl,nextUrl,page,total,items)
    // 与 ListResult(hasPrevious,hasNext,totalPages) 已核实，author.html 只应使用这些真实字段
    const authorTpl = read('templates/author.html');
    for (const field of ['posts.items', 'posts.hasPrevious()', 'posts.hasNext()', 'posts.prevUrl', 'posts.nextUrl', 'posts.totalPages', 'posts.page']) {
      if (!authorTpl.includes(field)) fail(`templates/author.html 缺少核心分页字段引用：${field}`);
    }
    // Halo v2.27.1 UserVo.spec 实有 displayName / avatar / bio（不含 email 展示，避免泄露隐私）
    for (const field of ['author?.spec?.displayName', 'author.spec.avatar', 'author.spec.bio']) {
      if (!authorTpl.includes(field)) fail(`templates/author.html 缺少核心作者字段引用：${field}`);
    }
    if (!authorTpl.includes('pubDate != null')) {
      fail('templates/author.html 发布日期必须做 null 安全处理（HALO-010）');
    }
  }
  for (const path of templates) {
    const tpl = read(path);
    for (const link of thymeleafLinks(tpl)) {
      const m = /^\/([a-z-]+)(?:[?#)]|$)/.exec(link.expr);
      if (m && (m[1] === 'author' || m[1] === 'search')) {
        fail(`${path} 链接到 Halo 核心不存在的 /${m[1]} 页面路由`);
      }
    }
  }

  // HALO-011：认证页片段由 Halo 核心 templates/gateway_fragments/common.html 提供
  // （官方 v2.27.0 / v2.27.1 源码第 1 行均定义 th:fragment="basicStaticResources"），
  // 不得改名为仓库内不存在的片段；认证页实机流程仍受无 Halo 实例约束。
  if (!read(gatewayLayoutPath).includes('gateway_fragments/common::basicStaticResources')) {
    fail('认证页布局不得移除 Halo 核心 basicStaticResources 片段引用');
  }

  // HALO-013：Halo 2.27 的 java-semver 0.10.2 不接受复合区间 ">=2.27.0 <3.0.0"，
  // 支持单表达式 ^2.27.0（等价 2.x 上界）；requires 变动时必须保持 2.27 可安装。
  if (theme.spec.requires !== '>=2.27.0' && !/^(?:>=2\.27\.0|\^2\.27\.0|\*)$/.test(theme.spec.requires)) {
    fail(`requires 必须是 Halo 2.27 java-semver 可解析的单表达式（如 ^2.27.0），实际：${theme.spec.requires}`);
  }

  // HALO-134：Halo ThemeSpec 没有 pluginDependencies 字段；依赖下限以 README 声明 +
  // 接口能力探测 + 友好降级实现，并在 theme.yaml 防止误加无效字段。
  if ('pluginDependencies' in (theme.spec || {})) {
    fail('theme.yaml 不得声明 ThemeSpec 不支持的 pluginDependencies 字段');
  }
  if (!readme.includes('plugin-post-signature') || !readme.includes('0.0.19')) {
    fail('README 缺少投稿验证码所需的 plugin-post-signature >= 0.0.19 声明');
  }
  if (!submitJs.includes('codeUnavailable') || !submitJs.includes('404') || !zhMessages.includes('submit.web.codeUnavailable')) {
    fail('投稿验证码接口缺失时必须有明确的降级提示');
  }
  // HALO-134 行为断言：版本提示必须在异步 loadChannels 的 catch 中派发，同步 if 判断是死代码
  if (!/\.catch\(function\s*\(err\)\s*\{[\s\S]*?onChannelsUnavailable\(\)\s*;\s*\}/.test(submitJs)
      || !/onChannelsUnavailable\s*=\s*function\(\)\s*\{\s*showCodeHint\(/.test(submitJs)
      || /if\s*\(\s*channelsUnavailable\s*\)\s*showCodeHint\(/.test(submitJs)) {
    fail('投稿页主动版本提示必须挂在 loadChannels 的异步 catch 中（不得用同步 if 死代码）');
  }

  // HALO-184 / 278：?purpose= 从 plugin-members 0.0.109 起支持，回显 0.0.111 起才有；
  // 缺回显降级告警，避免声明支持的 0.0.109/0.0.110 被硬判旧版。
  if (!membersJs.includes('purpose=claim') || !membersJs.includes('purpose=withdraw')) {
    fail('成员认领/撤回图形码缺少 purpose 参数');
  }
  if (!membersJs.includes('checkCaptchaPurpose(')) {
    fail('认领/撤回图形码必须通过 checkCaptchaPurpose 区分缺回显与用途错配');
  }
  if (!membersJs.includes('>= 0.0.111')) {
    fail('成员验证码版本提示必须写 >= 0.0.111（purpose 回显引入版）');
  }
  if (!membersJs.includes('members.captchaVersionOutdated') || !zhMessages.includes('members.captchaVersionOutdated') || !enMessages.includes('members.captchaVersionOutdated')) {
    fail('旧版 plugin-members 不支持 purpose 时必须给出最低版本提示');
  }
  if (!readme.includes('0.0.106')) {
    fail('README 缺少 plugin-members 版本兼容说明');
  }

  // HALO-135 / 181 / 183 / 206：搜索分组失败不吞错、数组/对象兼容、触顶有提示、超时提示不粘滞
  if (searchJs.includes('extraError')) fail('site-search.js 仍使用粘滞的 extraError 字符串（HALO-206）');
  for (const marker of ['extra.failed', 'extra.truncated', 'extra.timedOut', 'partialNotice(extra', 'clearTimedOut(extra', 'extractListItems(']) {
    if (!searchJs.includes(marker)) fail(`site-search.js 缺少搜索完整性状态标记：${marker}`);
  }

  // HALO-208 / 226：旧短 sign 一次性迁移取消（含本机记录回收）；划线列表兼容数组与分页对象
  for (const marker of ['LEGACY_SIGN_KEY', 'loadLegacySigns()', 'extractLegacySigns(', 'tryCancel(0)']) {
    if (!highlightJs.includes(marker)) fail(`highlight.js 缺少旧 sign 迁移标记：${marker}`);
  }
  if (!highlightJs.includes('Array.isArray(data)') || !highlightJs.includes('data.hasMore === true')) {
    fail('highlight.js 必须同时兼容划线列表数组与分页对象（HALO-226）');
  }
  // HALO-274 / 276 / 277 / 280：分页容错、404 静默回落、候选身份感知的取消判定
  for (const marker of ['partial = true', 'truncated = true', 'hl.partialRemote', 'shouldAnnouncePartialRemote(', 'buildCancelCandidates(', 'acceptCancelResult(', 'cancelReflectedInRemote(']) {
    if (!highlightJs.includes(marker) && !zhMessages.includes(marker) && !enMessages.includes(marker)) {
      fail(`highlight.js / i18n 缺少划线分页与取消判定标记：${marker}`);
    }
  }

  // HALO-136 / 272 / 273：后台设置页迁移提示 + 离线/在线旧结构检测 + 一键无损迁移
  if (!read('settings.yaml').includes('tools/migrate-theme-settings.mjs --check')) {
    fail('settings.yaml 缺少老配置迁移提示文案（HALO-136）');
  }
  const migrateScript = read('tools/migrate-theme-settings.mjs');
  for (const marker of ['--config-file', '--check', '自动备份', '新组已有值不覆盖']) {
    if (!migrateScript.includes(marker)) fail(`迁移脚本缺少旧配置检测/保护能力：${marker}`);
  }
  if (!migrateScript.includes('{ ...current, data: nextData }') || /\.\.\.\s*current\.json\b/.test(migrateScript)) {
    fail('迁移脚本在线写回必须保留完整 ConfigMap 响应体（不得用 current.json，HALO-272）');
  }
  if (!migrateScript.includes('process.exit(args.check && detectedLegacy ? 2 : 0)')) {
    fail('迁移脚本 --check 退出码必须按是否检出老结构决定（HALO-273）');
  }
  // HALO-136：渲染期启动检测，站长不看设置页也能看到老配置迁移指引
  const pageLayoutSource = read('templates/modules/layout.html');
  for (const marker of ['legacyCfg=', 'class="legacy-settings-banner"', '#{settings.legacyNotice}']) {
    if (!pageLayoutSource.includes(marker)) fail(`layout 缺少老配置启动检测标记：${marker}（HALO-136）`);
  }
  if (!read('src/css/main.css').includes('.legacy-settings-banner')) {
    fail('主样式缺少老配置迁移提示样式（HALO-136）');
  }

  // HALO-007 回归：错误页（404）渲染时 _templateId 为 null，#strings.startsWith 会抛异常
  for (const line of pageLayoutSource.split('\n')) {
    if (line.includes('#strings.startsWith(_templateId') && !line.includes('_templateId != null and')) {
      fail('layout 的 #strings.startsWith(_templateId, ...) 必须带 _templateId != null 守卫（否则 404 页 500）');
    }
  }
  // HALO-007 回归：分包条件必须覆盖插件模板前缀（plugin:<插件>:<模板>）与自定义单页模板，
  // 否则 /members、/submit、/claim、/links 等页整包样式不加载，卡片与表单版面会崩
  for (const marker of [
    'PluginMembers:members',
    'PluginPostSignature:submit',
    'singlePage?.spec?.template',
    "tplCustom == 'page_goodnight.html'",
    "tplCustom == 'page_claim.html'",
    "th:if=\"${cssMembers}\"",
    "th:if=\"${cssClaim}\"",
    "th:if=\"${cssSubmit}\"",
  ]) {
    if (!pageLayoutSource.includes(marker)) fail(`layout 按页分包缺少模板识别标记：${marker}（HALO-007）`);
  }

  // HALO-209：CHANGELOG 0.2.61 的「清零收尾」口径以本仓 docs/fix-table-status.md 为准
  if (!existsSync(join(root, 'docs/fix-table-status.md'))) {
    fail('缺少 docs/fix-table-status.md（澄清 0.2.61 修复总表口径）');
  }
}

if (failures.length) {
  console.error(`主题检查失败（${failures.length} 项）：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}

console.log(`主题检查通过：${templates.length} 个模板，${contracts.length} 组插件契约${built ? '，构建产物已验证' : ''}`);
