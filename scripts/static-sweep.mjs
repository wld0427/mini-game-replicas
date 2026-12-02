#!/usr/bin/env node
/**
 * 全仓静态体检 — i18n 键与 DOM id 的「静默失效」扫描
 *
 * 背景：这两轮过门禁后自查，我在 4 款游戏里反复撞见同一类洞，
 * 它们都不会让任何测试变红，只会让界面上某个数字/文案悄悄不动：
 *
 *   ① **i18n 键不存在**：代码写 `s.coin_value`，文案表里却只有 `coins`
 *      → 界面上出现 "undefined"；或某语言漏译（zh 有、ja 没有）。
 *   ② **DOM id 对不上**：`const dom = { statMisses: el('stat-misses') }`
 *      但 index.html 里没有这个 id → `el()` 返回 null → 后续赋值静默抛错或什么都不发生。
 *
 * 这个扫描器是纯静态的（读源码 + 查字符串），不跑浏览器，所以快且能覆盖全仓。
 * 2026-11-30 首次运行就抓到 2 条真缺陷（tetra-cascade 缺 `reset_confirm`、
 * townscript 缺 `toast_buy`），现已接入 `scripts/gate.mjs` 作为第 7 道闸门。
 *
 * 用法：
 *   node scripts/static-sweep.mjs            # 扫描全仓
 *   node scripts/static-sweep.mjs --selftest # 坏样本自测（证明自己抓得到东西）
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyGame } from './lib/game-state.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

/** 每款游戏的文案表语言顺序。 */
const LANGS = ['zh', 'en', 'ja'];

/**
 * 抽出 `{ zh: {...}, en: {...}, ja: {...} }` 形态文案表里每种语言的键集合。
 * @param {string} text
 * @returns {Map<string, Set<string>|null>}
 */
export function extractLangKeys(text) {
  const out = new Map();
  for (const lang of LANGS) {
    const re = new RegExp(`(?:^|[\\s{,])${lang}\\s*:\\s*\\{`, 'm');
    const m = re.exec(text);
    if (!m) { out.set(lang, null); continue; }
    let i = m.index + m[0].length - 1;
    let depth = 0;
    let end = i;
    for (; end < text.length; end += 1) {
      if (text[end] === '{') depth += 1;
      else if (text[end] === '}') { depth -= 1; if (depth === 0) { end += 1; break; } }
    }
    const block = text.slice(i, end);
    const keys = new Set();
    const keyRe = /(?:^|[{,])\s*(?:'([^']+)'|"([^"]+)"|([a-zA-Z_][\w]*))\s*:/g;
    let km;
    while ((km = keyRe.exec(block)) !== null) keys.add(km[1] || km[2] || km[3]);
    out.set(lang, keys);
  }
  return out;
}

/**
 * 扫一款游戏的源码，返回问题列表（空数组 = 自洽）。
 * 纯函数：输入源码文本，输出问题 —— 自测可以注入坏样本。
 * @param {string} slug
 * @param {{appJs: string, i18nJs: string, html: string, dataJs: string}} src
 * @returns {string[]}
 */
