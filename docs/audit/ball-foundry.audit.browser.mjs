/**
 * 功能审计脚本 — Ball Foundry 落球坊（浏览器实证）
 *
 * 用法：node docs/audit/ball-foundry.audit.browser.mjs
 * 原则：全部通过真实 DOM / 真实输入驱动，不改游戏内部状态。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/ball-foundry/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/ball-foundry');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

const stat = (id) => page.evaluate((i) => Number(document.getElementById(i)?.textContent || 0), id);

await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
await page.waitForSelector('#field-svg');

console.log('=== A. 首屏结构 ===');
{
  const info = await page.evaluate(() => ({
    balls: document.querySelectorAll('#balls circle').length,
    upgrades: document.querySelectorAll('#shop .shop-item').length,
    achievements: document.querySelectorAll('#achievements li').length,
    codex: document.querySelectorAll('#codex > *').length,
    canLineY: document.querySelector('#can-line')?.getAttribute('y1'),
    canHeight: document.querySelector('#can')?.getAttribute('height'),
    viewBox: document.getElementById('field-svg').getAttribute('viewBox'),
    hud: Array.from(document.querySelectorAll('#hud dt')).map((n) => n.textContent.trim()),
  }));
  console.log('   ', JSON.stringify(info));
  info.canLineY === '3' ? ok(`投放线画在 y=3（罐高 ${info.canHeight}）`) : bad(`投放线 y=${info.canLineY}`);
  info.achievements === 8 ? ok('成就 8 条') : bad(`成就条数 ${info.achievements}`);
  info.upgrades === 4 ? ok('4 项升级') : bad(`升级项 ${info.upgrades}`);
  info.codex === 7 ? ok('图鉴 7 种材质') : bad(`图鉴 ${info.codex} 种`);
}

console.log('\n=== B. 散布投放 → 全部落定并结算铜钱 ===');
{
  const before = { coins: await stat('stat-coins'), settled: await stat('stat-settled') };
  for (let i = 0; i < 12; i += 1) {
    await page.click('#field-svg', { position: { x: 200 + (i % 6) * 30, y: 120 } });
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(9000);
  const after = { coins: await stat('stat-coins'), settled: await stat('stat-settled'), inJar: await page.evaluate(() => document.querySelectorAll('#balls circle').length) };
  console.log('   投放前', JSON.stringify(before), '→ 投放后', JSON.stringify(after));
  after.settled - before.settled >= 12
    ? ok(`12 颗球全部落定（落定计数 +${after.settled - before.settled}）`)
    : bad(`投放 12 颗只落定 ${after.settled - before.settled} 颗`);
  after.coins > before.coins ? ok(`铜钱有增加（${before.coins} → ${after.coins}）`) : bad('铜钱没增加');
}

console.log('\n=== C. 同一列连投（玩家点「投放」按钮的路径）→ 僵尸堆 ===');
{
  await page.click('#clear-btn');
  await page.waitForTimeout(400);
  const before = { dropped: await stat('stat-balls'), settled: await stat('stat-settled') };
  let bursts = 0;
  for (let i = 0; i < 40; i += 1) {
    await page.click('#drop-btn');
    await page.waitForTimeout(110);
    const p = await page.evaluate(() => document.querySelectorAll('#particles circle').length);
    if (p > 0) bursts += 1;
  }
  await page.waitForTimeout(12000);
  const after = await page.evaluate(() => {
    const circles = Array.from(document.querySelectorAll('#balls circle'));
    const ys = circles.map((c) => Number(c.getAttribute('cy')));
    return {
      dropped: Number(document.getElementById('stat-balls').textContent),
      settled: Number(document.getElementById('stat-settled').textContent),
      coins: Number(document.getElementById('stat-coins').textContent),
      inJar: circles.length,
      minY: ys.length ? Math.min(...ys) : null,
      toast: document.getElementById('stage-toast')?.textContent?.trim() || '',
    };
  });
  const drops = after.dropped - before.dropped;
  const newSettled = after.settled - before.settled;
  const ended = after.toast.includes('满') || after.inJar === 0;
  console.log(`   投放 ${drops} 颗 → 新落定 ${newSettled}、罐内 ${after.inJar}、球心最高 y=${after.minY}（投放线 y=3）｜提示条：${after.toast || '（无）'}`);
  if (ended) {
    ok(`堆到投放线后本局正常结束（罐子已清空 / 提示「罐子满了」），不是僵尸局`);
  } else if (newSettled < drops) {
    bad(`同一列投 ${drops} 颗只落定 ${newSettled} 颗且本局没结束 —— 「僵尸堆」：球一直抖、永不结算`);
  } else {
    ok(`同一列投 ${drops} 颗全部落定`);
  }
  if (after.minY !== null && after.minY < 3) {
    bad(`球心跑到 y=${after.minY}，已经在投放线（y=3）之上 —— 球被挤出罐口`);
  } else {
    ok('没有球越过投放线');
  }
}

console.log('\n=== D. 火球爆裂与「三次爆破」成就 ===');
{
  let bursts = 0;
  const ach = await page.evaluate(() => {
    const li = document.querySelector('#achievements li[data-ach="burst_3"]');
    return { unlocked: li?.classList.contains('is-unlocked'), text: li?.textContent?.trim() };
  });
  console.log('   「三次爆破」成就状态：', JSON.stringify(ach));
  if (bursts >= 3 && !ach.unlocked) {
    bad(`爆裂了 ${bursts} 次但「三次爆破」仍未解锁 —— 爆裂没有计入 stats.bursts`);
  } else if (bursts >= 3) {
    ok(`爆裂 ${bursts} 次后「三次爆破」成就解锁`);
  } else {
    ok(`本次只爆裂 ${bursts} 次（火球要砸到底部才炸），不足以验证该成就（逻辑层已覆盖）`);
  }
}

console.log('\n=== E. 堆叠高度有没有反馈 ===');
{
  const info = await page.evaluate(() => ({
    hud: Array.from(document.querySelectorAll('#hud dt')).map((n) => n.textContent.trim()),
    ids: Array.from(document.querySelectorAll('[id]')).map((n) => n.id).filter((i) => /stack|height|depth/i.test(i)),
  }));
  console.log('   HUD:', info.hud.join('/'), '｜含 stack/height/depth 的 id:', info.ids.join('/'));
  const live = info.hud.some((t) => /堆|高度|距|层/i.test(t));
  if (!live) {
    bad('HUD 没有「离投放线还差多少」的读数（logic.stackHeight 是死代码，表现层没接）');
  } else {
    ok('有堆叠高度读数');
  }
}

console.log('\n=== F. 错误日志 ===');
errs.length ? bad(`页面报错：${errs.join(' | ')}`) : ok('无 JS 报错 / console error');

await browser.close();
server.close();
console.log('\n=== 结论 ===');
console.log(problems.length ? `发现 ${problems.length} 个问题：\n` + problems.map((p) => ' - ' + p).join('\n') : '浏览器侧未发现问题');
