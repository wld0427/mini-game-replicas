#!/usr/bin/env node
/**
 * 第 9 道闸门：美术表现力（art-review）
 *
 * 「好不好看」机器判不了 —— 那部分由人按 7 维评分卡打分（见 docs/acceptance.md）。
 * 这一道闸门管的是**机器能判的三件事**，每一条都对着美术表现力基线的硬标准：
 *
 *   1. 截图（基线第四节）：4 张都在、是真 PNG、尺寸与机位对得上、
 *      **不是纯色 / 近纯色**（像素方差检测）。
 *   2. 美术方向书（基线 S1 / 第六节）：色板声明齐全（≤8 主色 + ≤2 强调色）、
 *      视觉参考锚点 3–5 个、后期链 ≥3 个 pass。
 *   3. 色板落地（S1）：src/ 与 assets/ 里出现的每一个颜色字面量都在色板内；
 *      允许「色板色 + 透明度」与灰度贴图，不允许新色相。
 *   4. 规则只有一份（基线第三节铁律）：src/logic.js 里不得出现渲染调用。
 *
 * 自证：`--selftest` 会造 4 个坏样本 + 1 个合格样本，
 * 坏样本必须**每一个都被判失败**，合格样本必须通过 —— 校验器自己不证明抓得到东西，
 * 等于没有校验器。
 *
 * 用法：
 *   node scripts/art-review.mjs                 # 检查全部在役游戏（冻结的 7 款跳过）
 *   node scripts/art-review.mjs games/foo-bar   # 只检查指定游戏
 *   node scripts/art-review.mjs --selftest      # 坏样本自测
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { classifyGame } from './lib/game-state.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

/** 交付必须有的 4 张截图（基线第四节）。 */
const REQUIRED_SHOTS = [
  { name: 'desktop-idle', kind: 'desktop' },
  { name: 'desktop-combat', kind: 'desktop' },
  { name: 'mobile-idle', kind: 'mobile' },
  { name: 'mobile-combat', kind: 'mobile' },
];

/** 扫描颜色字面量的目录（相对游戏根）。vendor 是 three.js，不算业务代码。 */
const COLOR_SCAN_DIRS = ['src', 'assets'];
const COLOR_SCAN_EXT = new Set(['.js', '.mjs', '.css', '.html']);
const VENDOR_DIR = 'vendor';

/** 基线明令禁止的裸色名（CSS 里直接写 white / black 这类）。 */
const NAMED_COLORS = [
  'white', 'black', 'red', 'blue', 'green', 'yellow', 'orange', 'purple',
  'cyan', 'magenta', 'silver', 'gold', 'gray', 'grey', 'pink', 'brown',
];

/** logic.js 里不许出现的渲染痕迹。 */
const RENDER_TOKENS = [
  'THREE', 'three/', 'WebGL', 'WebGPU', 'document.', 'window.',
  'requestAnimationFrame', 'getContext', 'createElement', 'canvas',
  'InstancedMesh', 'MeshStandardMaterial', 'MeshBasicMaterial', 'ShaderMaterial',
  'PostProcessing', 'RenderPipeline', 'bloom(', 'uniform(',
];

/* ── PNG 解码（只支持 8 位、非隔行的 RGB / RGBA，够用于截图） ── */

/**
 * @param {Buffer} buf
 * @returns {{width: number, height: number, channels: number, data: Uint8Array}}
 */
export function decodePng(buf) {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < SIG.length; i += 1) {
    if (buf[i] !== SIG[i]) throw new Error('不是 PNG（文件头不对）');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    const body = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (!width || !height) throw new Error('PNG 缺 IHDR');
  if (bitDepth !== 8) throw new Error(`不支持的位深 ${bitDepth}（只支持 8）`);
  if (interlace !== 0) throw new Error('不支持隔行 PNG');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error(`不支持的颜色类型 ${colorType}（只支持 RGB / RGBA）`);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = new Uint8Array(stride * height);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos];
    pos += 1;
    const rowStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const byte = raw[pos + x];
      const left = x >= channels ? data[rowStart + x - channels] : 0;
      const up = y > 0 ? data[rowStart + x - stride] : 0;
      const upLeft = x >= channels && y > 0 ? data[rowStart + x - stride - channels] : 0;
      let value = byte;
      if (filter === 1) value = byte + left;
      else if (filter === 2) value = byte + up;
      else if (filter === 3) value = byte + ((left + up) >> 1);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        value = byte + pred;
      }
      data[rowStart + x] = value & 0xff;
    }
    pos += stride;
  }
  return { width, height, channels, data };
}

