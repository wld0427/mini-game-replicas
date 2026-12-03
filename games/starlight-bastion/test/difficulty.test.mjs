/**
 * 星辉堡垒 Starlight Bastion —— 难度契约测试
 *
 * 设计文档 docs/design.md「难度契约」一节要求：三档必须用**同一套规则代码**跑通，
 * 差异只体现在输入参数与玩家动作序列上，禁止为测试写特殊分支。
 *
 *   参考路线（会玩的人）  → 5 波全清、晶核存活、通关，模拟步数 ≤ 3000
 *   弱化路线（水平一般）  → 要么倒在第 4~5 波，要么勉强通关但共振环数 ≤ 1
 *   挂机路线（完全不操作）→ 晶核必在第 3 波结束前归零、判负、零分、波次 < 5
 *
 * 三条路线只调用 src/logic.js 的公开导出，没有任何一条含有专属分支。
 *
 * 用法：cd games/starlight-bastion && node --test test/difficulty.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as L from '../src/logic.js';
import { CORE_X, CORE_Y, WAVE_COUNT } from '../src/logic/constants.js';

/** 模拟用的固定步长（秒）。 */
const STEP = 0.1;
/** 设计文档规定的模拟回合上限。 */
const MAX_STEPS = 3000;
/** 三条路线共用的种子 —— 换种子会改变地形与矿脉，所以固定下来。 */
const SEED = 20261203;

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/**
 * 朝某个方向挑一个「没被占」的邻格；全被占则返回 -1。
 * 这就是玩家手动拧枝干时眼睛里看到的判断。
 */
