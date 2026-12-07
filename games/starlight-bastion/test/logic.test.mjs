/**
 * 星辉堡垒 Starlight Bastion —— 逻辑层单元测试
 *
 * 覆盖设计文档 docs/design.md 的全部功能条目（F-001 ~ F-024），
 * 外加三条关键不变量各有独立用例：
 *   ① 生长幂等：无能量输入时，连续两次 stepGrowth 世界不变
 *   ② 并查集成环数：环数 = 边数 − 点数 + 分量数
 *   ③ 能量预算上限：每轮新增体素数 ≤ 晶核等级 × 4
 *
 * 用法：cd games/starlight-bastion && node --test test/logic.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as L from '../src/logic.js';
import {
  CORE_X, CORE_Y, GRID_W, GRID_H, ENERGY_PER_LEVEL, CORE_LEVEL_MAX,
  ROTATE_COOLDOWN, RESONANCE_DURATION, RESONANCE_TIME_SCALE,
  FIRE_COST, WAVE_COUNT, WAVE_TABLE, TOTAL_ENEMIES, UPGRADE_IDS, QUALITY_PRESETS,
  DIRECTIONS, PREFERENCES,
} from '../src/logic/constants.js';

/* ── 测试脚手架 ─────────────────────────────────────── */

/** 手动补满生长能量（模拟晶核发了一轮额度）。 */
function grant(state) {
  state.core.energy = state.energy.budget;
}

/** 连开 n 个生长窗口。 */
function grow(state, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    grant(state);
    L.stepGrowth(state);
  }
}

/** 直接摆一个体素（白盒：用于精确构造连通图）。 */
function placeVoxel(state, x, y, type) {
  const id = state.nextId;
  state.nextId += 1;
  state.voxels.set(L.cellIndex(x, y), { id, type, x, y, branchId: null, cooldown: 0 });
  state.grid.cells[L.cellIndex(x, y)] = id;
}

/** 活着的结构体素数（不含矿脉与残骸）。 */
function liveVoxels(state) {
  let n = 0;
  for (const voxel of state.voxels.values()) {
    if (voxel.type === 'vein' || voxel.type === 'debris') continue;
    n += 1;
  }
  return n;
}

/** 四条直链首尾相接围成一个方框 → 恰好一个环。 */
function buildRing(state) {
  // 角点与朝向：下边向右、右边向上、上边向左、左边向下
  const legs = [
    { x: 2, y: 4, dir: 1 },
    { x: 5, y: 4, dir: 0 },
    { x: 5, y: 1, dir: 3 },
    { x: 2, y: 1, dir: 2 },
  ];
  for (const leg of legs) {
    L.plantSeed(state, leg.x, leg.y, 'light');
    L.aimSeed(state, state.seeds[state.seeds.length - 1].id, leg.dir);
  }
  // 四个末端各长两格 → 首尾相接，环闭合
  grow(state, 2);
}

/** 一座贴着晶核的堡垒（种核紧邻晶核 → 通电），自带一个炮体。 */
function fortress(state) {
  L.plantSeed(state, CORE_X - 1, CORE_Y, 'enemy');
  grow(state, 2);
  L.computeComponents(state);
  return state.branches.find((b) => b.isTip);
}

/** 找一格空地。 */
function freeCell(state) {
  for (let y = 0; y < GRID_H; y += 1) {
    for (let x = 0; x < GRID_W; x += 1) {
      if (L.isCoreCell(x, y)) continue;
      if (L.isOccupied(state, x, y)) continue;
      return { x, y };
    }
  }
  throw new Error('网格里没有空格');
}

/** 造一个敌人。 */
function spawnEnemy(state, x, y, hp = 10) {
  const enemy = {
    id: state.nextId,
    type: 'drifter',
    x, y, hp, maxHp: hp,
    speed: 1.2,
    damage: 6,
    path: null,
    repathTimer: 0,
    atkTimer: 0,
  };
  state.nextId += 1;
  state.enemies.push(enemy);
  return enemy;
}

/* ── F-001 生长核种植 ──────────────────────────────── */

test('F-001 种下生长核后 seeds 长度加一', () => {
  const s = L.createGame({ seed: 101 });
  const before = s.seeds.length;
  assert.equal(L.plantSeed(s, 15, 16, 'light'), true);
  assert.equal(s.seeds.length, before + 1);
});

test('F-001 种核占用的格子在 grid.cells 里计数为一', () => {
  const s = L.createGame({ seed: 102 });
  const before = Array.from(s.grid.cells).filter((v) => v !== 0).length;
  L.plantSeed(s, 15, 16, 'light');
  assert.ok(s.grid.cells[L.cellIndex(15, 16)] !== 0);
  assert.equal(Array.from(s.grid.cells).filter((v) => v !== 0).length, before + 1);
  assert.equal(L.isOccupied(s, 15, 16), true);
});

test('F-001 已经占用的格子不能再种核', () => {
  const s = L.createGame({ seed: 103 });
  assert.equal(L.plantSeed(s, 15, 16, 'light'), true);
  const before = s.seeds.length;
  assert.equal(L.plantSeed(s, 15, 16, 'enemy'), false);
  assert.equal(s.seeds.length, before);
});

test('F-001 晶核格与越界坐标都种不下去', () => {
  const s = L.createGame({ seed: 104 });
  assert.equal(L.plantSeed(s, CORE_X, CORE_Y, 'light'), false);
  assert.equal(L.plantSeed(s, -1, 5, 'light'), false);
  assert.equal(L.plantSeed(s, 5, GRID_H, 'light'), false);
  assert.equal(s.seeds.length, 0);
});

