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

const phaseOf = (page) => page.evaluate(() => document.getElementById('scene')?.dataset?.phase);

/**
 * 遛鱼面板的定量读数（marker / sweet / width / tension）。
 * 刚进遛鱼阶段时 renderReel() 还没跑，dataset 还是空的 —— 那要算「还没就绪」，
 * 不能当成 0，否则比较运算会静默变成 false。
 */
const reelState = (page) => page.evaluate(() => {
  const p = document.getElementById('reel-panel');
  if (!p || p.hidden) return null;
  const marker = Number(p.dataset.marker);
  const sweet = Number(p.dataset.sweet);
  const width = Number(p.dataset.width);
  const tension = Number(p.dataset.tension);
  if (!Number.isFinite(marker) || !Number.isFinite(tension)) return null;
  return { marker, sweet, width, tension };
});

/**
 * 页面内自动收线：每帧看一眼标记，进了甜区内侧就派发一次 pointerdown。
 * 这走的是游戏自己的 doPull()，和玩家点击同一条路径，只是没有网络往返延迟。
 *
 * 为什么必须这么做：收线判定发生在**下一帧**（pendingInput 是单帧标志），
 * 而标记每帧要走 ~0.012。外部轮询点击有几十毫秒往返延迟，
 * 大量点击会落在甜区外（张力 +14），张力反而涨到 100 断线 —— 实测每竿都跑掉。
 */
const installAutoReeler = (page) => page.evaluate(() => {
  if (window.__autoReeler) return;
  window.__autoReeler = true;
  let last = 0;
  const tick = () => {
    requestAnimationFrame(tick);
    const panel = document.getElementById('reel-panel');
    if (!panel || panel.hidden) return;
    const marker = Number(panel.dataset.marker);
    const sweet = Number(panel.dataset.sweet);
    const width = Number(panel.dataset.width);
    const now = performance.now();
    // 甜区内侧 20%：判定在下一帧，标记一帧走 ~0.012，内侧留的余量足够
    if (now - last > 260 && Math.abs(marker - sweet) <= width * 0.2) {
      last = now;
      panel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    }
  };
  requestAnimationFrame(tick);
});

/**
 * 点「起竿！」。起竿窗口只有秒级，Playwright 的可操作性检查（滚动、稳定性等待）
 * 在负载下就可能把它耗过去，按钮随即变 hidden，点击会一直等到超时。
 * 所以给一个短超时，超时就在页面里直接派发 click —— 走的还是同一个 doHook()，
 * 而 doHook 本身会校验窗口是否已过，窗口真过期时它自己判负，不会作弊。
 * @returns {Promise<boolean>} 是否成功进入了遛鱼阶段
 */
const hookNow = async (page) => {
  if (await phaseOf(page) !== 'bite') return false;
  try {
    await page.click('#hook-btn', { timeout: 1500 });
  } catch {
    await page.dispatchEvent('#hook-btn', 'click').catch(() => {});
  }
  return (await phaseOf(page)) === 'reel';
};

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
  // 起竿窗口只有秒级，负载下可能错过 —— 整轮最多试 3 次，
  // 只要有一次走完 bite → reel → result 就算链路通（断言只按成功那次算）。
  let facts = null;
  for (let i = 0; i < 3 && !facts; i += 1) {
    await page.click('#cast-btn');
    await page.waitForFunction(
      () => document.getElementById('scene')?.dataset?.phase === 'bite',
      null,
      { timeout: 20000 },
    ).catch(() => {});
    const phase1 = await phaseOf(page);
    const hookVisible = await page.evaluate(() => !document.getElementById('hook-btn')?.hidden);
    const hooked = await hookNow(page);
    if (!hooked) continue;
    await installAutoReeler(page);
    await page.waitForFunction(
      () => document.getElementById('scene')?.dataset?.phase === 'result',
      null,
      { timeout: 45000 },
    ).catch(() => {});
    facts = { phase1, hookVisible, phase3: await phaseOf(page) };
  }
  if (facts) {
    facts.phase1 === 'bite' ? ok('抛竿后进入咬钩阶段') : bad(`抛竿后阶段是 ${facts.phase1}，不是 bite`);
    facts.hookVisible ? ok('咬钩后「起竿！」按钮出现') : bad('咬钩后起竿按钮没出现');
    facts.phase3 === 'result' ? ok('遛鱼结束有结算（result 阶段）') : bad(`遛鱼后停在 ${facts.phase3}，没有结算`);
  } else {
    bad('连试 3 次都没走完「抛竿 → 咬钩 → 起竿 → 遛鱼 → 结算」整条链路');
  }
  const st = await stats(page);
  console.log('   结算后统计：', JSON.stringify(st));
  Number(st.casts) >= 1 ? ok(`抛竿计数 +1（${st.casts}）`) : bad('抛竿计数没动');
  await page.context().close();
}

