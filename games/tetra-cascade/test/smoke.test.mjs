import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadChromium, startServer } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

let chromium;
try {
  chromium = await loadChromium();
} catch {
  chromium = null;
}

/** 图鉴里已记录的方块总次数。 */
async function totalUsed(page) {
  return page.evaluate(() => {
    const items = document.querySelectorAll('#dex .dex-item');
    let sum = 0;
    for (const item of items) sum += Number(item.dataset.used || 0);
    return sum;
  });
}

test('浏览器冒烟测试', { skip: chromium ? false : 'playwright 不可用' }, async (t) => {
  const { server, port } = await startServer(root);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  t.after(async () => {
    await browser.close();
    server.close();
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });

  /* 1. 首屏渲染 */
  assert.match(await page.title(), /Tetra Cascade/);
  await page.waitForSelector('#board .cell');
  assert.equal(await page.locator('#board .cell').count(), 200, '棋盘应有 200 格');
  assert.equal(await page.locator('#dex .dex-item').count(), 7, '图鉴应有 7 种方块');
  assert.equal(await page.locator('#achievements li').count(), 8, '成就应有 8 条');
  assert.equal(await page.isVisible('#overlay'), true, '开局应显示开始遮罩');
  assert.equal((await page.textContent('#start-btn')).trim(), '开始游戏');

  /* 2. 开始游戏：遮罩消失，棋盘出现活动方块 */
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('overlay').hidden === true);
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  const pieceId = await page.getAttribute('#board', 'data-piece');
  assert.ok(pieceId && pieceId.length === 1, `活动方块 id 异常: ${pieceId}`);

  /* 3. 键盘：左右移动 */
  const xBefore = Number(await page.getAttribute('#board', 'data-x'));
  await page.keyboard.press('ArrowLeft');
  const xAfterLeft = Number(await page.getAttribute('#board', 'data-x'));
  assert.equal(xAfterLeft, xBefore - 1, '左移应让横坐标 -1');
  await page.keyboard.press('ArrowRight');
  assert.equal(Number(await page.getAttribute('#board', 'data-x')), xBefore, '右移应回到原位');

  /* 4. 键盘：旋转 */
  const rotBefore = await page.getAttribute('#board', 'data-rot');
  await page.keyboard.press('ArrowUp');
  assert.notEqual(await page.getAttribute('#board', 'data-rot'), rotBefore, '旋转应改变朝向');

  /* 5. 键盘：暂存 */
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => document.querySelectorAll('#hold-box .mini-cell.on').length > 0);
  assert.ok((await page.locator('#hold-box .mini-cell.on').count()) > 0, '暂存位应有方块');

  /* 6. 硬降：方块落到棋盘底部，计分增加 */
  await page.keyboard.press('Space');
  await page.waitForFunction(() => Number(document.getElementById('board').dataset.pieces) >= 1);
  const filled = await page.locator('#board .cell.p').count();
  assert.ok(filled >= 4, `硬降后棋盘应有落子: ${filled}`);
  assert.ok(Number((await page.textContent('#stat-score')).trim()) > 0, '硬降应计分');

  /* 7. 图鉴与成就随进度更新 */
  assert.ok((await totalUsed(page)) >= 1, '图鉴应记录用过的方块');
  assert.ok((await page.locator('#achievements li.is-unlocked').count()) >= 1, '应解锁至少一个成就');

  /* 8. 暂停 / 继续 */
  await page.keyboard.press('KeyP');
  await page.waitForFunction(() => document.getElementById('overlay').hidden === false);
  assert.equal((await page.textContent('#overlay-title')).trim(), '暂停');
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('overlay').hidden === true);

  /* 9. 语言切换 */
  await page.click('.lang-btn[data-lang="en"]');
  await page.waitForFunction(
    () => document.getElementById('start-btn').textContent.trim() === 'PLAY',
  );
  assert.equal((await page.textContent('#dex-title')).trim(), 'Piece Codex');

  /* 10. 刷新后进度保留（图鉴与纪录都要留住） */
  const usedBefore = await totalUsed(page);
  const bestBefore = (await page.textContent('#rec-score')).trim();
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#dex .dex-item');
  assert.equal(await totalUsed(page), usedBefore, '刷新后图鉴记录丢失');
  assert.equal((await page.textContent('#rec-score')).trim(), bestBefore, '刷新后纪录丢失');
  assert.equal((await page.textContent('#start-btn')).trim(), 'PLAY', '语言选择应持久化');

  /* 11. 无 JS 报错、无 console error */
  assert.deepEqual(pageErrors, [], `页面抛出异常: ${pageErrors.join(' | ')}`);
  assert.deepEqual(consoleErrors, [], `控制台报错: ${consoleErrors.join(' | ')}`);
});

