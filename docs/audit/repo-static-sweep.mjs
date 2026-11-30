#!/usr/bin/env node
/**
 * 全仓静态体检 — i18n 键与 DOM id 的「静默失效」扫描
 *
 * 背景：这两轮过门禁后自查，我在 4 款游戏里反复撞见同一类洞，
 * 它们都不会让任何测试变红，只会让界面上某个数字/文案悄悄不动：
 *
 *   ① **i18n 键不存在**：代码写 `s.coin_value`，文案表里却只有 `coins`
 *      → 三语文案各少一个键，或某语言漏译（zh 有、ja 没有）。
 *   ② **DOM id 对不上**：`const dom = { statMisses: el('stat-misses') }`
 *      但 index.html 里没有这个 id → `el()` 返回 null → 后续 `dom.statMisses.textContent = …`
 *      静默抛错或什么都不发生（这一条在 angler 的统计栏上真实发生过）。
 *
 * 这个扫描器是纯静态的（读源码 + 查字符串），不跑浏览器，所以快且能覆盖全仓。
 *
 * 用法：node docs/audit/repo-static-sweep.mjs
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

/** 每款游戏的文案表位置与语言块顺序。 */
const LANGS = ['zh', 'en', 'ja'];

const problems = [];
const notes = [];
const bad = (m) => { problems.push(m); console.log('  ✗', m); };
const note = (m) => { notes.push(m); console.log('  ·', m); };

/**
 * 抽出 `{ zh: {...}, en: {...}, ja: {...} }` 形态文案表的每种语言的键集合。
 * @param {string} text
 */
