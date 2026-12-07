/**
 * 星辉堡垒 Starlight Bastion —— 交互冒烟（真实浏览器，真手点）
 *
 * 这一条是补上的**最关键的一处空缺**：之前的测试只验证了「规则对不对、
 * 画面出不出来」，**从没验证过「一个人点下去能不能玩」**。
 * 于是出过一场事故：相机是斜俯视透视，而点击换算按正交俯视做 ——
 * 点哪格就种到别的格子去，玩家完全不知道自己在操作什么。
 *
 * 这里用真实的鼠标点击，把整条操作链走一遍：
 *   简报 → 关掉简报 → 点格子种核（断言**种的格子就是点的格子**）
 *        → 开战 → 点枝干末端拧方向（断言方向真的变了）
 *        → 点敌人手动点射（断言敌人掉血、蓄能扣了）
 *
 * 用法：cd games/starlight-bastion && node --test test/interaction.browser.test.mjs
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { startServer, loadChromium } from './helpers.mjs';

let browser;
let server;
let port;
let page;

before(async () => {
  const chromium = await loadChromium();
  browser = await chromium.launch({
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const root = new URL('..', import.meta.url).pathname;
  const started = await startServer(root);
  server = started.server;
  port = started.port;
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.__errors = errors;
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bastion && window.__bastion.view, null, { timeout: 30000 });
});

after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

/** 把某个格子投影到屏幕坐标（点它就等于点那个格子）。 */
async function screenOf(x, y) {
  return page.evaluate(([gx, gy]) => window.__bastion.view.projectCell(gx, gy), [x, y]);
}

test('交互 首屏有简报遮罩，告诉玩家这游戏怎么玩', async () => {
  const visible = await page.evaluate(() => !document.getElementById('briefing').hidden);
  assert.equal(visible, true, '首屏必须先讲清楚怎么玩');
  const text = await page.evaluate(() => document.getElementById('briefing').textContent.replace(/\s+/g, ' ').trim());
  assert.ok(text.length > 40, `简报内容太短：${text}`);
});

test('交互 关掉简报后能看到「当前目标」', async () => {
  await page.click('#briefing-start');
  const hidden = await page.evaluate(() => document.getElementById('briefing').hidden);
  assert.equal(hidden, true, '点「开始布防」应当关掉简报');
  const objective = await page.evaluate(() => document.getElementById('objective').textContent.trim());
  assert.ok(objective.length > 0, '侧栏必须一直显示当前目标');
});

test('交互 点哪个格子，生长核就种在那个格子（拾取必须与画面一致）', async () => {
  const targets = [[15, 16], [17, 16], [16, 15]];
  for (const [x, y] of targets) {
    const before = await page.evaluate(() => window.__bastion.state.seeds.length);
    const point = await screenOf(x, y);
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(120);
    const after = await page.evaluate(() => ({
      count: window.__bastion.state.seeds.length,
      last: window.__bastion.state.seeds[window.__bastion.state.seeds.length - 1],
    }));
    assert.equal(after.count, before + 1, `点 (${x},${y}) 应当种下一枚核`);
    assert.equal(after.last.x, x, `点 (${x},${y}) 却种到了 x=${after.last.x}`);
    assert.equal(after.last.y, y, `点 (${x},${y}) 却种到了 y=${after.last.y}`);
  }
});

test('交互 悬停会告诉玩家这一格是什么', async () => {
  const point = await screenOf(15, 16);
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(150);
  const tip = await page.evaluate(() => {
    const el = document.getElementById('tip');
    return { hidden: el.hidden, text: el.textContent.trim() };
  });
  assert.equal(tip.hidden, false, '悬停应显示信息');
  assert.ok(tip.text.length > 0, '悬停信息不能是空的');
});

