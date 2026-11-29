import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOARD_H,
  BOARD_W,
  COMBO_SCORE,
  HARD_DROP_SCORE,
  KICKS,
  LINES_PER_LEVEL,
  LINE_SCORES,
  LOCK_DELAY_MS,
  LOCK_RESETS_MAX,
  MILESTONES,
  PIECES,
  PIECE_IDS,
  SOFT_DROP_SCORE,
} from '../assets/data.js';
import {
  ACHIEVEMENTS,
  clearRows,
  collides,
  createBoard,
  createGame,
  createProfile,
  dailySeed,
  deserializeProfile,
  dexProgress,
  findFullRows,
  ghostY,
  gravityInterval,
  hardDrop,
  holdPiece,
  lockPiece,
  milestoneState,
  mulberry32,
  pieceCells,
  recordGame,
  refillQueue,
  serializeProfile,
  shuffle,
  softDrop,
  tick,
  tryMove,
  tryRotate,
} from '../src/logic.js';

/** 造一个干净的对局，并把当前方块放到指定位置。 */
function gameWith(pieceId, rot, x, y) {
  const game = createGame(42);
  game.board = createBoard();
  game.active = { id: pieceId, rot, x, y };
  return game;
}

/** 把底部若干行填满，只留最后若干列空着。 */
function fillRows(game, fromRow, count, gapCols) {
  for (let r = fromRow; r < fromRow + count; r += 1) {
    for (let c = 0; c < BOARD_W - gapCols; c += 1) game.board[r][c] = 'j';
  }
}

/* ── 数据完整性 ───────────────────────────────────── */

/** @covers F-001 */
test('七种方块的旋转态都合法', () => {
  assert.equal(PIECE_IDS.length, 7);
  for (const id of PIECE_IDS) {
    const piece = PIECES[id];
    assert.ok(piece, `缺少方块 ${id}`);
    assert.equal(piece.states.length, 4, `${id} 应有 4 个旋转态`);
    for (const state of piece.states) {
      assert.equal(state.length, 4, `${id} 的每个旋转态应有 4 格`);
      for (const [r, c] of state) {
        assert.ok(r >= 0 && r < piece.size, `${id} 行越界`);
        assert.ok(c >= 0 && c < piece.size, `${id} 列越界`);
      }
    }
  }
});

/** @covers F-001 */
test('旋转态之间是严格的 90° 旋转关系', () => {
  for (const id of PIECE_IDS) {
    const piece = PIECES[id];
    for (let k = 0; k < 4; k += 1) {
      const expected = piece.states[k]
        .map(([r, c]) => [c, piece.size - 1 - r])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const actual = piece.states[(k + 1) % 4]
        .slice()
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      assert.deepEqual(actual, expected, `${id} 的第 ${k} 个旋转态不自洽`);
    }
  }
});