export function scanGame(slug, src) {
  const { appJs, i18nJs, html, dataJs, auditJs } = src;
  const out = [];
  const langKeys = extractLangKeys(i18nJs);

  /* ① 代码里用到的键 vs 文案表里有的 */
  const used = new Set();
  for (const m of appJs.matchAll(/\bs\.([a-zA-Z_][\w]*)/g)) used.add(m[1]);
  for (const m of appJs.matchAll(/getStrings\(lang\)\.([a-zA-Z_][\w]*)/g)) used.add(m[1]);
  for (const m of appJs.matchAll(/\bs\[['"`]([a-zA-Z_][\w]*)['"`]\]/g)) used.add(m[1]);
  used.delete('tier'); // `s[`tier_${id}`]` 这类动态键另行展开

  for (const lang of LANGS) {
    const keys = langKeys.get(lang);
    if (!keys) { out.push(`${slug}：文案表里找不到 ${lang} 语言块`); continue; }
    const missing = [...used].filter((k) => !keys.has(k));
    if (missing.length) out.push(`${slug}：${lang} 文案表缺少键：${missing.join(', ')}`);
  }

  /* ② 三语键集是否一致 */
  const sets = LANGS.map((l) => langKeys.get(l)).filter(Boolean);
  if (sets.length === 3) {
    const union = new Set([...sets[0], ...sets[1], ...sets[2]]);
    for (const [i, lang] of LANGS.entries()) {
      const miss = [...union].filter((k) => !sets[i].has(k));
      if (miss.length) {
        out.push(`${slug}：${lang} 相对其它语言缺少 ${miss.length} 个键：${miss.slice(0, 8).join(', ')}${miss.length > 8 ? ' …' : ''}`);
      }
    }
  }

  /* ③ index.html 的 data-i18n 键是否存在 */
  const zhKeys = langKeys.get('zh') || new Set();
  const htmlI18n = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  const missingHtml = [...new Set(htmlI18n)].filter((k) => !zhKeys.has(k));
  if (missingHtml.length) out.push(`${slug}：index.html 的 data-i18n 指向不存在的键：${missingHtml.join(', ')}`);

  /* ④ app.js 引用的 DOM id 是否存在（区分死引用与会抛错的活跃引用）
   * 注意：要按 dom 映射的**属性名**判断是否被使用 ——
   * 映射写的是 `svg: el('town-svg')`，属性名是 `svg`，不是 `town-svg`。 */
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const mapEntries = [...appJs.matchAll(/([A-Za-z_][\w]*)\s*:\s*el\(['"]([^'"]+)['"]\)/g)];
  const dead = [];
  const active = [];
  for (const [, prop, id] of mapEntries) {
    if (htmlIds.has(id)) continue;
    // 这个 dom 属性在别处被用到了吗？用到了 = el() 返回 null 后会抛错
    const uses = appJs.split(new RegExp(`\\bdom\\.${prop}\\b`)).length - 1;
    if (uses > 1) active.push(`${prop}(${id})`); else dead.push(`${prop}(${id})`);
  }
  const refs = new Set(mapEntries.map((m) => m[2]));
  if (active.length) {
    out.push(`${slug}：app.js 用了 index.html 里不存在的 id（el() 返回 null → 运行时抛错）：${active.join(', ')}`);
  }
  if (dead.length) {
    out.push(`${slug}：dom 映射里有死引用（id 不存在也没被使用，属遗留死代码）：${dead.join(', ')}`);
  }

  /* ⑤ 动态键族：`s[`upgrade_${kind}`]` 静态扫不到，要按实际 id 展开 */
  if (dataJs) {
    const upIds = new Set();
    const upBlock = /export const UPGRADES = \{([\s\S]*?)\n\};/.exec(dataJs);
    if (upBlock) {
      for (const m of upBlock[1].matchAll(/^\s{2}([a-zA-Z_][\w]*):\s*\{/gm)) upIds.add(m[1]);
    }
    for (const m of dataJs.matchAll(/^export const UPGRADE_IDS = \[([^\]]*)\]/gm)) {
      for (const q of m[1].matchAll(/'([^']+)'/g)) upIds.add(q[1]);
    }
    for (const lang of LANGS) {
      const keys = langKeys.get(lang);
      if (!keys || !upIds.size) continue;
      const miss = [];
      for (const id of upIds) {
        if (!keys.has(`upgrade_${id}`)) miss.push(`upgrade_${id}`);
        if (!keys.has(`upgrade_${id}_desc`)) miss.push(`upgrade_${id}_desc`);
      }
      if (miss.length) out.push(`${slug}：${lang} 缺少升级相关文案键：${miss.join(', ')}`);
    }
  }

  /* ⑥ 过门禁后自查脚本引用的 DOM id 是否存在
   * 自查脚本引用了游戏 HTML 里根本没有的 id 时，那条断言会**恒假**
   * （读到的永远是 undefined / 0），而且不会报任何错 ——
   * 2026-11-30 实测：ball-foundry 的「火球爆裂」断言读了 #stat-bursts，
   * 而游戏 HTML 里没有这个 id（爆裂次数根本没渲染到界面上），
   * 于是那条「爆裂路径可达」的验证等于从来没成立过。 */
  if (auditJs) {
    // 运行时可能由 JS 动态创建的 id 也要算「存在」
    const dynIds = new Set([
      ...appJs.matchAll(/\.id\s*=\s*['"]([^'"]+)['"]/g),
      ...appJs.matchAll(/setAttribute\(\s*['"]id['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((m) => m[1]));
    const known = new Set([...htmlIds, ...dynIds]);
    const auditIds = new Set();
    for (const m of auditJs.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) auditIds.add(m[1]);
    for (const m of auditJs.matchAll(/(?:querySelectorAll|querySelector|click|waitForSelector|getAttribute)\(\s*['"]#([A-Za-z][\w-]*)/g)) auditIds.add(m[1]);
    for (const m of auditJs.matchAll(/['"]#([A-Za-z][\w-]*)['"]/g)) {
      // 排除颜色字面量（'#ff8a5c'）—— 那不是 id
      if (!/^[0-9a-f]{3,8}$/i.test(m[1])) auditIds.add(m[1]);
    }
    const missingAudit = [...auditIds].filter((id) => !known.has(id));
    if (missingAudit.length) {
      out.push(`${slug}：过门禁后自查脚本引用了 index.html 里不存在的 id（断言会恒假）：${missingAudit.join(', ')}`);
    }
  }

  return out;
}

/** 读一款游戏的源码并扫描（命令行模式用）。 */
async function scanGameFromDisk(slug) {
  const gameDir = path.join(repoRoot, 'games', slug);
  const appJs = await readFile(path.join(gameDir, 'assets', 'app.js'), 'utf8');
  let i18nJs = appJs;
  try {
    i18nJs = await readFile(path.join(gameDir, 'assets', 'i18n.js'), 'utf8');
  } catch {
    /* 有些游戏把文案表内联在 app.js 里（ripple-song） */
  }
  const html = await readFile(path.join(gameDir, 'index.html'), 'utf8');
  let dataJs = '';
  try {
    dataJs = await readFile(path.join(gameDir, 'assets', 'data.js'), 'utf8');
  } catch {
    /* 没有就跳过动态键检查 */
  }
  let auditJs = '';
  try {
    auditJs = await readFile(
      path.join(repoRoot, 'docs', 'audit', `${slug}.postgate.audit.browser.mjs`),
      'utf8',
    );
  } catch {
    /* 没有自查脚本就跳过这项检查（门禁另有「每款游戏都有自查脚本」那一关） */
  }
  return scanGame(slug, { appJs, i18nJs, html, dataJs, auditJs });
}

/* ── 命令行入口 ───────────────────────────────────────── */

if (import.meta.url === `file://${process.argv[1]}`) {
  const games = (await readdir(path.join(repoRoot, 'games'))).filter((g) => !g.startsWith('.'));
  const all = [];
  for (const g of games.sort()) {
    console.log(`\n── ${g} ──`);
    // 「已立项未实现」的游戏没有 assets/app.js，直接读会 ENOENT 崩掉整个扫描器。
    // 这类目录处于立项阶段，实现类检查对它不适用 —— 跳过而不是当成错误。
    const st = await classifyGame(path.join(repoRoot, 'games', g));
    if (st.state === 'planned') {
      console.log('  ⏭ 已立项未实现 —— 跳过静态体检');
      continue;
    }
    const problems = await scanGameFromDisk(g);
    if (problems.length) {
      for (const p of problems) { console.log('  ✗', p); all.push(p); }
    } else {
      console.log('  ✓ i18n 键与 DOM id 均自洽');
    }
  }

  console.log('\n════ 结论 ════');
  if (all.length) {
    console.log(`发现 ${all.length} 个问题：`);
    for (const p of all) console.log(' - ' + p);
  } else {
    console.log('✓ 全仓 i18n 键与 DOM id 均自洽');
  }

  if (process.argv.includes('--selftest')) {
    console.log('\n════ 坏样本自测 ════');
    const dir = path.join(repoRoot, 'games', 'townscript');
    const appJs = await readFile(path.join(dir, 'assets', 'app.js'), 'utf8');
    const i18nJs = await readFile(path.join(dir, 'assets', 'i18n.js'), 'utf8');
    const html = await readFile(path.join(dir, 'index.html'), 'utf8');

    const brokenKey = i18nJs.replace(", toast_buy: '已升级'", '');
    const r1 = scanGame('townscript', { appJs, i18nJs: brokenKey, html, dataJs: '' });
    console.log(`  坏样本①（缺一个文案键）→ 抓到 ${r1.length} 条：${r1[0] || '（没抓到！）'}`);
    if (!r1.length) { console.log('  ✗ 自测失败：扫描器没抓到缺键'); process.exit(2); }

    // 注入点必须挑一个**真实存在**的 el() 调用，否则替换是空操作，样本根本没坏
    const brokenId = appJs.replace("el('town-svg')", "el('town-svg-typo')");
    const r2 = scanGame('townscript', { appJs: brokenId, i18nJs, html, dataJs: '' });
    console.log(`  坏样本②（DOM id 对不上）→ 抓到 ${r2.length} 条：${r2[0] || '（没抓到！）'}`);
    if (!r2.length) { console.log('  ✗ 自测失败：扫描器没抓到坏 id'); process.exit(2); }

    // 坏样本③：自查脚本引用了游戏 HTML 里不存在的 id → 那条断言恒假
    const badAudit = "const n = await page.evaluate(() => document.getElementById('stat-bursts').textContent);";
    const r3 = scanGame('townscript', { appJs, i18nJs, html, dataJs: '', auditJs: badAudit });
    console.log(`  坏样本③（自查脚本引用不存在的 id）→ 抓到 ${r3.length} 条：${r3[0] || '（没抓到！）'}`);
    if (!r3.length) { console.log('  ✗ 自测失败：扫描器没抓到自查脚本里的坏 id'); process.exit(2); }

    const good = scanGame('townscript', { appJs, i18nJs, html, dataJs: '' });
    if (good.length) { console.log(`  ✗ 自测失败：真实文件报了 ${good.length} 条：${good[0]}`); process.exit(2); }
    console.log('  ✓ 四项自测全部通过（抓得到坏样本、放过好样本）');
  }

  if (all.length) process.exit(1);
}
