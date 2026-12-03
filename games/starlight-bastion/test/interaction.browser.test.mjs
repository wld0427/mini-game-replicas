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

test('交互 全程无 JS 报错', () => {
  assert.deepEqual(page.__errors, []);
});
