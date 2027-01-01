#!/usr/bin/env node
/**
 * 字体子集化（HALO-007 / HALO-281）：用 fontTools 的 pyftsubset 把大字体按 unicode-range 分片。
 *
 * 用法（在主题仓根目录）：
 *   node tools/subset-fonts.mjs                    # 基于完整源字体重新子集化
 *   node tools/subset-fonts.mjs --restore          # 从归档完整源字体恢复原字体
 *   node tools/subset-fonts.mjs --source-dir=DIR   # 指定外部完整源字体目录
 *
 * 完整源字体（不随安装包分发，pack-theme 只收 templates/**、i18n/** 与根 yaml）：
 *   _archive/fonts-src/KuaiKanShiJieTi-full.woff2  （随仓归档，SHA256 见下）
 *   .backup/fonts/                                  （本机留档，gitignore）
 *   外部独立备份目录可用 --source-dir 或 FONT_SOURCE_DIR 指定。
 * 详见 docs/font-source-archive.md。
 *
 * 防丢字形（HALO-281）：脚本绝不基于「已子集化」字体再次覆盖。若当前文件已是子集版本，
 * 且找不到完整源字体，直接报错退出（fail-closed），不会让字形继续丢失。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const root = process.cwd();
const PYSUBSET = process.env.PYFT_SUBSET || 'pyftsubset';
const args = process.argv.slice(2);
const restore = args.includes('--restore');
const sourceDirArg = args.find((a) => a.startsWith('--source-dir='));
const sourceDirs = [
  sourceDirArg ? sourceDirArg.slice('--source-dir='.length) : null,
  process.env.FONT_SOURCE_DIR || null,
  join(root, '_archive', 'fonts-src'),
  join(root, '.backup', 'fonts')
].filter(Boolean);

const ARCHIVE_DIR = join(root, '.backup', 'fonts');
const DISPLAY_SRC = 'src/fonts/KuaiKanShiJieTi.woff2';
const PIXEL_SRC = 'templates/assets/fonts/poxiao-pixel-12px-square.woff2';
const FULL_DISPLAY_HASH = '7cdc15ff00ed21c7daabb7de0fbdd1c51607bf81a86da73402f56dca87cffecb';
const SUBSET_HASHES = new Set([
  // 已分片 / 已子集化的仓内字体：不得作为子集化输入
  '442ca4a3b9b955caa3dcb4a506d00705c18544c363e5ca2e912c740c3ff69eb7',
  'ea31c818351591ab25b74dc102221a5d19ea7eed50caace869ce3341cfac5ec1',
  '7c4bad3da4d22898eff3a8aa08185416c4b29c2c57290d480fa4a87345104020',
  'bef00ed940938689e7a35c1d0a98615fd2418578324d0d05363cd632f48d646c',
  '3560227a3844d98693afd79f7533bd036b356eb2ae58516f53c4b598e6b93ac9'
]);

/* 与 src/css/main.css / src/auth/auth.css 的 @font-face unicode-range 一致（HALO-007）。 */
export const DISPLAY_RANGES = [
  { file: DISPLAY_SRC, unicode: 'U+0000-007F, U+2000-206F, U+3000-303F, U+4E00-57FF, U+FF00-FFEF', han: [0x4e00, 0x57ff], allOther: true },
  { file: 'src/fonts/KuaiKanShiJieTi-1.woff2', unicode: 'U+5800-71FF', han: [0x5800, 0x71ff], allOther: false },
  { file: 'src/fonts/KuaiKanShiJieTi-2.woff2', unicode: 'U+7200-9FFF', han: [0x7200, 0x9fff], allOther: false }
];

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function archiveName(rel) {
  return rel.replace(/[\\/]/g, '__');
}

function findFullSource(rel) {
  const wanted = archiveName(rel);
  const candidates = [
    ...(rel === DISPLAY_SRC ? [join(root, '_archive', 'fonts-src', 'KuaiKanShiJieTi-full.woff2')] : []),
    join(ARCHIVE_DIR, wanted),
    ...sourceDirs.map((dir) => join(dir, wanted)),
    ...sourceDirs.map((dir) => join(dir, basename(rel)))
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const hash = sha256(candidate);
    // 归档完整源不能是已经子集化的文件
    if (SUBSET_HASHES.has(hash) && hash !== FULL_DISPLAY_HASH) continue;
    return { path: candidate, hash: hash };
  }
  return null;
}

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
  return [...chars].sort();
}

