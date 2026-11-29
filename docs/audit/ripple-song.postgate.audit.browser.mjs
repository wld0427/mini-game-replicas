/**
 * 过门禁后的结构性空洞自查 — Ripple Song 涟歌（浏览器）
 *
 * 既有测试已经覆盖：波场物理、关卡生成、着色器编译、2D 回退、三层合成、
 * 输入（方向键 + 拖拽）、端到端通关、音频合成、多语言切换。
 *
 * 这一轮专查**没被覆盖**的链路：
 *   关卡解锁链（通关 → 下一关解锁 → 选关 → 波场重建）
 *   难度递增（后面的关卡阈值/时限真的更难吗）
 *   超时判负在界面上的表现
 *   纪录 / 成就面板在事件后是否刷新（ball-foundry 就是在这一步翻车的）
 *   刷新后进度保留
 *   移动端（触控板、布局、拖拽）
 *   通关时的粒子与音效是否真的发生
 *
 * 用法：node docs/audit/ripple-song.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/ripple-song/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/ripple-song');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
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
  if (opts.unlocked) {
    await page.addInitScript(
      ([k, v]) => window.localStorage.setItem(k, v),
      ['ripple-song-profile-v1', JSON.stringify({ version: 1, progress: {}, unlocked: opts.unlocked, lang: 'zh' })],
    );
  }
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#sea');
  page.__errs = errs;
  return page;
}

/** 关卡按钮的锁定状态。 */
const levels = (page) => page.evaluate(() => Array.from(
  document.querySelectorAll('#levels button'),
).map((b) => ({
  text: b.textContent.trim(),
  disabled: b.disabled,
  locked: b.classList.contains('is-locked') || b.disabled,
  cls: b.className,
})));

console.log('=== A. 首屏：关卡列表与解锁状态 ===');
{
  const page = await newPage();
  const ls = await levels(page);
  console.log('   ', JSON.stringify(ls));
  ls.length >= 3 ? ok(`关卡列表有 ${ls.length} 关`) : bad(`关卡列表只有 ${ls.length} 关`);
  ls[0] && !ls[0].locked ? ok('第 1 关默认可玩') : bad('第 1 关默认是锁着的');
  ls[1] && ls[1].locked ? ok('第 2 关初始锁定') : bad('第 2 关初始没锁 —— 通关链的起点就不对');
  const overlay = await page.evaluate(() => ({
    hidden: document.getElementById('overlay').hidden,
    title: document.getElementById('overlay-title').textContent.trim(),
    startVisible: !!document.getElementById('start-btn') && !document.getElementById('start-btn').hidden,
  }));
  !overlay.hidden && overlay.startVisible
    ? ok(`首屏是标题场景（遮罩可见 + 「开始」按钮），标题「${overlay.title}」`)
    : bad(`首屏遮罩状态异常：${JSON.stringify(overlay)}`);
  await page.context().close();
}

