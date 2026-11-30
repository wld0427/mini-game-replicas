#!/usr/bin/env node
/**
 * 全仓静态体检（第二类）—— 「面板只在整块重绘时才刷新」扫描
 *
 * ⚠️ **这是辅助诊断工具，不是闸门。**
 * 2026-11-30 试过用它守住「事件路径漏刷面板」这一类缺陷，结论是**它抓不住真实案例**：
 * 静态分析只能发现「任何事件路径都不刷」的面板，而真实缺陷是
 * 「A 路径刷了、B 路径漏了」（例：ball-foundry 的投球路径刷了成就面板，
 *  落定路径没刷 → 成就解锁了但列表还是「—」）。
 * 真正守住这一类的是浏览器实证的「过门禁后自查」
 * （`docs/audit/<slug>.postgate.audit.browser.mjs`，已接进门禁当第 8 道闸门）。
 *
 * 留这个脚本是因为它仍能发现「压根没有任何事件路径刷新这个面板」这种粗错，
 * 以及它打印的调用关系图在排查时有用。
 *
 * 第一类体检（scripts/static-sweep.mjs）查的是 i18n 键与 DOM id。
 * 这一类查的是**事件路径不重绘面板**：
 *
 *   很多游戏把面板刷新收在一个 `renderAll()` 里，而事件处理函数（投球 / 熔炼 /
 *   采集 / 建造 …）只调用其中一部分。于是：事件本身改对了数据，
 *   但**面板上的数字还停在上一帧** —— 玩家看着像没生效。
 *
 * 仓库里已经因此出过 3 条真缺陷：
 *   · ball-foundry：成就解锁了，成就列表还是「—」
 *   · ripple-song：通关了，纪录面板还是「还没有通关记录」
 *   · kanji-rush：切了语言，卡面释义还停在旧语言
 *
 * 本脚本的判据：**某个 render* 函数只被 renderAll() 调用** → 它就属于
 * 「只有整块重绘才会更新」的面板，需要人工确认事件路径有没有单独刷它。
 *
 * 用法：node scripts/stale-panel-sweep.mjs
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

/**
 * 找出所有 render* 函数，以及它们各自被谁调用。
 * @param {string} src app.js 源码
 */