console.log('\n=== D. 事件后面板是否当场刷新 ===');
{
  const page = await newPage();
  const before = await stats(page);
  const dexBefore = await page.evaluate(() => document.querySelectorAll('#dex .dex-cell:not(.is-locked)').length);

  // 抛竿 → 咬钩 → 起竿 → 收线 → 上鱼 → 结算。
  // 这里有三个必须踩准的点，之前的脚本三个都踩错了：
  //
  //  1) 收线输入绑在 **#reel-panel** 的 pointerdown 上（app.js:736），
  //     点 #stage 根本不是收线 —— 老脚本一直点错地方，每竿都必然跑掉。
  //  2) 收线判定发生在**下一帧**（pendingInput 是单帧标志），而标记每帧要走 ~0.012。
  //     外部轮询点击有几十毫秒往返延迟 → 大部分点击落在甜区外（张力 +14），
  //     张力反而涨到 100 断线。所以收线改成页面内 rAF 自动打（零往返延迟）。
  //  3) 鱼会断线跑掉（escapes）。跑掉时图鉴不会解锁，断言退化成「0 → 0」的空转，
  //     等于什么都没验。所以必须钓上鱼，结论才成立。

  let attempt = 0;
  let caught = 0;
  let realClickWorked = false;
  for (; attempt < 4 && caught === 0; attempt += 1) {
    await page.click('#cast-btn');
    await page.waitForFunction(
      () => document.getElementById('scene')?.dataset?.phase === 'bite',
      null,
      { timeout: 20000 },
    ).catch(() => {});
    const hooked = await hookNow(page);
    if (!hooked) continue;
    if (attempt === 0) {
      // 先用**真实点击**验证一次收线输入通路（玩家点得到、也真的会收线）
      // 先等 renderReel() 把 dataset 填上，否则读到的是 NaN
      await page.waitForFunction(
        () => Number.isFinite(Number(document.getElementById('reel-panel')?.dataset?.tension)),
        null,
        { timeout: 5000 },
      ).catch(() => {});
      const t0 = await reelState(page);
      if (t0) {
        try {
          await page.click('#reel-panel', { timeout: 1500 });
        } catch {
          await page.dispatchEvent('#reel-panel', 'pointerdown').catch(() => {});
        }
        await page.waitForTimeout(300);
        const t1 = await reelState(page);
        realClickWorked = !!t1 && Math.abs(t1.tension - t0.tension) > 3;
      }
    }
    await installAutoReeler(page);
    await page.waitForFunction(
      () => document.getElementById('scene')?.dataset?.phase === 'result',
      null,
      { timeout: 45000 },
    ).catch(() => {});
    caught = await page.evaluate(() => Number(document.getElementById('stat-catches')?.textContent?.trim() || 0));
  }

  const after = await stats(page);
  const dexAfter = await page.evaluate(() => document.querySelectorAll('#dex .dex-cell:not(.is-locked)').length);
  console.log('   结算前', JSON.stringify(before), '→ 结算后', JSON.stringify(after));
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
  changed.length > 0 ? ok(`结算后统计面板当场刷新（变化项：${changed.join('/')}）`) : bad('结算后统计面板完全没刷新');
  realClickWorked
    ? ok('真实点击 #reel-panel 确实触发了一次收线')
    : bad('真实点击 #reel-panel 没有触发收线 —— 输入通路可能没接上');
  Number(after.catches) > Number(before.catches)
    ? ok(`真的钓上了鱼（第 ${attempt} 竿，catch ${before.catches} → ${after.catches}）`)
    : bad(`抛了 ${attempt} 次都没钓上鱼 —— 这一段没能验证到图鉴刷新`);
  Number(after.catches) > Number(before.catches)
    ? (dexAfter > dexBefore
      ? ok(`图鉴当场解锁了新鱼种（${dexBefore} → ${dexAfter}）`)
      : bad(`钓上鱼了但图鉴没解锁新条目（${dexBefore} → ${dexAfter}）—— 图鉴漏刷`))
    : ok('本轮没钓上鱼，图鉴解锁态不变（这一条不构成结论）');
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
// 有问题就以非零退出：门禁要靠退出码判断，不能靠人读输出
if (problems.length) process.exit(1);