/** @covers F-001 */
test('方块颜色与文案齐全', () => {
  for (const id of PIECE_IDS) {
    assert.match(PIECES[id].color, /^#[0-9a-f]{6}$/, `${id} 颜色格式非法`);
    assert.ok(PIECES[id].zh && PIECES[id].en && PIECES[id].ja, `${id} 缺少三语名称`);
  }
});

/* ── 棋盘与碰撞 ───────────────────────────────────── */

/** @covers F-001 */
test('棋盘尺寸正确且初始为空', () => {
  const board = createBoard();
  assert.equal(board.length, BOARD_H);
  assert.equal(board[0].length, BOARD_W);
  assert.equal(board.flat().filter(Boolean).length, 0);
});

/** @covers F-004 */
test('碰撞检测能识别左右越界、底部越界与占用', () => {
  const board = createBoard();
  assert.equal(collides(board, 'i', 0, -3, 0), true, '左越界应判定为碰撞');
  assert.equal(collides(board, 'i', 0, BOARD_W - 1, 0), true, '右越界应判定为碰撞');
  assert.equal(collides(board, 'i', 1, 0, BOARD_H - 2), true, '底部越界应判定为碰撞');
  assert.equal(collides(board, 'i', 0, 0, -2), false, '棋盘上方应允许');
  board[5][3] = 't';
  assert.equal(collides(board, 'o', 0, 3, 4), true, '撞到已有方块应判定为碰撞');
});

/** @covers F-004 */
test('方块占据的格子 = 原点 + 偏移', () => {
  const cells = pieceCells('i', 0, 2, 5);
  assert.equal(cells.length, 4);
  for (const [r, c] of cells) {
    assert.ok(r >= 5 && r < 5 + 4);
    assert.ok(c >= 2 && c < 2 + 4);
  }
});

/* ── 7-bag ────────────────────────────────────────── */

/** @covers F-002 */
test('7-bag：每袋七种各一', () => {
  const game = createGame(2026);
  game.bag = [];
  game.queue = [];
  refillQueue(game);
  // 把这一袋彻底抽干：先取队列里的，再取袋里剩下的
  const fromQueue = game.queue.splice(0, game.queue.length);
  const fromBag = game.bag.splice(0, game.bag.length);
  const bag = fromQueue.concat(fromBag);
  assert.equal(bag.length, 7, `一袋应有 7 块，实际 ${bag.length}`);
  assert.equal(new Set(bag).size, 7, `一袋里应七种齐全: ${bag.join(',')}`);
});

/** @covers F-002 */
test('7-bag：同一种方块不会连续缺席超过 12 块', () => {
  const game = createGame(2026);
  const seq = [game.active.id];
  while (seq.length < 210) {
    refillQueue(game);
    seq.push(game.queue.shift());
  }
  for (const id of PIECE_IDS) {
    const at = seq.map((v, i) => (v === id ? i : -1)).filter((i) => i >= 0);
    assert.ok(at.length > 10, `${id} 出现次数太少`);
    for (let k = 1; k < at.length; k += 1) {
      const gap = at[k] - at[k - 1] - 1;
      assert.ok(gap <= 12, `${id} 连续缺席 ${gap} 块，超过 12`);
    }
  }
});

/** @covers F-003 */
test('预备队列常驻 5 个，随用随补', () => {
  const game = createGame(2026);
  assert.equal(game.queue.length, 5, `开局队列应有 5 个，实际 ${game.queue.length}`);
  for (let i = 0; i < 30; i += 1) {
    hardDrop(game);
    assert.equal(game.queue.length, 5, `第 ${i + 1} 次落子后队列应补满到 5，实际 ${game.queue.length}`);
    if (game.over) break;
    assert.ok(game.active, '队列补满后应有活动方块');
  }
});

/** @covers F-002 */
test('洗牌不修改入参且结果唯一', () => {
  const src = PIECE_IDS.slice();
  const out = shuffle(src, mulberry32(5));
  assert.deepEqual(src, PIECE_IDS, '入参不应被修改');
  assert.equal(new Set(out).size, 7);
});

/** @covers F-016 */
test('同一天的挑战种子一致，不同天不同', () => {
  assert.equal(dailySeed('2026-11-25'), dailySeed('2026-11-25'));
  assert.notEqual(dailySeed('2026-11-25'), dailySeed('2026-11-26'));
});

/* ── 消行与计分 ───────────────────────────────────── */

/** @covers F-010 */
test('满行识别与消行后上方下落', () => {
  const board = createBoard();
  board[19] = new Array(BOARD_W).fill('i');
  board[18] = new Array(BOARD_W).fill('t');
  const rows = findFullRows(board);
  assert.deepEqual(rows, [18, 19]);
  const next = clearRows(board, rows);
  assert.equal(next.length, BOARD_H);
  assert.equal(next.flat().filter(Boolean).length, 0, '消行后应只剩空行');
});

/**
 * 消行后堆叠必须「留在底部」，不能上下翻转。
 *
 * 这是一条回归测试：早期 clearRows 从下往上重建棋盘且把空行补在底部，
 * 导致每次消行整个堆叠被上下翻转 —— 方块刚垒到底部，第一次消行后
 * 瞬间跳到棋盘顶部，核心循环当场失效（表现为「一消行就死」）。
 * 早期那条用例只断言「消行后非空格数」，翻转后计数不变，所以没能拦住。
 *
 * @covers F-010
 */
test('消行后堆叠留在底部且上下次序不变（防翻转回归）', () => {
  const board = createBoard();
  // 底部堆一块，向上留两个记号；中间放一条满行
  board[19][0] = 'i';
  board[19][1] = 'i';
  board[15][2] = 't';
  board[10][3] = 'o';
  board[12] = new Array(BOARD_W).fill('s');

  const next = clearRows(board, [12]);

  // 1) 底部的方块仍在底部（row 19），不能跑到顶部
  assert.equal(next[19][0], 'i', '底部方块必须仍在最底行');
  assert.equal(next[19][1], 'i', '底部方块必须仍在最底行');

  // 2) 满行上方的行整体下落一行，相对次序不变；满行下方的行原地不动
  assert.equal(next[11][3], 'o', '满行上方的记号应下移一行');
  assert.equal(next[15][2], 't', '满行下方的记号应原地不动');

  // 3) 空行补在顶部（棋盘顶上留白），不是底部
  assert.ok(
    next.slice(0, 8).every((row) => row.every((v) => v === null)),
    '消行后空行应补在顶部',
  );
  assert.ok(
    next.slice(8).some((row) => row.some((v) => v !== null)),
    '消行后剩余堆叠应落在下半部分，不能倒挂到顶部',
  );

  // 4) 整列高度不变量：每列的方块总数不变（翻转不会改变计数，必须靠位置断言区分）
  const before = board.map((row) => row.filter(Boolean).length);
  const after = next.map((row) => row.filter(Boolean).length);
  assert.equal(
    after.reduce((a, b) => a + b, 0),
    before.reduce((a, b) => a + b, 0) - BOARD_W,
    '只有被消的那一行应该消失',
  );
});

/**
 * 对局层面的回归：真的消掉最底一行后，堆叠必须仍在底部、且对局不判负。
 * 翻转时代的症状是「消一行就死」—— 堆叠跳到顶部，下一块出生即撞死。
 *
 * @covers F-010
 */
test('消掉最底一行后对局继续，堆叠不跳到顶部（防一消行就死）', () => {
  const game = gameWith('o', 0, 8, BOARD_H - 2);
  for (let c = 0; c < 8; c += 1) game.board[BOARD_H - 1][c] = 'j';

  const event = lockPiece(game);
  assert.equal(event.cleared, 1, '应消掉最底一行');
  assert.equal(game.over, false, '消行后不应判负');
  assert.equal(game.lines, 1);

  // O 块原本占据 18/19 行；第 19 行被消后，它必须落到最底行
  assert.equal(game.board[BOARD_H - 1][8], 'o', '消行后 O 块应落到最底行');
  assert.equal(game.board[BOARD_H - 1][9], 'o', '消行后 O 块应落到最底行');

  // 顶部必须干净：翻转会让所有残块出现在上半部分
  const topFilled = game.board.slice(0, BOARD_H - 2).flat().filter(Boolean).length;
  assert.equal(topFilled, 0, '消行后棋盘上半部分不应还有方块');
});

/** @covers F-010 */
test('消行计分按档位乘等级', () => {
  const cases = [[1, 100], [2, 300], [3, 500], [4, 800]];
  for (const [rows, base] of cases) {
    const game = gameWith('i', 1, 7, BOARD_H - rows);
    game.level = 3;
    fillRows(game, BOARD_H - rows, rows, 1);
    const event = lockPiece(game);
    assert.equal(event.cleared, rows, `应消 ${rows} 行`);
    // 首次消行没有「连消」，只有基础分 × 等级
    assert.equal(event.gained, base * 3, `${rows} 行得分不符`);
  }
});

/** @covers F-011 */
test('连击：连续消行递增，断开后归零', () => {
  const game = createGame(11);
  game.level = 1;

  fillRows(game, BOARD_H - 1, 1, 1);
  game.active = { id: 'i', rot: 1, x: 7, y: BOARD_H - 2 };
  const first = lockPiece(game);
  assert.equal(first.cleared, 1);
  assert.equal(game.combo, 1);

  fillRows(game, BOARD_H - 1, 1, 1);
  game.active = { id: 'i', rot: 1, x: 7, y: BOARD_H - 2 };
  const second = lockPiece(game);
  assert.equal(second.cleared, 1);
  assert.equal(game.combo, 2, '连续消行连击应 +1');

  game.active = { id: 'o', rot: 0, x: 4, y: 0 };
  lockPiece(game);
  assert.equal(game.combo, 0, '没消行应清零连击');
});

/** @covers F-010 */
test('四行齐消会被记为 tetris', () => {
  const game = gameWith('i', 1, 7, BOARD_H - 4);
  fillRows(game, BOARD_H - 4, 4, 1);
  const event = lockPiece(game);
  assert.equal(event.cleared, 4);
  assert.equal(game.tetrises, 1);
});

/** @covers F-012 */
test('等级每满 10 行提升一级', () => {
  const game = createGame(3);
  assert.equal(game.level, 1);
  game.lines = LINES_PER_LEVEL - 1;
  game.active = { id: 'o', rot: 0, x: 4, y: 0 };
  lockPiece(game);
  assert.equal(game.level, 1);
  game.lines = LINES_PER_LEVEL;
  game.active = { id: 'o', rot: 0, x: 4, y: 0 };
  lockPiece(game);
  assert.equal(game.level, 2);
});

/* ── 重力与锁定延迟 ───────────────────────────────── */

/** @covers F-012 */
test('重力间隔随等级递减且不低于 60ms', () => {
  let previous = Infinity;
  for (let level = 1; level <= 30; level += 1) {
    const interval = gravityInterval(level);
    assert.ok(interval <= previous, `等级 ${level} 的间隔应更短`);
    assert.ok(interval >= 60, `间隔不应低于 60ms: ${interval}`);
    previous = interval;
  }
  assert.equal(gravityInterval(1), 1000);
});

/** @covers F-009 */
test('落地后延迟锁定，移动可续命', () => {
  const game = gameWith('o', 0, 4, BOARD_H - 3);
  game.board[BOARD_H - 1][4] = 'j';
  game.board[BOARD_H - 1][5] = 'j';

  // 用真实帧长推进，直到落地
  let frames = 0;
  while (!game.grounded && frames < 300) {
    tick(game, 16);
    frames += 1;
  }
  assert.equal(game.grounded, true, '应当落地');

  // 不到锁定延迟不应锁定
  const before = game.pieces;
  while (game.lockTimer < LOCK_DELAY_MS - 100) tick(game, 16);
  assert.equal(game.pieces, before, '未到锁定延迟不应锁定');

  // 落地状态下移动可以续命
  const timerBefore = game.lockTimer;
  assert.equal(tryMove(game, -1, 0), true);
  assert.ok(game.lockTimer < timerBefore, '移动后锁定计时应被重置');
});

/** @covers F-009 */
test('锁定延迟到期后自动锁定', () => {
  const game = gameWith('o', 0, 4, BOARD_H - 3);
  game.board[BOARD_H - 1][4] = 'j';
  game.board[BOARD_H - 1][5] = 'j';

  let frames = 0;
  let event = null;
  while (!event && frames < 600) {
    event = tick(game, 16);
    frames += 1;
  }
  assert.ok(event, '到期应触发锁定');
  assert.equal(game.pieces, 1, '锁定后应记一次落子');
  // 落地到锁定大约需要一个锁定延迟
  assert.ok(frames * 16 >= LOCK_DELAY_MS, `锁定耗时 ${frames * 16}ms 应不少于 ${LOCK_DELAY_MS}ms`);
});

/** @covers F-009 */
test('落地后连续移动的续命次数有上限', () => {
  const game = gameWith('o', 0, 4, BOARD_H - 3);
  game.board[BOARD_H - 1][4] = 'j';
  game.board[BOARD_H - 1][5] = 'j';
  let frames = 0;
  while (!game.grounded && frames < 300) {
    tick(game, 16);
    frames += 1;
  }
  assert.equal(game.grounded, true);
  for (let i = 0; i < LOCK_RESETS_MAX + 5; i += 1) {
    tryMove(game, -1, 0);
    tryMove(game, 1, 0);
  }
  assert.ok(game.lockResets <= LOCK_RESETS_MAX, `续命次数不应超过上限: ${game.lockResets}`);
});

/** @covers F-004 */
test('移动受边界限制', () => {
  const game = gameWith('i', 0, 0, 0);
  assert.equal(tryMove(game, -1, 0), false, '左移出界应失败');
  assert.equal(tryMove(game, 1, 0), true);
  const right = gameWith('i', 0, BOARD_W - 4, 0);
  assert.equal(tryMove(right, 1, 0), false, '右移出界应失败');
});

/** @covers F-005 */
test('旋转在贴边时会被踢墙救回', () => {
  const game = gameWith('i', 0, 0, 0);
  // 横 I 在最左边转成竖 I 会越界，踢墙表应把它挪回来
  const ok = tryRotate(game, 1);
  assert.equal(ok, true, '贴边旋转应通过踢墙成功');
  assert.ok(game.active.x >= 0 && game.active.x + PIECES.i.size <= BOARD_W);
  assert.equal(collides(game.board, game.active.id, game.active.rot, game.active.x, game.active.y), false);
});

/** @covers F-005 */
test('旋转四次回到原朝向', () => {
  const game = gameWith('t', 0, 3, 0);
  for (let i = 0; i < 4; i += 1) tryRotate(game, 1);
  assert.equal(game.active.rot, 0);
});

/** @covers F-005 */
test('踢墙候选表非空且以原位优先', () => {
  assert.ok(KICKS.length >= 3);
  assert.equal(KICKS[0], 0);
});

/** @covers F-006 */
test('暂存一次落地前只能用一次', () => {
  const game = createGame(8);
  assert.equal(holdPiece(game), true);
  assert.equal(holdPiece(game), false, '同一块落地前不能重复暂存');
  // 先把方块挪下来再锁定，避免直接堆到顶导致游戏结束
  for (let i = 0; i < 10; i += 1) tryMove(game, 0, 1);
  lockPiece(game);
  assert.equal(game.over, false, '不应提前结束');
  assert.equal(holdPiece(game), true, '落地后可以再次暂存');
});

/** @covers F-006 */
test('暂存会交换暂存位与当前方块', () => {
  const game = createGame(8);
  const first = game.active.id;
  holdPiece(game);
  assert.equal(game.hold, first, '第一次暂存应把当前方块放进暂存位');
  const spawned = game.active.id;
  assert.notEqual(spawned, first, '暂存后应换成预备队列里的方块');

  for (let i = 0; i < 10; i += 1) tryMove(game, 0, 1);
  lockPiece(game); // 落地后暂存锁重置
  assert.equal(game.holdUsed, false, '落地后暂存锁应重置');

  const current = game.active.id;
  const inHold = game.hold;
  holdPiece(game);
  assert.equal(game.hold, current, '再次暂存应把当前方块放进暂存位');
  assert.equal(game.active.id, inHold, '暂存位里的方块应回到场上');
  assert.notEqual(game.active.id, spawned, '刚才锁定的那块不应再回来');
});

/* ── 硬降 / 软降 / 幽灵块 ─────────────────────────── */

/** @covers F-008 */
test('硬降直接落底并锁定，按格计分', () => {
  const game = gameWith('o', 0, 4, 0);
  const { points, event } = hardDrop(game);
  assert.equal(points, (BOARD_H - 2) * HARD_DROP_SCORE, '硬降应按下落格数计分');
  assert.ok(event, '硬降应触发锁定');
  assert.equal(game.pieces, 1);
});

/** @covers F-008 */
test('软降下落一格并加分', () => {
  const game = gameWith('o', 0, 4, 0);
  const before = game.score;
  const points = softDrop(game);
  assert.equal(points, SOFT_DROP_SCORE);
  assert.equal(game.score, before + SOFT_DROP_SCORE);
  assert.equal(game.active.y, 1);
});

/** @covers F-007 */
test('幽灵块给出会落到的位置', () => {
  const game = gameWith('o', 0, 4, 0);
  game.board[BOARD_H - 1][4] = 'j';
  const gy = ghostY(game);
  assert.equal(gy, BOARD_H - 3, '幽灵块应停在障碍物正上方');
  assert.equal(collides(game.board, 'o', 0, 4, gy), false);
});

/* ── 游戏结束 ─────────────────────────────────────── */

/** @covers F-013 */
test('出生点被占时游戏结束', () => {
  const game = createGame(6);
  // 顶部堆到很高，但给当前这块留出落点
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < BOARD_W; c += 1) {
      if (r <= 1 && c >= 4 && c <= 8) continue; // 给当前这块留落点（否则会凑满整行被消掉）
      if (r >= 2 && c === BOARD_W - 1) continue; // 别让下方整行被消掉
      game.board[r][c] = 'j';
    }
  }
  game.active = { id: 'o', rot: 0, x: 4, y: 0 };
  const event = lockPiece(game);
  assert.equal(event.over, true, '新方块放不下应判定游戏结束');
  assert.equal(game.over, true);
});