test('触控按钮能完成一次落子', { skip: chromium ? false : 'playwright 不可用' }, async (t) => {
  const { server, port } = await startServer(root);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  // 必须开触摸上下文：触控按钮条只在触摸设备上显示
  // （CSS 里 pointer:fine + hover:hover 的桌面设备会把 .controls 隐藏）
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true, locale: 'zh-CN' });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  t.after(async () => {
    await browser.close();
    server.close();
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);

  await page.click('.ctl[data-act="left"]');
  await page.click('.ctl[data-act="cw"]');
  await page.click('.ctl[data-act="down"]');
  await page.click('.ctl[data-act="drop"]');
  await page.waitForFunction(() => Number(document.getElementById('board').dataset.pieces) >= 1);
  assert.ok((await page.locator('#board .cell.p').count()) >= 4, '触控落子应留下方块');
  assert.deepEqual(pageErrors, [], `页面抛出异常: ${pageErrors.join(' | ')}`);
});

test('移动端视口下布局不溢出', { skip: chromium ? false : 'playwright 不可用' }, async (t) => {
  const { server, port } = await startServer(root);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  t.after(async () => {
    await browser.close();
    server.close();
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#board .cell');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 2, `移动端横向溢出 ${overflow}px`);

  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);
  const overflowAfter = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflowAfter <= 2, `开始游戏后移动端横向溢出 ${overflowAfter}px`);
  assert.deepEqual(pageErrors, [], `页面抛出异常: ${pageErrors.join(' | ')}`);
});