test('交互 开战后点枝干末端能把方向拧一格', async () => {
  await page.click('#start-btn');
  await page.waitForTimeout(400);
  const phase = await page.evaluate(() => window.__bastion.state.combat.phase);
  assert.ok(phase !== 'briefing', '应当已经进入战斗');

  // 等枝干长出来
  const tip = await page.waitForFunction(() => {
    const state = window.__bastion.state;
    const t = state.branches.find((b) => b.isTip);
    return t ? { x: t.to.x, y: t.to.y, dir: t.dir, id: t.id } : false;
  }, null, { timeout: 30000 }).then((h) => h.jsonValue());

  // 冻结局面再点 —— 枝干每 0.4 秒长一格，不冻结的话尖端会在点击前挪走
  await page.evaluate(() => window.__bastion.freeze(window.__bastion.state));
  // 取「离点击点最近的那条末端」（交互层就是按就近吸附选它的）
  const target = await page.evaluate((clicked) => {
    const state = window.__bastion.state;
    const tips = state.branches.filter((b) => b.isTip);
    let best = tips[0];
    let bestDist = Infinity;
    for (const b of tips) {
      const d = Math.abs(b.to.x - clicked.x) + Math.abs(b.to.y - clicked.y);
      if (d < bestDist) { bestDist = d; best = b; }
    }
    return { id: best.id, dir: best.dir, x: best.to.x, y: best.to.y };
  }, { x: tip.x, y: tip.y });
  const point = await screenOf(target.x, target.y);
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(150);
  const after = await page.evaluate((id) => {
    const branch = window.__bastion.state.branches.find((b) => b.id === id);
    return branch ? branch.dir : -1;
  }, target.id);
  assert.equal(after, (target.dir + 1) % 4, '点末端应当顺时针拧一格');

  // 解冻：后面的用例（暂停 / 选强化 / 演出）都要靠主循环真的在推进
  await page.evaluate(() => window.__bastion.thaw());
});

test('交互 点敌人可以手动点射（扣蓄能、敌人掉血）', async () => {
  await page.evaluate(() => {
    const state = window.__bastion.state;
    state.core.ammo = 5;
    state.enemies.push({
      id: 999, type: 'drifter', x: 10, y: 16, hp: 40, maxHp: 40,
      speed: 0, damage: 1, path: null, repathTimer: 999, atkTimer: 999, travel: 0,
    });
  });
  const point = await screenOf(10, 16);
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(150);
  const after = await page.evaluate(() => ({
    hp: window.__bastion.state.enemies[0] ? window.__bastion.state.enemies[0].hp : 0,
    ammo: window.__bastion.state.core.ammo,
  }));
  assert.ok(after.hp < 40, `敌人应当掉血，实际 ${after.hp}`);
  assert.ok(after.ammo < 5, '点射应当消耗蓄能');
});

/* ── F-025 键盘操作 ─────────────────────────────────── */

test('F-025 方向键 / WASD 移动光标，Enter 对光标格执行动作', async () => {
  await page.evaluate(() => window.__bastion.restart());
  // 先把光标推到左上角 —— 这样后面的位移是确定的，同时验证「越界会停在边上」
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('ArrowUp');
  const corner = await page.evaluate(() => window.__bastion.cursor);
  assert.deepEqual(corner, { x: 0, y: 0 }, '光标必须被夹在网格里，不能越界');

  for (let i = 0; i < 13; i += 1) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 14; i += 1) await page.keyboard.press('KeyS');
  const moved = await page.evaluate(() => window.__bastion.cursor);
  assert.deepEqual(moved, { x: 13, y: 14 }, '方向键与 WASD 都要能移动光标');
  assert.equal(
    await page.evaluate(() => window.__bastion.view.stats.fx.cursor),
    true,
    '键盘光标必须在画面上看得见',
  );

  const before = await page.evaluate(() => window.__bastion.state.seeds.length);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const after = await page.evaluate(() => {
    const seeds = window.__bastion.state.seeds;
    return { count: seeds.length, last: seeds[seeds.length - 1] };
  });
  assert.equal(after.count, before + 1, 'Enter 必须在光标格种下一枚核');
  assert.equal(after.last.x, 13, '键盘种的格子必须就是光标所在格');
  assert.equal(after.last.y, 14);
});