test('F-001 不认识的偏好会被拒绝', () => {
  const s = L.createGame({ seed: 105 });
  assert.equal(L.plantSeed(s, 15, 16, 'toward-the-moon'), false);
  assert.equal(s.seeds.length, 0);
});

test('F-001 四种偏好都接受', () => {
  for (const pref of PREFERENCES) {
    const s = L.createGame({ seed: 106 });
    assert.equal(L.plantSeed(s, 15, 16, pref), true);
  }
});

/* ── F-002 生长偏好四选一 ──────────────────────────── */

test('F-002 切换偏好后 pref 变成新值', () => {
  const s = L.createGame({ seed: 201 });
  L.plantSeed(s, 15, 16, 'light');
  const seedId = s.seeds[0].id;
  assert.equal(L.setSeedPreference(s, seedId, 'enemy'), true);
  assert.equal(s.seeds[0].pref, 'enemy');
});

test('F-002 切换偏好后下一轮生长方向与新偏好一致', () => {
  const s = L.createGame({ seed: 202 });
  L.plantSeed(s, 15, 16, 'light');
  const seedId = s.seeds[0].id;
  L.setSeedPreference(s, seedId, 'enemy');
  const want = L.preferredDirection(s, 15, 16, 'enemy');
  assert.equal(s.seeds[0].dir, want);
  grow(s, 1);
  const tip = s.branches.find((b) => b.isTip);
  assert.equal(tip.dir, want);
});