/* ── 图鉴与档案 ───────────────────────────────────── */

/** @covers F-014 */
test('对局会累计每种方块的使用与消行', () => {
  const game = createGame(15);
  game.active = { id: 't', rot: 0, x: 4, y: 0 };
  lockPiece(game);
  assert.equal(game.used.t, 1);
  assert.equal(game.pieces, 1);
});

/** @covers F-014 */
test('里程碑按使用次数与消行数判定', () => {
  const profile = createProfile();
  const empty = milestoneState(profile, 'i');
  assert.equal(empty.first, false);
  assert.equal(empty.adept, false);

  profile.pieces.i.used = 20;
  profile.pieces.i.lines = 3;
  const full = milestoneState(profile, 'i');
  assert.equal(full.first, true);
  assert.equal(full.adept, true);
  assert.equal(full.clearer, true);
});

/** @covers F-018 */
test('结算一局会把成绩并入档案并解锁里程碑', () => {
  const profile = createProfile();
  const game = createGame(21);
  game.active = { id: 'i', rot: 0, x: 4, y: 0 };
  lockPiece(game);
  game.score = 1234;
  game.lines = 5;

  const { profile: next, unlocked, milestones } = recordGame(profile, game, '2026-11-25', false);
  assert.equal(next.pieces.i.used, 1);
  assert.equal(next.stats.games, 1);
  assert.equal(next.best.score, 1234);
  assert.equal(next.stats.lines, 5);
  assert.ok(milestones.length >= 1, '应解锁「初次登场」里程碑');
  assert.ok(unlocked.length >= 1, '应解锁「初次落子」成就');
});