function extractLangKeys(text) {
  const out = new Map();
  for (const lang of LANGS) {
    const re = new RegExp(`(?:^|[\\s{,])${lang}\\s*:\\s*\\{`, 'm');
    const m = re.exec(text);
    if (!m) { out.set(lang, null); continue; }
    // 从该语言块开始，括号配平后取键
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

async function auditGame(slug) {
  console.log(`\n── ${slug} ──`);
  const gameDir = path.join(repoRoot, 'games', slug);
  const appJs = await readFile(path.join(gameDir, 'assets', 'app.js'), 'utf8');
  // 有些游戏把文案表内联在 app.js 里（ripple-song），没有单独的 assets/i18n.js
  let i18nJs = appJs;
  try {
    i18nJs = await readFile(path.join(gameDir, 'assets', 'i18n.js'), 'utf8');
  } catch {
    /* 用 app.js 里的内联表 */
  }
  const html = await readFile(path.join(gameDir, 'index.html'), 'utf8');

  /* ① i18n 键：代码里用到的 vs 文案表里有的 */
  const langKeys = extractLangKeys(i18nJs);
  const used = new Set();
  for (const m of appJs.matchAll(/\bs\.([a-zA-Z_][\w]*)/g)) used.add(m[1]);
  for (const m of appJs.matchAll(/getStrings\(lang\)\.([a-zA-Z_][\w]*)/g)) used.add(m[1]);
  for (const m of appJs.matchAll(/getStrings\(lang\)\[['"]\[?([a-zA-Z_][\w]*)[\]']\]?/g)) used.add(m[1]);
  for (const m of appJs.matchAll(/\bs\[['"`]([a-zA-Z_][\w]*)['"`]\]/g)) used.add(m[1]);
  // 模板里用 s[`tier_${id}`] 这类动态键，跳过
  used.delete('tier');

  for (const lang of LANGS) {
    const keys = langKeys.get(lang);
    if (!keys) { bad(`文案表里找不到 ${lang} 语言块`); continue; }
    const missing = [...used].filter((k) => !keys.has(k));
    if (missing.length) bad(`${lang} 文案表缺少键：${missing.join(', ')}`);
    else note(`${lang}：代码用到的 ${used.size} 个键全部存在`);
  }
  // 三语键集是否一致
  const sets = LANGS.map((l) => langKeys.get(l)).filter(Boolean);
  if (sets.length === 3) {
    const union = new Set([...sets[0], ...sets[1], ...sets[2]]);
    for (const [i, lang] of LANGS.entries()) {
      const miss = [...union].filter((k) => !sets[i].has(k));
      if (miss.length) bad(`${lang} 相对其它语言缺少 ${miss.length} 个键：${miss.slice(0, 8).join(', ')}${miss.length > 8 ? ' …' : ''}`);
    }
  }

  /* ② index.html 里的 data-i18n 键是否都在文案表里 */
  const zhKeys = langKeys.get('zh') || new Set();
  const htmlI18n = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  const missingHtml = [...new Set(htmlI18n)].filter((k) => !zhKeys.has(k));
  if (missingHtml.length) bad(`index.html 的 data-i18n 指向不存在的键：${missingHtml.join(', ')}`);
  else note(`index.html 的 ${new Set(htmlI18n).size} 个 data-i18n 键全部存在`);

  /* ③ DOM id：app.js 里 el('x') 引用的 id 是否都在 index.html 里 */
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const refs = new Set([...appJs.matchAll(/\bel\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]));
  const missingIds = [...refs].filter((id) => !htmlIds.has(id));
  const dead = [];
  const active = [];
  for (const id of missingIds) {
    // 这个 id 除了在 dom 映射里之外还有没有真正被使用？
    const uses = appJs.split(new RegExp(`dom\\.${id}\\b`)).length - 1;
    if (uses > 0) active.push(id); else dead.push(id);
  }
  if (active.length) bad(`app.js 用了 index.html 里不存在的 id（el() 返回 null → 运行时抛错）：${active.join(', ')}`);
  else note('app.js 引用的 DOM id 全部存在');
  if (dead.length) note(`dom 映射里有 ${dead.length} 个死引用（id 不存在也没被使用，属于遗留死代码）：${dead.join(', ')}`);

  /* ③b 动态键族：`s[`upgrade_${kind}`]` 这种静态扫不到，要按实际的 id 展开 */
  let dataJs = '';
  try {
    dataJs = await readFile(path.join(gameDir, 'assets', 'data.js'), 'utf8');
  } catch {
    /* 没有就跳过 */
  }
  if (dataJs) {
    const upIds = new Set();
    // 只认 UPGRADES 对象本身的键（不能把 ELEMENTS / MATERIALS 也当成升级项）
    const upBlock = /export const UPGRADES = \{([\s\S]*?)\n\};/.exec(dataJs);
    if (upBlock) {
      for (const m of upBlock[1].matchAll(/^\s{2}([a-zA-Z_][\w]*):\s*\{/gm)) upIds.add(m[1]);
    }
    for (const m of dataJs.matchAll(/^export const UPGRADE_IDS = \[([^\]]*)\]/gm)) {
      for (const q of m[1].matchAll(/'([^']+)'/g)) upIds.add(q[1]);
    }
    if (upIds.size) {
      for (const lang of LANGS) {
        const keys = langKeys.get(lang);
        if (!keys) continue;
        const miss = [];
        for (const id of upIds) {
          if (!keys.has(`upgrade_${id}`)) miss.push(`upgrade_${id}`);
          if (!keys.has(`upgrade_${id}_desc`)) miss.push(`upgrade_${id}_desc`);
        }
        if (miss.length) bad(`${lang} 缺少升级相关文案键：${miss.join(', ')}`);
        else note(`${lang}：${upIds.size} 项升级的名称与说明文案都齐`);
      }
    }
  }

  /* ④ 反过来：index.html 里有 id 但从没人用（可能是死元素） */
  const unused = [...htmlIds].filter((id) => !refs.has(id) && !appJs.includes(`'${id}'`) && !appJs.includes(`"${id}"`));
  if (unused.length > 6) note(`index.html 有 ${unused.length} 个 id 没被 app.js 引用（可能是纯样式钩子）：${unused.slice(0, 6).join(', ')}…`);
}

const games = await readdir(path.join(repoRoot, 'games'));
for (const g of games.sort()) {
  if (!g.startsWith('.')) await auditGame(g);
}

console.log('\n════ 结论 ════');
if (problems.length) {
  console.log(`发现 ${problems.length} 个问题：`);
  for (const p of problems) console.log(' - ' + p);
} else {
  console.log('✓ 全仓 i18n 键与 DOM id 均自洽');
}