function steerDir(state, tip, target) {
  let best = -1;
  let bestDist = Infinity;
  for (let d = 0; d < 4; d += 1) {
    const nx = tip.x + DIRS[d][0];
    const ny = tip.y + DIRS[d][1];
    if (!L.inBounds(nx, ny)) continue;
    if (L.isCoreCell(nx, ny)) continue;
    if (L.isOccupied(state, nx, ny)) continue;
    const dist = Math.abs(nx - target.x) + Math.abs(ny - target.y);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

/**
 * 会玩的人怎么打：把枝干绕着晶核拧成一个圈，把敌人挡在环外。
 * 靠近核心时先朝外推，出了半径就切向绕行（固定旋向，环才闭得上）。
 */
function ringSteer(state) {
  for (const branch of state.branches) {
    if (!branch.isTip) continue;
    const tip = { x: branch.to.x, y: branch.to.y };
    const rx = tip.x - CORE_X;
    const ry = tip.y - CORE_Y;
    const dist = Math.hypot(rx, ry);
    let dir = -1;
    if (dist < 3) {
      dir = steerDir(state, tip, { x: CORE_X + Math.sign(rx) * 5, y: CORE_Y + Math.sign(ry) * 5 });
    } else {
      let bestScore = -Infinity;
      for (let d = 0; d < 4; d += 1) {
        const nx = tip.x + DIRS[d][0];
        const ny = tip.y + DIRS[d][1];
        if (!L.inBounds(nx, ny)) continue;
        if (L.isCoreCell(nx, ny)) continue;
        if (L.isOccupied(state, nx, ny)) continue;
        const cross = rx * (ny - tip.y) - ry * (nx - tip.x);
        const radial = Math.abs(Math.hypot(nx - CORE_X, ny - CORE_Y) - dist);
        const score = (cross > 0 ? 100 : 0) - radial * 10;
        if (score > bestScore) {
          bestScore = score;
          dir = d;
        }
      }
    }
    if (dir >= 0 && dir !== branch.dir) L.rotateBranch(state, branch.id, dir);
  }
}

/** 会玩的人也会手动点射最贴近晶核的敌人。 */
function shootNearest(state) {
  let best = null;
  let bestDist = Infinity;
  for (const enemy of state.enemies) {
    const dist = Math.abs(enemy.x - CORE_X) + Math.abs(enemy.y - CORE_Y);
    if (dist < bestDist) {
      bestDist = dist;
      best = enemy;
    }
  }
  if (best) L.fireAt(state, best.x, best.y);
}

/** 三条路线的玩家行为。差异只在「动作序列」上，规则代码完全共用。 */
const ROUTES = {
  /** 参考路线：种 2~3 个核、混合偏好、战中主动扭转枝干挡路、波间优先升级共振门槛与能量预算。 */
  reference: {
    plant(state) {
      L.plantSeed(state, CORE_X - 1, CORE_Y, 'enemy');
      L.plantSeed(state, CORE_X + 1, CORE_Y, 'light');
      L.plantSeed(state, CORE_X, CORE_Y - 1, 'vein');
    },
    act(state) {
      ringSteer(state);
      shootNearest(state);
    },
    pick(state, offered) {
      if (state.stats.resonanceThreshold > 6) {
        const threshold = offered.find((id) => id === 'resonanceThreshold');
        if (threshold) return threshold;
      }
      const budget = offered.find((id) => id === 'energyBudget' || id === 'coreLevel');
      if (budget) return budget;
      return offered[1] || offered[0];
    },
  },
  /** 弱化路线：只堆炮不调枝干 —— 种 1 个核、偏好恒为向矿、从不扭转。 */
  weak: {
    plant(state) {
      L.plantSeed(state, CORE_X, CORE_Y - 1, 'vein');
    },
    act() {},
    pick(state, offered) {
      const budget = offered.find((id) => id === 'energyBudget' || id === 'coreLevel');
      if (budget) return budget;
      const defence = offered.find((id) => id === 'range' || id === 'branchHardness');
      if (defence) return defence;
      return offered[1] || offered[0];
    },
  },
  /** 挂机路线：种核后完全不操作 —— 不扭转、不修剪、升级总选第一张。 */
  idle: {
    plant(state) {
      L.plantSeed(state, CORE_X - 1, CORE_Y, 'light');
    },
    act() {},
    pick(state, offered) {
      return offered[0];
    },
  },
};

/**
 * 跑完一整局模拟。
 * @param {object} route
 * @returns {object} 终局状态与关键计数
 */
function simulate(route) {
  const state = L.createGame({ seed: SEED });
  route.plant(state);
  L.startBattle(state);
  let steps = 0;
  while (steps < MAX_STEPS && state.combat.phase !== 'victory' && state.combat.phase !== 'defeat') {
    if (state.combat.phase === 'wave-clear') {
      const offered = state.upgrades.offered.length ? state.upgrades.offered : L.rollUpgrades(state);
      L.applyUpgrade(state, route.pick(state, offered));
    }
    route.act(state);
    L.advance(state, STEP);
    steps += 1;
  }
  return { state, steps };
}

test('难度契约 参考路线：会玩的人能通关，且在 3000 步内达成', () => {
  const { state, steps } = simulate(ROUTES.reference);
  assert.equal(state.combat.phase, 'victory', `参考路线应以通关收场，实际 ${state.combat.phase}`);
  assert.equal(state.waves.index, WAVE_COUNT);
  assert.ok(state.core.hp > 0, '通关时晶核必须还活着');
  assert.ok(steps <= MAX_STEPS, `参考路线必须在 ${MAX_STEPS} 步内通关，实际 ${steps} 步`);
  assert.ok(state.score > 0, '通关必须结算出分数');
});

test('难度契约 参考路线：确实打出了共振环', () => {
  const { state } = simulate(ROUTES.reference);
  assert.ok(state.stats.maxCycles >= 1, '参考路线应当形成至少一个环');
  assert.ok(state.stats.resonanceCount >= 1, '参考路线应当触发共振');
});

test('难度契约 弱化路线：要么倒在第 4~5 波，要么勉强通关但共振环数不超过 1', () => {
  const { state } = simulate(ROUTES.weak);
  const failed = state.combat.phase === 'defeat';
  const won = state.combat.phase === 'victory';
  if (failed) {
    assert.ok(
      state.waves.index >= WAVE_COUNT - 2 && state.waves.index < WAVE_COUNT,
      `弱化路线若失败，应倒在第 4~5 波，实际 waves.index=${state.waves.index}`,
    );
  } else {
    assert.ok(won, '弱化路线只允许失败或勉强通关两种结局');
    assert.ok(state.stats.maxCycles <= 1, `勉强通关时共振环数应 ≤ 1，实际 ${state.stats.maxCycles}`);
  }
});

test('难度契约 挂机路线：晶核必在第 3 波结束前归零并判负', () => {
  const { state } = simulate(ROUTES.idle);
  assert.equal(state.combat.phase, 'defeat');
  assert.equal(state.core.hp, 0);
  assert.ok(state.waves.index < WAVE_COUNT, `挂机路线波次应小于 ${WAVE_COUNT}，实际 ${state.waves.index}`);
  assert.ok(state.waves.index <= WAVE_COUNT - 3, `挂机路线应在第 3 波结束前归零，实际 waves.index=${state.waves.index}`);
});

test('难度契约 挂机路线：零分，不存在无限挂机得分', () => {
  const { state } = simulate(ROUTES.idle);
  assert.equal(state.score, 0);
});

test('难度契约 三档共用同一批导出函数，且三档结局互不相同', () => {
  const reference = simulate(ROUTES.reference);
  const weak = simulate(ROUTES.weak);
  const idle = simulate(ROUTES.idle);
  assert.equal(reference.state.combat.phase, 'victory');
  assert.notEqual(reference.state.combat.phase, idle.state.combat.phase);
  assert.notEqual(reference.state.core.hp > 0, idle.state.core.hp > 0);
  assert.ok(
    reference.state.stats.maxCycles > weak.state.stats.maxCycles,
    '会玩的人应当打出共振环（协同），水平一般的人打不出',
  );
});

test('难度契约 模拟是确定性的：同一种子跑两遍结果完全一致', () => {
  const a = simulate(ROUTES.reference);
  const b = simulate(ROUTES.reference);
  assert.equal(a.state.core.hp, b.state.core.hp);
  assert.equal(a.state.stats.kills, b.state.stats.kills);
  assert.equal(a.state.waves.index, b.state.waves.index);
  assert.equal(a.steps, b.steps);
});
