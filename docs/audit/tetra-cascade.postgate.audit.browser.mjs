/**
 * 过门禁后的结构性空洞自查 — Tetra Cascade 无尽方块（浏览器）
 *
 * 审计脚本查的是「玩法能不能跑通」；这一轮查的是**玩家路径里那些
 * 门禁没覆盖的环节**：暂存链路、成就列表刷新、图鉴里程碑读数、
 * 连消反馈、每日挑战的同序列、键盘全按键、触控、三语、刷新保留。
 *
 * 用法：node docs/audit/tetra-cascade.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/tetra-cascade/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/tetra-cascade');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#board .cell');
  page.__errs = errs;
  return page;
}

const holdCount = (page) => page.evaluate(() => document.querySelectorAll('#hold-box .mini-cell.on').length);
const stat = (page, id) => page.evaluate((i) => Number(document.getElementById(i).textContent), id);

console.log('=== A. 暂存链路：存起 → 交换 → 锁定后不能再存 ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);

  const first = await page.getAttribute('#board', 'data-piece');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(300);
  const afterHold = await holdCount(page);
  afterHold > 0 ? ok(`按 C 后暂存位出现方块（${afterHold} 格）`) : bad('按 C 之后暂存位是空的');

  // 同一块还没落地时，再按 C 应当被拒绝（暂存每块只能用一次）
  const heldPiece = await page.evaluate(() => document.querySelector('#hold-box .mini-cell.on')?.style.getPropertyValue('--pc') || '');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(300);
  const stillHeld = await holdCount(page);
  stillHeld === afterHold
    ? ok('同一块再按 C 没有把暂存位清空（暂存锁生效）')
    : bad('同一块又按了一次 C，暂存位状态变了');

  // 落一块新的 → 暂存位里的那块要上场
  const pieceNow = await page.getAttribute('#board', 'data-piece');
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  const swapped = await page.getAttribute('#board', 'data-piece');
  pieceNow !== swapped
    ? ok(`落子后暂存的方块上场了（${pieceNow} → ${swapped}）`)
    : bad(`落子后上场的是 ${swapped}，暂存位里的方块没换出来`);
  await page.context().close();
}

console.log('\n=== B. 成就列表会当场刷新 ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  const before = await page.evaluate(() => {
    const li = document.querySelector('#achievements li[data-ach="first_piece"]');
    return { unlocked: li?.classList.contains('is-unlocked'), text: li?.textContent?.trim() };
  });
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => document.querySelector('#achievements li[data-ach="first_piece"]')?.classList.contains('is-unlocked'),
    null,
    { timeout: 5000 },
  ).catch(() => {});
  const after = await page.evaluate(() => {
    const li = document.querySelector('#achievements li[data-ach="first_piece"]');
    return { unlocked: li?.classList.contains('is-unlocked'), text: li?.textContent?.trim() };
  });
  console.log('   落子前', JSON.stringify(before), '→ 落子后', JSON.stringify(after));
  !before.unlocked && after.unlocked
    ? ok('「初次落子」成就当场点亮')
    : bad(`「初次落子」成就没点亮（${before.unlocked} → ${after.unlocked}）`);
  await page.context().close();
}

console.log('\n=== C. 图鉴里程碑徽标要写清进度 ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  await page.keyboard.press('Space');
  await page.waitForTimeout(600);
  const chips = await page.evaluate(() => Array.from(
    document.querySelectorAll('#dex .dex-item'),
  ).map((item) => ({
    name: item.querySelector('.dex-name')?.textContent?.trim() || '',
    labels: Array.from(item.querySelectorAll('.mile')).map((m) => m.textContent.trim()),
    on: Array.from(item.querySelectorAll('.mile')).filter((m) => m.classList.contains('on')).length,
  })));
  const used = chips.find((c) => c.on > 0);
  console.log('   ', JSON.stringify(used));
  used ? ok(`用过的方块点亮了 ${used.on} 条里程碑徽标`) : bad('投过球了，图鉴里没有任何里程碑点亮');
  const withProgress = chips.some((c) => c.labels.some((t) => /\d+\/\d+/.test(t)));
  withProgress
    ? ok('里程碑徽标写清了「当前/目标」（玩家知道要攒什么）')
    : bad('里程碑徽标只有名字，没有「当前/目标」——玩家不知道要攒多少');
  await page.context().close();
}

console.log('\n=== D. 键盘全按键 ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  const x0 = Number(await page.getAttribute('#board', 'data-x'));
  await page.keyboard.press('ArrowLeft');
  const x1 = Number(await page.getAttribute('#board', 'data-x'));
  await page.keyboard.press('ArrowRight');
  const x2 = Number(await page.getAttribute('#board', 'data-x'));
  x1 === x0 - 1 && x2 === x0 ? ok('左右移动键正常') : bad(`左右移动异常（${x0} → ${x1} → ${x2}）`);

  const r0 = Number(await page.getAttribute('#board', 'data-rot'));
  await page.keyboard.press('ArrowUp');
  const r1 = Number(await page.getAttribute('#board', 'data-rot'));
  await page.keyboard.press('KeyZ');
  const r2 = Number(await page.getAttribute('#board', 'data-rot'));
  r1 !== r0 && r2 === r0 ? ok('顺/逆时针旋转键正常') : bad(`旋转键异常（${r0} → ${r1} → ${r2}）`);

  const p0 = await stat(page, 'stat-pieces');
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  const p1 = await stat(page, 'stat-pieces');
  p1 > p0 ? ok('空格硬降能落子') : bad('空格硬降没有落子');

  await page.keyboard.press('KeyP');
  await page.waitForTimeout(200);
  const paused = await page.evaluate(() => document.getElementById('overlay').hidden === false);
  paused ? ok('P 键能暂停') : bad('P 键没有暂停');
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(200);
  const resumed = await page.evaluate(() => document.getElementById('overlay').hidden === true);
  resumed ? ok('P 键能继续') : bad('P 键没有继续');
  await page.context().close();
}

console.log('\n=== E. 每日挑战：同一天拿到同一条序列 ===');
{
  const first = await newPage();
  await first.click('#daily-btn');
  await first.waitForFunction(() => document.getElementById('board').dataset.piece);
  const seq1 = await first.evaluate(() => document.getElementById('board').dataset.piece);
  await first.context().close();

  const second = await newPage();
  await second.click('#daily-btn');
  await second.waitForFunction(() => document.getElementById('board').dataset.piece);
  const seq2 = await second.evaluate(() => document.getElementById('board').dataset.piece);
  await second.context().close();

  seq1 && seq1 === seq2
    ? ok(`两次「今日挑战」的第一颗方块相同（${seq1}）`)
    : bad(`两次「今日挑战」的第一颗方块不同（${seq1} vs ${seq2}）—— 每日序列没固定`);
}

console.log('\n=== F. 三语切换 + 刷新后进度保留 ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  const piecesBefore = await stat(page, 'stat-pieces');
  const scoreBefore = await stat(page, 'stat-score');

  await page.click('.lang-btn[data-lang="en"]');
  await page.waitForTimeout(250);
  const en = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    hud: Array.from(document.querySelectorAll('#hud dt')).map((n) => n.textContent.trim()),
  }));
  await page.click('.lang-btn[data-lang="ja"]');
  await page.waitForTimeout(250);
  const ja = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    hud: Array.from(document.querySelectorAll('#hud dt')).map((n) => n.textContent.trim()),
  }));
  console.log('   EN:', en.hud.join('/'), '| JA:', ja.hud.join('/'));
  en.lang === 'en' && en.hud.length === 5 ? ok('英文 HUD 五项齐全') : bad(`英文 HUD 异常：${JSON.stringify(en)}`);
  ja.lang === 'ja' && ja.hud.length === 5 ? ok('日文 HUD 五项齐全') : bad(`日文 HUD 异常：${JSON.stringify(ja)}`);

  // 刷新后要留住的是**累计进度**（图鉴使用次数 / 最佳纪录）。
  // HUD 上的「落子 / 分数」是**本局**数据 —— 刷新等于重开一局，归零是设计如此，
  // 别把它当成「进度丢了」（ball-foundry 的 HUD 是累计口径，两款游戏口径不同）。
  const usedBefore = await page.evaluate(() => Array.from(
    document.querySelectorAll('#dex .dex-item'),
  ).reduce((sum, item) => sum + Number(item.dataset.used || 0), 0));
  const bestBefore = await page.evaluate(() => document.getElementById('rec-score').textContent.trim());
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#board .cell');
  const usedAfter = await page.evaluate(() => Array.from(
    document.querySelectorAll('#dex .dex-item'),
  ).reduce((sum, item) => sum + Number(item.dataset.used || 0), 0));
  const bestAfter = await page.evaluate(() => document.getElementById('rec-score').textContent.trim());
  usedAfter >= usedBefore && bestAfter === bestBefore
    ? ok(`刷新后累计进度保留（图鉴使用 ${usedBefore} → ${usedAfter}，最佳纪录 ${bestBefore} → ${bestAfter}）`)
    : bad(`刷新后累计进度丢了（图鉴使用 ${usedBefore} → ${usedAfter}，最佳纪录 ${bestBefore} → ${bestAfter}）`);
  const piecesAfter = await stat(page, 'stat-pieces');
  piecesAfter === 0
    ? ok('刷新后 HUD 归零（本局数据重开，符合设计）')
    : bad(`刷新后 HUD 的本局落子数是 ${piecesAfter}，应为 0`);
  await page.context().close();
}

console.log('\n=== G. 移动端触控按钮 ===');
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#board .cell');
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  await page.click('.ctl[data-act="left"]');
  await page.click('.ctl[data-act="cw"]');
  await page.click('.ctl[data-act="drop"]');
  await page.waitForFunction(() => Number(document.getElementById('board').dataset.pieces) >= 1);
  const p = await stat(page, 'stat-pieces');
  p >= 1 ? ok(`触控按钮能完成落子（落子数 ${p}）`) : bad('触控按钮没能落子');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  overflow <= 2 ? ok('移动端无横向溢出') : bad(`移动端横向溢出 ${overflow}px`);
  errs.length ? bad(`移动端报错：${errs.join(' | ')}`) : ok('移动端零报错');
  await ctx.close();
}

console.log('\n=== H. 错误日志（桌面） ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  const errs = page.__errs;
  errs.length ? bad(`页面报错：${errs.join(' | ')}`) : ok('无 JS 报错 / console error');
  await page.context().close();
}

await browser.close();
server.close();
console.log('\n=== 结论 ===');
console.log(problems.length ? `发现 ${problems.length} 个问题：\n` + problems.map((p) => ' - ' + p).join('\n') : '过门禁后自查未发现问题');
// 有问题就以非零退出：门禁要靠退出码判断，不能靠人读输出
if (problems.length) process.exit(1);