/**
 * 图像统计：用来判「是不是纯色 / 近纯色」。
 *
 * 采样而不是全量：截图动辄上百万像素，采样 4 万点足够稳定，也快。
 *
 * @param {{width: number, height: number, channels: number, data: Uint8Array}} png
 * @returns {{distinct: number, stddev: number, dominantShare: number, samples: number}}
 */
export function imageStats(png) {
  const { width, height, channels, data } = png;
  const stepX = Math.max(1, Math.floor(width / 200));
  const stepY = Math.max(1, Math.floor(height / 200));
  const buckets = new Map();
  let n = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sqR = 0;
  let sqG = 0;
  let sqB = 0;
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // 量化到每通道 4 位：抗噪，又能把「渐变」和「纯色」区分开
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      buckets.set(key, (buckets.get(key) || 0) + 1);
      n += 1;
      sumR += r; sumG += g; sumB += b;
      sqR += r * r; sqG += g * g; sqB += b * b;
    }
  }
  const std = (sum, sq) => Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  const stddev = Math.max(std(sumR, sqR), std(sumG, sqG), std(sumB, sqB));
  let dominant = 0;
  for (const count of buckets.values()) dominant = Math.max(dominant, count);
  return {
    distinct: buckets.size,
    stddev,
    dominantShare: dominant / n,
    samples: n,
  };
}

/* ── 1. 截图 ──────────────────────────────────────────── */

/**
 * @param {string} gameDir
 * @returns {Promise<string[]>} 问题列表（空 = 通过）
 */
export async function checkShots(gameDir) {
  const issues = [];
  const dir = path.join(gameDir, 'docs', 'shots');
  for (const shot of REQUIRED_SHOTS) {
    const file = path.join(dir, `${shot.name}.png`);
    if (!existsSync(file)) {
      issues.push(`截图缺失：docs/shots/${shot.name}.png`);
      continue;
    }
    let png;
    try {
      png = decodePng(await readFile(file));
    } catch (err) {
      issues.push(`docs/shots/${shot.name}.png 读不出来：${err.message}`);
      continue;
    }
    const { width, height } = png;
    if (width < 320 || height < 320) {
      issues.push(`docs/shots/${shot.name}.png 太小：${width}×${height}`);
    }
    // 机位对不对：桌面是横的，手机是竖的 —— 防止把桌面截图当手机截图交上来
    if (shot.kind === 'desktop' && width / height < 1.2) {
      issues.push(`docs/shots/${shot.name}.png 应为横屏机位，实际 ${width}×${height}`);
    }
    if (shot.kind === 'mobile' && height / width < 1.5) {
      issues.push(`docs/shots/${shot.name}.png 应为竖屏机位，实际 ${width}×${height}`);
    }
    const stats = imageStats(png);
    // 纯色 / 近纯色判定（基线第四节「硬性禁止」）
    if (stats.distinct < 24) {
      issues.push(`docs/shots/${shot.name}.png 近似纯色：只有 ${stats.distinct} 种颜色`);
    } else if (stats.stddev < 4) {
      issues.push(`docs/shots/${shot.name}.png 近似纯色：通道标准差仅 ${stats.stddev.toFixed(2)}`);
    } else if (stats.dominantShare > 0.97) {
      issues.push(`docs/shots/${shot.name}.png 近似纯色：单一颜色占 ${(stats.dominantShare * 100).toFixed(1)}%`);
    }
  }
  return issues;
}

/* ── 2. 美术方向书 ────────────────────────────────────── */

/**
 * 从 art-direction.md 里解析出声明。
 *
 * 口径：主色 / 强调色各是一个 `###` 小节，表格里每行一个 hex；
 * 锚点与后期链各是一张表，数行数。
 *
 * @param {string} text
 * @returns {{main: string[], accent: string[], anchors: number, passes: number}}
 */