export function analyzeRenderCalls(src) {
  const defs = [...src.matchAll(/^function (render[A-Za-z0-9_]*)\s*\(/gm)].map((m) => m[1]);
  const callers = new Map();
  for (const fn of defs) {
    const sites = [];
    const re = new RegExp(`\\b${fn}\\s*\\(`, 'g');
    let m;
    while ((m = re.exec(src)) !== null) {
      // 跳过**定义处**本身：`function renderX(` 不是调用点。
      // （早期版本没跳过，于是定义被算成「上一个函数调用了它」，
      //   调用图整个错位，扫描器形同虚设。）
      const before = src.slice(0, m.index);
      if (/function\s+$/.test(before)) continue;
      const owner = [...before.matchAll(/^function ([A-Za-z0-9_]*)\s*\(/gm)].pop();
      sites.push(owner ? owner[1] : '(顶层)');
    }
    callers.set(fn, sites.filter((s, i, a) => a.indexOf(s) === i));
  }
  return callers;
}

/**
 * 找出**事件处理函数**：注册了 addEventListener 的具名函数，
 * 以及内部含 addEventListener 的函数（内联箭头函数的宿主）。
 * 启动函数（init/boot 之类）不算事件路径 —— 它只跑一次。
 * @param {string} src
 * @returns {Set<string>}
 */
export function eventHandlerNames(src) {
  const out = new Set();
  // 具名 handler：xxx.addEventListener('click', handlerName)
  for (const m of src.matchAll(/addEventListener\(\s*['"][^'"]+['"]\s*,\s*([A-Za-z0-9_]+)\s*[,)]/g)) out.add(m[1]);
  // 内联箭头 handler：addEventListener('click', () => { ... })
  // 箭头体里**调用到的函数**才是真正的事件路径 —— 箭头自己不属于任何具名函数。
  for (const m of src.matchAll(/addEventListener\(\s*['"][^'"]+['"]\s*,\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/g)) {
    const braceStart = src.indexOf('{', m.index + m[0].length - 1);
    let depth = 0;
    let end = braceStart;
    for (; end < src.length; end += 1) {
      if (src[end] === '{') depth += 1;
      else if (src[end] === '}') { depth -= 1; if (depth === 0) { end += 1; break; } }
    }
    const body = src.slice(braceStart, end);
    for (const call of body.matchAll(/\b([A-Za-z_][\w]*)\s*\(/g)) {
      if (call[1] !== 'if' && call[1] !== 'for' && call[1] !== 'while' && call[1] !== 'switch'
        && call[1] !== 'catch' && call[1] !== 'function') out.add(call[1]);
    }
  }
  // 内联 handler 所在宿主函数体里出现 addEventListener 的，那个宿主也算事件路径
  const fns = [...src.matchAll(/^function ([A-Za-z0-9_]*)\s*\(/gm)];
  for (let i = 0; i < fns.length; i += 1) {
    const start = fns[i].index;
    const end = i + 1 < fns.length ? fns[i + 1].index : src.length;
    if (/addEventListener\s*\(/.test(src.slice(start, end))) out.add(fns[i][1]);
  }
  return out;
}

/**
 * 从某个面板出发，沿调用关系往上走，能不能走到**事件处理函数**。
 * 能走到 → 事件路径会刷新它；走不到 → 它只会在 renderAll 时被刷新。
 * @param {Map<string,string[]>} callers 面板 → 调用它的函数列表
 * @param {string} start 起始面板
 * @param {Set<string>} renderFns 所有 render* 函数
 * @param {Set<string>} handlers 事件处理函数名
 * @returns {string[]} 能到达的事件处理函数名
 */
function eventReachers(start, callers, renderFns, handlers) {
  const seen = new Set([start]);
  const stack = [start];
  const found = new Set();
  while (stack.length) {
    const fn = stack.pop();
    for (const owner of callers.get(fn) || []) {
      if (owner === fn || seen.has(owner)) continue;
      seen.add(owner);
      if (handlers.has(owner)) { found.add(owner); continue; }
      if (!renderFns.has(owner)) continue; // 其它非渲染、非事件的函数不算路径
      stack.push(owner);
    }
  }
  return [...found];
}

const games = (await readdir(path.join(repoRoot, 'games'))).filter((g) => !g.startsWith('.'));
let flagged = 0;

async function scanAll() {
for (const g of games.sort()) {
  const file = path.join(repoRoot, 'games', g, 'assets', 'app.js');
  let src;
  try {
    src = await readFile(file, 'utf8');
  } catch {
    continue;
  }
  const callers = analyzeRenderCalls(src);
  if (!callers.size) continue;
  const renderFns = new Set(callers.keys());
  const handlers = eventHandlerNames(src);
  const only = [...callers.entries()].filter(([fn]) => eventReachers(fn, callers, renderFns, handlers).length === 0);

  console.log(`\n── ${g} ──`);
  if (!only.length) {
    console.log('  ✓ 每个面板都能从事件路径被刷新');
    continue;
  }
  for (const [fn, sites] of only) {
    flagged += 1;
    console.log(`  ? ${fn}() —— 只能经由 ${sites.join(' / ') || '(没人调用)'} 刷新`);
    console.log('      → 事件路径没有单独刷它，面板会「数据对、显示旧」');
  }
}

console.log(`\n════ 结论 ════`);
console.log(flagged
  ? `有 ${flagged} 个面板疑似只在整块重绘时刷新 —— 需要人工到浏览器里确认（脚本只能定位候选，不能定罪）`
  : '✓ 没有发现「只在整块重绘时刷新」的面板');
return flagged;
}

/* ── 命令行入口 ───────────────────────────────────────── */

if (import.meta.url === `file://${process.argv[1]}`) {
  const flagged = await scanAll();
  if (process.argv.includes('--selftest')) {
    console.log('\n════ 坏样本自测 ════');
    const file = path.join(repoRoot, 'games', 'ball-foundry', 'assets', 'app.js');
    const src = await readFile(file, 'utf8');
    // 坏样本：把事件路径里的 renderAchievements() 去掉 —— 这正是
    // 2026-11-29 真实出现过的 bug（成就解锁了但列表不刷新）。
    const broken = src.replace(/\n\s*renderAchievements\(\);(?=[\s\S]{0,400}renderRecords\(\);)/g, '');
    const callers = analyzeRenderCalls(broken);
    const renderFns = new Set(callers.keys());
    const handlers = eventHandlerNames(broken);
    const reach = eventReachers('renderAchievements', callers, renderFns, handlers);
    console.log(`  坏样本（事件路径不再刷成就列表）→ 成就面板能从事件路径到达吗：${reach.length ? '能（没抓到！）' : '不能 → 抓到了 ✓'}`);
    if (reach.length) { console.log('  ✗ 自测失败：扫描器没抓到坏样本'); process.exit(2); }
    const okReach = eventReachers('renderAchievements', callers, renderFns, handlers);
    console.log('  ✓ 坏样本自测通过');
  }
  if (flagged) process.exit(1);
}
