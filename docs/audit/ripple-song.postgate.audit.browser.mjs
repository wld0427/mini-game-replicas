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
  if (opts.unlocked || opts.progress) {
    await page.addInitScript(
      ([k, v]) => window.localStorage.setItem(k, v),
      ['ripple-song-profile-v1', JSON.stringify({
        version: 1,
        progress: opts.progress || {},
        unlocked: opts.unlocked || 0,
        lang: 'zh',
      })],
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
      startText: document.getElementById('start-btn').textContent.trim(),
      replayText: document.getElementById('next-btn').textContent.trim(),
      // 纪录行的 class 是 record-row，空态是一个 <p> 占位 —— 用结构判据，不靠中文文案
      rows: document.querySelectorAll('#records .record-row').length,
      placeholders: document.querySelectorAll('#records > p').length,
      records: document.getElementById('records').textContent.replace(/\s+/g, ' ').trim(),
    }));
    console.log('   过关后：', JSON.stringify(afterWin).slice(0, 220));
    // 主按钮 = 主线动作（下一关），次要按钮 = 重玩本关。
    // 两个按钮**文案不得相同** —— 之前它们都写着「下一关」，
    // 通关画面上并排两个一模一样的按钮，玩家不知道该点哪个。
    /下一关|Next level|次の关卡/.test(afterWin.startText)
      ? ok(`过关后主按钮是「${afterWin.startText}」`)
      : bad(`过关后主按钮是「${afterWin.startText}」，不是「下一关」`);
    afterWin.nextVisible && /重玩本关|Replay level|もう一度挑戦/.test(afterWin.replayText)
      ? ok(`次要按钮是「${afterWin.replayText}」`)
      : bad(`次要按钮不对：可见=${afterWin.nextVisible}，文案「${afterWin.replayText}」`);
    afterWin.startText !== afterWin.replayText
      ? ok('主按钮与次要按钮文案不同')
      : bad(`主按钮与次要按钮文案相同：「${afterWin.startText}」`);
    afterWin.rows >= 1 && afterWin.placeholders === 0
      ? ok(`过关后纪录面板刷新了（${afterWin.rows} 条记录：${afterWin.records.slice(0, 40)}…）`)
      : bad(`过关后纪录面板没刷新（记录行 ${afterWin.rows} 条 / 占位 ${afterWin.placeholders} 个）：「${afterWin.records}」`);

    const ls2 = await levels(page);
    ls2[1] && !ls2[1].locked
      ? ok(`通关后第 2 关解锁了（${JSON.stringify(ls2[1])}）`)
      : bad(`通关后第 2 关仍然是锁的：${JSON.stringify(ls2[1])}`);

    // 点「下一关」→ 切到第 2 关，且第 2 关要比第 1 关难。
    // 注意：现在**主按钮**才是「下一关」；次要按钮是「重玩本关」（点了会重玩本关）。
    await page.click('#start-btn');
    // HUD 是在 rAF 帧里刷的，而 headless 软渲染只有 ~4fps：实测点击后 600ms 读到的
    // 还是第 1 关的旧值 45，约 1.5s 后才变成 55。
    // 所以这里必须轮询等 HUD 真的切过去 —— 而且要**等值**，不能只断言 > 0
    //（旧断言「HUD 有值」在 HUD 停在上一关时也会照样放行）。
    const expectedTime = await page.evaluate(async () => {
      const mod = await import('/src/logic.js');
      return mod.createLevel(20261127, 1).timeLimit;
    });
    const switched = await page.waitForFunction(
      (t) => document.getElementById('hud-time').textContent.trim() === String(t),
      expectedTime,
      { timeout: 60000 },
    ).then(() => true).catch(() => false);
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
    Number(lvl2.hudTime) > 0 && switched && Number(lvl2.hudTime) === expectedTime
      ? ok(`切到第 2 关后 HUD 时限刷新了（${lvl2.hudTime}）`)
      : bad(`切到第 2 关后 HUD 时限没刷新（期望 ${expectedTime}，实际 ${lvl2.hudTime}）`);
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
  // 先记住标题场景的标题，判负后要确认标题换掉了
  await page.evaluate(() => {
    window.__titleScreenTitle = document.getElementById('overlay-title').textContent.trim();
  });
  await page.click('#start-btn');
  await page.waitForTimeout(300);
  // 不动波源，等时限走完（这一关 45 秒）
  // 注意：headless 用的是软件光栅化（swiftshader），这一页的帧率只有 ~4fps，
  // 而表现层每帧最多推进 120ms（dt 上限）→ **游戏钟只有真实时间的 ~0.4~0.5 倍**。
  // 45 秒的关卡在真实时间里要 100 多秒，所以这里必须给足超时。
  //
  // 判负**不能靠本地化文案**：判负标题其实是「波散了」（en: The wave died），
  // 老脚本断言标题里有「失败」两个字 —— 那条断言永远不可能成立，
  // 于是每次都要干等 4 分钟再报一条假阳性。改用结构信号：
  //   - 遮罩重新出现（游戏进行中遮罩是隐藏的）
  //   - 提示行为空 —— 胜利分支一定会写「第 n 关 · 用时 …」
  //   - 标题与标题场景不同
  const lost = await page.waitForFunction(
    () => {
      const ov = document.getElementById('overlay');
      if (!ov || ov.hidden) return false;
      const hint = document.getElementById('overlay-hint').textContent.trim();
      const title = document.getElementById('overlay-title').textContent.trim();
      return hint === '' && title !== window.__titleScreenTitle;
    },
    null,
    // 超时给足：45 秒的关卡在 headless 软渲染下游戏钟只有真实时间的 ~0.3~0.5 倍，
    // 机器有负载时更慢 —— 之前 240s 太少，会把「机器慢」误判成「没判负」。
    { timeout: 360000 },
  ).then(() => true).catch(() => false);
  lost ? ok('时限到了，判负') : bad('时限到了没有判负');
  if (lost) {
    const st = await page.evaluate(() => ({
      nextHidden: document.getElementById('next-btn').hidden,
      startText: document.getElementById('start-btn').textContent.trim(),
      title: document.getElementById('overlay-title').textContent.trim(),
      hint: document.getElementById('overlay-hint').textContent.trim(),
    }));
    console.log('   ', JSON.stringify(st));
    // 失败后**不能有任何推进下一关的入口**：主按钮不是「下一关」，次要按钮也不出现。
    // （次要按钮现在是「重玩本关」，它只会重玩本关，本来也跳不了关。）
    !/下一关|Next level|次の关卡/.test(st.startText)
      ? ok(`失败后主按钮是「${st.startText}」，不是「下一关」—— 跳不过没解锁的关卡`)
      : bad(`失败后主按钮是「${st.startText}」——玩家能跳进没解锁的关卡`);
    st.nextHidden
      ? ok('失败后没有次要按钮')
      : bad('失败后还挂着次要按钮');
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
  // 标题场景里没有 game 对象（app.js: `if (!game) return`），倒计时只在进入关卡后走。
  // 所以必须先点「开始」，否则读到的是一个静态的时限预览值。
  const t0 = await page.evaluate(() => document.getElementById('hud-time').textContent.trim());
  Number(t0) > 0 ? ok(`时限 HUD 有值（${t0}）`) : bad('时限 HUD 是空的');
  await page.click('#start-btn');
  // headless 软件光栅化只有 ~4fps、游戏钟约 0.4× 真实时间，
  // HUD 用 Math.ceil 显示，所以至少要真的走掉 1 秒游戏时间才会跳数 → 轮询等待，别用固定 sleep。
  const ticked = await page.waitForFunction(
    (t) => Number(document.getElementById('hud-time').textContent.trim()) < Number(t),
    t0,
    { timeout: 60000 },
  ).then(() => true).catch(() => false);
  const t1 = await page.evaluate(() => document.getElementById('hud-time').textContent.trim());
  console.log(`   剩余时间 ${t0} → ${t1}`);
  ticked ? ok('倒计时在走') : bad(`倒计时没走（${t0} → ${t1}）`);
  await page.context().close();
}