test('F-025 P 暂停后逻辑不再推进，再按一次继续', async () => {
  await page.evaluate(() => window.__bastion.restart());
  // 先确认「不暂停时逻辑确实在推进」—— 否则后面「暂停期间 tick 不变」是假通过
  // （软渲染下帧率很低，用固定等待而不是等条件，会把「帧还没来」误判成「暂停生效」）
  const moving = await page.evaluate(() => window.__bastion.state.combat.tick);
  await page.waitForFunction((t) => window.__bastion.state.combat.tick > t, moving, { timeout: 20000 });

  await page.keyboard.press('KeyP');
  const paused = await page.evaluate(() => ({
    flag: window.__bastion.paused,
    badge: !document.getElementById('paused').hidden,
  }));
  assert.equal(paused.flag, true, '按 P 应当暂停');
  assert.equal(paused.badge, true, '暂停必须在画面上标出来');

  const tick0 = await page.evaluate(() => window.__bastion.state.combat.tick);
  await page.waitForTimeout(700);
  const tick1 = await page.evaluate(() => window.__bastion.state.combat.tick);
  assert.equal(tick1, tick0, '暂停期间逻辑层一步都不能推进');

  await page.keyboard.press('KeyP');
  await page.waitForFunction((t) => window.__bastion.state.combat.tick > t, tick1, { timeout: 20000 });
  const resumed = await page.evaluate(() => ({
    flag: window.__bastion.paused,
    badge: !document.getElementById('paused').hidden,
  }));
  assert.equal(resumed.flag, false, '再按 P 应当继续');
  assert.equal(resumed.badge, false);
});

test('F-025 数字键 1 / 2 / 3 选强化', async () => {
  const offered = await page.evaluate(() => {
    const b = window.__bastion;
    b.restart();
    const L = b.logic;
    const s = window.__bastion.state; // 必须实时取：钩子返回的是快照
    L.plantSeed(s, 15, 16, 'enemy');
    L.startBattle(s);
    // 白盒进入「波次打完」：队列与场上都清空，再推进一步就结算并给出三选一
    s.combat.phase = 'combat';
    s.waves.queue = [];
    s.enemies.length = 0;
    L.advance(s, 1 / 60);
    return { phase: s.combat.phase, offered: [...s.upgrades.offered] };
  });
  assert.equal(offered.phase, 'wave-clear', '应当进入三选一阶段');
  assert.equal(offered.offered.length, 3);

  await page.keyboard.press('Digit2');
  await page.waitForTimeout(150);
  const after = await page.evaluate(() => ({
    phase: window.__bastion.state.combat.phase,
    taken: [...window.__bastion.state.upgrades.taken],
  }));
  assert.deepEqual(after.taken, [offered.offered[1]], '按 2 必须选中第二项');
  assert.equal(after.phase, 'wave-intro', '选完强化应当进入下一波');
});

test('F-025 M 静音与静音按钮同步', async () => {
  await page.keyboard.press('KeyM');
  const muted = await page.evaluate(() => ({
    flag: window.__bastion.muted,
    label: document.getElementById('mute-btn').textContent.trim(),
    pressed: document.getElementById('mute-btn').getAttribute('aria-pressed'),
  }));
  assert.equal(muted.flag, true, '按 M 应当静音');
  assert.equal(muted.pressed, 'true');
  assert.ok(muted.label.length > 0, '静音按钮必须显示状态');

  await page.click('#mute-btn');
  const unmuted = await page.evaluate(() => window.__bastion.muted);
  assert.equal(unmuted, false, '点静音按钮应当恢复声音');
});

/* ── F-026 程序化音频（真实浏览器） ─────────────────── */

test('F-026 真实操作后音频真的在响：上下文已建、事件被合成、无未知事件', async () => {
  await page.evaluate(() => window.__bastion.restart());
  await page.keyboard.press('Enter'); // 既是玩家手势（解锁音频），也是一次种核
  await page.waitForTimeout(300);
  const stats = await page.evaluate(() => window.__bastion.audio.stats);
  assert.equal(stats.hasContext, true, '用户手势之后必须创建 AudioContext');
  assert.ok(stats.played.plant >= 1, '种核必须真的合成出声音');
  assert.ok(stats.nodesCreated >= 2, '必须真的创建了音频节点，而不是只记了个数');
  assert.deepEqual(Object.keys(stats.unknown), [], '不能有事件没有音色配方');
  assert.ok(
    stats.contextState === 'running' || stats.contextState === 'suspended',
    `AudioContext 状态异常：${stats.contextState}`,
  );
});

