/**
 * 过门禁后的结构性空洞自查 — Element Forge 元素熔炉（浏览器）
 *
 * 既有测试已经覆盖：合成表完整性、配方键顺序无关、同配方结果恒定、原创合成命名、
 * 搜索与空状态文案、每日灵感产物卡、拖拽入槽、链式提示、移动端布局、稀有档音阶。
 *
 * 这一轮专查两件事：
 *   ① **上一轮审计声称修好的那几条，是不是真的修好了**（审计结论本身要被验证）
 *   ② 既有测试没覆盖到的链路：熔炼后面板是否全刷新、配方手册是否全量、
 *      槽位清空、刷新后进度保留、三语下所有文案是否跟着变。
 *
 * 用法：node docs/audit/element-forge.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/element-forge/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/element-forge');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const STATE_KEY = 'element-forge-state-v1';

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
  await page.waitForSelector('#collection');
  page.__errs = errs;
  return page;
}


/**
 * 往槽位里放元素。
 * 注意：每放一次，**图鉴会整块重绘**（renderCollection → innerHTML = ''），
 * 所以必须每次重新查询再点 —— 拿着旧节点去点，事件不会冒泡到委托处理器上。
 */
async function loadTwo(page) {
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate((idx) => {
      const cs = Array.from(document.querySelectorAll('#collection .chip:not(.is-locked)'));
      if (cs[idx]) cs[idx].click();
    }, i);
    await page.waitForTimeout(200);
  }
  return page.evaluate(() => ({
    a: document.getElementById('slot-a-name')?.textContent?.trim() || '',
    b: document.getElementById('slot-b-name')?.textContent?.trim() || '',
    fuseDisabled: document.getElementById('fuse-btn')?.disabled,
  }));
}

console.log('=== A. 上一轮审计的 5 条，核实是否真的修好 ===');
{
  // A-1 B-4：配方手册只渲染最近 40 条 → 应当能渲染全部
  const recipes = {};
  for (let i = 0; i < 45; i += 1) recipes[`a${i}+b${i}`] = 'steam';
  const state = {
    version: 1, collection: {}, recipes, recipeOrder: {}, achievements: {},
    stats: { fusions: 45, discoveries: 1, improvised: 0, dailyDraws: 0, maxGen: 1, tierCounts: { n: 0, r: 0, sr: 0, ssr: 0, ur: 0 } },
    daily: { date: '', draws: 0, pity: 0, lastId: null }, startedAt: null,
  };
  const page = await newPage({ state });
  const shown = await page.evaluate(() => document.querySelectorAll('#recipes .recipe-btn').length);
  console.log(`   预置 45 条配方 → 手册渲染 ${shown} 条`);
  shown >= 45
    ? ok('配方手册渲染全部条目（不再只留 40 条）')
    : bad(`配方手册只渲染了 ${shown} 条 / 45 条 —— 「每条都记下来」的承诺在界面上没兑现`);
  await page.context().close();
}
{
  // A-2 B-8：跳过链接硬编码中文 → 三语下都要翻译
  const page = await newPage();
  const langs = {};
  for (const l of ['zh', 'en', 'ja']) {
    await page.click(`.lang-btn[data-lang="${l}"]`);
    await page.waitForTimeout(250);
    langs[l] = await page.evaluate(() => document.querySelector('.skip-link')?.textContent?.trim() || '');
  }
  console.log('   跳过链接：', JSON.stringify(langs));
  langs.zh !== langs.en && langs.en !== langs.ja && langs.zh !== langs.ja
    ? ok('跳过链接在三语下都跟着翻译')
    : bad(`跳过链接没跟着翻译：${JSON.stringify(langs)}`);
  await page.context().close();
}
{
  // A-3 B-7：词素孤儿（指向不存在的词条）
  const mod = await import('../../games/element-forge/assets/data.js');
  const orphans = Object.keys(mod.MORPH).filter((k) => !(k in mod.ELEMENTS));
  orphans.length === 0
    ? ok('词素表里没有孤儿条目')
    : bad(`词素表里还有孤儿：${orphans.join('/')}`);
}
{
  // A-4 B-5 / B-6：README 描述与实现一致
  const logic = await import('../../games/element-forge/src/logic.js');
  const maxGen = Math.max(...logic.GENERATIONS.values());
  maxGen === 10
    ? ok(`最深层确实是第 10 层（实现算出 ${maxGen}，README 这么写）`)
    : bad(`最深层是第 ${maxGen} 层，README 写的是第 10 层`);
  const readme = await import('node:fs/promises').then((fs) => fs.readFile(path.join(root, 'README.md'), 'utf8'));
  readme.includes('第 10 层') && readme.includes('神')
    ? ok('README 的层数路径写到了第 10 层（神）')
    : bad('README 的层数路径没有写到第 10 层');
  readme.includes('整体分布')
    ? ok('README 对稀有度的描述是诚实的（区分「单条固定」与「整体分布」）')
    : bad('README 仍把「单条配方的稀有度」说成随层数变化');
}