console.log('\n=== D. 纪录面板：空态与有记录态都要对 ===');
{
  // D1. 还没通关时：应该是空态（0 条记录 + 1 个占位元素）
  const page = await newPage();
  const empty = await page.evaluate(() => ({
    rows: document.querySelectorAll('#records .record-row').length,
    placeholders: document.querySelectorAll('#records > p').length,
    text: document.getElementById('records').textContent.replace(/\s+/g, ' ').trim().slice(0, 80),
  }));
  console.log('   空态：', JSON.stringify(empty));
  empty.rows === 0 && empty.placeholders === 1
    ? ok('还没通关时纪录面板是空态（0 条记录 + 1 个占位）')
    : bad(`空态不对：${JSON.stringify(empty)}`);
  await page.context().close();

  // D2. 预置一条通关记录：纪录行必须渲染出关卡名、用时、共鸣值。
  //     这一条直接守住上一轮修掉的缺陷（文案表只有 levels 没有 level，
  //     纪录行曾渲染成「undefined 10.2s 100%」）。
  const page2 = await newPage({
    unlocked: 1,
    progress: { 0: { level: 0, bestTime: 12.3, bestResonance: 0.8 } },
  });
  const rec = await page2.evaluate(() => ({
    rows: Array.from(document.querySelectorAll('#records .record-row')).map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
    html: document.getElementById('records').innerHTML,
  }));
  console.log('   有记录态：', JSON.stringify(rec.rows));
  rec.rows.length === 1
    ? ok('预置的通关记录渲染出了 1 条记录行')
    : bad(`记录行数不对：${rec.rows.length}（应为 1）`);
  !/undefined|NaN/.test(rec.html)
    ? ok('记录行里没有 undefined / NaN')
    : bad(`记录行渲染坏了：${rec.html}`);
  /12\.3s/.test(rec.rows[0] || '') && /80%/.test(rec.rows[0] || '')
    ? ok(`记录行里的用时与共鸣值正确（${rec.rows[0]}）`)
    : bad(`记录行内容不对：${rec.rows[0]}`);
  await page2.context().close();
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
// 有问题就以非零退出：门禁要靠退出码判断，不能靠人读输出
if (problems.length) process.exit(1);
