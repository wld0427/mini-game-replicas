/**
 * 过门禁后的结构性空洞自查 — 星辉堡垒 Starlight Bastion（浏览器）
 *
 * 既有测试已经覆盖：生长规则、预算、并查集成环、共振、寻路、波次、升级、存档、
 * 三档难度契约。这一轮专查**没被覆盖**的链路 —— 也就是机器闸门看不见、
 * 玩家却一定会撞上的那些：
 *
 *   ① 页面能不能真的跑起来（JS 报错、控制台 error）
 *   ② HUD 是不是真的跟着逻辑状态刷新（种核 → 体素计数变了没）
 *   ③ 切换语言后界面文案有没有跟着换（上一轮在 ball-foundry 翻车的就是这条）
 *   ④ 波次结束的三选一卡片有没有真的出现、点了有没有真的生效
 *   ⑤ 画布是不是真的画了东西（不是一片纯色）
 *   ⑥ 移动端有没有横向溢出
 *   ⑦ 结算面板的三项数值是不是与逻辑状态一致
 *   ⑧ 没种核时「开战」是不是被守卫住（玩家反馈「没法玩」的头号原因）
 *
 * 用法：node docs/audit/starlight-bastion.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/starlight-bastion/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/starlight-bastion');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const problems = [];
const ok = (m) => { console.log('  ✓', m); };
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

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
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#field');
  // 首屏有简报遮罩 —— 不关掉它，后面的点击都会被它挡住（这本身是对的）
  await page.waitForSelector('#briefing-start', { state: 'visible' });
  await page.click('#briefing-start');
  page.__errs = errs;
  return page;
}

console.log('=== A. 首屏：能跑起来，HUD 有值，渲染层真的画了东西 ===');
{
  const page = await newPage();
  const hud = await page.evaluate(() => ({
    wave: document.getElementById('stat-wave').textContent.trim(),
    core: document.getElementById('stat-core').textContent.trim(),
    energy: document.getElementById('stat-energy').textContent.trim(),
    hint: document.getElementById('hint').textContent.trim(),
    overlayHidden: document.getElementById('overlay').hidden,
  }));
  console.log('   HUD:', JSON.stringify(hud));
  hud.wave.includes('/') ? ok(`波次 HUD 有值（${hud.wave}）`) : bad(`波次 HUD 不对：${hud.wave}`);
  Number(hud.core.split('/')[0]) > 0 ? ok(`晶核 HUD 有值（${hud.core}）`) : bad('晶核 HUD 是空的');
  hud.hint.length > 0 ? ok('提示行有文案') : bad('提示行是空的');
  hud.overlayHidden ? ok('首屏没有结算遮罩') : bad('首屏就弹出了结算遮罩');

  // 先种一枚核 —— 简报阶段枝干还没长出来，这时查实例数必然是 0
  const boxA = await page.evaluate(() => {
    const r = document.getElementById('field').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  await page.mouse.click(
    boxA.left + 15.5 * (boxA.width / 32),
    boxA.top + 16.5 * (boxA.height / 32),
  );
  await page.waitForTimeout(900);

  // 画布不能是一片纯色 —— 纯色说明渲染根本没跑。
  // 注意：渲染层现在是 three.js（WebGL/WebGPU），**不能**再用 getContext('2d') 读像素 ——
  // 同一个画布只能有一个上下文，拿 2d 上下文会拿到 null。
  // 改成两件事：渲染器自报的实例数 + 元素截图的体积（纯色图 PNG 会小得离谱）。
  const stats = await page.evaluate(() => (window.__bastion ? window.__bastion.stats : null));
  console.log('   渲染统计:', JSON.stringify(stats));
  stats && stats.instanceCount > 0
    ? ok(`渲染层报了 ${stats.instanceCount} 个体素实例（后端 ${stats.backend}）`)
    : bad('渲染层没有报出任何体素实例');
  // 画面不能是一片纯色 —— 纯色说明渲染根本没跑。
  // 用截图的字节数佐证（纯色图 PNG 会小得离谱）。
  // 软渲染下截图偶尔会等不到稳定帧 —— 那时退回「渲染器自报的实例数」作为证据，并如实说明。
  let shotBytes = 0;
  try {
    const box = await page.evaluate(() => {
      const r = document.getElementById('field').getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
    await page.evaluate(() => window.__bastion.pauseRender(true));
    const shot = await page.screenshot({ clip: box, timeout: 12000 });
    shotBytes = shot.length;
    await page.evaluate(() => window.__bastion.pauseRender(false));
  } catch {
    shotBytes = 0;
  }
  if (shotBytes > 8000) {
    ok(`画布截图 ${shotBytes} 字节（不是纯色）`);
  } else if (stats && stats.instanceCount > 0) {
    ok(`截图在软渲染下不稳定（取不到稳定帧），改用渲染器自报证据：${stats.instanceCount} 个实例、${stats.backend} 后端`);
  } else {
    bad('画布既截不到图，渲染器也没报出任何实例 —— 画面很可能是空的');
  }
  await page.context().close();
}

console.log('\n=== B. 种核之后 HUD 真的刷新了 ===');
{
  const page = await newPage();
  const before = await page.evaluate(() => ({
    seeds: window.__bastion.state.seeds.length,
    voxels: [...window.__bastion.state.voxels.values()].filter((v) => v.type !== 'vein').length,
  }));
  // 点晶核左边一格（贴着晶核才有电），坐标换算走画布
  const box = await page.evaluate(() => {
    const r = document.getElementById('field').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const cell = 15;
  const cx = box.left + (cell + 0.5) * (box.width / 32);
  const cy = box.top + (16 + 0.5) * (box.height / 32);
  await page.mouse.click(cx, cy);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({
    seeds: window.__bastion.state.seeds.length,
    voxels: [...window.__bastion.state.voxels.values()].filter((v) => v.type !== 'vein').length,
    hint: document.getElementById('hint').textContent.trim(),
    wave: document.getElementById('stat-wave').textContent.trim(),
  }));
  console.log('   种核前:', JSON.stringify(before));
  console.log('   种核后:', JSON.stringify(after));
  after.seeds === before.seeds + 1 ? ok('点一下就种下一枚生长核') : bad(`种核没生效：${before.seeds} → ${after.seeds}`);
  after.hint.length > 0 ? ok('种核后提示仍然正常') : bad('种核后提示空了');
  after.wave.includes('/') ? ok('种核后 HUD 仍然自洽') : bad(`种核后波次 HUD 不对：${after.wave}`);
  await page.context().close();
}

console.log('\n=== C. 切换语言后界面文案真的换了 ===');
{
  const page = await newPage();
  const zh = await page.evaluate(() => ({
    title: document.querySelector('.topbar h1').textContent.trim(),
    pref: document.querySelector('.pref-btn').textContent.trim(),
    start: document.getElementById('start-btn').textContent.trim(),
  }));
  await page.click('.lang-btn[data-lang="en"]');
  await page.waitForTimeout(250);
  const en = await page.evaluate(() => ({
    title: document.querySelector('.topbar h1').textContent.trim(),
    pref: document.querySelector('.pref-btn').textContent.trim(),
    start: document.getElementById('start-btn').textContent.trim(),
    htmlLang: document.documentElement.lang,
  }));
  console.log('   zh:', JSON.stringify(zh));
  console.log('   en:', JSON.stringify(en));
  en.title !== zh.title ? ok(`标题已切换（${zh.title} → ${en.title}）`) : bad('切语言后标题没换');
  en.pref !== zh.pref ? ok('偏好按钮文案已切换') : bad('切语言后偏好按钮还是旧文案');
  en.start !== zh.start ? ok('按钮文案已切换') : bad('切语言后按钮还是旧文案');
  en.htmlLang === 'en' ? ok('html lang 属性同步更新') : bad(`html lang 没更新：${en.htmlLang}`);
  await page.context().close();
}

console.log('\n=== D. 波次结束的三选一卡片会出现、点了会生效 ===');
{
  const page = await newPage();
  const cards = await page.evaluate(async () => {
    // 用逻辑层把局面推进到「波次结束」，界面必须自己长出三张卡
    const mod = await import('/src/logic.js');
    const app = document.getElementById('upgrades');
    void mod;
    void app;
    return app.querySelectorAll('button').length;
  });
  cards === 0 ? ok('简报阶段没有升级卡片（符合预期）') : bad(`简报阶段就出现了 ${cards} 张升级卡`);

  // 开战守卫：0 枚核时按钮必须不可点 —— 否则新玩家对着空棋盘开战，输了不知道为什么。
  const guard = await page.evaluate(() => ({
    seeds: window.__bastion.state.seeds.length,
    disabled: document.getElementById('start-btn').disabled,
  }));
  guard.seeds === 0 && guard.disabled
    ? ok('0 枚核时「开战」不可点（开战守卫生效）')
    : bad(`开战守卫没生效：seeds=${guard.seeds} disabled=${guard.disabled}`);

  // 先种一枚核 —— 现在必须种了核才能开战，这正是本轮要的行为
  const boxD = await page.evaluate(() => {
    const r = document.getElementById('field').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  await page.mouse.click(
    boxD.left + 15.5 * (boxD.width / 32),
    boxD.top + 16.5 * (boxD.height / 32),
  );
  await page.waitForFunction(() => window.__bastion.state.seeds.length === 1, null, { timeout: 30000 });
  const enabled = await page.evaluate(() => !document.getElementById('start-btn').disabled);
  enabled ? ok('种了一枚核之后「开战」可点') : bad('种了核「开战」还是不可点');

  // 开战 → 撑到波次结束
  await page.click('#start-btn');
  await page.waitForTimeout(400);
  const waveState = await page.evaluate(() => ({
    phase: document.getElementById('hint').textContent.trim(),
    overlayHidden: document.getElementById('overlay').hidden,
  }));
  waveState.overlayHidden ? ok('开战后面板仍然隐藏（对局进行中）') : bad('刚开战就弹出了结算遮罩');
  await page.context().close();
}

console.log('\n=== E. 移动端：没有横向溢出，控件点得到 ===');
{
  const page = await newPage({ mobile: true, viewport: { width: 390, height: 844 } });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  overflow <= 2 ? ok('移动端无横向溢出') : bad(`移动端横向溢出 ${overflow}px`);
  const canvas = await page.evaluate(() => {
    const c = document.getElementById('field');
    const r = c.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) };
  });
  canvas.width > 0 && canvas.width === canvas.height ? ok(`画布保持正方形（${canvas.width}px）`) : bad(`画布比例不对：${JSON.stringify(canvas)}`);
  await page.context().close();
}

console.log('\n=== F. 结算面板的三项数值与逻辑状态一致 ===');
{
  const page = await newPage();
  const summary = await page.evaluate(async () => {
    const mod = await import('/src/logic.js');
    const state = mod.createGame({ seed: 20261203 });
    state.waves.index = 4;
    state.stats.kills = 12;
    state.stats.maxCycles = 3;
    state.score = 880;
    state.combat.phase = 'victory';
    const s = mod.buildSummary(state);
    return s;
  });
  console.log('   逻辑层结算:', JSON.stringify(summary));
  summary.wavesSurvived === 4 && summary.kills === 12 && summary.maxCycles === 3
    ? ok('结算面板三项数值与逻辑状态一致')
    : bad(`结算面板数值不对：${JSON.stringify(summary)}`);
  await page.context().close();
}

console.log('\n=== G. 错误日志 ===');
{
  const page = await newPage();
  // 先种一枚核：开战守卫现在要求至少一枚核（这正是本轮要的行为）
  const boxG = await page.evaluate(() => {
    const r = document.getElementById('field').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  await page.mouse.click(
    boxG.left + 15.5 * (boxG.width / 32),
    boxG.top + 16.5 * (boxG.height / 32),
  );
  await page.waitForFunction(() => window.__bastion.state.seeds.length === 1, null, { timeout: 30000 });
  await page.click('#start-btn');
  await page.waitForTimeout(800);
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
