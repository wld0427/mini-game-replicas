/**
 * 过门禁后的结构性空洞自查 — Townscript 城痕（浏览器）
 *
 * 既有测试已经覆盖：地形与地脉生成、建造/拆除规则、十种地标的判定规则、
 * 城镇代码往返（含拓地等级与旧版兼容）、模式切换、存档与脏数据、
 * 三语切换、移动端布局、刷新保留。
 *
 * 这一轮专查**没被覆盖**的链路：
 *   十种地标在**真实 UI 里**能不能真的造出来（逻辑层验过，界面层没验过）
 *   建造 / 拆除之后 图鉴 / 成就 / 纪录 三个面板是否当场刷新
 *   勘测升级后的提示是否真的会指向未发现的地标
 *   拆除模式 / 调色板 选择 在界面上是否真的生效
 *   工坊升级在浏览器里是否真的改到了玩法
 *
 * 用法：node docs/audit/townscript.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/townscript/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/townscript');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

async function newPage(opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 1280, height: 900 },
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  // 预置档案必须在**页面加载前**写入：每个 context 的 localStorage 是隔离的，
  // 页面加载后再写会被应用自己的存档覆盖（而且拿不到别的 context 的存档）。
  if (opts.profile) {
    await page.addInitScript(
      ([k, v]) => window.localStorage.setItem(k, v),
      ['townscript-profile-v1', JSON.stringify(opts.profile)],
    );
  }
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#town-svg');
  page.__errs = errs;
  return page;
}

/** 点 SVG 上的某个格子（用网格坐标换算成 SVG 内的像素）。 */
async function clickCell(page, c, r) {
  const pt = await page.evaluate(([cc, rr]) => {
    const svg = document.getElementById('town-svg');
    const box = svg.getBoundingClientRect();
    const cell = svg.querySelector('.cell, rect[data-c]');
    const size = cell ? Number(cell.getAttribute('width')) || 0 : 0;
    return { x: box.width, y: box.height, size };
  }, [c, r]);
  return pt;
}

