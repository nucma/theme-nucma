#!/usr/bin/env node
/**
 * 字体子集化（HALO-007）：用 fontTools 的 pyftsubset 把两款大字体压到常用字范围。
 *
 * 用法（在主题仓根目录）：
 *   node tools/subset-fonts.mjs
 *
 * 字符集 = ASCII 可打印字符 + 常用标点 + GB2312 一级汉字（3755 字，覆盖 99.9% 日常中文）
 *        + 主题 i18n / 模板 / 源码里实际出现的全部字符。
 * 页面静态文案不会缺字；晚安寄语、小票昵称等用户自由输入若含生僻字，由 font-display:swap
 * 自动回落到系统字体，不会白屏。
 *
 * 产出：
 *   src/fonts/KuaiKanShiJieTi.woff2                 708KB → ~408KB（--no-hinting，仅大字号标题/画布使用，无需点阵 hinting）
 *   templates/assets/fonts/poxiao-pixel-12px-square.woff2  1.26MB → ~168KB
 * 未使用的 src/fonts/GnWenKai.woff2（1.8MB）已删除，构建不再拷贝。
 *
 * 防丢字形（HALO-007）：脚本原地覆盖字体，重跑会基于已删字形的子集继续缩。
 * 首次覆盖前把原始字体留档到 .backup/fonts/（已 gitignore），后续可随时从留档恢复重跑。
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const PYSUBSET = process.env.PYFT_SUBSET || 'pyftsubset';
const sources = [
  'src/fonts/KuaiKanShiJieTi.woff2',
  'templates/assets/fonts/poxiao-pixel-12px-square.woff2',
];

function collectText() {
  const chars = new Set();
  for (let c = 0x20; c < 0x7f; c += 1) chars.add(String.fromCharCode(c));
  for (const [from, to] of [[0x2000, 0x206f], [0x3000, 0x303f], [0xff00, 0xffef]]) {
    for (let c = from; c <= to; c += 1) chars.add(String.fromCharCode(c));
  }
  // GB2312 一级汉字区（0xB0A1 - 0xD7FE）
  const gb = new TextDecoder('gb2312', { fatal: true });
  for (let b1 = 0xb0; b1 <= 0xd7; b1 += 1) {
    for (let b2 = 0xa1; b2 <= 0xfe; b2 += 1) {
      try { chars.add(gb.decode(new Uint8Array([b1, b2]))); } catch { /* 空位 */ }
    }
  }
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (p.includes('assets/js') || p.includes('assets/css/main.css')) return [];
      return walk(p);
    }
    return [p];
  });
  for (const dir of ['i18n', 'templates', 'src']) {
    for (const file of walk(join(root, dir))) {
      if (!/\.(?:html|properties|js|css|yaml|json|ts)$/.test(file)) continue;
      for (const ch of readFileSync(file, 'utf8')) chars.add(ch);
    }
  }
  return [...chars].sort().join('');
}

const tmp = mkdtempSync(join(tmpdir(), 'nucma-fonts-'));
try {
  const textFile = join(tmp, 'chars.txt');
  writeFileSync(textFile, collectText(), 'utf8');
  const archiveDir = join(root, '.backup', 'fonts');
  for (const rel of sources) {
    const src = join(root, rel);
    if (!existsSync(src)) continue;
    const out = join(tmp, 'subset.woff2');
    const before = statSync(src).size;
    // 显示字体只用于大字号标题/画布，去掉 hinting 可省约 41%，字符集与字形一个不减
    const extra = rel.endsWith('KuaiKanShiJieTi.woff2') ? ['--no-hinting'] : [];
    execFileSync(PYSUBSET, [src, `--text-file=${textFile}`, '--flavor=woff2', `--output-file=${out}`, ...extra], { stdio: 'pipe' });
    const after = statSync(out).size;
    if (after >= before) {
      console.log(`${rel}: ${before} B（子集未变小，跳过覆盖）`);
      continue;
    }
    // 首次覆盖前留档当前文件，避免重跑无法恢复已删字形（HALO-007）
    const archive = join(archiveDir, rel.replace(/[\\/]/g, '__'));
    if (!existsSync(archive)) {
      mkdirSync(archiveDir, { recursive: true });
      copyFileSync(src, archive);
      console.log(`${rel}: 已留档原始字体 → ${archive}`);
    }
    copyFileSync(out, src);
    console.log(`${rel}: ${before} B → ${after} B（-${Math.round((1 - after / before) * 100)}%）`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