/** @covers F-016 */
test('今日挑战成绩单独记录', () => {
  const profile = createProfile();
  const game = createGame(22);
  game.score = 777;
  const { profile: next } = recordGame(profile, game, '2026-11-25', true);
  assert.equal(next.daily.date, '2026-11-25');
  assert.equal(next.daily.best, 777);
  assert.equal(next.best.score, 777);
});

/** @covers F-017 */
test('档案往返与脏数据容错', () => {
  const profile = createProfile();
  profile.pieces.i.used = 12;
  profile.best.score = 999;
  const restored = deserializeProfile(serializeProfile(profile));
  assert.equal(restored.pieces.i.used, 12);
  assert.equal(restored.best.score, 999);

  const dirty = [
    null, '', 'not json', '[]', '"str"',
    '{"pieces": "oops"}',
    '{"pieces": {"i": {"used": "many"}}}',
    '{"best": {"score": -5}}',
    '{"stats": {"games": "x"}}',
    '{"achievements": {"nope": true}}',
  ];
  for (const raw of dirty) {
    const state = deserializeProfile(raw);
    assert.equal(typeof state, 'object');
    assert.ok(state.best.score >= 0);
    assert.ok(state.stats.games >= 0);
    for (const id of PIECE_IDS) {
      assert.ok(state.pieces[id].used >= 0);
      assert.ok(state.pieces[id].lines >= 0);
    }
  }
});