export function parseArtDirection(text) {
  const section = (heading) => {
    const start = text.indexOf(heading);
    if (start < 0) return '';
    const rest = text.slice(start + heading.length);
    const end = rest.search(/\n#{1,3}\s/);
    return end < 0 ? rest : rest.slice(0, end);
  };
  const hexes = (block) => {
    const out = [];
    for (const m of block.matchAll(/#([0-9a-fA-F]{6})\b/g)) out.push(m[0].toLowerCase());
    return out;
  };
  const rows = (block) => (block.match(/^\|\s*\d+\s*\|/gm) || []).length;
  return {
    main: hexes(section('### 主色')),
    accent: hexes(section('### 强调色')),
    anchors: rows(section('## 一、视觉参考锚点')),
    passes: rows(section('## 五、后期链')),
  };
}

/**
 * @param {string} gameDir
 * @returns {Promise<string[]>}
 */
export async function checkArtDirection(gameDir) {
  const issues = [];
  const file = path.join(gameDir, 'docs', 'art-direction.md');
  if (!existsSync(file)) {
    return ['缺少 docs/art-direction.md（基线第六节要求）'];
  }
  const text = await readFile(file, 'utf8');
  const decl = parseArtDirection(text);
  if (decl.main.length === 0) {
    issues.push('art-direction.md 没有声明主色（基线 S1）');
  } else if (decl.main.length > 8) {
    issues.push(`主色 ${decl.main.length} 个，超过上限 8`);
  }
  if (decl.accent.length === 0) {
    issues.push('art-direction.md 没有声明强调色（基线 S1）');
  } else if (decl.accent.length > 2) {
    issues.push(`强调色 ${decl.accent.length} 个，超过上限 2`);
  }
  if (decl.anchors < 3 || decl.anchors > 5) {
    issues.push(`视觉参考锚点 ${decl.anchors} 个，基线要求 3–5 个`);
  }
  if (decl.passes < 3) {
    issues.push(`后期链只声明了 ${decl.passes} 个 pass，基线 S4 要求 bloom → 色彩分级 → 暗角 → 颗粒`);
  }
  return issues;
}

/* ── 3. 色板落地 ──────────────────────────────────────── */

/** 列出要扫的文件（跳过 vendor）。 */
async function colorSourceFiles(gameDir) {
  const out = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === VENDOR_DIR || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (COLOR_SCAN_EXT.has(path.extname(entry.name))) out.push(full);
    }
  };
  for (const rel of COLOR_SCAN_DIRS) await walk(path.join(gameDir, rel));
  const html = path.join(gameDir, 'index.html');
  if (existsSync(html)) out.push(html);
  return out;
}

/**
 * 抽出一段文本里的颜色字面量。
 *
 * @param {string} text
 * @returns {Array<{kind: string, value: string, line: number}>}
 */
export function extractColors(text) {
  const found = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const lineNo = i + 1;
    for (const m of line.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
      const raw = m[0].toLowerCase();
      // 8 位 hex：前 6 位是颜色，后两位是透明度
      found.push({ kind: 'hex', value: raw.length === 9 ? raw.slice(0, 7) : raw, line: lineNo });
    }
    for (const m of line.matchAll(/\b0x([0-9a-fA-F]{6})\b/g)) {
      found.push({ kind: 'hex', value: `#${m[1].toLowerCase()}`, line: lineNo });
    }
    for (const m of line.matchAll(/\brgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
      const hex = `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
      found.push({ kind: 'rgb', value: hex, line: lineNo });
    }
    // CSS 裸色名：只看「: 名字;」这种声明值形态，避免把注释里的「gold」误判
    for (const name of NAMED_COLORS) {
      if (new RegExp(`:\\s*${name}\\b`, 'i').test(line)) {
        found.push({ kind: 'named', value: name, line: lineNo });
      }
    }
  });
  return found;
}

/**
 * @param {string} gameDir
 * @returns {Promise<string[]>}
 */
export async function checkPalette(gameDir) {
  const issues = [];
  const doc = path.join(gameDir, 'docs', 'art-direction.md');
  if (!existsSync(doc)) return ['缺少 docs/art-direction.md，无法核对色板'];
  const decl = parseArtDirection(await readFile(doc, 'utf8'));
  const allowed = new Set([...decl.main, ...decl.accent]);
  if (allowed.size === 0) return ['art-direction.md 里没有可用的色板'];
  for (const file of await colorSourceFiles(gameDir)) {
    const rel = path.relative(gameDir, file);
    const colors = extractColors(await readFile(file, 'utf8'));
    for (const color of colors) {
      if (color.kind === 'named') {
        issues.push(`${rel}:${color.line} 用了裸色名 ${color.value}（基线 S1 禁止）`);
      } else if (!allowed.has(color.value)) {
        issues.push(`${rel}:${color.line} 色板外的颜色 ${color.value}`);
      }
    }
  }
  return issues;
}

/* ── 4. 规则只有一份 ──────────────────────────────────── */

/**
 * @param {string} gameDir
 * @returns {Promise<string[]>}
 */
export async function checkLogicPurity(gameDir) {
  const issues = [];
  const file = path.join(gameDir, 'src', 'logic.js');
  if (!existsSync(file)) return ['缺少 src/logic.js'];
  const text = await readFile(file, 'utf8');
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const token of RENDER_TOKENS) {
      if (line.includes(token)) {
        issues.push(`src/logic.js:${i + 1} 出现渲染痕迹「${token}」—— 规则必须只有一份`);
      }
    }
  });
  for (const m of text.matchAll(/\bimport\s+(?:[^'"]*?\bfrom\s*)?['"]([^'"]+)['"]/g)) {
    const spec = m[1];
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      issues.push(`src/logic.js 不得 import 外部包：${spec}`);
    }
  }
  return issues;
}

/* ── 汇总 ─────────────────────────────────────────────── */

/**
 * @param {string} gameDir
 * @returns {Promise<string[]>}
 */
export async function reviewGame(gameDir) {
  const issues = [];
  issues.push(...await checkArtDirection(gameDir));
  issues.push(...await checkShots(gameDir));
  issues.push(...await checkPalette(gameDir));
  issues.push(...await checkLogicPurity(gameDir));
  return issues;
}

/* ── 自测：坏样本自证 ─────────────────────────────────── */

/** 极简 PNG 编码器（只为自测造样本用，不是渲染管线）。 */
function encodePng(width, height, fill) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const head = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(head) >>> 0);
    return Buffer.concat([len, head, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** CRC32（Node 22 自带 zlib.crc32，旧版本用查表兜底）。 */
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf);
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

const GOOD_ART_DIRECTION = `# 美术方向书

## 一、视觉参考锚点

| # | 参考 | 借鉴哪一点 |
| --- | --- | --- |
| 1 | A | a |
| 2 | B | b |
| 3 | C | c |

## 二、色板

### 主色（8）

| 变量 | hex |
| --- | --- |
| ink | \`#070b16\` |
| base1 | \`#101a30\` |
| base2 | \`#1b2b4d\` |
| base3 | \`#2d4a7c\` |
| vein | \`#46506b\` |
| nebula | \`#6b3fa0\` |
| starlight | \`#dbe6ff\` |
| enemy | \`#ff6b6b\` |

### 强调色（2）

| 变量 | hex |
| --- | --- |
| crystal | \`#7fe3ff\` |
| branch | \`#ffd166\` |

## 五、后期链

| # | pass | 参数 |
| --- | --- | --- |
| 1 | bloom | 0.7 |
| 2 | 暗角 | 0.55 |
| 3 | 颗粒 | 0.045 |
`;

const GOOD_LOGIC = `export function createGame() {
  return { time: 0 };
}
`;

const GOOD_CSS = `:root {
  --ink: #070b16;
  --crystal: #7fe3ff;
  --dim: rgba(219, 230, 255, 0.62);
}
`;

/** 造一个合格样本（可再按需破坏其中一处）。 */
async function makeFixture(root, name) {
  const dir = path.join(root, name);
  await mkdir(path.join(dir, 'docs', 'shots'), { recursive: true });
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'docs', 'art-direction.md'), GOOD_ART_DIRECTION);
  await writeFile(path.join(dir, 'src', 'logic.js'), GOOD_LOGIC);
  await writeFile(path.join(dir, 'assets', 'app.css'), GOOD_CSS);
  // 桌面横屏 / 手机竖屏，且都有明显的明暗与色相变化
  const gradient = (w, h) => encodePng(w, h, (x, y) => [
    (x * 255 / w) | 0,
    (y * 255 / h) | 0,
    ((x + y) * 255 / (w + h)) | 0,
  ]);
  await writeFile(path.join(dir, 'docs', 'shots', 'desktop-idle.png'), gradient(640, 400));
  await writeFile(path.join(dir, 'docs', 'shots', 'desktop-combat.png'), gradient(640, 400));
  await writeFile(path.join(dir, 'docs', 'shots', 'mobile-idle.png'), gradient(390, 844));
  await writeFile(path.join(dir, 'docs', 'shots', 'mobile-combat.png'), gradient(390, 844));
  return dir;
}

/**
 * 坏样本自测。
 * @returns {Promise<{ok: boolean, lines: string[]}>}
 */
export async function selftest() {
  const root = path.join(repoRoot, '.art-review-selftest');
  const lines = [];
  let ok = true;
  await rm(root, { recursive: true, force: true });
  try {
    const cases = [
      {
        name: '合格样本',
        expectPass: true,
        build: async () => makeFixture(root, 'good'),
      },
      {
        name: '纯色截图',
        expectPass: false,
        build: async () => {
          const dir = await makeFixture(root, 'solid');
          const solid = encodePng(640, 400, () => [12, 18, 34]);
          await writeFile(path.join(dir, 'docs', 'shots', 'desktop-idle.png'), solid);
          return dir;
        },
      },
      {
        name: '缺色板的 art-direction',
        expectPass: false,
        build: async () => {
          const dir = await makeFixture(root, 'nopalette');
          await writeFile(path.join(dir, 'docs', 'art-direction.md'), '# 美术方向书\n\n## 一、视觉参考锚点\n\n还没写。\n');
          return dir;
        },
      },
      {
        name: '把渲染写进 logic.js',
        expectPass: false,
        build: async () => {
          const dir = await makeFixture(root, 'render-in-logic');
          await writeFile(
            path.join(dir, 'src', 'logic.js'),
            "import * as THREE from 'three/webgpu';\n\nexport function draw(state) {\n  const mesh = new THREE.InstancedMesh(null, null, 1);\n  return mesh;\n}\n",
          );
          return dir;
        },
      },
      {
        name: '色板外的颜色写进代码',
        expectPass: false,
        build: async () => {
          const dir = await makeFixture(root, 'offpalette');
          await writeFile(path.join(dir, 'assets', 'app.css'), ':root {\n  --oops: #123456;\n}\n');
          return dir;
        },
      },
    ];
    for (const item of cases) {
      const dir = await item.build();
      const issues = await reviewGame(dir);
      const passed = issues.length === 0;
      const good = passed === item.expectPass;
      if (!good) ok = false;
      lines.push(`  ${good ? '✓' : '✗'} ${item.name} → ${passed ? '判通过' : `判失败（${issues[0]}）`}`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  return { ok, lines };
}

/* ── CLI ──────────────────────────────────────────────── */

async function main() {
  if (process.argv.includes('--selftest')) {
    const { ok, lines } = await selftest();
    console.log('第 9 道闸门自测（坏样本自证）：');
    for (const line of lines) console.log(line);
    console.log(ok ? '✓ 自测通过：坏样本全部被抓出来，合格样本通过。' : '✗ 自测未通过：校验器抓不住坏样本。');
    process.exit(ok ? 0 : 1);
  }

  const targets = process.argv.slice(2);
  let tracker = '';
  try {
    tracker = await readFile(path.join(repoRoot, 'TRACKER.md'), 'utf8');
  } catch {
    /* 读不到就当没有冻结项 */
  }
  const frozen = new Set();
  for (const line of tracker.split('\n')) {
    const m = line.match(/^\|\s*\d+\s*\|[^|]*\|[^|]*\|[^|]*\|\s*`games\/([^/]+)\/`/);
    if (m && /已交付（已冻结）/.test(line)) frozen.add(m[1]);
  }

  const entries = await readdir(path.join(repoRoot, 'games'), { withFileTypes: true });
  const all = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const scope = targets.length ? targets.map((t) => path.basename(path.resolve(t))) : all;

  let failed = false;
  let reviewed = 0;
  for (const slug of scope) {
    if (frozen.has(slug)) {
      console.log(`  ⏭ ${slug}：已交付已冻结，不追溯美术基线`);
      continue;
    }
    const dir = path.join(repoRoot, 'games', slug);
    if (!existsSync(dir)) {
      console.log(`  ✗ ${slug}：目录不存在`);
      failed = true;
      continue;
    }
    const state = (await classifyGame(dir)).state;
    if (state === 'planned') {
      console.log(`  ⏭ ${slug}：已立项未实现，还轮不到美术验收`);
      continue;
    }
    reviewed += 1;
    const issues = await reviewGame(dir);
    if (issues.length === 0) {
      console.log(`  ✓ ${slug}`);
    } else {
      failed = true;
      console.log(`  ✗ ${slug}`);
      for (const issue of issues.slice(0, 20)) console.log(`      ${issue}`);
      if (issues.length > 20) console.log(`      …… 另有 ${issues.length - 20} 条`);
    }
  }
  if (reviewed === 0) {
    console.log('  （本次范围内没有需要美术验收的游戏）');
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('art-review 自身出错：', err);
  process.exit(2);
});