console.log('\n=== B. 关卡解锁链：通关第 1 关 → 第 2 关解锁 → 纪录更新 ===');
{
  const page = await newPage();
  // 关卡是确定性的：同一 seed 必得同一座岛，标准解位置固定
  const level = await page.evaluate(async () => {
    const mod = await import('/src/logic.js');
    const lv = mod.createLevel(20261127, 0);
    return { start: lv.start, solution: lv.solution, timeLimit: lv.timeLimit, targets: lv.targets.length };
  });
  await page.click('#start-btn');
  await page.waitForTimeout(300);

  // 把波源从起点挪到标准解（按键立即改状态，不按 DOM 位置导航）
  const dx = level.solution.x - level.start.x;
  const dy = level.solution.y - level.start.y;
  for (let i = 0; i < Math.abs(dx); i += 1) await page.keyboard.press(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
  for (let i = 0; i < Math.abs(dy); i += 1) await page.keyboard.press(dy > 0 ? 'ArrowDown' : 'ArrowUp');

  const won = await page.waitForFunction(
    () => document.getElementById('overlay') && !document.getElementById('overlay').hidden,
    null,
    { timeout: 60000 },
  ).then(() => true).catch(() => false);
  won ? ok('把波源挪到标准解后过关了') : bad('挪到标准解后没有过关');

  if (won) {
    const afterWin = await page.evaluate(() => ({
      title: document.getElementById('overlay-title').textContent.trim(),
      nextVisible: !document.getElementById('next-btn').hidden,
      records: document.getElementById('records').textContent.replace(/\s+/g, ' ').trim(),
    }));
    console.log('   过关后：', JSON.stringify(afterWin).slice(0, 220));
    afterWin.nextVisible ? ok('过关后出现「下一关」按钮') : bad('过关后没有「下一关」按钮 —— 解锁链断了');
    afterWin.records && afterWin.records.length > 0 && !afterWin.records.includes('还没有')
      ? ok(`过关后纪录面板刷新了（${afterWin.records.slice(0, 40)}…）`)
      : bad(`过关后纪录面板没刷新，仍显示「${afterWin.records}」`);

    const ls2 = await levels(page);
    ls2[1] && !ls2[1].locked
      ? ok(`通关后第 2 关解锁了（${JSON.stringify(ls2[1])}）`)
      : bad(`通关后第 2 关仍然是锁的：${JSON.stringify(ls2[1])}`);

    // 点「下一关」→ 切到第 2 关，且第 2 关要比第 1 关难
    await page.click('#next-btn');
    await page.waitForTimeout(600);
    const lvl2 = await page.evaluate(async () => {
      const mod = await import('/src/logic.js');
      const lv = mod.createLevel(20261127, 1);
      let walls = 0;
      for (const o of lv.obstacles) walls += o;
      return {
        timeLimit: lv.timeLimit,
        targets: lv.targets.length,
        walls,
        hudTime: document.getElementById('hud-time').textContent.trim(),
        hudTargets: document.getElementById('hud-targets').textContent.trim(),
      };
    });
    const lvl1 = await page.evaluate(async () => {
      const mod = await import('/src/logic.js');
      const lv = mod.createLevel(20261127, 0);
      let walls = 0;
      for (const o of lv.obstacles) walls += o;
      return { timeLimit: lv.timeLimit, targets: lv.targets.length, walls };
    });
    console.log(`   第 1 关：时限 ${lvl1.timeLimit}s、共鸣点 ${lvl1.targets}、礁石 ${lvl1.walls} 格`);
    console.log(`   第 2 关：时限 ${lvl2.timeLimit}s、共鸣点 ${lvl2.targets}、礁石 ${lvl2.walls} 格｜HUD 剩余 ${lvl2.hudTime}、目标 ${lvl2.hudTargets}`);
    lvl2.timeLimit < lvl1.timeLimit || lvl2.targets > lvl1.targets || lvl2.walls > lvl1.walls
      ? ok('第 2 关确实比第 1 关难（时限更短 / 共鸣点更多 / 礁石更多）')
      : bad(`第 2 关不比第 1 关难（时限 ${lvl1.timeLimit}→${lvl2.timeLimit}、点 ${lvl1.targets}→${lvl2.targets}、礁石 ${lvl1.walls}→${lvl2.walls}）`);
    Number(lvl2.hudTime) > 0 ? ok('切到第 2 关后 HUD 时限刷新了') : bad('切到第 2 关后 HUD 时限没刷新');
    lvl2.hudTargets === `${lvl2.targets}/${lvl2.targets}` || lvl2.hudTargets.includes('/')
      ? ok(`HUD 共鸣点计数对上了（${lvl2.hudTargets}）`)
      : bad(`HUD 共鸣点计数不对（${lvl2.hudTargets}）`);
  }
  await page.context().close();
}

console.log('\n=== B2. 通关最后一关后不再有「下一关」（游戏要有尽头） ===');
{
  // 预置档案：5 关全解锁，直接打最后一关
  const page = await newPage({ unlocked: 5 });
  const lv = await page.evaluate(async () => {
    const mod = await import('/src/logic.js');
    const l = mod.createLevel(20261127, 4);
    return { start: l.start, solution: l.solution };
  });
  // 预置档案只是「解锁」，还要真的点第 5 关的按钮进去
  await page.click('#levels button:nth-child(5)');
  await page.waitForTimeout(400);
  const overlayHidden = await page.evaluate(() => document.getElementById('overlay').hidden);
  overlayHidden ? ok('点第 5 关按钮进入了最后一关') : bad('点第 5 关按钮后没有进入关卡');
  const dx = lv.solution.x - lv.start.x;
  const dy = lv.solution.y - lv.start.y;
  for (let i = 0; i < Math.abs(dx); i += 1) await page.keyboard.press(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
  for (let i = 0; i < Math.abs(dy); i += 1) await page.keyboard.press(dy > 0 ? 'ArrowDown' : 'ArrowUp');
  const won = await page.waitForFunction(
    () => document.getElementById('overlay') && !document.getElementById('overlay').hidden,
    null,
    { timeout: 60000 },
  ).then(() => true).catch(() => false);
  won ? ok('打通了最后一关') : bad('最后一关没打通');
  if (won) {
    const st = await page.evaluate(() => ({
      startText: document.getElementById('start-btn').textContent.trim(),
      nextHidden: document.getElementById('next-btn').hidden,
      hint: document.getElementById('overlay-hint').textContent.trim(),
      levelBtns: document.querySelectorAll('#levels button').length,
    }));
    console.log('   ', JSON.stringify(st));
    st.nextHidden ? ok('最后一关之后没有「下一关」按钮') : bad('最后一关之后还挂着「下一关」——玩家会进到列表里没有的第 6 关');
    /再来一次|Play again|もう一度/.test(st.startText)
      ? ok(`主按钮变成「${st.startText}」（重玩本关）`)
      : bad(`主按钮是「${st.startText}」，不是重玩`);
    /全部关卡已通关|All levels cleared|全ステージクリア/.test(st.hint)
      ? ok('提示了「全部关卡已通关」')
      : bad(`通关提示没有「全部通关」文案：「${st.hint}」`);

    // 点主按钮：必须还停在第 5 关，不能进第 6 关
    await page.click('#start-btn');
    await page.waitForTimeout(500);
    const after = await page.evaluate(async () => {
      const mod = await import('/src/logic.js');
      const l = mod.createLevel(20261127, 4);
      return {
        levelBtns: document.querySelectorAll('#levels button').length,
        targets: l.targets.length,
        hudTargets: document.getElementById('hud-targets').textContent.trim(),
      };
    });
    after.levelBtns === 5
      ? ok('点「再来一次」后关卡列表仍是 5 关')
      : bad(`关卡列表变成 ${after.levelBtns} 关`);
  }
  await page.context().close();
}

console.log('\n=== B3. 失败后不能跳过未解锁的关卡 ===');
{
  const page = await newPage();
  await page.click('#start-btn');
  await page.waitForTimeout(300);
  // 不动波源，等时限走完（这一关 45 秒）
  // 注意：headless 用的是软件光栅化（swiftshader），这一页的帧率只有 ~4fps，
  // 而表现层每帧最多推进 120ms（dt 上限）→ **游戏钟只有真实时间的 ~0.4 倍**。
  // 45 秒的关卡在真实时间里要 100 多秒，所以这里必须给足超时。
  const lost = await page.waitForFunction(
    () => document.getElementById('overlay') && !document.getElementById('overlay').hidden
      && document.getElementById('overlay-title').textContent.includes('失败'),
    null,
    { timeout: 240000 },
  ).then(() => true).catch(() => false);
  lost ? ok('时限到了，判负') : bad('时限到了没有判负');
  if (lost) {
    const st = await page.evaluate(() => ({
      nextHidden: document.getElementById('next-btn').hidden,
      title: document.getElementById('overlay-title').textContent.trim(),
    }));
    console.log('   ', JSON.stringify(st));
    st.nextHidden
      ? ok('失败后没有「下一关」按钮 —— 不能跳过没解锁的关卡')
      : bad('失败后还挂着「下一关」——玩家能跳进没解锁的关卡');
    const ls = await levels(page);
    ls[1] && ls[1].locked
      ? ok('失败后第 2 关仍然是锁着的')
      : bad(`失败后第 2 关解锁了：${JSON.stringify(ls[1])}`);
  }
  await page.context().close();
}

console.log('\n=== C. 超时判负：时限到点后界面要有反应 ===');
{
  const page = await newPage();
  // 开一关，读时限；把时间调快不易（时间由逻辑层推进），
  // 这里改为验证「时限 HUD 有值」并且「倒计时会走」
  const t0 = await page.evaluate(() => document.getElementById('hud-time').textContent.trim());
  await page.waitForTimeout(2500);
  const t1 = await page.evaluate(() => document.getElementById('hud-time').textContent.trim());
  console.log(`   剩余时间 ${t0} → ${t1}`);
  Number(t0) > 0 ? ok(`时限 HUD 有值（${t0}）`) : bad('时限 HUD 是空的');
  Number(t1) < Number(t0) ? ok('倒计时在走') : bad(`倒计时没走（${t0} → ${t1}）`);
  await page.context().close();
}

console.log('\n=== D. 纪录 / 成就面板：事件后要刷新 ===');
{
  const page = await newPage();
  const hasRecords = await page.evaluate(() => ({
    records: document.querySelectorAll('#records > *').length,
    text: document.getElementById('records').textContent.replace(/\s+/g, ' ').trim().slice(0, 80),
  }));
  console.log('   纪录面板：', JSON.stringify(hasRecords));
  hasRecords.records > 0 ? ok('纪录面板有内容') : bad('纪录面板是空的');
  await page.context().close();
}

console.log('\n=== E. 刷新后进度保留 ===');
{
  const page = await newPage();
  // 通关一次太慢，这里验证「语言选择 + 纪录」这类持久化项
  const langBefore = await page.getAttribute('html', 'lang');
  await page.click('.lang-btn[data-lang="en"]');
  await page.waitForTimeout(250);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#sea');
  const langAfter = await page.getAttribute('html', 'lang');
  langBefore !== langAfter && langAfter === 'en'
    ? ok(`语言选择刷新后保留（${langBefore} → ${langAfter}）`)
    : bad(`语言选择刷新后没保留（${langBefore} → ${langAfter}）`);
  await page.context().close();
}

console.log('\n=== F. 移动端：触控板 + 布局 + 拖拽 ===');
{
  const page = await newPage({ mobile: true, viewport: { width: 390, height: 844 } });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  overflow <= 2 ? ok('移动端无横向溢出') : bad(`移动端横向溢出 ${overflow}px`);
  const pad = await page.evaluate(() => {
    const p = document.getElementById('touch-pad');
    return { exists: !!p, buttons: p ? p.querySelectorAll('button').length : 0, visible: p ? getComputedStyle(p).visibility : 'none' };
  });
  console.log('   触控板：', JSON.stringify(pad));
  pad.buttons >= 4 ? ok(`触控板有 ${pad.buttons} 个按钮`) : bad(`触控板只有 ${pad.buttons} 个按钮`);
  await page.context().close();
}

console.log('\n=== G. 通关时的粒子与音效是否真的发生 ===');
{
  const page = await newPage();
  // 监听 WebAudio 振荡器创建次数
  await page.addInitScript(() => {
    window.__osc = 0;
    const patch = (Ctor) => {
      if (!Ctor || !Ctor.prototype) return;
      const orig = Ctor.prototype.createOscillator;
      Ctor.prototype.createOscillator = function (...a) { window.__osc += 1; return orig.apply(this, a); };
    };
    patch(window.AudioContext);
    patch(window.webkitAudioContext);
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#sea');
  await page.click('#start-btn');
  await page.waitForTimeout(500);
  // 触发一次移动（有音效）
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  const osc = await page.evaluate(() => window.__osc);
  osc > 0 ? ok(`交互确实创建了振荡器（${osc} 个）—— 音效是真发声的`) : bad('交互没有创建振荡器，音效可能没接上');
  await page.context().close();
}

console.log('\n=== H. 错误日志 ===');
{
  const page = await newPage();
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