/* ── F-027 共振演出 ─────────────────────────────────── */

test('F-027 共振演出：冲击波可见、后期链跟着变、结束后恢复', async () => {
  const triggered = await page.evaluate(() => {
    const b = window.__bastion;
    b.restart();
    const L = b.logic;
    const s = window.__bastion.state; // 必须实时取：钩子返回的是快照
    // 用规则层自己的 API 围一个环（四条直链首尾相接）
    const legs = [{ x: 2, y: 4, dir: 1 }, { x: 5, y: 4, dir: 0 }, { x: 5, y: 1, dir: 3 }, { x: 2, y: 1, dir: 2 }];
    for (const leg of legs) {
      L.plantSeed(s, leg.x, leg.y, 'light');
      L.aimSeed(s, s.seeds[s.seeds.length - 1].id, leg.dir);
    }
    for (let i = 0; i < 2; i += 1) {
      s.core.energy = s.energy.budget;
      L.stepGrowth(s);
    }
    s.stats.resonanceThreshold = 1;
    s.enemies.push({
      id: 9001, type: 'drifter', x: 12, y: 16, hp: 40, maxHp: 40,
      speed: 0, damage: 1, path: null, repathTimer: 999, atkTimer: 999, travel: 0,
    });
    const ok = L.triggerResonance(s);
    L.advance(s, 0.2); // 演出走到三分之一，冻结住好让断言看得准
    b.freeze(s);
    return ok;
  });
  assert.equal(triggered, true, '成环 + 过门槛 + 有敌人 → 共振必须真的触发');

  const during = await page.waitForFunction(() => {
    const fx = window.__bastion.view.stats.fx;
    return fx.resonance ? fx : false;
  }, null, { timeout: 30000 }).then((h) => h.jsonValue());
  assert.equal(during.shockVisible, true, '共振时冲击波必须可见');
  assert.ok(during.progress > 0 && during.progress < 1, `演出进度应当停在中间，实际 ${during.progress}`);
  assert.ok(during.aberration > 0.0016, `共振时色散必须加强，实际 ${during.aberration}`);
  assert.ok(during.vignette < 0.55, `共振时边缘必须压得更暗，实际 ${during.vignette}`);

  await page.evaluate(() => window.__bastion.thaw());
  await page.waitForFunction(() => window.__bastion.view.stats.fx.resonance === false, null, { timeout: 30000 });
  const after = await page.evaluate(() => window.__bastion.view.stats.fx);
  assert.equal(after.shockVisible, false, '共振结束后冲击波必须消失');
  assert.equal(after.aberration, 0.0016, '后期参数必须恢复');
  assert.equal(after.vignette, 0.55);
});

test('F-025 Esc 关掉简报遮罩', async () => {
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bastion && window.__bastion.view, null, { timeout: 30000 });
  const shown = await page.evaluate(() => !document.getElementById('briefing').hidden);
  assert.equal(shown, true, '重载后简报应当重新出现');
  await page.keyboard.press('Escape');
  const hidden = await page.evaluate(() => document.getElementById('briefing').hidden);
  assert.equal(hidden, true, '按 Esc 应当关掉简报');
});

test('交互 全程无 JS 报错', () => {
  assert.deepEqual(page.__errors, []);
});