console.log('\n=== B. 熔炼之后：图鉴 / 成就 / 统计 / 配方手册 是否全刷新 ===');
{
  const page = await newPage();
  const before = await page.evaluate(() => ({
    fusions: document.querySelector('#stats')?.textContent?.replace(/\s+/g, ' ').trim() || '',
    recipes: document.querySelectorAll('#recipes .recipe-btn').length,
    ach: document.querySelector('#achievements li[data-ach="first_fusion"]')?.classList.contains('is-unlocked'),
  }));
  // 点两个已发现的元素入槽（基础元素在图鉴里）→ 熔炼
  const picked = await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('#collection button, #collection .chip'));
    const ids = chips.slice(0, 2).map((c) => c.dataset.id || c.dataset.element || '');
    return { count: chips.length, ids };
  });
  console.log('   图鉴可点条目：', picked.count, JSON.stringify(picked.ids));
  const slots = await loadTwo(page);
  console.log('   入槽状态：', JSON.stringify(slots));
  if (!slots.fuseDisabled) {
    await page.click('#fuse-btn');
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => ({
      fusions: document.querySelector('#stats')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      recipes: document.querySelectorAll('#recipes .recipe-btn').length,
      ach: document.querySelector('#achievements li[data-ach="first_fusion"]')?.classList.contains('is-unlocked'),
      result: document.getElementById('result-name')?.textContent?.trim() || '',
    }));
    console.log('   熔炼前', JSON.stringify(before), '→ 熔炼后', JSON.stringify(after));
    after.recipes > before.recipes ? ok(`配方手册当场加了一条（${before.recipes} → ${after.recipes}）`) : bad('熔炼后配方手册没更新');
    after.fusions !== before.fusions ? ok('统计面板当场刷新') : bad('熔炼后统计面板没刷新');
    after.ach ? ok('「初次熔炼」成就当场点亮') : bad('熔炼后成就没点亮');
  } else {
    bad('图鉴里找不到可点的元素条目');
  }
  await page.context().close();
}

console.log('\n=== C. 槽位：清空熔炉 / 两个相同元素 ===');
{
  const page = await newPage();
  const chips = await page.evaluate(() => document.querySelectorAll('#collection .chip, #collection button').length);
  const filled = await loadTwo(page);
  console.log('   入槽后：', JSON.stringify(filled), '｜图鉴条目', chips);
  filled.a && filled.a !== '空' ? ok('点击图鉴能把元素装进槽位') : bad('点了图鉴但槽位还是空的');
  await page.click('#clear-btn');
  await page.waitForTimeout(300);
  const cleared = await page.evaluate(() => ({
    a: document.getElementById('slot-a-name')?.textContent?.trim() || '',
    b: document.getElementById('slot-b-name')?.textContent?.trim() || '',
  }));
  cleared.a === '空' && cleared.b === '空' ? ok('「清空熔炉」把两个槽位都清了') : bad(`清空后槽位还有东西：${JSON.stringify(cleared)}`);
  await page.context().close();
}

console.log('\n=== D. 三语切换：界面文案是否全部跟着变 ===');
{
  const page = await newPage();
  const snapshots = {};
  for (const l of ['zh', 'en', 'ja']) {
    await page.click(`.lang-btn[data-lang="${l}"]`);
    await page.waitForTimeout(250);
    snapshots[l] = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      fuse: document.getElementById('fuse-btn')?.textContent?.trim() || '',
      skip: document.querySelector('.skip-link')?.textContent?.trim() || '',
      hint: document.getElementById('hint')?.textContent?.trim() || '',
    }));
  }
  console.log('   ', JSON.stringify(snapshots, null, 1).replace(/\n\s*/g, ' '));
  const fuseTexts = new Set([snapshots.zh.fuse, snapshots.en.fuse, snapshots.ja.fuse]);
  fuseTexts.size === 3 ? ok('「熔炼」按钮三语不同') : bad(`「熔炼」按钮文案没跟着变：${[...fuseTexts].join('/')}`);
  const hints = new Set([snapshots.zh.hint, snapshots.en.hint, snapshots.ja.hint]);
  hints.size === 3 ? ok('提示语三语不同') : bad('提示语没跟着变');
  await page.context().close();
}

console.log('\n=== E. 刷新后进度保留 ===');
{
  const page = await newPage();
  await loadTwo(page);
  await page.click('#fuse-btn');
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => ({
    recipes: document.querySelectorAll('#recipes .recipe-btn').length,
    stats: document.querySelector('#stats')?.textContent?.replace(/\s+/g, ' ').trim() || '',
  }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#collection');
  const after = await page.evaluate(() => ({
    recipes: document.querySelectorAll('#recipes .recipe-btn').length,
    stats: document.querySelector('#stats')?.textContent?.replace(/\s+/g, ' ').trim() || '',
  }));
  console.log('   刷新前', JSON.stringify(before), '→ 刷新后', JSON.stringify(after));
  after.recipes === before.recipes && after.stats === before.stats
    ? ok('刷新后进度保留')
    : bad(`刷新后进度丢了（配方 ${before.recipes}→${after.recipes}）`);
  await page.context().close();
}

console.log('\n=== F. 错误日志 ===');
{
  const page = await newPage();
  await loadTwo(page);
  await page.click('#fuse-btn');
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