/** @covers F-014 */
test('图鉴进度统计正确', () => {
  const profile = createProfile();
  assert.equal(dexProgress(profile).done, 0);
  assert.equal(dexProgress(profile).total, PIECE_IDS.length * MILESTONES.length);
  profile.pieces.i.used = 20;
  profile.pieces.i.lines = 3;
  assert.equal(dexProgress(profile).done, 3);
});

/** @covers F-015 */
test('所有成就都有三语文案', () => {
  for (const ach of ACHIEVEMENTS) {
    assert.ok(ach.zh && ach.en && ach.ja, `${ach.id} 缺少文案`);
    assert.equal(typeof ach.test, 'function');
  }
});

/* ── 边界输入 ─────────────────────────────────────── */

/** @covers F-017 */
test('未知方块不会炸出异常格子', () => {
  assert.deepEqual(pieceCells('nope', 0, 0, 0), []);
});

/** @covers F-013 */
test('对局结束后不再响应输入', () => {
  const game = createGame(5);
  game.over = true;
  assert.equal(tryMove(game, 1, 0), false);
  assert.equal(tryRotate(game, 1), false);
  assert.equal(softDrop(game), 0);
  assert.equal(hardDrop(game).points, 0);
  assert.equal(holdPiece(game), false);
});

/** @covers F-013 */
test('没有活动方块时 tick 不会崩', () => {
  const game = createGame(5);
  game.active = null;
  assert.equal(tick(game, 100), null);
  assert.equal(ghostY(game), 0);
});