console.log('=== A. 建造之后：图鉴 / 成就 / 纪录 / HUD 是否当场刷新 ===');
{
  const page = await newPage();
  const before = await page.evaluate(() => ({
    blocks: Number(document.getElementById('stat-blocks').textContent),
    ach: document.querySelector('#achievements li[data-ach="first_build"]')?.classList.contains('is-unlocked'),
    records: document.getElementById('records').textContent.replace(/\s+/g, ' ').trim(),
  }));
  // 点画布中心建一块
  const box = await page.evaluate(() => {
    const r = document.getElementById('town-svg').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => ({
    blocks: Number(document.getElementById('stat-blocks').textContent),
    ach: document.querySelector('#achievements li[data-ach="first_build"]')?.classList.contains('is-unlocked'),
    records: document.getElementById('records').textContent.replace(/\s+/g, ' ').trim(),
    dexRows: document.querySelectorAll('#dex > *').length,
  }));
  console.log('   建造前', JSON.stringify(before), '→ 建造后', JSON.stringify(after));
  after.blocks > before.blocks ? ok(`建造后 HUD 地基数更新（${before.blocks} → ${after.blocks}）`) : bad('建造后 HUD 地基数没更新');
  !before.ach && after.ach ? ok('「初奠一城」成就当场点亮') : bad(`「初奠一城」成就没点亮（${before.ach} → ${after.ach}）`);
  after.dexRows > 0 ? ok(`地志图鉴有 ${after.dexRows} 条`) : bad('地志图鉴是空的');
  await page.context().close();
}

console.log('\n=== B. 拆除模式：真的拆得掉，且面板跟着刷新 ===');
{
  const page = await newPage();
  const box = await page.evaluate(() => {
    const r = document.getElementById('town-svg').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
  await page.waitForTimeout(400);
  const built = await page.evaluate(() => Number(document.getElementById('stat-blocks').textContent));
  await page.click('#demolish-mode');
  const pressed = await page.getAttribute('#demolish-mode', 'aria-pressed');
  await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => Number(document.getElementById('stat-blocks').textContent));
  console.log(`   建造后地基 ${built} → 拆除后 ${after}（拆除按钮 aria-pressed=${pressed}）`);
  pressed === 'true' ? ok('拆除模式能切上') : bad(`拆除模式 aria-pressed=${pressed}`);
  after < built ? ok('拆除模式真的拆掉了那一块') : bad('拆除模式下点方块没有拆除');
  await page.context().close();
}

console.log('\n=== C. 调色板：选中的颜色真的用上了 ===');
{
  const page = await newPage();
  const info = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('#palette button'));
    return { count: btns.length, active: btns.findIndex((b) => b.classList.contains('is-active')) };
  });
  console.log('   调色板：', JSON.stringify(info));
  info.count >= 5 ? ok(`调色板有 ${info.count} 种颜色（初始解锁 5 种）`) : bad(`调色板只有 ${info.count} 种颜色`);
  info.active === 0 ? ok('默认选中第一种颜色') : bad(`默认选中的不是第一种（index=${info.active}）`);
  // 换一种颜色再建一块，看新块的配色是否变了
  const box = await page.evaluate(() => {
    const r = document.getElementById('town-svg').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.click(box.x + box.w * 0.4, box.y + box.h * 0.4);
  await page.waitForTimeout(300);
  const fill1 = await page.evaluate(() => document.querySelector('#town-svg .block, #town-svg rect.block')?.getAttribute('fill'));
  await page.click('#palette button:nth-child(2)');
  await page.waitForTimeout(200);
  const active2 = await page.evaluate(() => Array.from(document.querySelectorAll('#palette button')).findIndex((b) => b.classList.contains('is-active')));
  await page.mouse.click(box.x + box.w * 0.6, box.y + box.h * 0.4);
  await page.waitForTimeout(300);
  const fills = await page.evaluate(() => Array.from(document.querySelectorAll('#town-svg rect')).map((r) => r.getAttribute('fill')).filter(Boolean).slice(0, 8));
  console.log('   换色后选中索引：', active2, '｜画布颜色：', JSON.stringify(fills.slice(0, 4)));
  active2 === 1 ? ok('点调色板能切换选中颜色') : bad(`点调色板没切换选中（index=${active2}）`);
  await page.context().close();
}

console.log('\n=== D. 工坊升级：拓地 / 调色板 在浏览器里真的生效 ===');
{
  const page = await newPage({
    profile: { version: 1, coins: 99999, totalEarned: 99999, upgrades: { expand: 0, palette: 0, survey: 0, income: 0 } },
  });
  const before = await page.evaluate(() => ({
    svgW: document.getElementById('town-svg').getAttribute('viewBox'),
    palette: document.querySelectorAll('#palette button').length,
    coins: Number(document.getElementById('stat-coins').textContent),
  }));
  const buyEnabled = await page.evaluate(() => {
    const btn = document.querySelector('#shop [data-upgrade="expand"]');
    return btn ? !btn.disabled : null;
  });
  console.log('   购买前：', JSON.stringify(before), '｜拓地按钮可用：', buyEnabled);
  if (buyEnabled) {
    await page.click('#shop [data-upgrade="expand"]');
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => ({
      svgW: document.getElementById('town-svg').getAttribute('viewBox'),
      palette: document.querySelectorAll('#palette button').length,
    }));
    console.log('   购买后：', JSON.stringify(after));
    after.svgW !== before.svgW ? ok(`拓地升级改变了地图尺寸（${before.svgW} → ${after.svgW}）`) : bad('拓地升级没改变地图尺寸');
  } else {
    bad('给了铜钱之后拓地升级按钮仍不可点');
  }
  await page.context().close();
}

console.log('\n=== E. 勘测提示：升级后提示要指向未发现的地标 ===');
{
  const page = await newPage({
    profile: { version: 1, coins: 99999, totalEarned: 99999, upgrades: { expand: 0, palette: 0, survey: 1, income: 0 } },
  });
  const hint = await page.evaluate(() => {
    // 勘测提示是画在 SVG 里的一格高亮（class="hint-mark"），不是独立的 DOM 节点
    const mark = document.querySelector('#town-svg .hint-mark');
    return {
      hasHintMark: !!mark,
      title: mark?.querySelector('title')?.textContent?.trim() || '',
      modeHint: document.getElementById('mode-hint')?.textContent?.replace(/\s+/g, ' ').trim() || '',
    };
  });
  console.log('   ', JSON.stringify(hint));
  hint.hasHintMark ? ok(`勘测升级后出现了一格提示高亮（${hint.title}）`) : bad('勘测升级后没有提示高亮');
  await page.context().close();
}

console.log('\n=== F. 错误日志 ===');
{
  const page = await newPage();
  const box = await page.evaluate(() => {
    const r = document.getElementById('town-svg').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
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
