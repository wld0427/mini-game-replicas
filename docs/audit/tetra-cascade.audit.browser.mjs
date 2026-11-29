import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/tetra-cascade/test/helpers.mjs';
import { pieceCells, BOARD_H, BOARD_W } from '../../games/tetra-cascade/src/logic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../games/tetra-cascade');
const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
await page.waitForSelector('#board .cell');

console.log('=== A. 首屏：棋盘是否可见 ===');
{
  const info = await page.evaluate(() => {
    const board = document.getElementById('board');
    const overlay = document.getElementById('overlay');
    const br = board.getBoundingClientRect();
    const or = overlay.getBoundingClientRect();
    const cs = getComputedStyle(overlay);
    return {
      boardCells: board.querySelectorAll('.cell').length,
      boardH: Math.round(br.height),
      boardW: Math.round(br.width),
      overlayBg: cs.backgroundColor,
      overlayBlur: cs.backdropFilter,
      overlayCovers: or.height >= br.height && or.width >= br.width,
    };
  });
  console.log('   ', JSON.stringify(info));
  if (info.overlayCovers) {
    const alpha = parseFloat((info.overlayBg.match(/[\d.]+/g) || [])[3] || '0');
    if (alpha >= 0.7) bad(`首屏遮罩不透明度 ${alpha}，棋盘被盖住（棋盘 ${info.boardH}px 高全被罩住，玩家看不到网格）`);
    else ok(`首屏遮罩不透明度 ${alpha}，棋盘仍透出`);
  }
}

console.log('\n=== B. 首屏：「下一个」与「暂存」预览框 ===');
{
  const info = await page.evaluate(() => ({
    holdBox: document.querySelectorAll('#hold-box .mini-cell').length,
    nextBox: document.querySelectorAll('#next-box *').length,
    nextExists: !!document.getElementById('next-box'),
  }));
  console.log('   ', JSON.stringify(info));
  if (info.nextExists && info.nextBox === 0) bad('「下一个」预览框在首屏整个是空的（看起来像没渲染）');
  else ok('「下一个」预览框有内容');
}

console.log('\n=== C. 开局后棋盘是否正常显示 ===');
{
  await page.click('#start-btn');
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const board = document.getElementById('board');
    const cells = board.querySelectorAll('.cell');
    // 空格子底色本就是 3.5% 透明度（网格线），不能拿它判断"可见"；
    // 要看的是**已落子的格子**有没有实心底色
    const solid = [];
    for (const c of board.querySelectorAll('.cell')) {
      const bg = getComputedStyle(c).backgroundColor;
      const m = bg.match(/[\d.]+/g);
      // rgb() 没有 alpha 分量 = 不透明；只有 rgba()/带 / 的才是半透明
      const alpha = m ? (m.length >= 4 ? parseFloat(m[3]) : 1) : 0;
      if (alpha > 0.5) solid.push(bg);
    }
    return {
      cells: cells.length,
      filled: board.querySelectorAll('.cell.filled, .cell.p, .cell.block').length,
      solidCells: solid.length,
      overlayHidden: document.getElementById('overlay').hidden,
      nextPieces: document.querySelectorAll('#next-box .next-piece, #next-box > *').length,
    };
  });
  console.log('   ', JSON.stringify(info));
  info.overlayHidden ? ok('开局后遮罩隐藏，棋盘可见') : bad('开局后遮罩没有隐藏');
  info.solidCells > 0 ? ok(`已落子的格子有实心底色（${info.solidCells} 个）`) : bad('棋盘上没有任何实心底色的格子');
  info.nextPieces > 0 ? ok('「下一个」预览有方块') : bad('「下一个」预览仍为空');
}

console.log('\n=== D. HUD 是否实时更新 ===');
{
  const before = (await page.textContent('#stat-score')).trim();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  const after = (await page.textContent('#stat-score')).trim();
  const lines = (await page.textContent('#stat-lines')).trim();
  console.log(`   分数 ${before} → ${after}，行数 ${lines}`);
  Number(after) > Number(before) ? ok('落子后分数会更新') : bad(`落子后分数没更新（${before} → ${after}）`);
}

console.log('\n=== E. 落子计数是否可见 ===');
{
  const has = await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll('#hud .hud-item dt')).map((n) => n.textContent.trim());
    return ids;
  });
  console.log('   HUD 项目:', has.join(' / '));
  if (!has.some((t) => /落子|方块|piece/i.test(t))) bad('HUD 没有落子计数');
  else ok('HUD 有落子计数');
}