/* ── 本轮新增：审计查出的结构性缺陷的回归用例 ─────────────── */

/**
 * P0 回归：每种方块每个旋转态贴左右墙时都必须能旋转救回。
 * I 块横放要占 4 列，竖着贴最右列（x = 9）时需要退 3 列 —— 踢墙表里没有 -3
 * 就会在这里彻底转不动（玩家被卡死）。
 *
 * @covers F-005
 */
test('回归：56 种贴墙组合全部能旋转救回', () => {
  const stuck = [];
  for (const id of PIECE_IDS) {
    for (let rot = 0; rot < 4; rot += 1) {
      for (const [side, x] of [['左', 0], ['右', BOARD_W - 1]]) {
        const g = createGame(1);
        g.board = createBoard();
        g.active = { id, rot, x, y: 0 };
        const before = { rot: g.active.rot, x: g.active.x };
        if (!tryRotate(g, 1)) {
          stuck.push(`${id} rot${rot} 贴${side}墙旋转失败`);
        } else if (g.active.rot === before.rot && g.active.x === before.x) {
          stuck.push(`${id} rot${rot} 贴${side}墙旋转"成功"但没变`);
        }
      }
    }
  }
  assert.deepEqual(stuck, [], `贴墙旋转救不回：${stuck.slice(0, 6).join('；')}`);
});

/**
 * P0 回归：踢墙表必须含 -3（I 块横放要占 4 列，起点必须 ≤ 6）。
 *
 * @covers F-005
 */
test('回归：踢墙表含 -3，I 块贴右墙能转到横放', () => {
  assert.ok(KICKS.includes(-3), `踢墙表必须含 -3，实际 ${KICKS.join('/')}`);
  const g = createGame(1);
  g.board = createBoard();
  g.active = { id: 'i', rot: 1, x: BOARD_W - 1, y: 0 };
  assert.equal(tryRotate(g, 1), true, 'I 块贴右墙应能旋转');
  const cells = pieceCells('i', g.active.rot, g.active.x, g.active.y);
  const cols = cells.map(([, c]) => c);
  assert.ok(Math.max(...cols) < BOARD_W, '转完后不能有格子出界');
  assert.ok(Math.max(...cols) - Math.min(...cols) === 3, 'I 块横放应占 4 列');
});

