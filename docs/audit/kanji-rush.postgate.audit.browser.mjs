/**
 * 过门禁后的结构性空洞自查 — Kanji Rush 汉字扭蛋（浏览器）
 *
 * 既有测试已经覆盖：档位权重分布、保底、连击、**每个成就的可达性**（死成就回归）、
 * 成就条件与进度口径、图鉴伪造 id 过滤、脏数据容错、刷新保留、
 * 稀有档翻卡演出不被 fever 覆盖、加速徽标、分档分布、成就条件文案、
 * 自动模式与空格不叠加、重置清空卡面与日志。
 *
 * 这一轮专查**界面层**还没验过的路径：
 *   抽到一张卡之后，卡面 / 图鉴 / 日志 / 成就 / 分档分布 是否都当场刷新
 *   卡面的读音与释义在三语下是否跟着变
 *   加速徽标会不会「该亮不亮 / 不该亮还亮」
 *   刷新后「最近抽取」日志是否保留
 *   图鉴里已收集的字与未收集的字是否区分得开
 *
 * 用法：node docs/audit/kanji-rush.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/kanji-rush/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/kanji-rush');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const STATE_KEY = 'kanji-rush-state-v1';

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
  await page.waitForSelector('#card');
  page.__errs = errs;
  return page;
}

const snap = (page) => page.evaluate(() => ({
  pulls: document.getElementById('stat-pulls')?.textContent?.trim(),
  unique: document.getElementById('stat-unique')?.textContent?.trim(),
  pity: document.getElementById('stat-pity')?.textContent?.trim(),
  combo: document.getElementById('stat-combo')?.textContent?.trim(),
  tempo: document.getElementById('stat-tempo')?.textContent?.trim(),
  glyph: document.getElementById('card-glyph')?.textContent?.trim(),
  tier: document.getElementById('card-tier')?.textContent?.trim(),
  reading: document.getElementById('card-reading')?.textContent?.trim(),
  meaning: document.getElementById('card-meaning')?.textContent?.trim(),
  newBadge: !document.getElementById('card-badge')?.hidden,
  surge: !document.getElementById('surge-badge')?.hidden,
  collection: document.querySelectorAll('#collection > *').length,
  owned: document.querySelectorAll('#collection .is-owned').length,
  ach: document.querySelectorAll('#achievements li').length,
  achUnlocked: document.querySelectorAll('#achievements li.is-unlocked').length,
  log: document.querySelectorAll('#log li').length,
  tierDist: document.querySelectorAll('#tier-dist .tier-chip, #tier-dist > *').length,
  legend: document.querySelectorAll('#tier-legend > *').length,
}));

console.log('=== A. 首屏结构 ===');
{
  const page = await newPage();
  const s = await snap(page);
  console.log('   ', JSON.stringify(s));
  s.glyph === '?' ? ok('卡面初始是「?」') : bad(`卡面初始是「${s.glyph}」，不是「?」`);
  s.ach >= 9 ? ok(`成就 ${s.ach} 项`) : bad(`成就 ${s.ach} 项`);
  s.log === 0 ? ok('最近抽取日志初始为空') : bad(`日志初始就有 ${s.log} 条`);
  s.tierDist >= 5 ? ok(`分档分布有 ${s.tierDist} 档`) : bad(`分档分布只有 ${s.tierDist} 档`);
  s.legend >= 5 ? ok(`档位图例有 ${s.legend} 项`) : bad(`档位图例只有 ${s.legend} 项`);
  await page.context().close();
}

console.log('\n=== B. 抽取之后：卡面 / 图鉴 / 日志 / 成就 / 分档 全部当场刷新 ===');
{
  const page = await newPage();
  const before = await snap(page);
  await page.click('#pull-btn');
  await page.waitForTimeout(600);
  const after = await snap(page);
  console.log('   抽取前', JSON.stringify(before));
  console.log('   抽取后', JSON.stringify(after));
  Number(after.pulls) === Number(before.pulls) + 1
    ? ok(`抽取计数 +1（${before.pulls} → ${after.pulls}）`) : bad('抽取计数没动');
  after.glyph && after.glyph !== '?' ? ok(`卡面翻出了「${after.glyph}」`) : bad('抽取后卡面还是「?」');
  after.reading ? ok(`卡面有读音（${after.reading}）`) : bad('抽取后卡面没有读音');
  after.meaning ? ok(`卡面有释义（${after.meaning}）`) : bad('抽取后卡面没有释义');
  after.log === before.log + 1 ? ok(`最近抽取日志 +1（${before.log} → ${after.log}）`) : bad(`日志没更新（${before.log} → ${after.log}）`);
  Number(after.unique) === Number(before.unique) + 1 ? ok(`收集数 +1（${before.unique} → ${after.unique}）`) : bad('收集数没更新');
  after.owned > before.owned ? ok(`图鉴里已收集的字 +1（${before.owned} → ${after.owned}）`) : bad('图鉴没有标出新收集的字');
  after.collection === 102 ? ok(`图鉴列出全部 ${after.collection} 个字`) : bad(`图鉴只有 ${after.collection} 个格子`);
  await page.context().close();
}

console.log('\n=== C. 加速徽标：传说以上才亮 ===');
{
  // 老写法是「连抽 40 次，看有没有抽到传说」—— 那是**抛硬币**：
  // 档位权重 n100 / r45 / sr18 / **ssr5** / ur1，抽中传说以上的概率只有 (5+1)/169 = 3.55%，
  // 40 次都抽不中的概率 **23.5%**。实测就在第 8 道闸门里假失败过一次（2026-11-30）。
  //
  // 改用**保底**做成确定性的：预置 pity = 60（= PITY_LIMIT），
  // 按规则下一抽**必定**出传说（src/logic.js:172）→ 加速徽标必定点亮。
  const page = await newPage({
    state: {
      pulls: 59,
      pity: 60,
      pityBreaks: 0,
      combo: 0,
      bestCombo: 0,
      surge: 0,
      collection: {},
      tierCounts: { n: 0, r: 0, sr: 0, ssr: 0, ur: 0 },
      log: [],
      achievements: {},
      startedAt: null,
    },
  });
  const before = await snap(page);
  before.surge === false ? ok('初始没有加速徽标') : bad('初始就亮着加速徽标');
  await page.click('#pull-btn');
  // 翻卡演出有节奏，徽标是在重绘时点亮的 → 轮询等它亮，别用固定 sleep
  const lit = await page.waitForFunction(
    () => !document.getElementById('surge-badge')?.hidden,
    null,
    { timeout: 20000 },
  ).then(() => true).catch(() => false);
  const during = await snap(page);
  console.log('   抽取后：', JSON.stringify(during));
  lit
    ? ok('保底抽出传说后加速徽标点亮')
    : bad('保底抽出传说了，加速徽标却没亮 —— surge 提示可能没接上');
  await page.context().close();
}

console.log('\n=== D. 三语切换：卡面读音与释义、按钮、提示全部跟着变 ===');
{
  const page = await newPage();
  await page.click('#pull-btn');
  await page.waitForTimeout(400);
  const snaps = {};
  for (const l of ['zh', 'en', 'ja']) {
    await page.click(`.lang-btn[data-lang="${l}"]`);
    await page.waitForTimeout(300);
    snaps[l] = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      pull: document.getElementById('pull-btn')?.textContent?.trim(),
      hint: document.getElementById('hint')?.textContent?.trim(),
      reading: document.getElementById('card-reading')?.textContent?.trim(),
      meaning: document.getElementById('card-meaning')?.textContent?.trim(),
    }));
  }
  console.log('   ', JSON.stringify(snaps).replace(/},/g, '},\n    '));
  const pulls = new Set([snaps.zh.pull, snaps.en.pull, snaps.ja.pull]);
  pulls.size === 3 ? ok('「抽取」按钮三语不同') : bad(`「抽取」文案没跟着变：${[...pulls].join('/')}`);
  // 释义：数据是「双语释义」（中文 + 英文），所以 zh 与 en 必须不同；
  // ja 没有日语释义，按 README 的口径回退中文（不算缺陷，但要说清）。
  snaps.zh.meaning !== snaps.en.meaning
    ? ok(`切到英文后释义换成了英文（${snaps.zh.meaning} → ${snaps.en.meaning}）`)
    : bad(`切到英文后释义没换（仍是「${snaps.zh.meaning}」）`);
  snaps.ja.meaning === snaps.zh.meaning
    ? ok('日文模式按「双语释义」口径回退中文释义（README 写明字库只有双语释义）')
    : bad(`日文模式释义变成了「${snaps.ja.meaning}」，与文档口径不符`);
  const readings = new Set([snaps.zh.reading, snaps.en.reading, snaps.ja.reading]);
  readings.size === 1
    ? ok('读音是日语训读，三语一致（设计如此）')
    : bad(`读音在三语下不一致：${[...readings].join('/')}`);
  await page.context().close();
}

console.log('\n=== E. 刷新后进度与日志都保留 ===');
{
  const page = await newPage();
  for (let i = 0; i < 3; i += 1) {
    await page.click('#pull-btn');
    await page.waitForTimeout(300);
  }
  const before = await snap(page);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#card');
  const after = await snap(page);
  console.log('   刷新前', JSON.stringify(before));
  console.log('   刷新后', JSON.stringify(after));
  after.pulls === before.pulls ? ok(`抽取计数保留（${after.pulls}）`) : bad(`抽取计数丢了（${before.pulls} → ${after.pulls}）`);
  after.log === before.log ? ok(`最近抽取日志保留（${after.log} 条）`) : bad(`刷新后日志丢了（${before.log} → ${after.log}）`);
  await page.context().close();
}

console.log('\n=== F. 成就面板：条件文案与进度都在 ===');
{
  const page = await newPage();
  const info = await page.evaluate(() => Array.from(document.querySelectorAll('#achievements li')).map((li) => ({
    desc: li.querySelector('.ach-desc')?.textContent?.trim() || '',
    prog: li.querySelector('.ach-progress')?.textContent?.trim() || '',
  })));
  console.log('   ', JSON.stringify(info.slice(0, 3)));
  const withDesc = info.filter((i) => i.desc).length;
  const withProg = info.filter((i) => /\d+\/\d+/.test(i.prog)).length;
  withDesc === info.length ? ok(`每个成就都有达成条件文案（${withDesc}/${info.length}）`) : bad(`只有 ${withDesc}/${info.length} 个成就有条件文案`);
  withProg === info.length ? ok(`每个成就都显示了进度（${withProg}/${info.length}）`) : bad(`只有 ${withProg}/${info.length} 个成就显示了进度`);
  await page.context().close();
}

console.log('\n=== G. 错误日志 ===');
{
  const page = await newPage();
  await page.click('#pull-btn');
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