/** @covers F-020 */
test('首屏看得见棋盘：「下一个」有占位框，HUD 五项齐全', { skip: chromium ? false : 'playwright 不可用' }, async (t) => {
  const { server, port } = await startServer(root);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  t.after(async () => {
    await browser.close();
    server.close();
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#board .cell');

  // 1) 菜单遮罩必须够淡，玩家开箱就能看到棋盘网格
  const overlay = await page.evaluate(() => {
    const el = document.getElementById('overlay');
    const m = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []);
    // rgb() 没有 alpha 分量 = 不透明；只有 rgba() 才带 alpha
    const alpha = m.length >= 4 ? Number(m[3]) : 1;
    return { alpha, state: el.dataset.state };
  });
  assert.equal(overlay.state, 'menu', `首屏遮罩状态应为 menu，实际 ${overlay.state}`);
  assert.ok(overlay.alpha <= 0.4, `菜单遮罩不透明度 ${overlay.alpha}，应 ≤ 0.4 才看得见棋盘`);

  // 2) 棋盘本身要真的在页面上（有尺寸），不能被压成 0
  const boardSize = await page.evaluate(() => {
    const r = document.getElementById('board').getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  assert.ok(boardSize.w > 200 && boardSize.h > 400, `棋盘尺寸异常 ${boardSize.w}×${boardSize.h}`);

  // 3) 首屏「下一个」要有 3 个占位框（不能整栏空着，和旁边的「暂存」不对称）
  const nextSlots = await page.locator('#next-box > *').count();
  assert.equal(nextSlots, 3, `首屏「下一个」应有 3 个占位框，实际 ${nextSlots}`);

  // 4) HUD 五项：分数 / 等级 / 行数 / 连击 / 落子
  const hudLabels = await page.evaluate(
    () => Array.from(document.querySelectorAll('#hud .hud-item dt')).map((n) => n.textContent.trim()),
  );
  assert.equal(hudLabels.length, 5, `HUD 应有 5 项，实际 ${hudLabels.length}: ${hudLabels.join('/')}`);
  for (const need of ['分数', '等级', '行数', '连击', '落子']) {
    assert.ok(hudLabels.includes(need), `HUD 缺少「${need}」，实际 ${hudLabels.join('/')}`);
  }

  // 5) 事件条不能压住 HUD（它是 HUD 下方的文档流一行）
  const toastBox = await page.evaluate(() => {
    const t = document.getElementById('toast');
    const hud = document.getElementById('hud');
    const tr = t.getBoundingClientRect();
    const hr = hud.getBoundingClientRect();
    return { toastBottom: tr.bottom, toastTop: tr.top, hudBottom: hr.bottom, visible: getComputedStyle(t).visibility };
  });
  assert.ok(toastBox.toastTop >= toastBox.hudBottom - 1, '事件条不能压住 HUD 数字');
  assert.equal(toastBox.visible, 'hidden', '没有事件时事件条应不可见（但仍占位）');

  // 6) 桌面（鼠标）设备上不该常驻触控按钮条
  assert.equal(await page.locator('.controls').isVisible(), false, '桌面设备上应隐藏触控按钮条');

  // 7) 图鉴里程碑徽标要写清目标（当前/目标），不能只写名字
  const miles = await page.evaluate(
    () => Array.from(document.querySelectorAll('#dex .dex-item:first-child .mile')).map((n) => n.textContent.trim()),
  );
  assert.equal(miles.length, 3, `每种方块应有 3 条里程碑徽标，实际 ${miles.length}`);
  assert.ok(
    miles.some((t) => /\d+\/\d+/.test(t)),
    `里程碑徽标应写清目标进度（当前/目标），实际 ${miles.join(' / ')}`,
  );

  assert.deepEqual(pageErrors, [], `页面抛出异常: ${pageErrors.join(' | ')}`);
});

/** @covers F-019 */
test('三语切换：文案与 html[lang] 同步，切语言刷新后保留', { skip: chromium ? false : 'playwright 不可用' }, async (t) => {
  const { server, port } = await startServer(root);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  t.after(async () => {
    await browser.close();
    server.close();
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#board .cell');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-CN', '默认应为中文');

  // 切到英文
  await page.click('.lang-btn[data-lang="en"]');
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  assert.equal(await page.getAttribute('html', 'lang'), 'en', 'html[lang] 应变为 en');
  assert.equal((await page.textContent('#start-btn')).trim(), 'PLAY', '开始按钮应变成英文');
  const enLabels = await page.evaluate(
    () => Array.from(document.querySelectorAll('#hud .hud-item dt')).map((n) => n.textContent.trim()),
  );
  for (const need of ['Score', 'Level', 'Lines', 'Combo', 'Pieces']) {
    assert.ok(enLabels.includes(need), `英文 HUD 缺少「${need}」，实际 ${enLabels.join('/')}`);
  }

  // 刷新后语言保留
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#board .cell');
  assert.equal(await page.getAttribute('html', 'lang'), 'en', '刷新后语言应保留');
  assert.equal((await page.textContent('#start-btn')).trim(), 'PLAY', '刷新后按钮文案仍是英文');

  // 切到日文
  await page.click('.lang-btn[data-lang="ja"]');
  await page.waitForFunction(() => document.documentElement.lang === 'ja');
  assert.equal(await page.getAttribute('html', 'lang'), 'ja', 'html[lang] 应变为 ja');
  const jaLabels = await page.evaluate(
    () => Array.from(document.querySelectorAll('#hud .hud-item dt')).map((n) => n.textContent.trim()),
  );
  assert.ok(jaLabels.length === 5, `日文 HUD 应有 5 项，实际 ${jaLabels.length}`);

  assert.deepEqual(pageErrors, [], `页面抛出异常: ${pageErrors.join(' | ')}`);
});

/** @covers F-021 */
test('音效现场合成：会创建振荡器，且整局不请求任何音频文件', { skip: chromium ? false : 'playwright 不可用' }, async (t) => {
  const { server, port } = await startServer(root);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  // 触控按钮条只在触摸设备上出现（CSS: pointer fine + hover hover 时隐藏），
  // 所以这条用例必须开触摸上下文才能点到那排按钮。
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true, locale: 'zh-CN' });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 拦截振荡器创建次数，验证音效确实是「现场合成」而不是播放素材
  await page.addInitScript(() => {
    window.__audioProbe = { oscillators: 0 };
    const patch = (Ctor) => {
      if (!Ctor || !Ctor.prototype) return;
      const orig = Ctor.prototype.createOscillator;
      Ctor.prototype.createOscillator = function (...args) {
        window.__audioProbe.oscillators += 1;
        return orig.apply(this, args);
      };
    };
    patch(window.AudioContext);
    patch(window.webkitAudioContext);
  });

  const audioRequests = [];
  page.on('request', (req) => {
    if (/\.(mp3|ogg|wav|m4a|aac|flac|opus)(\?|$)/i.test(req.url())) audioRequests.push(req.url());
  });

  t.after(async () => {
    await browser.close();
    server.close();
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.click('#start-btn');
  await page.waitForFunction(() => document.getElementById('board').dataset.piece);

  // 键盘：移动 + 旋转 + 硬降
  const xBefore = Number(await page.getAttribute('#board', 'data-x'));
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(
    (x) => Number(document.getElementById('board').dataset.x) !== x,
    xBefore,
  );
  assert.notEqual(Number(await page.getAttribute('#board', 'data-x')), xBefore, '方向键应能移动方块');

  const rotBefore = Number(await page.getAttribute('#board', 'data-rot'));
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(
    (r) => Number(document.getElementById('board').dataset.rot) !== r,
    rotBefore,
  );
  assert.notEqual(Number(await page.getAttribute('#board', 'data-rot')), rotBefore, '旋转键应能改变朝向');

  await page.keyboard.press('Space');
  await page.waitForFunction(() => Number(document.getElementById('board').dataset.pieces) >= 1);
  const filledAfterDrop = await page.locator('#board .cell.p').count();
  assert.ok(filledAfterDrop >= 4, `硬降后棋盘应留下方块，实际 ${filledAfterDrop}`);

  // 触屏按钮：移动 + 硬降
  await page.click('.ctl[data-act="left"]');
  await page.click('.ctl[data-act="drop"]');
  await page.waitForFunction(() => Number(document.getElementById('board').dataset.pieces) >= 2);

  const probe = await page.evaluate(() => window.__audioProbe);
  assert.ok(probe.oscillators > 0, `落子/移动应创建振荡器节点，实际 ${probe.oscillators}`);
  assert.deepEqual(audioRequests, [], `不应请求任何音频文件，实际请求了 ${audioRequests.join(' | ')}`);
  assert.deepEqual(pageErrors, [], `页面抛出异常: ${pageErrors.join(' | ')}`);
});