/**
 * P1 回归：落地判定必须每帧做，不能等重力节拍。
 * 早期版本只在重力到点时判一次（1 级 1000ms 一拍），于是「落地」到「判定为落地」
 * 之间有最长 1s 的空窗 —— 那段时间方块没被标记为落地，微调不算续命。
 *
 * @covers F-009
 */
test('回归：落地判定每帧生效，锁定延迟从真正落地起算 500ms', () => {
  const g = createGame(6);
  g.board[19][0] = 'o';
  g.active = { id: 'o', rot: 0, x: 0, y: 18 };

  let elapsed = 0;
  let groundedAt = -1;
  let lockedAt = -1;
  while (elapsed < 3000) {
    const r = tick(g, 16);
    elapsed += 16;
    if (groundedAt < 0 && g.grounded) groundedAt = elapsed;
    if (r) { lockedAt = elapsed; break; }
  }
  assert.ok(groundedAt > 0, '应判定出落地');
  assert.ok(lockedAt > 0, '应最终锁定');
  const span = lockedAt - groundedAt;
  assert.ok(
    Math.abs(span - LOCK_DELAY_MS) < 120,
    `落地后应约 ${LOCK_DELAY_MS}ms 锁定，实测 ${span}ms`,
  );
  // 关键：落地判定不能等一整拍重力（1 级是 1000ms）
  assert.ok(
    groundedAt < 300,
    `落地判定应在一帧级时间内完成（1 级重力一拍是 1000ms），实测 ${groundedAt}ms`,
  );
});

/**
 * P2 回归：连消奖励只算追加部分 —— 一串连消里的第一次不该拿额外奖励。
 *
 * @covers F-011
 */
test('回归：首次消行不多拿连消奖励', () => {
  const g = createGame(3);
  g.level = 1;
  for (let c = 0; c < 9; c += 1) g.board[19][c] = 'o';
  g.board[19][9] = 'i';
  g.active = { id: 'i', rot: 0, x: 9, y: 18 };
  const ev = lockPiece(g);
  assert.equal(ev.cleared, 1);
  assert.equal(
    ev.gained,
    LINE_SCORES[1] * g.level,
    `首次消行应只得基础分，实际 ${ev.gained}`,
  );
  assert.equal(ev.combo, 1, '连击计数应记为 1（当前链长）');
});

/**
 * P2 回归：连续第二次消行才拿连消追加奖励（50 × 1 × 等级）。
 *
 * @covers F-011
 */
test('回归：第二次连消才拿追加奖励', () => {
  const g = createGame(3);
  g.level = 2;
  g.combo = 1;                    // 此前已连消过 1 次
  for (let c = 0; c < 9; c += 1) g.board[19][c] = 'o';
  g.board[19][9] = 'i';
  g.active = { id: 'i', rot: 0, x: 9, y: 18 };
  const ev = lockPiece(g);
  assert.equal(
    ev.gained,
    LINE_SCORES[1] * 2 + COMBO_SCORE * 1 * 2,
    `第二次连消应为 200 + 100 = 300，实际 ${ev.gained}`,
  );
  assert.equal(ev.combo, 2, '连击计数应为 2');
});

/* ── 难度契约：三档路线走同一套规则代码 ────────────────── */

/**
 * 模拟一次落子，返回落子后的棋盘（不合法返回 null）。
 * @param {(string|null)[][]} board
 * @param {string} id
 * @param {number} rot
 * @param {number} x
 */
function simulateDrop(board, id, rot, x) {
  const b = board.map((row) => row.slice());
  const fits = (yy) => pieceCells(id, rot, x, yy).every(([r, c]) => (
    r >= 0 && r < BOARD_H && c >= 0 && c < BOARD_W && !b[r][c]
  ));
  if (!fits(0)) return null;
  let y = 0;
  while (fits(y + 1)) y += 1;
  for (const [r, c] of pieceCells(id, rot, x, y)) b[r][c] = id;
  // 消行
  let cleared = 0;
  for (let r = BOARD_H - 1; r >= 0; r -= 1) {
    if (b[r].every((v) => v)) { b.splice(r, 1); b.unshift(new Array(BOARD_W).fill(null)); cleared += 1; }
  }
  return { board: b, cleared };
}

