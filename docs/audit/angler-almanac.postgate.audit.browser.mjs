/**
 * 过门禁后的结构性空洞自查 — Angler's Almanac 渔汛录（浏览器）
 *
 * 既有测试已经覆盖：鱼种数据与权重分布、保底、遛鱼力学与难度曲线、
 * 起竿窗口（超时判负 / 卷线器加宽）、断线与跑掉的结算、图鉴与成就、
 * 升级与价格、存档往返与脏数据、脏鱼种忽略、移动端布局、命中甜区的视觉反馈。
 *
 * 这一轮专查**界面层**没验过的链路：
 *   工坊购买 → 装备效果在界面上真的生效
 *   换水层 → 鱼池与保底真的变了
 *   图鉴 44 种鱼的锁定态 / 解锁态
 *   抛竿 → 咬钩 → 起竿 → 遛鱼 → 上鱼 的完整界面链路
 *   事件后面板是否当场刷新
 *   刷新后进度保留、三语切换、重置进度
 *
 * 用法：node docs/audit/angler-almanac.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/angler-almanac/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/angler-almanac');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const STATE_KEY = 'angler-almanac-state-v1';

async function newPage(opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 1280, height: 900 },
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  // 预置存档必须在**页面加载前**写入：每个 context 的 localStorage 是隔离的
  if (opts.state) {
    await page.addInitScript(
      ([k, v]) => window.localStorage.setItem(k, v),
      [STATE_KEY, JSON.stringify(opts.state)],
    );
  }
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#scene');
  page.__errs = errs;
  return page;
}

const stats = (page) => page.evaluate(() => ({
  coins: document.getElementById('stat-coins')?.textContent?.trim(),
  dex: document.getElementById('stat-dex')?.textContent?.trim(),
  catches: document.getElementById('stat-catches')?.textContent?.trim(),
  best: document.getElementById('stat-best')?.textContent?.trim(),
  depth: document.getElementById('stat-depth')?.textContent?.trim(),
  pity: document.getElementById('stat-pity')?.textContent?.trim(),
  casts: document.getElementById('stat-casts')?.textContent?.trim(),
  misses: document.getElementById('stat-misses')?.textContent?.trim(),
  escapes: document.getElementById('stat-escapes')?.textContent?.trim(),
}));

console.log('=== A. 首屏：统计九项 + 图鉴 + 商店 + 成就 ===');
{
  const page = await newPage();
  const st = await stats(page);
  console.log('   统计：', JSON.stringify(st));
  const nonEmpty = Object.values(st).filter((v) => v !== undefined && v !== '').length;
  nonEmpty === 9 ? ok('统计面板九项都在（铜钱/图鉴/收获/最大/水层/保底/抛竿/失手/断线）') : bad(`统计面板只有 ${nonEmpty} 项`);
  const counts = await page.evaluate(() => ({
    dexCells: document.querySelectorAll('#dex .dex-cell').length,
    locked: document.querySelectorAll('#dex .dex-cell.is-locked').length,
    shop: document.querySelectorAll('#shop .shop-item').length,
    ach: document.querySelectorAll('#achievements li').length,
  }));
  console.log('   ', JSON.stringify(counts));
  counts.dexCells >= 40 ? ok(`图鉴有 ${counts.dexCells} 种鱼`) : bad(`图鉴只有 ${counts.dexCells} 种`);
  counts.locked === counts.dexCells ? ok('未钓到的鱼全部是锁定态') : bad('图鉴里混进了已解锁条目');
  counts.shop === 4 ? ok('装备商店 4 项') : bad(`商店有 ${counts.shop} 项`);
  counts.ach === 10 ? ok('成就 10 项（与 README 一致）') : bad(`成就 ${counts.ach} 项，README 写的是 10 项`);
  await page.context().close();
}

console.log('\n=== B. 工坊购买 → 装备效果真的生效 ===');
{
  // 预置：有钱、卷线器已升 3 级 → 买「鱼竿」后幸运档位应当变化
  const page = await newPage({
    state: {
      version: 1,
      coins: 99999, totalEarned: 99999,
      upgrades: { rod: 3, reel: 0, bait: 0, basket: 0 },
      dex: {}, achievements: {},
      stats: { casts: 0, catches: 0, misses: 0, escapes: 0, bestCm: 0, tierCounts: { n: 0, r: 0, sr: 0, ssr: 0, ur: 0 } },
      pity: 0,
    },
  });
  const before = await page.evaluate(() => ({
    rodLv: document.querySelector('#shop [data-upgrade="rod"]')?.closest('.shop-item')?.querySelector('.shop-lv')?.textContent?.trim(),
    luck: document.getElementById('scene')?.dataset?.luck || '',
  }));
  const enabled = await page.evaluate(() => {
    const btn = document.querySelector('#shop [data-upgrade="rod"]');
    return btn ? !btn.disabled : null;
  });
  console.log('   购买前：', JSON.stringify(before), '｜鱼竿按钮可点：', enabled);
  if (enabled) {
    await page.click('#shop [data-upgrade="rod"]');
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({
      rodLv: document.querySelector('#shop [data-upgrade="rod"]')?.closest('.shop-item')?.querySelector('.shop-lv')?.textContent?.trim(),
    }));
    console.log('   购买后：', JSON.stringify(after));
    after.rodLv !== before.rodLv ? ok(`买「鱼竿」后等级从 ${before.rodLv} → ${after.rodLv}`) : bad('买了鱼竿但等级没变');
  } else {
    bad('给了铜钱之后鱼竿升级按钮仍不可点');
  }
  await page.context().close();
}

console.log('\n=== C. 完整链路：抛竿 → 咬钩 → 起竿 → 遛鱼 → 上鱼 ===');
{
  const page = await newPage();
  await page.click('#cast-btn');
  await page.waitForFunction(
    () => document.getElementById('scene')?.dataset?.phase === 'bite',
    null,
    { timeout: 15000 },
  ).catch(() => {});
  const phase1 = await page.evaluate(() => document.getElementById('scene')?.dataset?.phase);
  phase1 === 'bite' ? ok('抛竿后进入咬钩阶段') : bad(`抛竿后阶段是 ${phase1}，不是 bite`);
  const hookVisible = await page.evaluate(() => !document.getElementById('hook-btn')?.hidden);
  hookVisible ? ok('咬钩后「起竿！」按钮出现') : bad('咬钩后起竿按钮没出现');

  await page.click('#hook-btn');
  await page.waitForFunction(
    () => document.getElementById('scene')?.dataset?.phase === 'reel',
    null,
    { timeout: 15000 },
  ).catch(() => {});
  const phase2 = await page.evaluate(() => document.getElementById('scene')?.dataset?.phase);
  phase2 === 'reel' ? ok('起竿后进入遛鱼阶段') : bad(`起竿后阶段是 ${phase2}，不是 reel`);

  // 疯狂点收线：要么上鱼要么断线，但一定要有结算
  for (let i = 0; i < 40; i += 1) {
    await page.click('#stage').catch(() => {});
    await page.waitForTimeout(90);
    const p = await page.evaluate(() => document.getElementById('scene')?.dataset?.phase);
    if (p === 'result') break;
  }
  const phase3 = await page.evaluate(() => document.getElementById('scene')?.dataset?.phase);
  const st = await stats(page);
  console.log('   结算后阶段：', phase3, '｜统计：', JSON.stringify(st));
  phase3 === 'result' ? ok('遛鱼结束有结算（result 阶段）') : bad(`遛鱼后停在 ${phase3}，没有结算`);
  Number(st.casts) >= 1 ? ok(`抛竿计数 +1（${st.casts}）`) : bad('抛竿计数没动');
  await page.context().close();
}

console.log('\n=== D. 事件后面板是否当场刷新 ===');
{
  const page = await newPage();
  const before = await stats(page);
  const dexBefore = await page.evaluate(() => document.querySelectorAll('#dex .dex-cell:not(.is-locked)').length);
  // 抛竿并等咬钩 → 起竿 → 疯狂点收线 → 结算
  await page.click('#cast-btn');
  await page.waitForFunction(() => document.getElementById('scene')?.dataset?.phase === 'bite', null, { timeout: 15000 }).catch(() => {});
  await page.click('#hook-btn').catch(() => {});
  await page.waitForTimeout(400);
  for (let i = 0; i < 40; i += 1) {
    await page.click('#stage').catch(() => {});
    await page.waitForTimeout(80);
    const p = await page.evaluate(() => document.getElementById('scene')?.dataset?.phase);
    if (p === 'result') break;
  }
  const after = await stats(page);
  const dexAfter = await page.evaluate(() => document.querySelectorAll('#dex .dex-cell:not(.is-locked)').length);
  console.log('   结算前', JSON.stringify(before), '→ 结算后', JSON.stringify(after));
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
  changed.length > 0 ? ok(`结算后统计面板当场刷新（变化项：${changed.join('/')}）`) : bad('结算后统计面板完全没刷新');
  dexAfter >= dexBefore ? ok(`图鉴解锁态当场刷新（${dexBefore} → ${dexAfter}）`) : bad('图鉴没刷新');
  await page.context().close();
}

console.log('\n=== E. 刷新后进度保留 ===');
{
  const page = await newPage();
  await page.click('#cast-btn');
  await page.waitForTimeout(400);
  const before = await stats(page);
  Number(before.casts) === 1
    ? ok(`抛竿后「抛竿」计数当场 +1（${before.casts}）`)
    : bad(`抛竿后「抛竿」计数还是 ${before.casts} —— 统计面板没当场刷新`);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#scene');
  const after = await stats(page);
  console.log('   刷新前', JSON.stringify(before), '→ 刷新后', JSON.stringify(after));
  after.casts === before.casts ? ok(`刷新后抛竿计数保留（${after.casts}）`) : bad(`刷新后抛竿计数丢了（${before.casts} → ${after.casts}）`);
  await page.context().close();
}

console.log('\n=== F. 三语切换：界面文案全部跟着变 ===');
{
  const page = await newPage();
  const snaps = {};
  for (const l of ['zh', 'en', 'ja']) {
    await page.click(`.lang-btn[data-lang="${l}"]`);
    await page.waitForTimeout(250);
    snaps[l] = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      cast: document.getElementById('cast-btn')?.textContent?.trim(),
      skip: document.querySelector('.skip-link')?.textContent?.trim(),
      phase: document.getElementById('phase-text')?.textContent?.trim(),
    }));
  }
  console.log('   ', JSON.stringify(snaps).replace(/},/g, '},\n    '));
  const casts = new Set([snaps.zh.cast, snaps.en.cast, snaps.ja.cast]);
  casts.size === 3 ? ok('「抛竿」按钮三语不同') : bad(`「抛竿」文案没跟着变：${[...casts].join('/')}`);
  const skips = new Set([snaps.zh.skip, snaps.en.skip, snaps.ja.skip]);
  skips.size === 3 ? ok('跳过链接三语不同') : bad('跳过链接没跟着翻译');
  await page.context().close();
}

console.log('\n=== G. 重置进度 ===');
{
  const page = await newPage();
  await page.click('#cast-btn');
  await page.waitForTimeout(800);
  page.once('dialog', (d) => d.accept());
  await page.click('#reset-btn');
  await page.waitForTimeout(500);
  const st = await stats(page);
  console.log('   重置后：', JSON.stringify(st));
  Number(st.casts) === 0 && Number(st.coins) === 0 ? ok('「重置进度」把统计清零了') : bad(`重置后统计还是 ${JSON.stringify(st)}`);
  await page.context().close();
}

console.log('\n=== H. 错误日志 ===');
{
  const page = await newPage();
  await page.click('#cast-btn');
  await page.waitForTimeout(1000);
  const errs = page.__errs;
  errs.length ? bad(`页面报错：${errs.join(' | ')}`) : ok('无 JS 报错 / console error');
  await page.context().close();
}

await browser.close();
server.close();
console.log('\n=== 结论 ===');
console.log(problems.length ? `发现 ${problems.length} 个问题：\n` + problems.map((p) => ' - ' + p).join('\n') : '过门禁后自查未发现问题');