console.log('\n=== F. 浏览器里真玩一遍：消行后堆叠是否留在底部（防上下翻转）===');
{
  // 早期 clearRows 消行后把整个堆叠上下翻转 —— 逻辑层是 bug，浏览器里表现为
  // 「消一行就死」：堆叠瞬间跳到棋盘顶部，下一块在出生点直接撞死。
  // 这里用真实按键在真实页面里玩到消行，然后检查 **DOM 上** 方块仍压在棋盘底部。
  const readBoard = () => page.evaluate(() => {
    const board = document.getElementById('board');
    const occ = [];
    for (const c of board.querySelectorAll('.cell')) occ.push(c.classList.contains('p') ? 1 : 0);
    return {
      occ,
      piece: board.dataset.piece || null,
      x: Number(board.dataset.x),
      rot: Number(board.dataset.rot),
      pieces: Number(board.dataset.pieces),
      phase: document.getElementById('overlay').dataset.state || '',
    };
  });

  const waitDom = (fn, arg, timeout = 2500) => page.waitForFunction(fn, arg, { timeout, polling: 50 }).then(() => true).catch(() => false);

  /** 去掉当前活动方块，得到「已落子」的占用图。 */
  const stripActive = (st) => {
    const occ = st.occ.slice();
    if (!st.piece) return occ;
    for (let y = 0; y < 4; y += 1) {
      const cells = pieceCells(st.piece, st.rot, st.x, y);
      const ok = cells.every(([r, c]) => r >= 0 && r < BOARD_H && c >= 0 && c < BOARD_W && occ[r * BOARD_W + c]);
      if (!ok) continue;
      for (const [r, c] of cells) occ[r * BOARD_W + c] = 0;
      return occ;
    }
    return occ;
  };

  const simulateDrop = (occ, id, rot, x) => {
    const fits = (yy) => pieceCells(id, rot, x, yy).every(([r, c]) => (
      r >= 0 && r < BOARD_H && c >= 0 && c < BOARD_W && !occ[r * BOARD_W + c]
    ));
    if (!fits(0)) return null;
    let y = 0;
    while (fits(y + 1)) y += 1;
    const b = occ.slice();
    for (const [r, c] of pieceCells(id, rot, x, y)) b[r * BOARD_W + c] = 1;
    let cleared = 0;
    for (let r = BOARD_H - 1; r >= 0; r -= 1) {
      let full = true;
      for (let c = 0; c < BOARD_W; c += 1) if (!b[r * BOARD_W + c]) { full = false; break; }
      if (!full) continue;
      cleared += 1;
      for (let rr = r; rr > 0; rr -= 1) for (let cc = 0; cc < BOARD_W; cc += 1) b[rr * BOARD_W + cc] = b[(rr - 1) * BOARD_W + cc];
      for (let cc = 0; cc < BOARD_W; cc += 1) b[cc] = 0;
    }
    return { board: b, cleared };
  };

  const score = (board, cleared) => {
    const heights = new Array(BOARD_W).fill(0);
    let holes = 0;
    for (let c = 0; c < BOARD_W; c += 1) {
      let seen = false;
      for (let r = 0; r < BOARD_H; r += 1) {
        if (board[r * BOARD_W + c]) { if (!seen) { seen = true; heights[c] = BOARD_H - r; } }
        else if (seen) holes += 1;
      }
    }
    let aggregate = 0;
    let bump = 0;
    let maxHeight = 0;
    for (let c = 0; c < BOARD_W; c += 1) { aggregate += heights[c]; if (heights[c] > maxHeight) maxHeight = heights[c]; }
    for (let c = 0; c < BOARD_W - 1; c += 1) bump += Math.abs(heights[c] - heights[c + 1]);
    return cleared * 14 + holes * -9 + aggregate * -0.6 + bump * -0.6 + maxHeight * -2;
  };

  const candidates = (occ, id) => {
    const list = [];
    for (let rot = 0; rot < 4; rot += 1) {
      for (let x = -2; x < BOARD_W; x += 1) {
        const drop = simulateDrop(occ, id, rot, x);
        if (!drop) continue;
        list.push({ rot, x, score: score(drop.board, drop.cleared), cleared: drop.cleared });
      }
    }
    return list.sort((a, b) => b.score - a.score).slice(0, 6);
  };

  let clearedSeen = false;
  let afterClear = null;
  let played = 0;
  for (let step = 0; step < 90 && !clearedSeen; step += 1) {
    const st = await readBoard();
    if (st.phase && st.phase !== 'playing') { bad(`第 ${played} 块之后游戏已结束（state=${st.phase}），没能玩到消行`); break; }
    const lines = Number((await page.textContent('#stat-lines')).trim());
    if (lines > 0) { clearedSeen = true; afterClear = st; break; }
    const occ = stripActive(st);
    const list = candidates(occ, st.piece);
    let placed = false;
    for (const cand of list) {
      const rotSteps = (cand.rot - st.rot + 4) % 4;
      for (let k = 0; k < rotSteps; k += 1) await page.keyboard.press('ArrowUp');
      if (rotSteps > 0) {
        await waitDom((a) => {
          const b = document.getElementById('board');
          return Number(b.dataset.rot) !== a.rot || (document.getElementById('overlay').dataset.state || '') !== 'playing';
        }, { rot: st.rot });
      }
      const mid = await readBoard();
      if (mid.rot !== cand.rot) continue;
      const dx = cand.x - mid.x;
      if (dx !== 0) {
        const key = dx < 0 ? 'ArrowLeft' : 'ArrowRight';
        for (let k = 0; k < Math.abs(dx); k += 1) await page.keyboard.press(key);
        await waitDom((a) => {
          const b = document.getElementById('board');
          return Number(b.dataset.x) !== a.x || (document.getElementById('overlay').dataset.state || '') !== 'playing';
        }, { x: mid.x });
      }
      const now = await readBoard();
      if (now.x !== cand.x) continue;
      const before = now.pieces;
      await page.keyboard.press('Space');
      await waitDom((a) => {
        const b = document.getElementById('board');
        return Number(b.dataset.pieces) !== a.pieces || (document.getElementById('overlay').dataset.state || '') !== 'playing';
      }, { pieces: before }, 4000);
      placed = true;
      break;
    }
    if (!placed) { await page.keyboard.press('Space'); await page.waitForTimeout(120); }
    played += 1;
    const linesNow = Number((await page.textContent('#stat-lines')).trim());
    if (linesNow > 0) {
      clearedSeen = true;
      await page.waitForTimeout(200);
      afterClear = await readBoard();
    }
  }

  const linesFinal = Number((await page.textContent('#stat-lines')).trim());
  const piecesFinal = Number((await page.textContent('#stat-pieces')).trim());
  console.log(`   实际玩了 ${played} 块，累计消行 ${linesFinal}`);
  if (!clearedSeen) {
    bad(`玩了 ${played} 块仍未消行（消行数 ${linesFinal}），无法验证消行后的堆叠位置`);
  } else {
    ok(`在浏览器里真实消行（累计 ${linesFinal} 行）`);
    // 只看「已落子的堆叠」：当前活动方块出生在顶部几行，不属于堆叠
    const occ = stripActive(afterClear);
    const anyFilled = occ.some((v) => v);
    const bottomFilled = occ.slice((BOARD_H - 1) * BOARD_W).some((v) => v);
    const topFilled = occ.slice(0, 4 * BOARD_W).some((v) => v);
    console.log(`   消行后（只看堆叠）：非空=${anyFilled} 底行有块=${bottomFilled} 顶部 4 行有块=${topFilled}`);
    if (anyFilled && !bottomFilled) {
      bad('消行后堆叠没有压在棋盘底部 —— 上下翻转的典型症状');
    } else {
      ok('消行后堆叠仍压在棋盘底部');
    }
    if (topFilled) {
      bad('消行后棋盘顶部 4 行还有方块（堆叠跳到了上半区）');
    } else {
      ok('消行后棋盘顶部 4 行是空的');
    }
    if (afterClear.phase && afterClear.phase !== 'playing') {
      bad(`消行后游戏直接结束了（state=${afterClear.phase}）—— 「一消行就死」`);
    } else {
      ok('消行后对局继续，没有「一消行就死」');
    }
    if (piecesFinal <= 0) bad('落子计数没有增长');
  }
}

console.log('\n=== G. 错误日志 ===');
errs.length ? bad(`页面报错：${errs.join(' | ')}`) : ok('无 JS 报错 / console error');

await browser.close();
server.close();
console.log('\n=== 结论 ===');
console.log(problems.length ? `发现 ${problems.length} 个问题` : '浏览器侧未发现问题');