/** @covers F-028 */
test('F-028 炮击与击杀在画面上有反馈：光束与爆点', async () => {
  // 用逻辑层造一个「刚开过火」的局面并冻结（与截图脚本同一套确定性推进）
  const peak = await page.evaluate(() => new Promise((resolve) => {
    const b = window.__bastion;
    const L = b.logic;
    const state = L.createGame({ seed: 20261203 });
    for (const [x, y, pref] of [[15, 16, 'light'], [17, 16, 'vein']]) L.plantSeed(state, x, y, pref);
    for (let i = 0; i < 8; i += 1) {
      state.core.energy = state.energy.budget;
      L.stepGrowth(state);
    }
    L.startBattle(state);
    for (let i = 0; i < 405; i += 1) {
      if (state.combat.phase === 'wave-clear' && state.upgrades.offered.length > 0) {
        L.applyUpgrade(state, state.upgrades.offered[0]);
      }
      L.drainEvents(state);
      L.advance(state, 0.1);
    }
    const shots = state.events.filter((e) => e.type === 'towerShot').length;
    const kills = state.events.filter((e) => e.type === 'kill').length;
    b.freeze(state);
    // 光束只活 170ms：连着几帧取最大值，别被帧率抖动骗过去
    let beams = 0;
    let bursts = 0;
    let n = 0;
    const tick = () => {
      const fx = window.__bastion.stats.fx;
      beams = Math.max(beams, fx.beams);
      bursts = Math.max(bursts, fx.bursts);
      n += 1;
      if (n >= 4) resolve({ shots, kills, beams, bursts });
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  assert.ok(peak.shots > 0, '局面里应当有炮击事件');
  assert.ok(peak.kills > 0, '局面里应当有击杀事件');
  assert.ok(peak.beams > 0, `炮击后画面上应当有光束，实际 ${peak.beams}`);
  assert.ok(peak.bursts > 0, `击杀后画面上应当有爆点，实际 ${peak.bursts}`);
});

/** @covers F-029 */
test('F-029 没种核不许开战；种一枚后按钮启用，图例与共振门槛都在', async () => {
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bastion && window.__bastion.view, null, { timeout: 30000 });
  await page.click('#briefing-start');

  const before = await page.evaluate(() => ({
    seeds: window.__bastion.state.seeds.length,
    disabled: document.getElementById('start-btn').disabled,
    legend: document.querySelectorAll('.legend li').length,
    resonance: document.getElementById('stat-resonance').textContent.trim(),
  }));
  assert.equal(before.seeds, 0, '重载后应当是空棋盘');
  assert.equal(before.disabled, true, '0 枚核时「开战」必须不可点 —— 否则玩家会对着空棋盘输掉');
  assert.equal(before.legend, 6, '图例必须 6 项（5 种体素 + 通电/断电）');
  assert.match(before.resonance, /^\d+\/\d+$/, `共振能量必须显示成「已绑定/门槛」，实际 ${before.resonance}`);

  // 绕过 disabled 也白搭：任何路径都不该让空棋盘开战
  const phase = await page.evaluate(() => {
    const btn = document.getElementById('start-btn');
    btn.disabled = false;
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return window.__bastion.state.combat.phase;
  });
  assert.equal(phase, 'briefing', '空棋盘点开战不得进入战斗');

  // 种一枚核 → 按钮启用
  const point = await screenOf(15, 16);
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(() => window.__bastion.state.seeds.length === 1, null, { timeout: 30000 });
  const after = await page.evaluate(() => document.getElementById('start-btn').disabled);
  assert.equal(after, false, '种了一枚核之后「开战」必须可点');
});

/** @covers F-030 */
test('F-030 枝干末端标记浮在体素顶面之上（否则会被体素自己挡住）', async () => {
  const expected = await page.evaluate(() => {
    const b = window.__bastion;
    const L = b.logic;
    const state = L.createGame({ seed: 20261203 });
    for (const [x, y, pref] of [[15, 16, 'light'], [17, 16, 'vein']]) L.plantSeed(state, x, y, pref);
    for (let i = 0; i < 8; i += 1) {
      state.core.energy = state.energy.budget;
      L.stepGrowth(state);
    }
    L.drainEvents(state);
    b.freeze(state);
    b.pauseRender(false);
    return { tips: state.branches.filter((br) => br.isTip).length };
  });

  // 必须等新局面真的画上屏再断言：软渲染下一帧要 1~3 秒，
  // 只等一帧读到的是上一局（旧局面）的统计 —— 这个坑第一次就踩了。
  await page.waitForFunction(
    () => window.__bastion.stats.instanceCount > 20,
    null,
    { timeout: 60000 },
  );

  const rings = await page.evaluate(() => window.__bastion.stats.tipRings);
  assert.ok(expected.tips > 0, '长过 8 轮的堡垒必须有末端');
  assert.equal(rings.count, expected.tips, '每条末端枝干都要有一只标记环');
  assert.ok(
    rings.minClearance > 0,
    `末端环必须浮在体素顶面之上，实际间隙 ${rings.minClearance}`,
  );
  assert.deepEqual(page.__errors, [], '全程无 JS 报错');
});