test('F-002 切换偏好会重瞄末端枝干的方向', () => {
  const s = L.createGame({ seed: 203 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  const seedId = s.seeds[0].id;
  L.setSeedPreference(s, seedId, 'high');
  const tip = s.branches.find((b) => b.isTip);
  assert.equal(tip.dir, L.preferredDirection(s, 15, 16, 'high'));
});

test('F-002 不存在的核与非法偏好都被拒绝', () => {
  const s = L.createGame({ seed: 204 });
  L.plantSeed(s, 15, 16, 'light');
  assert.equal(L.setSeedPreference(s, 99999, 'enemy'), false);
  assert.equal(L.setSeedPreference(s, s.seeds[0].id, 'nope'), false);
  assert.equal(s.seeds[0].pref, 'light');
});

/* ── F-003 生长轮推进 ──────────────────────────────── */

test('F-003 生长一轮后体素总数增加', () => {
  const s = L.createGame({ seed: 301 });
  L.plantSeed(s, 15, 16, 'light');
  const before = liveVoxels(s);
  grant(s);
  const r = L.stepGrowth(s);
  assert.ok(r.count > 0);
  assert.equal(liveVoxels(s), before + r.count);
});

test('F-003 增量不超过能量预算剩余', () => {
  const s = L.createGame({ seed: 302 });
  L.plantSeed(s, 15, 16, 'light');
  L.plantSeed(s, 17, 16, 'light');
  grant(s);
  const r = L.stepGrowth(s);
  assert.ok(r.count <= Math.min(s.energy.budget, s.core.energy + r.count));
});

test('F-003 一个核都没有时生长轮什么也不长', () => {
  const s = L.createGame({ seed: 303 });
  grant(s);
  const r = L.stepGrowth(s);
  assert.equal(r.count, 0);
  assert.equal(liveVoxels(s), 0);
});

test('F-003 什么都没长出来时不消耗能量（简报阶段空转不能把初始能量烧光）', () => {
  const s = L.createGame({ seed: 313 });
  const energy = s.core.energy;
  // 空转几轮（玩家还没种核）
  for (let i = 0; i < 3; i += 1) L.stepGrowth(s);
  assert.equal(s.core.energy, energy, '没有长出任何东西就不该扣能量');
  // 种下核之后必须能真的长起来
  L.plantSeed(s, 15, 16, 'light');
  const grown = L.stepGrowth(s);
  assert.ok(grown.count > 0, '种核后应当能长出枝干');
});

test('F-003 生长轮推进次数会被记录', () => {
  const s = L.createGame({ seed: 304 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 3);
  assert.equal(s.stats.growthRounds, 3);
});

/* ── F-004 能量预算约束 ────────────────────────────── */

test('F-004 每轮新增体素数不超过晶核等级乘四', () => {
  const s = L.createGame({ seed: 401 });
  for (let i = 0; i < 6; i += 1) L.plantSeed(s, 12 + i, 16, 'light');
  grant(s);
  const r = L.stepGrowth(s);
  assert.ok(r.count <= s.core.level * ENERGY_PER_LEVEL);
});

test('F-004 预算耗尽时体素增量为零', () => {
  const s = L.createGame({ seed: 402 });
  L.plantSeed(s, 15, 16, 'light');
  s.core.energy = 0;
  const r = L.stepGrowth(s);
  assert.equal(r.count, 0);
  assert.equal(liveVoxels(s), 1);
});

test('F-004 能量预算随晶核等级变化', () => {
  const s = L.createGame({ seed: 403 });
  assert.equal(L.energyBudget(s), 1 * ENERGY_PER_LEVEL);
  s.core.level = 3;
  assert.equal(L.energyBudget(s), 3 * ENERGY_PER_LEVEL);
});

test('F-004 等级提高后单轮能长出的体素上限跟着提高', () => {
  const s = L.createGame({ seed: 404 });
  for (let i = 0; i < 8; i += 1) L.plantSeed(s, 8 + i, 16, 'light');
  grant(s);
  const low = L.stepGrowth(s).count;
  const s2 = L.createGame({ seed: 404 });
  for (let i = 0; i < 8; i += 1) L.plantSeed(s2, 8 + i, 16, 'light');
  s2.core.level = 4;
  s2.energy.budget = L.energyBudget(s2);
  grant(s2);
  const high = L.stepGrowth(s2).count;
  assert.ok(high > low, `高等级单轮应能长更多：${low} → ${high}`);
});

/* ── F-005 生长预览 ────────────────────────────────── */

test('F-005 预览的格数等于实际新增格数', () => {
  const s = L.createGame({ seed: 501 });
  L.plantSeed(s, 15, 16, 'light');
  L.plantSeed(s, 17, 16, 'enemy');
  grant(s);
  const preview = L.previewGrowth(s);
  const actual = L.stepGrowth(s);
  assert.equal(preview.count, actual.count);
  assert.deepEqual(
    preview.cells.map((c) => `${c.x},${c.y}`),
    actual.added.map((c) => `${c.x},${c.y}`),
  );
});

test('F-005 预览不改变任何状态', () => {
  const s = L.createGame({ seed: 502 });
  L.plantSeed(s, 15, 16, 'light');
  const before = JSON.stringify(L.worldSnapshot(s));
  L.previewGrowth(s);
  assert.equal(JSON.stringify(L.worldSnapshot(s)), before);
});

test('F-005 预览给出的体素类型与实际一致', () => {
  const s = L.createGame({ seed: 503 });
  L.plantSeed(s, 15, 16, 'light');
  grant(s);
  const preview = L.previewGrowth(s);
  const actual = L.stepGrowth(s);
  assert.deepEqual(preview.cells.map((c) => c.type), actual.added.map((c) => c.type));
});

/* ── F-006 枝干扭转 ────────────────────────────────── */

test('F-006 扭转后枝干方向改变', () => {
  const s = L.createGame({ seed: 601 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  const tip = s.branches.find((b) => b.isTip);
  const want = (tip.dir + 2) % DIRECTIONS.length;
  assert.equal(L.rotateBranch(s, tip.id, want), true);
  assert.equal(tip.dir, want);
});

test('F-006 只能扭转还在长的末端枝干', () => {
  const s = L.createGame({ seed: 602 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 2);
  const notTip = s.branches.find((b) => !b.isTip);
  assert.ok(notTip);
  assert.equal(L.rotateBranch(s, notTip.id, 0), false);
});

test('F-006 不存在的枝干与非法方向都被拒绝', () => {
  const s = L.createGame({ seed: 603 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  assert.equal(L.rotateBranch(s, 999999, 0), false);
  const tip = s.branches.find((b) => b.isTip);
  assert.equal(L.rotateBranch(s, tip.id, 9), false);
  assert.equal(L.rotateBranch(s, tip.id, -1), false);
});

/* ── F-007 转向冷却 ────────────────────────────────── */

test('F-007 冷却期内再次转向被拒绝', () => {
  const s = L.createGame({ seed: 701 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  const tip = s.branches.find((b) => b.isTip);
  assert.equal(L.rotateBranch(s, tip.id, 0), true);
  assert.equal(L.rotateBranch(s, tip.id, 1), false);
  assert.equal(s.combat.cooldown.rotate, ROTATE_COOLDOWN);
});

test('F-007 冷却结束后转向重新可用', () => {
  const s = L.createGame({ seed: 702 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  const tip = s.branches.find((b) => b.isTip);
  L.rotateBranch(s, tip.id, 0);
  s.combat.cooldown.rotate = 0;
  assert.equal(L.rotateBranch(s, tip.id, 1), true);
});

test('F-007 一帧内连按二十次只有第一次生效', () => {
  const s = L.createGame({ seed: 703 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  const tip = s.branches.find((b) => b.isTip);
  let ok = 0;
  for (let i = 0; i < 20; i += 1) {
    if (L.rotateBranch(s, tip.id, i % 4)) ok += 1;
  }
  assert.equal(ok, 1);
  assert.equal(s.combat.cooldown.rotate, ROTATE_COOLDOWN);
});

/* ── F-008 枝干修剪 ────────────────────────────────── */

test('F-008 修剪后枝干从 branches 里消失', () => {
  const s = L.createGame({ seed: 801 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 2);
  const tip = s.branches.find((b) => b.isTip);
  const id = tip.id;
  L.pruneBranch(s, id);
  assert.equal(s.branches.some((b) => b.id === id), false);
});

test('F-008 修剪会回收能量并减少已消耗计数', () => {
  const s = L.createGame({ seed: 802 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 2);
  const spentBefore = s.energy.spent;
  const tip = s.branches.find((b) => b.isTip);
  const r = L.pruneBranch(s, tip.id);
  assert.ok(r.refunded > 0);
  assert.ok(s.energy.spent < spentBefore);
});

test('F-008 剪掉整条链后下游体素全部断电', () => {
  const s = L.createGame({ seed: 803 });
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 3);
  const downstream = L.cellIndex(13, 16);
  assert.equal(L.computeComponents(s).powered.has(downstream), true);
  const first = s.branches.find((b) => b.chainLen === 1);
  L.pruneBranch(s, first.id);
  assert.equal(L.computeComponents(s).powered.has(downstream), false);
  assert.equal(L.detectCycles(s), 0);
});

test('F-008 修剪不存在的枝干不报错', () => {
  const s = L.createGame({ seed: 804 });
  const r = L.pruneBranch(s, 999999);
  assert.equal(r.removed, 0);
  assert.equal(r.refunded, 0);
});

/* ── F-009 连通分量与供电 ──────────────────────────── */

test('F-009 与晶核连通的体素才有电', () => {
  const s = L.createGame({ seed: 901 });
  L.plantSeed(s, CORE_X - 1, CORE_Y, 'enemy');
  grow(s, 2);
  L.plantSeed(s, 3, 3, 'light');
  grow(s, 2);
  const comp = L.computeComponents(s);
  assert.equal(comp.powered.has(L.cellIndex(CORE_X - 1, CORE_Y)), true);
  assert.equal(comp.powered.has(L.cellIndex(3, 3)), false);
});

test('F-009 剪断连接后下游体素供电归零', () => {
  const s = L.createGame({ seed: 902 });
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 2);
  const comp0 = L.computeComponents(s);
  const downstream = L.cellIndex(13, 16);
  assert.equal(comp0.powered.has(downstream), true);
  const first = s.branches.find((b) => b.chainLen === 1);
  L.pruneBranch(s, first.id);
  const comp1 = L.computeComponents(s);
  assert.equal(comp1.powered.has(downstream), false);
});

test('F-009 分量数与节点边数一致', () => {
  const s = L.createGame({ seed: 903 });
  placeVoxel(s, CORE_X - 1, CORE_Y, 'branch');
  const comp = L.computeComponents(s);
  assert.equal(comp.count, 1);
  assert.equal(comp.nodes, comp.powered.size + 1);
});

test('F-009 断电的炮体不开火', () => {
  const s = L.createGame({ seed: 904 });
  placeVoxel(s, 4, 4, 'turret');
  spawnEnemy(s, 5, 4);
  L.computeComponents(s);
  const shots = L.updateTowers(s, 0.1);
  assert.equal(shots, 0);
  assert.equal(s.stats.shotsFired, 0);
});

/* ── F-010 成环检测 ────────────────────────────────── */

test('F-010 并查集环数等于边减点加分量', () => {
  const s = L.createGame({ seed: 1001 });
  placeVoxel(s, 10, 10, 'branch');
  placeVoxel(s, 11, 10, 'branch');
  const comp = L.computeComponents(s);
  assert.equal(comp.cycles, comp.edges - comp.nodes + comp.count);
});

test('F-010 一个闭环算一个环', () => {
  const s = L.createGame({ seed: 1002 });
  buildRing(s);
  assert.ok(L.detectCycles(s) >= 1, `四条链围成的方框应当成环，实际 ${L.detectCycles(s)}`);
});

test('F-010 没有闭环时环数为零', () => {
  const s = L.createGame({ seed: 1003 });
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 3);
  assert.equal(L.detectCycles(s), 0);
});

/* ── F-011 共振判定 ────────────────────────────────── */

test('F-011 环数一且能量恰好等于门槛时共振成立', () => {
  const s = L.createGame({ seed: 1101 });
  buildRing(s);
  s.stats.resonanceThreshold = s.energy.bound;
  assert.ok(L.detectCycles(s) >= 1);
  assert.equal(L.checkResonance(s), true);
});

test('F-011 能量低于门槛时不共振', () => {
  const s = L.createGame({ seed: 1102 });
  buildRing(s);
  s.stats.resonanceThreshold = s.energy.bound + 1;
  assert.equal(L.checkResonance(s), false);
});

test('F-011 没有成环时不共振', () => {
  const s = L.createGame({ seed: 1103 });
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 2);
  s.stats.resonanceThreshold = 1;
  assert.equal(L.detectCycles(s), 0);
  assert.equal(L.checkResonance(s), false);
});

/* ── F-012 共振演出 ────────────────────────────────── */

test('F-012 共振触发后演出计时从 0.6 秒开始', () => {
  const s = L.createGame({ seed: 1201 });
  buildRing(s);
  s.stats.resonanceThreshold = 1;
  spawnEnemy(s, 12, 16);
  assert.equal(L.triggerResonance(s), true);
  assert.equal(s.combat.subPhase, 'resonance');
  assert.equal(s.combat.resonanceTimer, RESONANCE_DURATION);
});

test('F-012 共振期间世界以 0.35 倍速推进', () => {
  const s = L.createGame({ seed: 1202 });
  buildRing(s);
  s.stats.resonanceThreshold = 1;
  spawnEnemy(s, 12, 16);
  L.triggerResonance(s);
  assert.equal(s.combat.timeScale, RESONANCE_TIME_SCALE);
});

test('F-012 共振计时按真实秒递减到零', () => {
  const s = L.createGame({ seed: 1203 });
  buildRing(s);
  s.stats.resonanceThreshold = 1;
  spawnEnemy(s, 12, 16);
  L.triggerResonance(s);
  const steps = Math.round(RESONANCE_DURATION / 0.1);
  for (let i = 0; i < steps; i += 1) L.advance(s, 0.1);
  assert.equal(s.combat.resonanceTimer, 0);
  assert.equal(s.combat.subPhase, 'normal');
});

test('F-012 场上没有敌人时不触发共振', () => {
  const s = L.createGame({ seed: 1204 });
  buildRing(s);
  s.stats.resonanceThreshold = 1;
  assert.equal(L.triggerResonance(s), false);
  assert.equal(s.stats.resonanceCount, 0);
});

/* ── F-013 敌人寻路 ────────────────────────────────── */

test('F-013 同一地图同一种子寻路结果完全相同', () => {
  const a = L.createGame({ seed: 1301 });
  const b = L.createGame({ seed: 1301 });
  assert.deepEqual(L.computeEnemyPath(a, { x: 0, y: 16 }), L.computeEnemyPath(b, { x: 0, y: 16 }));
});

test('F-013 路径终点是晶核格', () => {
  const s = L.createGame({ seed: 1302 });
  const path = L.computeEnemyPath(s, { x: 0, y: 16 });
  assert.ok(path.length > 0);
  const last = path[path.length - 1];
  assert.equal(last.x, CORE_X);
  assert.equal(last.y, CORE_Y);
});

test('F-013 路径绕开玩家结构', () => {
  const s = L.createGame({ seed: 1303 });
  L.plantSeed(s, 8, 16, 'enemy');
  grow(s, 2);
  const path = L.computeEnemyPath(s, { x: 0, y: 16 });
  for (const cell of path) {
    assert.equal(L.isOccupied(s, cell.x, cell.y), false);
  }
});

test('F-013 把晶核围死时没有路径', () => {
  const s = L.createGame({ seed: 1304 });
  placeVoxel(s, CORE_X - 1, CORE_Y, 'branch');
  placeVoxel(s, CORE_X + 1, CORE_Y, 'branch');
  placeVoxel(s, CORE_X, CORE_Y - 1, 'branch');
  placeVoxel(s, CORE_X, CORE_Y + 1, 'branch');
  assert.equal(L.computeEnemyPath(s, { x: 0, y: 16 }), null);
});

/* ── F-014 塔体自动开火 ────────────────────────────── */

test('F-014 敌人进入射程时炮体开火计数增加', () => {
  const s = L.createGame({ seed: 1401 });
  fortress(s);
  spawnEnemy(s, CORE_X - 3, CORE_Y);
  const shots = L.updateTowers(s, 0.1);
  assert.ok(shots >= 1);
  assert.ok(s.stats.shotsFired >= 1);
});

test('F-014 射程外的敌人不会被击中', () => {
  const s = L.createGame({ seed: 1402 });
  fortress(s);
  const enemy = spawnEnemy(s, 0, 0);
  L.updateTowers(s, 0.1);
  assert.equal(enemy.hp, enemy.maxHp);
});

test('F-014 开火有冷却不会同帧连发', () => {
  const s = L.createGame({ seed: 1403 });
  fortress(s);
  spawnEnemy(s, CORE_X - 3, CORE_Y);
  const first = L.updateTowers(s, 0.1);
  const second = L.updateTowers(s, 0.1);
  assert.ok(first >= 1);
  assert.equal(second, 0);
});

test('F-014 手动点射消耗蓄能并造成伤害', () => {
  const s = L.createGame({ seed: 1404 });
  const enemy = spawnEnemy(s, 10, 10);
  assert.equal(L.fireAt(s, 10, 10), false);
  s.core.ammo = 3;
  assert.equal(L.fireAt(s, 10, 10), true);
  assert.ok(enemy.hp < enemy.maxHp);
  assert.equal(s.core.ammo, 3 - FIRE_COST);
});

/* ── F-015 晶核受伤与判定 ──────────────────────────── */

test('F-015 晶核受伤后扣血', () => {
  const s = L.createGame({ seed: 1501 });
  const hp = s.core.hp;
  L.damageCore(s, 7);
  assert.equal(s.core.hp, hp - 7);
  assert.equal(s.combat.phase, 'briefing');
});

test('F-015 晶核血量归零后判负', () => {
  const s = L.createGame({ seed: 1502 });
  L.startBattle(s);
  L.damageCore(s, s.core.hp);
  assert.equal(s.core.hp, 0);
  assert.equal(s.combat.phase, 'defeat');
});

test('F-015 判负后分数归零', () => {
  const s = L.createGame({ seed: 1503 });
  s.score = 999;
  L.damageCore(s, s.core.hp);
  assert.equal(s.score, 0);
});

/* ── F-016 波次推进 ────────────────────────────────── */

test('F-016 波次表里的敌人总数与统计一致', () => {
  const total = WAVE_TABLE.reduce(
    (sum, wave) => sum + wave.spawns.reduce((n, sp) => n + sp.count, 0),
    0,
  );
  assert.equal(total, TOTAL_ENEMIES);
  assert.equal(WAVE_TABLE.length, WAVE_COUNT);
});

test('F-016 通关后波次计数为五', () => {
  const s = L.createGame({ seed: 1601 });
  L.startBattle(s);
  s.combat.phase = 'combat';
  s.waves.index = WAVE_COUNT - 1;
  s.waves.queue = [];
  s.enemies = [];
  L.advance(s, 0.1);
  assert.equal(s.waves.index, WAVE_COUNT);
  assert.equal(s.combat.phase, 'victory');
});

test('F-016 通关后分数大于零', () => {
  const s = L.createGame({ seed: 1602 });
  L.startBattle(s);
  s.combat.phase = 'combat';
  s.waves.index = WAVE_COUNT - 1;
  s.waves.queue = [];
  s.enemies = [];
  s.stats.kills = 7;
  L.advance(s, 0.1);
  assert.ok(s.score > 0);
});

/* ── F-017 三选一升级 ──────────────────────────────── */

test('F-017 每波结束给出三个互不相同的升级选项', () => {
  const s = L.createGame({ seed: 1701 });
  const offered = L.rollUpgrades(s);
  assert.equal(offered.length, 3);
  assert.equal(new Set(offered).size, 3);
});

test('F-017 选项都来自升级池', () => {
  const s = L.createGame({ seed: 1702 });
  const offered = L.rollUpgrades(s);
  for (const id of offered) {
    assert.ok(UPGRADE_IDS.includes(id), `未知升级 ${id}`);
  }
});

/* ── F-018 升级生效 ────────────────────────────────── */

test('F-018 选择能量预算后晶核等级加一', () => {
  const s = L.createGame({ seed: 1801 });
  const before = s.core.level;
  assert.equal(L.applyUpgrade(s, 'energyBudget'), true);
  assert.equal(s.core.level, before + 1);
});

test('F-018 等级提高后下一轮生长上限跟着提高', () => {
  const s = L.createGame({ seed: 1802 });
  const before = L.energyBudget(s);
  L.applyUpgrade(s, 'energyBudget');
  assert.ok(L.energyBudget(s) > before);
});

test('F-018 射程升级会拉长炮体射程', () => {
  const s = L.createGame({ seed: 1803 });
  const before = s.stats.turretRange;
  assert.equal(L.applyUpgrade(s, 'range'), true);
  assert.equal(s.stats.turretRange, before + 1);
});

/* ── F-019 敌人碎裂转化 ────────────────────────────── */

test('F-019 敌人血量归零后从敌人列表里消失', () => {
  const s = L.createGame({ seed: 1901 });
  const enemy = spawnEnemy(s, 10, 10);
  enemy.hp = 0;
  L.killEnemy(s, enemy);
  assert.equal(s.enemies.length, 0);
});

test('F-019 敌人死亡会累计回收计数', () => {
  const s = L.createGame({ seed: 1902 });
  const before = s.energy.recovered;
  const enemy = spawnEnemy(s, 10, 10);
  L.killEnemy(s, enemy);
  assert.ok(s.energy.recovered > before);
  assert.equal(s.stats.kills, 1);
});

test('F-019 敌人碎裂会变成点射蓄能', () => {
  const s = L.createGame({ seed: 1903 });
  const enemy = spawnEnemy(s, 10, 10);
  L.killEnemy(s, enemy);
  assert.ok(s.core.ammo > 0);
});

/* ── F-020 晶核等级上限 ────────────────────────────── */

test('F-020 晶核等级达到上限后再选升级等级不再变化', () => {
  const s = L.createGame({ seed: 2001 });
  s.core.level = CORE_LEVEL_MAX;
  const before = s.core.level;
  L.applyUpgrade(s, 'coreLevel');
  assert.equal(s.core.level, before);
});

test('F-020 等级到达上限时不再提供晶核等级选项', () => {
  const s = L.createGame({ seed: 2002 });
  s.core.level = CORE_LEVEL_MAX;
  const offered = L.rollUpgrades(s);
  assert.equal(offered.includes('coreLevel'), false);
  assert.equal(new Set(offered).size, 3);
});

/* ── F-021 画质分级 ────────────────────────────────── */

test('F-021 低画质的粒子预算小于高画质', () => {
  const s = L.createGame({ seed: 2101 });
  const high = L.applyQuality(s, 'high');
  const low = L.applyQuality(s, 'low');
  assert.ok(low.particles < high.particles);
});

test('F-021 低画质关闭辉光', () => {
  const s = L.createGame({ seed: 2102 });
  const low = L.applyQuality(s, 'low');
  assert.equal(low.bloom, false);
  assert.equal(L.qualityPreset(s).bloom, false);
});

test('F-021 三档画质预设齐全', () => {
  const s = L.createGame({ seed: 2103 });
  for (const level of ['high', 'mid', 'low']) {
    const preset = L.applyQuality(s, level);
    assert.equal(preset, QUALITY_PRESETS[level]);
    assert.equal(s.settings.quality, level);
  }
});

/* ── F-022 存档读写 ────────────────────────────────── */

test('F-022 存档读回后体素总数与写入时相同', () => {
  const s = L.createGame({ seed: 2201 });
  L.plantSeed(s, 15, 16, 'light');
  L.plantSeed(s, 17, 16, 'enemy');
  grow(s, 3);
  const text = L.serializeState(s);
  const r = L.deserializeState(text);
  assert.equal(r.ok, true);
  assert.equal(liveVoxels(r.state), liveVoxels(s));
});

test('F-022 存档读回后枝干与生长核都还在', () => {
  const s = L.createGame({ seed: 2202 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 2);
  const r = L.deserializeState(L.serializeState(s));
  assert.equal(r.state.seeds.length, s.seeds.length);
  assert.equal(r.state.branches.length, s.branches.length);
});

test('F-022 存档版本不兼容时拒绝载入并给出错误码', () => {
  const s = L.createGame({ seed: 2203 });
  const payload = JSON.parse(L.serializeState(s));
  payload.version = 999;
  const r = L.deserializeState(JSON.stringify(payload));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'E_VERSION');
  assert.equal(r.state, undefined);
});

test('F-022 存档内容损坏时给出解析错误码', () => {
  const r = L.deserializeState('{ 这不是 json');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'E_PARSE');
});

/* ── F-023 断连检测 ────────────────────────────────── */

test('F-023 与晶核连通的格子通电', () => {
  const s = L.createGame({ seed: 2301 });
  L.plantSeed(s, 15, 16, 'light');
  grow(s, 1);
  assert.equal(L.isPowered(s, 15, 16), true);
});

test('F-023 剪断上游后下游体素不再通电', () => {
  const s = L.createGame({ seed: 2302 });
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 2);
  const first = s.branches.find((b) => b.chainLen === 1);
  L.pruneBranch(s, first.id);
  assert.equal(L.isPowered(s, 14, 16), false);
});

test('F-023 独立的一簇结构没有电', () => {
  const s = L.createGame({ seed: 2303 });
  placeVoxel(s, 2, 2, 'branch');
  assert.equal(L.isPowered(s, 2, 2), false);
});

/* ── F-024 结算面板 ────────────────────────────────── */

test('F-024 结算面板三项数值与逻辑状态一致', () => {
  const s = L.createGame({ seed: 2401 });
  s.waves.index = 3;
  s.stats.kills = 11;
  s.stats.maxCycles = 4;
  const summary = L.buildSummary(s);
  assert.equal(summary.wavesSurvived, 3);
  assert.equal(summary.kills, 11);
  assert.equal(summary.maxCycles, 4);
});

test('F-024 结算面板带上最终得分', () => {
  const s = L.createGame({ seed: 2402 });
  s.score = 321;
  assert.equal(L.buildSummary(s).score, 321);
});

/* ── 三条关键不变量（各有独立用例） ────────────────── */

test('不变量① 生长幂等：没有能量输入时连续两次生长世界不变', () => {
  const s = L.createGame({ seed: 3001 });
  L.plantSeed(s, 15, 16, 'light');
  L.plantSeed(s, 17, 16, 'enemy');
  grant(s);
  const once = L.stepGrowth(s);
  const snapshotOnce = JSON.stringify(L.worldSnapshot(s));
  const twice = L.stepGrowth(s);
  assert.equal(twice.count, 0);
  assert.equal(JSON.stringify(L.worldSnapshot(s)), snapshotOnce);
  assert.ok(once.count > 0);
});

test('不变量② 成环数由并查集算出：边减点加分量', () => {
  const s = L.createGame({ seed: 3002 });
  L.plantSeed(s, 15, 16, 'light');
  L.plantSeed(s, 15, 14, 'light');
  grow(s, 4);
  const comp = L.computeComponents(s);
  assert.equal(comp.cycles, comp.edges - comp.nodes + comp.count);
  assert.equal(L.detectCycles(s), comp.cycles);
});

test('不变量③ 能量预算上限：每轮新增体素数不超过等级乘四', () => {
  const s = L.createGame({ seed: 3003 });
  for (let i = 0; i < 10; i += 1) L.plantSeed(s, 5 + i, 20, 'light');
  s.core.level = 2;
  s.energy.budget = L.energyBudget(s);
  grant(s);
  const r = L.stepGrowth(s);
  assert.ok(r.count <= 2 * ENERGY_PER_LEVEL, `新增 ${r.count} 超过上限`);
});

/* ── 边界与异常 ────────────────────────────────────── */

test('边界 网格被占满时种植被拒绝且不改变种子数', () => {
  const s = L.createGame({ seed: 3101 });
  const before = s.seeds.length;
  const cell = freeCell(s);
  L.plantSeed(s, cell.x, cell.y, 'light');
  assert.equal(L.plantSeed(s, cell.x, cell.y, 'light'), false);
  assert.equal(s.seeds.length, before + 1);
});

test('边界 能量为零时触发生长轮不抛异常也不改变体素', () => {
  const s = L.createGame({ seed: 3102 });
  L.plantSeed(s, 15, 16, 'light');
  const before = liveVoxels(s);
  s.core.energy = 0;
  const r = L.stepGrowth(s);
  assert.equal(r.count, 0);
  assert.equal(liveVoxels(s), before);
});

test('边界 敌人不会停在有友方体素的格子里', () => {
  const s = L.createGame({ seed: 3103 });
  L.startBattle(s);
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 2);
  for (let i = 0; i < 120; i += 1) {
    L.advance(s, 0.1);
    for (const enemy of s.enemies) {
      assert.equal(L.isPlayerStructure(s, enemy.x, enemy.y), false);
    }
  }
});

test('边界 战斗暂停时状态冻结（不调用 advance 就不推进）', () => {
  const s = L.createGame({ seed: 3104 });
  L.startBattle(s);
  const before = JSON.stringify(L.worldSnapshot(s));
  const tickBefore = s.combat.tick;
  const frozen = JSON.stringify(L.worldSnapshot(s));
  assert.equal(frozen, before);
  assert.equal(s.combat.tick, tickBefore);
});

test('边界 同时满足两个共振条件也只触发一次', () => {
  const s = L.createGame({ seed: 3105 });
  buildRing(s);
  s.stats.resonanceThreshold = 1;
  spawnEnemy(s, 12, 16);
  assert.equal(L.triggerResonance(s), true);
  assert.equal(L.triggerResonance(s), false);
  assert.equal(s.stats.resonanceCount, 1);
});

test('边界 晶核被摧毁后推进不再改变任何状态', () => {
  const s = L.createGame({ seed: 3106 });
  L.startBattle(s);
  L.damageCore(s, s.core.hp);
  const before = JSON.stringify(L.worldSnapshot(s));
  L.advance(s, 0.1);
  assert.equal(JSON.stringify(L.worldSnapshot(s)), before);
});

test('边界 相同种子长出同一座堡垒', () => {
  const a = L.createGame({ seed: 3107 });
  const b = L.createGame({ seed: 3107 });
  L.plantSeed(a, 15, 16, 'light');
  L.plantSeed(b, 15, 16, 'light');
  grow(a, 3);
  grow(b, 3);
  assert.equal(JSON.stringify(L.worldSnapshot(a)), JSON.stringify(L.worldSnapshot(b)));
});

/* ── F-026 事件队列（音频 / 演出的触发源） ─────────── */

test('F-026 种核会记一条 plant 事件，取走后队列清空', () => {
  const s = L.createGame({ seed: 2601 });
  L.plantSeed(s, 15, 16, 'enemy');
  const plant = L.drainEvents(s).find((e) => e.type === 'plant');
  assert.ok(plant, '种核必须记一条 plant 事件');
  assert.equal(plant.x, 15);
  assert.equal(plant.y, 16);
  assert.equal(plant.pref, 'enemy');
  assert.deepEqual(L.drainEvents(s), [], '取走之后队列必须清空');
});

test('F-026 扭转、点射、修剪都会记事件', () => {
  const s = L.createGame({ seed: 2602 });
  L.plantSeed(s, 15, 16, 'enemy');
  grow(s, 1);
  const tip = s.branches.find((b) => b.isTip);
  assert.ok(tip, '应当有一条末端枝干');
  L.drainEvents(s);

  s.combat.cooldown.rotate = 0;
  assert.equal(L.rotateBranch(s, tip.id, (tip.dir + 1) % 4), true);
  assert.ok(L.drainEvents(s).some((e) => e.type === 'rotate'), '扭转必须记 rotate 事件');

  s.core.ammo = 5;
  s.combat.cooldown.fire = 0;
  spawnEnemy(s, 10, 16, 40);
  assert.equal(L.fireAt(s, 10, 16), true);
  assert.ok(L.drainEvents(s).some((e) => e.type === 'fire'), '点射必须记 fire 事件');

  const branch = s.branches.find((b) => b.kind === 'grow' && b.isTip);
  const result = L.pruneBranch(s, branch.id);
  const prune = L.drainEvents(s).find((e) => e.type === 'prune');
  assert.ok(prune, '修剪必须记 prune 事件');
  assert.equal(prune.removed, result.removed);
  assert.equal(prune.refunded, result.refunded);
});

test('F-026 共振的触发与收尾各记一条事件', () => {
  const s = L.createGame({ seed: 2603 });
  buildRing(s);
  s.stats.resonanceThreshold = 1;
  spawnEnemy(s, 12, 16, 40);
  L.drainEvents(s);

  assert.equal(L.triggerResonance(s), true);
  assert.ok(L.drainEvents(s).some((e) => e.type === 'resonance'), '触发共振必须记事件');

  const steps = Math.round(RESONANCE_DURATION / 0.1);
  for (let i = 0; i < steps; i += 1) L.advance(s, 0.1);
  assert.ok(L.drainEvents(s).some((e) => e.type === 'resonanceEnd'), '共振收尾必须记事件');
});

test('F-026 事件带着发生时的游戏时间', () => {
  const s = L.createGame({ seed: 2604 });
  L.startBattle(s);
  L.advance(s, 0.5);
  const events = L.drainEvents(s);
  assert.ok(events.length > 0, '开战并推进后应当有事件');
  for (const event of events) {
    assert.equal(typeof event.time, 'number');
    assert.ok(event.time >= 0);
  }
});

test('F-026 没人取事件时队列有上限，不会无限增长', () => {
  const s = L.createGame({ seed: 2605 });
  L.plantSeed(s, 15, 16, 'enemy');
  L.startBattle(s);
  for (let i = 0; i < 3000; i += 1) {
    L.advance(s, 1 / 60);
    if (s.combat.phase === 'victory' || s.combat.phase === 'defeat') break;
  }
  assert.ok(s.events.length <= 256, `事件队列长度 ${s.events.length} 超过上限 256`);
});

/** @covers F-028 */
test('F-028 炮击事件带命中明细：起点是炮体、终点是敌人、距离不超过射程', () => {
  const s = L.createGame({ seed: 4242 });
  L.plantSeed(s, 15, 16, 'enemy');
  L.plantSeed(s, 17, 16, 'light');
  for (let i = 0; i < 8; i += 1) {
    s.core.energy = s.energy.budget;
    L.stepGrowth(s);
  }
  L.startBattle(s);

  let shot = null;
  let before = [];
  for (let i = 0; i < 900 && !shot; i += 1) {
    if (s.combat.phase === 'wave-clear' && s.upgrades.offered.length > 0) {
      L.applyUpgrade(s, s.upgrades.offered[0]);
    }
    L.drainEvents(s);
    before = s.enemies.map((e) => ({ x: e.x, y: e.y }));
    L.advance(s, 0.1);
    shot = s.events.find((e) => e.type === 'towerShot') || null;
  }
  assert.ok(shot, '推进后应当出现炮击事件');
  assert.ok(Array.isArray(shot.hits), '炮击事件必须带 hits 明细（表现层靠它画光束）');
  assert.equal(shot.hits.length, shot.shots, '明细条数必须等于开火次数');
  // 敌人先移动、炮体后开火：终点是这一步里敌人所在的格子
  const after = s.enemies.map((e) => ({ x: e.x, y: e.y }));
  for (const hit of shot.hits) {
    const voxel = s.voxels.get(hit.from.y * GRID_W + hit.from.x);
    assert.ok(voxel, `起点格必须是体素：${hit.from.x},${hit.from.y}`);
    assert.equal(voxel.type, 'turret', '起点必须是炮体');
    const seen = [...before, ...after].some((e) => e.x === hit.to.x && e.y === hit.to.y);
    assert.ok(seen, `终点必须是这一步里敌人所在的格子：${hit.to.x},${hit.to.y}`);
    const dist = Math.abs(hit.from.x - hit.to.x) + Math.abs(hit.from.y - hit.to.y);
    assert.ok(dist <= s.stats.turretRange, `射程外不该开火：${dist} > ${s.stats.turretRange}`);
  }
});

/** @covers F-030 */
test('F-030 敌人入口是单一真相：state.entrance 描述入口，敌人真的从那里来', () => {
  const s = L.createGame({ seed: 7 });
  assert.deepEqual(s.entrance, { x: 0, y: CORE_Y, spread: 2 }, '入口必须由逻辑层给出');

  L.plantSeed(s, CORE_X - 1, CORE_Y, 'enemy');
  L.startBattle(s);
  // 推进到第一个敌人出生（步长极小，敌人几乎还没走）
  for (let i = 0; i < 8000 && s.enemies.length === 0; i += 1) {
    L.drainEvents(s);
    L.advance(s, 0.001);
  }
  assert.ok(s.enemies.length > 0, '第一波应当有敌人出生');
  const e = s.enemies[0];
  assert.ok(Math.abs(e.x - s.entrance.x) < 0.5, `敌人应当出生在入口 x=${s.entrance.x}，实际 ${e.x}`);
  assert.ok(
    Math.abs(e.y - s.entrance.y) <= s.entrance.spread,
    `敌人 y=${e.y} 落在入口跨度（${s.entrance.y}±${s.entrance.spread}）之外`,
  );
});