function subset(fontFile, subsetArgs, target, extraFlags) {
  execFileSync(PYSUBSET, [
    fontFile,
    ...subsetArgs,
    '--flavor=woff2',
    '--output-file=' + target,
    ...extraFlags
  ], { stdio: 'pipe' });
}

const tmp = mkdtempSync(join(tmpdir(), 'nucma-fonts-'));
try {
  const allChars = collectText();
  const textFile = join(tmp, 'chars.txt');

  // --restore：只从完整源归档恢复，不做子集化
  if (restore) {
    for (const rel of [DISPLAY_SRC, PIXEL_SRC]) {
      const full = findFullSource(rel);
      if (!full) {
        console.log(`${rel}: 未找到完整源字体归档，跳过恢复（详见 docs/font-source-archive.md）`);
        continue;
      }
      const to = join(root, rel);
      mkdirSync(join(to, '..'), { recursive: true });
      copyFileSync(full.path, to);
      console.log(`${rel}: 已从 ${full.path} 恢复完整源字体（${statSync(to).size} B）`);
    }
  } else {
    const displayFull = findFullSource(DISPLAY_SRC);
    if (!displayFull) {
      throw new Error(
        `找不到 ${DISPLAY_SRC} 的完整源字体；当前仓内字体已是子集版本，拒绝二次子集化。\n` +
        '请将完整源字体放进 _archive/fonts-src/、.backup/fonts/ 或 --source-dir=DIR，详见 docs/font-source-archive.md'
      );
    }
    if (!existsSync(join(root, PIXEL_SRC))) {
      throw new Error(`找不到 ${PIXEL_SRC}，请先备齐完整源字体再跑 subset`);
    }

    // 首次覆盖前把完整源无损留档到本机 .backup/fonts/（gitignore，不进包）
    const archive = join(ARCHIVE_DIR, archiveName(DISPLAY_SRC));
    if (!existsSync(archive)) {
      mkdirSync(ARCHIVE_DIR, { recursive: true });
      copyFileSync(displayFull.path, archive);
      console.log(`已留档完整源字体 → ${archive}`);
    }

    // 快看世界体按 unicode-range 分 3 片：首屏只拉命中字符所在分片，最大单片 < 200KB（HALO-007）
    for (const range of DISPLAY_RANGES) {
      const chars = allChars.filter((ch) => {
        const cp = ch.codePointAt(0);
        if (range.han[0] <= cp && cp <= range.han[1]) return true;
        return range.allOther && !(cp >= 0x4e00 && cp <= 0x9fff);
      });
      writeFileSync(textFile, chars.join(''), 'utf8');
      const out = join(tmp, 'chunk.woff2');
      subset(displayFull.path, [`--text-file=${textFile}`], out, ['--no-hinting', '--layout-features=']);
      const to = join(root, range.file);
      mkdirSync(join(to, '..'), { recursive: true });
      copyFileSync(out, to);
      console.log(`${range.file}: ${statSync(to).size} B（${chars.length} 字，unicode-range ${range.unicode}）`);
    }

    // 像素字体仍按单文件子集化；仅当拿到完整源（非已子集版本）时才覆盖
    const pixelFull = findFullSource(PIXEL_SRC);
    const pixelTarget = join(root, PIXEL_SRC);
    if (pixelFull && !SUBSET_HASHES.has(pixelFull.hash)) {
      writeFileSync(textFile, allChars.join(''), 'utf8');
      const out = join(tmp, 'pixel.woff2');
      subset(pixelFull.path, [`--text-file=${textFile}`], out, ['--layout-features=']);
      const before = statSync(pixelTarget).size;
      const after = statSync(out).size;
      if (after < before) {
        const pixelArchive = join(ARCHIVE_DIR, archiveName(PIXEL_SRC));
        if (!existsSync(pixelArchive)) {
          mkdirSync(ARCHIVE_DIR, { recursive: true });
          copyFileSync(pixelTarget, pixelArchive);
        }
        copyFileSync(out, pixelTarget);
        console.log(`${PIXEL_SRC}: ${before} B → ${after} B`);
      }
    } else {
      console.log(`${PIXEL_SRC}: 未找到完整源，保留现有子集 ${statSync(pixelTarget).size} B`);
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