/**
 * 局面评分：消行收益最大，洞与高度都要罚。
 * @param {(string|null)[][]} board
 * @param {number} cleared 这次落子消掉的行数
 */
function evaluateBoard(board, cleared) {
  let holes = 0;
  let aggregate = 0;
  let maxHeight = 0;
  const heights = new Array(BOARD_W).fill(0);
  for (let c = 0; c < BOARD_W; c += 1) {
    let seen = false;
    for (let r = 0; r < BOARD_H; r += 1) {
      if (board[r][c]) {
        if (!seen) { seen = true; heights[c] = BOARD_H - r; }
      } else if (seen) {
        holes += 1;
      }
    }
    aggregate += heights[c];
    if (heights[c] > maxHeight) maxHeight = heights[c];
  }
  let bump = 0;
  for (let c = 0; c < BOARD_W - 1; c += 1) bump += Math.abs(heights[c] - heights[c + 1]);
  // 消行的权重必须压过其它项，否则 bot 没有消行的动力（只会把棋盘堆平）
  return cleared * 14 + holes * -9 + aggregate * -0.6 + bump * -0.6 + maxHeight * -2;
}

/**
 * 会玩的人：试所有 (旋转, 列) 组合，按落子后的局面打分取最优。
 * 只用 tryMove / tryRotate / hardDrop 这些玩家能用的接口，不直接改棋盘。
 *
 * @param {object} game
 */
function greedyBot(game) {
  let best = null;
  for (let rot = 0; rot < 4; rot += 1) {
    for (let x = -2; x < BOARD_W; x += 1) {
      const drop = simulateDrop(game.board, game.active.id, rot, x);
      if (!drop) continue;
      const score = evaluateBoard(drop.board, drop.cleared);
      if (!best || score > best.score) best = { score, rot, x };
    }
  }
  if (!best) { hardDrop(game); return; }
  let guard = 0;
  while (game.active.rot !== best.rot && guard < 6) { if (!tryRotate(game, 1)) break; guard += 1; }
  guard = 0;
  while (game.active.x > best.x && guard < 20) { if (!tryMove(game, -1, 0)) break; guard += 1; }
  guard = 0;
  while (game.active.x < best.x && guard < 20) { if (!tryMove(game, 1, 0)) break; guard += 1; }
  hardDrop(game);
}

/**
 * 随机放置：每块落到随机列。
 * @param {object} game
 * @param {() => number} rng
 */
function randomBot(game, rng) {
  const target = Math.floor(rng() * (BOARD_W - 4));
  let guard = 0;
  while (game.active.x > target && guard < 20) { if (!tryMove(game, -1, 0)) break; guard += 1; }
  guard = 0;
  while (game.active.x < target && guard < 20) { if (!tryMove(game, 1, 0)) break; guard += 1; }
  hardDrop(game);
}

/** @covers F-012 */
test('难度契约 · 参考路线：会堆平的玩家能持续消行', () => {
  const g = createGame(20261127);
  let steps = 0;
  while (steps < 120 && !g.over) { greedyBot(g); steps += 1; }
  assert.ok(
    g.lines >= 6,
    `贪心 bot 走 ${steps} 块应消至少 6 行，实际 ${g.lines} 行`,
  );
});

/** @covers F-012 */
test('难度契约 · 弱化路线：随机放置消行远少于参考路线', () => {
  const greedy = createGame(20261127);
  let gSteps = 0;
  while (gSteps < 120 && !greedy.over) { greedyBot(greedy); gSteps += 1; }

  let randomLines = 0;
  for (const seed of [1, 2, 3, 5, 8, 13, 21, 34]) {
    const g = createGame(seed);
    const rng = mulberry32(seed);
    let steps = 0;
    while (steps < 120 && !g.over) { randomBot(g, rng); steps += 1; }
    randomLines += g.lines;
  }
  const avg = randomLines / 8;
  assert.ok(
    avg <= greedy.lines / 2,
    `随机放置平均消行 ${avg.toFixed(1)} 应不超过参考路线（${greedy.lines}）的一半`,
  );
});

/** @covers F-013 */
test('难度契约 · 挂机路线：完全不操作必然满盘判负且零分', () => {
  const g = createGame(4242);
  // 真的什么都不做：只让重力自己把方块落下来（不按硬降 —— 硬降本身是玩家动作且会加分）
  let elapsed = 0;
  while (elapsed < 120000 && !g.over) { tick(g, 100); elapsed += 100; }
  assert.equal(g.over, true, '挂机应最终满盘判负');
  assert.equal(g.score, 0, '挂机不得分');
  assert.equal(g.lines, 0, `挂机不应消行，实际 ${g.lines} 行`);
});
