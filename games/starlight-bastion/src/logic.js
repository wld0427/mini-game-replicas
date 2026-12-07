/**
 * 星辉堡垒 Starlight Bastion — 核心逻辑层
 *
 * 玩法内核（规则全部在这里，GPU/Canvas 只负责画）：
 *   1. **规则驱动的形态生成**：种下生长核 → 堡垒按可见规则自己长
 *      （每 0.4 秒一个生长窗口，窗口内按枝干方向延伸，受能量预算约束）；
 *   2. **枝干成环 → 晶核共振**：体素互相接触即在并查集里形成环，
 *      环数 ≥ 1 且总能量过门槛 → 边缘光连网 + 时间缩放 0.35× + 环上炮体齐射；
 *   3. **能量只在连通分量内流动**：剪断上游，下游当轮即断电（炮体停火）；
 *   4. **玩家实时扭转枝干**：0.35 秒冷却 + 180ms 缓入 —— 唯一的走位手段；
 *   5. **五波体素敌人**：沿 BFS 最短路径推进，碰到晶核造成伤害，晶核归零即败。
 *
 * 架构铁律（不可动摇）：
 *   **规则只存在于本文件。** 表现层不得参与任何判定，
 *   不得把规则复制一份到 shader 里 —— 那会让 shader 成为规则的第二实现。
 *   本文件不触碰任何浏览器全局对象，随机一律走固定种子 PRNG。
 *
 * @module logic
 */

import {
  GRID_W, GRID_H, CORE_X, CORE_Y, CORE_MAX_HP,
  ENERGY_PER_LEVEL, CORE_LEVEL_MAX, GROWTH_INTERVAL, GROWTH_STEP, PRUNE_REFUND_RATE,
  TURRET_EVERY, TURRET_RANGE, TURRET_DAMAGE, TURRET_COOLDOWN, BRANCH_HP,
  ROTATE_COOLDOWN, ROTATE_EASE_MS, FIRE_COOLDOWN, FIRE_COST, FIRE_DAMAGE,
  RESONANCE_DURATION, RESONANCE_TIME_SCALE, RESONANCE_THRESHOLD,
  RESONANCE_CLEAR_DAMAGE, RESONANCE_RANGE_MULT, RESONANCE_COOLDOWN,
  WAVE_COUNT, WAVE_BREAK, WAVE_INTRO, REPATH_INTERVAL, ENEMY_ATTACK_INTERVAL,
  ENEMY_TYPES, WAVE_TABLE, TOTAL_ENEMIES,
  UPGRADE_IDS, UPGRADE_DEFS, QUALITY_PRESETS, DIRECTIONS, PREFERENCES, SAVE_VERSION,
} from './logic/constants.js';

/* ── 基础工具 ───────────────────────────────────────── */

/** 格坐标 → 一维下标。 */
export function cellIndex(x, y) {
  return y * GRID_W + x;
}

/** 是否在网格内。 */
export function inBounds(x, y) {
  return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H;
}

/** 是否是晶核所在格。 */
export function isCoreCell(x, y) {
  return x === CORE_X && y === CORE_Y;
}

/**
 * 固定种子 PRNG（mulberry32）：状态存在 rng.state 里，
 * 每次取数都会推进状态 —— 因此整局游戏可复现。
 * @param {{state: number}} rng
 * @returns {number} [0, 1)
 */
export function nextRandom(rng) {
  rng.state = (rng.state + 0x6d2b79f5) >>> 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 当前晶核等级下的每轮能量上限。 */
export function energyBudget(state) {
  return state.core.level * ENERGY_PER_LEVEL;
}

/* ── 事件队列（表现层的触发源） ─────────────────────── */

/** 事件队列上限：没人消费时（纯逻辑模拟跑几千步）也不能无限增长。 */
const EVENT_QUEUE_MAX = 256;

/**
 * 记一条事件。
 *
 * 「发生了什么」由逻辑层判定并记下来；表现层只负责读走并播放。
 * 这样音频与演出都不会成为规则的第二实现 —— 它们拿到的永远是逻辑层已经判完的事实。
 *
 * @feature F-026 —— 程序化音频的事件源：离散事件由逻辑层排队，表现层消费。
 * @param {object} state
 * @param {string} type
 * @param {object} [data]
 */
function emit(state, type, data) {
  if (!state.events) state.events = [];
  if (state.events.length >= EVENT_QUEUE_MAX) state.events.shift();
  state.events.push({ type, time: state.time, ...(data || {}) });
}

/**
 * 取走并清空事件队列。
 * @feature F-026
 * @param {object} state
 * @returns {Array<{type: string, time: number}>}
 */
export function drainEvents(state) {
  const events = state.events || [];
  state.events = [];
  return events;
}

/* ── 地形与状态创建 ─────────────────────────────────── */

/**
 * 生成确定性的高度场与矿脉（只依赖种子）。
 * 高度场给「向高台」偏好打分用；矿脉给「向矿脉」偏好打分用，同时是生长障碍。
 */
function buildTerrain(state) {
  const base = state.seed % 211;
  for (let y = 0; y < GRID_H; y += 1) {
    for (let x = 0; x < GRID_W; x += 1) {
      const wave = Math.sin((x + base) * 0.31) * Math.cos((y + (base % 7)) * 0.27);
      const ridge = Math.sin((x + y * 0.5) * 0.11 + base);
      state.elevation[cellIndex(x, y)] = Math.round((wave * 0.5 + ridge * 0.25 + 0.5) * 100);
    }
  }
  // 矿脉：一处「母脉」固定在晶核西侧（敌人来向），其余散在更外圈。
  // 母脉放在敌人来向，是为了让「向矿脉」这条偏好天然指向战场 ——
  // 否则偏好把枝干引去空地，堡垒长在没人打架的地方。
  const rng = { state: (state.seed ^ 0x9e3779b9) >>> 0 };
  const veins = [{ x: CORE_X - 5, y: CORE_Y }];
  for (let i = 0; i < 4; i += 1) {
    const angle = nextRandom(rng) * Math.PI * 2;
    const radius = 9 + nextRandom(rng) * 4;
    const x = Math.round(CORE_X + Math.cos(angle) * radius);
    const y = Math.round(CORE_Y + Math.sin(angle) * radius);
    if (!inBounds(x, y)) continue;
    if (isCoreCell(x, y)) continue;
    if (veins.some((v) => v.x === x && v.y === y)) continue;
    veins.push({ x, y });
  }
  for (const vein of veins) {
    state.veins.push(vein);
    addVoxel(state, vein, 'vein', null);
  }
}

/**
 * 新建一局游戏。默认种子固定 —— 同一颗种子必然长出同一座堡垒。
 * @param {{seed?: number}} [options]
 */
export function createGame(options = {}) {
  const seed = Number.isFinite(options.seed) ? options.seed >>> 0 : 20261203;
  const state = {
    seed,
    time: 0,
    grid: { w: GRID_W, h: GRID_H, cells: new Int16Array(GRID_W * GRID_H) },
    elevation: new Int16Array(GRID_W * GRID_H),
    // 敌人入口：spawnPoint 读这一份，画面上的入口标记也读这一份 ——
    // 「敌人从哪来」只此一个真相。玩家据此看得到「向敌」这条偏好指向哪里。
    entrance: { x: 0, y: CORE_Y, spread: 2 },
    veins: [],
    seeds: [],
    branches: [],
    voxels: new Map(),
    nextId: 1,
    core: {
      x: CORE_X, y: CORE_Y,
      hp: CORE_MAX_HP, maxHp: CORE_MAX_HP,
      level: 1,
      energy: ENERGY_PER_LEVEL, // 生长能量池
      ammo: 0, // 点射蓄能
    },
    energy: {
      budget: ENERGY_PER_LEVEL, // 每轮生长上限 = 等级 × 4
      spent: 0, // 累计消耗
      recovered: 0, // 累计回收（敌人碎裂转化）
      bound: 0, // 堡垒里绑定的总能量（体素数）
      connected: new Set(), // 与晶核连通的体素格
    },
    waves: {
      index: 0, // 已完成波次
      total: TOTAL_ENEMIES,
      spawned: 0,
      waveTime: 0,
      queue: [],
    },
    enemies: [],
    combat: {
      tick: 0,
      phase: 'briefing', // briefing | wave-intro | combat | wave-clear | victory | defeat
      subPhase: 'normal', // normal | growing | resonance
      phaseTimer: 0,
      resonanceTimer: 0,
      resonanceCooldown: 0,
      timeScale: 1,
      cooldown: { rotate: 0, fire: 0 },
      growthTimer: 0,
    },
    rng: { state: seed >>> 0 },
    stats: {
      kills: 0,
      shotsFired: 0,
      resonanceCount: 0,
      maxCycles: 0,
      growthRounds: 0,
      fragments: 0,
      resonanceThreshold: RESONANCE_THRESHOLD,
      branchHp: BRANCH_HP,
      turretRange: TURRET_RANGE,
      growthSpeed: 0,
    },
    upgrades: { offered: [], taken: [] },
    settings: { quality: 'high', lang: 'zh' },
    score: 0,
    // 事件队列：逻辑层判完的离散事实排在这里，表现层（音频 / 演出）读走后清空
    events: [],
  };
  buildTerrain(state);
  return state;
}

/* ── 体素与枝干 ─────────────────────────────────────── */

/**
 * 在格子上放一个体素。体素 id 写进 grid.cells，细节放 voxels 表。
 */
function addVoxel(state, cell, type, branchId) {
  const id = state.nextId;
  state.nextId += 1;
  const voxel = {
    id,
    type,
    x: cell.x,
    y: cell.y,
    branchId,
    cooldown: 0,
  };
  state.voxels.set(cellIndex(cell.x, cell.y), voxel);
  state.grid.cells[cellIndex(cell.x, cell.y)] = id;
  return voxel;
}

/** 该格是否被占用（任何体素都算）。 */
export function isOccupied(state, x, y) {
  if (!inBounds(x, y)) return false;
  return state.grid.cells[cellIndex(x, y)] !== 0;
}

/** 该格是否是玩家结构（矿脉与残骸不算 —— 它们不是堡垒的一部分）。 */
export function isPlayerStructure(state, x, y) {
  if (!inBounds(x, y)) return false;
  const id = state.grid.cells[cellIndex(x, y)];
  if (id === 0) return false;
  const voxel = state.voxels.get(cellIndex(x, y));
  if (!voxel) return false;
  return voxel.type !== 'vein' && voxel.type !== 'debris';
}

/** 某格能否作为生长目标。 */
function canGrowInto(state, x, y) {
  if (!inBounds(x, y)) return false;
  if (isCoreCell(x, y)) return false; // 晶核格永远不被占据
  return state.grid.cells[cellIndex(x, y)] === 0;
}

/* ── F-001 生长核种植 ──────────────────────────────── */

/**
 * @feature F-001 —— 种下一个生长核。
 *
 * 规则：只能种在空网格上；晶核格与已被占据的格子都不行；
 * 种下即按偏好选定初始生长方向。
 *
 * @param {object} state
 * @param {number} x
 * @param {number} y
 * @param {'light'|'enemy'|'vein'|'high'} pref
 * @returns {boolean} 是否种下
 */
export function plantSeed(state, x, y, pref) {
  if (!inBounds(x, y)) return false;
  if (isCoreCell(x, y)) return false;
  if (!PREFERENCES.includes(pref)) return false;
  if (state.grid.cells[cellIndex(x, y)] !== 0) return false;
  const dir = preferredDirection(state, x, y, pref);
  const seed = {
    id: state.nextId,
    x,
    y,
    pref,
    dir,
    level: 1,
    bornAt: state.time,
    branchId: null,
  };
  state.nextId += 1;
  addVoxel(state, { x, y }, 'nucleus', null);
  state.seeds.push(seed);
  // 种核挨着晶核 → 这枚核直接通电（这是「种核要贴晶核」规则的由来）
  addContactEdges(state, { id: seed.id, seedId: seed.id, dir }, { x, y }, { x, y });
  emit(state, 'plant', { x, y, seedId: seed.id, pref });
  return true;
}

/**
 * @feature F-002 —— 生长偏好四选一：切换偏好并把该核的枝干重新瞄准。
 * 偏好决定「往哪个方向长」：向光往上、向敌往敌人入口（左侧）、
 * 向矿脉往最近的矿脉、向高台往地势更高处。
 *
 * @param {object} state
 * @param {number} seedId
 * @param {'light'|'enemy'|'vein'|'high'} pref
 * @returns {boolean}
 */
export function setSeedPreference(state, seedId, pref) {
  const seed = state.seeds.find((s) => s.id === seedId);
  if (!seed) return false;
  if (!PREFERENCES.includes(pref)) return false;
  seed.pref = pref;
  seed.dir = preferredDirection(state, seed.x, seed.y, pref);
  const tip = tipBranchOf(state, seed);
  if (tip) tip.dir = seed.dir;
  emit(state, 'pref', { seedId, pref });
  return true;
}

/** 偏好打分：越大越优先。四向同分时按 上→右→下→左 的固定顺序取第一个。 */
function prefScore(state, x, y, pref) {
  if (pref === 'light') return -y * 0.01;
  if (pref === 'enemy') return -x * 0.01;
  if (pref === 'vein') {
    let best = Infinity;
    for (const vein of state.veins) {
      const d = Math.abs(vein.x - x) + Math.abs(vein.y - y);
      if (d < best) best = d;
    }
    return -(Number.isFinite(best) ? best : 0) * 10 + state.elevation[cellIndex(x, y)] * 0.001;
  }
  if (pref === 'high') return state.elevation[cellIndex(x, y)] * 0.01;
  return 0;
}

/** 按偏好算出该位置的生长方向。 */
export function preferredDirection(state, x, y, pref) {
  let best = 0;
  let bestScore = -Infinity;
  let growable = -1;
  let growableScore = -Infinity;
  for (let d = 0; d < DIRECTIONS.length; d += 1) {
    const nx = x + DIRECTIONS[d].dx;
    const ny = y + DIRECTIONS[d].dy;
    if (!inBounds(nx, ny)) continue;
    const score = prefScore(state, nx, ny, pref);
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
    // 同一个偏好下，优先挑一个真能长出东西的方向
    if (!canGrowInto(state, nx, ny)) continue;
    if (score > growableScore) {
      growableScore = score;
      growable = d;
    }
  }
  return growable >= 0 ? growable : best;
}

/**
 * 瞄准生长核：指定它接下来往哪个方向长（还没长出枝干时也管用）。
 * 与 F-002 的偏好切换、F-006 的枝干扭转同属「玩家调整生长方向」这一族操作。
 *
 * @param {object} state
 * @param {number} seedId
 * @param {number} dir 0 上 / 1 右 / 2 下 / 3 左
 * @returns {boolean} 是否生效
 */
export function aimSeed(state, seedId, dir) {
  if (!Number.isInteger(dir) || dir < 0 || dir >= DIRECTIONS.length) return false;
  const seed = state.seeds.find((s) => s.id === seedId);
  if (!seed) return false;
  seed.dir = dir;
  const tip = tipBranchOf(state, seed);
  if (tip) tip.dir = dir;
  return true;
}

/** 找到某个生长核的末端枝干。 */
function tipBranchOf(state, seed) {
  if (seed.branchId === null) return null;
  return state.branches.find((b) => b.id === seed.branchId && b.isTip) || null;
}

/* ── F-003 / F-004 / F-005 生长 ─────────────────────── */

/**
 * 计算本轮会长出哪些体素（不修改状态）。
 *
 * 分配规则：轮转分配 —— 每次给每条末端枝干 1 格，循环直到能量池见底。
 * 这样「一个生长核」和「三个生长核」都能把能量用满，不会白白浪费额度。
 *
 * @param {object} state
 * @returns {Array<{x: number, y: number, type: string, seedId: number, branchId: number, chainLen: number}>}
 */
function planGrowth(state, pool) {
  const plan = [];
  const taken = new Set();
  let budget = pool;
  if (budget <= 0) return plan;

  /** 末端枝干列表：还没长出第一条枝干的核 + 已有枝干的末端。 */
  const heads = [];
  for (const seed of state.seeds) {
    if (seed.branchId === null) {
      heads.push({
        kind: 'seed', seed, parentId: null,
        pos: { x: seed.x, y: seed.y }, chainLen: 0, grown: 0, cells: [],
      });
    }
  }
  for (const branch of state.branches) {
    if (branch.isTip) {
      heads.push({
        kind: 'branch', branch, parentId: branch.id,
        pos: { x: branch.to.x, y: branch.to.y }, chainLen: branch.chainLen, grown: 0, cells: [],
      });
    }
  }

  let progress = true;
  while (budget > 0 && progress) {
    progress = false;
    for (const head of heads) {
      if (budget <= 0) break;
      if (head.grown >= GROWTH_STEP) continue; // 本轮这条枝干已长满
      const dir = head.kind === 'seed' ? head.seed.dir : head.branch.dir;
      const d = DIRECTIONS[dir];
      const tx = head.pos.x + d.dx;
      const ty = head.pos.y + d.dy;
      if (!canGrowInto(state, tx, ty)) continue;
      const key = cellIndex(tx, ty);
      if (taken.has(key)) continue;
      taken.add(key);
      const chainLen = head.chainLen + 1;
      head.cells.push({ x: tx, y: ty, type: chainLen % TURRET_EVERY === 0 ? 'turret' : 'branch' });
      head.pos = { x: tx, y: ty };
      head.chainLen = chainLen;
      head.grown += 1;
      budget -= 1;
      progress = true;
    }
  }
  for (const head of heads) {
    if (head.cells.length === 0) continue;
    plan.push({
      kind: head.kind,
      seedId: head.kind === 'seed' ? head.seed.id : head.branch.seedId,
      parentId: head.parentId,
      dir: head.kind === 'seed' ? head.seed.dir : head.branch.dir,
      cells: head.cells,
    });
  }
  return plan;
}

/**
 * @feature F-003 —— 生长轮推进 + F-004 能量预算约束。
 *
 * 规则：每轮最多长出 `core.level × 4` 个体素（F-004），
 * 实际能长多少还取决于能量池与可生长的格子。
 * 生长窗口关闭时**未用尽的能量散逸、不留存** —— 这条规则让生长幂等成立。
 *
 * @param {object} state
 * @returns {{added: Array<{x: number, y: number, type: string}>, count: number}}
 */
export function stepGrowth(state) {
  const plan = planGrowth(state, Math.min(state.energy.budget, state.core.energy));
  const added = [];
  for (const item of plan) {
    const seed = state.seeds.find((s) => s.id === item.seedId);
    if (!seed) continue;
    let parent = item.parentId === null
      ? null
      : state.branches.find((b) => b.id === item.parentId);
    let from = item.parentId === null
      ? { x: seed.x, y: seed.y }
      : { x: parent.to.x, y: parent.to.y };
    let chainLen = item.parentId === null ? 0 : parent.chainLen;
    for (const cell of item.cells) {
      chainLen += 1;
      const branch = {
        id: state.nextId,
        seedId: seed.id,
        from: { x: from.x, y: from.y },
        to: { x: cell.x, y: cell.y },
        dir: item.dir,
        chainLen,
        hp: state.stats.branchHp,
        isTip: true,
        kind: 'grow',
      };
      state.nextId += 1;
      if (parent) parent.isTip = false;
      state.branches.push(branch);
      if (item.parentId === null) seed.branchId = branch.id;
      addVoxel(state, { x: cell.x, y: cell.y }, cell.type, branch.id);
      addContactEdges(state, branch, { x: cell.x, y: cell.y }, from);
      from = { x: cell.x, y: cell.y };
      parent = branch;
      state.core.energy -= 1;
      state.energy.spent += 1;
      added.push({ x: cell.x, y: cell.y, type: cell.type });
    }
  }
  // 窗口关闭：未用尽的能量散逸、不留存（生长幂等的前提）。
  // 但**什么都没长出来时不能烧能量** —— 简报阶段玩家还没种核，
  // 生长轮会空转几次；那一烧就把初始能量烧光了，玩家种下核时堡垒再也长不出来。
  if (added.length > 0) state.core.energy = 0;
  state.energy.bound = countBoundVoxels(state);
  state.stats.growthRounds += 1;
  if (added.length > 0) emit(state, 'grow', { count: added.length });
  return { added, count: added.length };
}

/**
 * @feature F-005 —— 生长预览：预演下一轮会长出什么，不改状态。
 * @param {object} state
 * @returns {{cells: Array<{x: number, y: number, type: string}>, count: number}}
 */
export function previewGrowth(state) {
  const plan = planGrowth(state, state.energy.budget);
  const cells = [];
  for (const item of plan) {
    for (const cell of item.cells) cells.push({ x: cell.x, y: cell.y, type: cell.type });
  }
  return { cells, count: cells.length };
}

/**
 * 枝干挨上别的东西时补一条「接触边」：
 * 挨着另一条枝干 → 多一条边 → 成环（共振的原料）；
 * 挨着晶核 → 连上晶核 → 这条枝干通电。
 */
function addContactEdges(state, branch, cell, parentCell) {
  for (const d of DIRECTIONS) {
    const nx = cell.x + d.dx;
    const ny = cell.y + d.dy;
    if (!inBounds(nx, ny)) continue;
    if (nx === parentCell.x && ny === parentCell.y) continue; // 父格已有生长边
    if (isCoreCell(nx, ny)) {
      state.branches.push({
        id: state.nextId,
        seedId: branch.seedId,
        from: { x: nx, y: ny },
        to: { x: cell.x, y: cell.y },
        dir: branch.dir,
        chainLen: -1,
        hp: 0,
        isTip: false,
        kind: 'contact',
      });
      state.nextId += 1;
      continue;
    }
    const voxel = state.voxels.get(cellIndex(nx, ny));
    if (!voxel) continue;
    if (voxel.type === 'vein' || voxel.type === 'debris') continue;
    state.branches.push({
      id: state.nextId,
      seedId: branch.seedId,
      from: { x: nx, y: ny },
      to: { x: cell.x, y: cell.y },
      dir: branch.dir,
      chainLen: -1,
      hp: 0,
      isTip: false,
      kind: 'contact',
    });
    state.nextId += 1;
  }
}

/** 堡垒里活着的结构体素数（= 绑定的总能量）。 */
function countBoundVoxels(state) {
  let n = 0;
  for (const voxel of state.voxels.values()) {
    if (voxel.type === 'vein' || voxel.type === 'debris') continue;
    n += 1;
  }
  return n;
}

/* ── F-006 / F-007 枝干扭转 ────────────────────────── */

/**
 * @feature F-006 —— 扭转枝干 + F-007 转向冷却。
 *
 * 规则：只能扭转「末端枝干」（还在长的那条）；0.35 秒冷却期内一律拒绝。
 *
 * @param {object} state
 * @param {number} branchId
 * @param {number} dir 0 上 / 1 右 / 2 下 / 3 左
 * @returns {boolean} 是否生效
 */
export function rotateBranch(state, branchId, dir) {
  if (!Number.isInteger(dir) || dir < 0 || dir >= DIRECTIONS.length) return false;
  if (state.combat.cooldown.rotate > 0) return false;
  const branch = state.branches.find((b) => b.id === branchId);
  if (!branch) return false;
  if (!branch.isTip) return false;
  branch.dir = dir;
  state.combat.cooldown.rotate = ROTATE_COOLDOWN;
  emit(state, 'rotate', { branchId, dir, x: branch.to.x, y: branch.to.y });
  return true;
}

/** 转向动画时长（毫秒）—— 表现层据此做拉伸缓入。 */
export function rotateEaseMs() {
  return ROTATE_EASE_MS;
}

/* ── F-008 枝干修剪 ─────────────────────────────────── */

/**
 * @feature F-008 —— 剪断一条枝干：连同它之后长出来的部分一起剪掉，回收部分能量。
 *
 * @param {object} state
 * @param {number} branchId
 * @returns {{removed: number, refunded: number}}
 */
export function pruneBranch(state, branchId) {
  const branch = state.branches.find((b) => b.id === branchId);
  if (!branch) return { removed: 0, refunded: 0 };
  // 剪断一条枝干 → 它之后长出来的整条链一起失去供电
  const doomed = state.branches.filter(
    (b) => b.kind === 'grow' && b.seedId === branch.seedId && b.chainLen >= branch.chainLen,
  );
  const doomedIds = new Set(doomed.map((b) => b.id));
  const doomedCells = new Set(doomed.map((b) => cellIndex(b.to.x, b.to.y)));
  // 接触边也要一并撤掉（它的两端可能落在被剪掉的格子上）
  const keep = state.branches.filter((b) => {
    if (doomedIds.has(b.id)) return false;
    if (b.kind === 'contact') {
      const from = cellIndex(b.from.x, b.from.y);
      const to = cellIndex(b.to.x, b.to.y);
      if (doomedCells.has(from) || doomedCells.has(to)) return false;
    }
    return true;
  });
  state.branches = keep;
  let removed = 0;
  for (const b of doomed) {
    const key = cellIndex(b.to.x, b.to.y);
    const voxel = state.voxels.get(key);
    if (voxel && voxel.branchId === b.id) {
      // 留下残骸：体素还在，但断了电，格子腾出来可以重新长
      voxel.type = 'debris';
      voxel.branchId = null;
      state.grid.cells[key] = 0;
      removed += 1;
    }
  }
  // 核自己的枝干被剪断 → 该核回到「还没长出枝干」的状态
  for (const seed of state.seeds) {
    if (seed.branchId !== null && doomedIds.has(seed.branchId)) seed.branchId = null;
  }
  const refunded = Math.ceil(removed * PRUNE_REFUND_RATE);
  state.energy.spent = Math.max(0, state.energy.spent - refunded);
  state.core.energy = Math.min(state.energy.budget, state.core.energy + refunded);
  state.energy.bound = countBoundVoxels(state);
  emit(state, 'prune', { removed, refunded });
  return { removed, refunded };
}

/* ── F-009 / F-023 连通分量与供电 ──────────────────── */

/**
 * @feature F-009 —— 连通分量与供电 + F-023 断连检测。
 *
 * 规则：堡垒的连通关系 = **结构体素之间的四邻接**（含与晶核的邻接）。
 * 与晶核同属一个分量的体素才有电（powered）—— 炮体只吃有电的电。
 *
 * @param {object} state
 * @returns {{count: number, edges: number, nodes: number, cycles: number, powered: Set<number>}}
 */
export function computeComponents(state) {
  const parent = new Map();
  const find = (k) => {
    while (parent.get(k) !== k) {
      parent.set(k, parent.get(parent.get(k)));
      k = parent.get(k);
    }
    return k;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  // 节点 = 所有枝干端点（生长边与接触边的两端）+ 晶核
  const cells = [];
  const seen = new Set();
  for (const branch of state.branches) {
    for (const cell of [branch.from, branch.to]) {
      const key = cellIndex(cell.x, cell.y);
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push({ x: cell.x, y: cell.y, key });
      parent.set(key, key);
    }
  }
  const coreKey = cellIndex(CORE_X, CORE_Y);
  parent.set(coreKey, coreKey);

  let edges = 0;
  for (const branch of state.branches) {
    edges += 1;
    union(cellIndex(branch.from.x, branch.from.y), cellIndex(branch.to.x, branch.to.y));
  }

  const roots = new Set();
  for (const key of parent.keys()) roots.add(find(key));
  const coreRoot = find(coreKey);

  const powered = new Set();
  for (const cell of cells) {
    if (find(cell.key) === coreRoot) powered.add(cell.key);
  }
  state.energy.connected = powered;

  const nodes = parent.size;
  const count = roots.size;
  return {
    count,
    edges,
    nodes,
    cycles: Math.max(0, edges - nodes + count),
    powered,
  };
}

/**
 * @feature F-023 —— 某格是否通电（与晶核连通）。
 * @param {object} state
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function isPowered(state, x, y) {
  computeComponents(state);
  return state.energy.connected.has(cellIndex(x, y));
}

/* ── F-010 成环检测 ─────────────────────────────────── */

/**
 * @feature F-010 —— 成环检测（并查集）：环数 = 边数 − 点数 + 分量数。
 * @param {object} state
 * @returns {number}
 */
export function detectCycles(state) {
  return computeComponents(state).cycles;
}

/* ── F-011 / F-012 共振 ─────────────────────────────── */

/**
 * @feature F-011 —— 共振判定：环数 ≥ 1 且总能量（绑定体素数）≥ 门槛。
 * @param {object} state
 * @returns {boolean}
 */
export function checkResonance(state) {
  if (state.energy.bound < state.stats.resonanceThreshold) return false;
  return detectCycles(state) >= 1;
}

/**
 * @feature F-012 —— 共振演出：世界以 0.35 倍速推进，持续 0.6 秒；环上炮体齐射清场。
 * @param {object} state
 * @returns {boolean} 是否触发
 */
export function triggerResonance(state) {
  if (state.combat.subPhase === 'resonance') return false;
  if (state.combat.resonanceCooldown > 0) return false;
  if (state.enemies.length === 0) return false; // 没有敌人可清，这轮共振不成立
  if (!checkResonance(state)) return false;
  state.combat.subPhase = 'resonance';
  state.combat.resonanceTimer = RESONANCE_DURATION;
  state.combat.timeScale = RESONANCE_TIME_SCALE;
  state.stats.resonanceCount += 1;
  fireResonanceVolley(state);
  emit(state, 'resonance', { cycles: detectCycles(state) });
  return true;
}

/** 环上炮体齐射：射程放大一倍，伤害拉高。 */
function fireResonanceVolley(state) {
  const range = state.stats.turretRange * RESONANCE_RANGE_MULT;
  for (const voxel of state.voxels.values()) {
    if (voxel.type !== 'turret') continue;
    if (!state.energy.connected.has(cellIndex(voxel.x, voxel.y))) continue;
    const target = nearestEnemy(state, voxel.x, voxel.y, range);
    if (!target) continue;
    target.hp -= RESONANCE_CLEAR_DAMAGE + TURRET_DAMAGE;
    state.stats.shotsFired += 1;
    if (target.hp <= 0) killEnemy(state, target);
  }
}

/* ── F-013 敌人寻路 ─────────────────────────────────── */

/**
 * @feature F-013 —— 敌人寻路：BFS 最短路径，绕开玩家结构与矿脉，终点是晶核格。
 *
 * @param {object} state
 * @param {{x: number, y: number}} from
 * @returns {Array<{x: number, y: number}>|null} 路径点（含终点），无路可走时返回 null
 */
export function computeEnemyPath(state, from) {
  const start = cellIndex(from.x, from.y);
  const goal = cellIndex(CORE_X, CORE_Y);
  const prev = new Map();
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur === goal) break;
    const cx = cur % GRID_W;
    const cy = Math.floor(cur / GRID_W);
    for (const d of DIRECTIONS) {
      const nx = cx + d.dx;
      const ny = cy + d.dy;
      if (!inBounds(nx, ny)) continue;
      const key = cellIndex(nx, ny);
      if (seen.has(key)) continue;
      if (key !== goal && isPlayerStructure(state, nx, ny)) continue;
      const vid = state.grid.cells[key];
      if (key !== goal && vid !== 0) continue; // 矿脉也是障碍
      seen.add(key);
      prev.set(key, cur);
      queue.push(key);
    }
  }
  if (!seen.has(goal)) return null;
  const path = [];
  let cur = goal;
  while (cur !== start) {
    path.push({ x: cur % GRID_W, y: Math.floor(cur / GRID_W) });
    const p = prev.get(cur);
    if (p === undefined) return null;
    cur = p;
  }
  path.reverse();
  return path;
}

/** 找最近的敌人（曼哈顿距离）。 */
function nearestEnemy(state, x, y, range) {
  let best = null;
  let bestDist = Infinity;
  for (const enemy of state.enemies) {
    const d = Math.abs(enemy.x - x) + Math.abs(enemy.y - y);
    if (d > range) continue;
    if (d < bestDist) {
      bestDist = d;
      best = enemy;
    }
  }
  return best;
}

/* ── F-014 开火 ─────────────────────────────────────── */

/**
 * @feature F-014 —— 塔体自动开火：射程内、供弹充足（= 有电）时自动射击。
 *
 * @param {object} state
 * @param {number} dt
 * @returns {number} 本次开火次数
 */
export function updateTowers(state, dt) {
  let shots = 0;
  // 每次开火记一条「从哪格打到哪格」：表现层拿它画光束。
  // 这里只**记录已经发生的事**，不新增任何判定。
  const hits = [];
  const range = state.stats.turretRange;
  for (const voxel of state.voxels.values()) {
    if (voxel.type !== 'turret') continue;
    if (voxel.cooldown > 0) {
      voxel.cooldown = Math.max(0, voxel.cooldown - dt);
    }
    if (!state.energy.connected.has(cellIndex(voxel.x, voxel.y))) continue; // 断电的塔不开火
    if (voxel.cooldown > 0) continue;
    const target = nearestEnemy(state, voxel.x, voxel.y, range);
    if (!target) continue;
    target.hp -= TURRET_DAMAGE;
    voxel.cooldown = TURRET_COOLDOWN;
    state.stats.shotsFired += 1;
    shots += 1;
    hits.push({ from: { x: voxel.x, y: voxel.y }, to: { x: target.x, y: target.y } });
    if (target.hp <= 0) killEnemy(state, target);
  }
  if (shots > 0) emit(state, 'towerShot', { shots, hits });
  return shots;
}

/**
 * @feature F-014 —— 手动点射：消耗蓄能，对指定格子的敌人造成伤害。
 * @param {object} state
 * @param {number} x
 * @param {number} y
 * @returns {boolean} 是否开火
 */
export function fireAt(state, x, y) {
  if (state.combat.cooldown.fire > 0) return false;
  if (state.core.ammo < FIRE_COST) return false;
  const enemy = state.enemies.find((e) => e.x === x && e.y === y);
  if (!enemy) return false;
  state.core.ammo -= FIRE_COST;
  state.combat.cooldown.fire = FIRE_COOLDOWN;
  enemy.hp -= FIRE_DAMAGE;
  state.stats.shotsFired += 1;
  if (enemy.hp <= 0) killEnemy(state, target0(enemy));
  emit(state, 'fire', { x, y });
  return true;
}

/** 取敌人自身（保持 fireAt 的语义清晰）。 */
function target0(enemy) {
  return enemy;
}

/* ── F-019 敌人碎裂转化 ─────────────────────────────── */

/**
 * @feature F-019 —— 敌人碎裂转化：敌人死亡后碎裂成小体素，转为资源。
 * 碎裂产出：点射蓄能 +1、生长能量 +1（受预算上限约束）。
 *
 * @param {object} state
 * @param {object} enemy
 */
export function killEnemy(state, enemy) {
  const idx = state.enemies.indexOf(enemy);
  if (idx === -1) return;
  state.enemies.splice(idx, 1);
  const type = ENEMY_TYPES[enemy.type];
  const fragments = type ? type.fragments : 1;
  state.stats.kills += 1;
  state.stats.fragments += fragments;
  state.energy.recovered += fragments;
  state.core.ammo = Math.min(state.core.ammo + fragments, AMMO_MAX);
  state.core.energy = Math.min(state.core.energy + fragments, state.energy.budget);
  emit(state, 'kill', { enemyType: enemy.type, x: enemy.x, y: enemy.y });
}

/** 点射蓄能上限。 */
export const AMMO_MAX = 12;

/* ── F-015 晶核受伤 ─────────────────────────────────── */

/**
 * @feature F-015 —— 晶核受伤与判定：HP 归零即失败。
 * @param {object} state
 * @param {number} amount
 * @returns {boolean} 是否因此判负
 */
export function damageCore(state, amount) {
  state.core.hp -= amount;
  emit(state, 'coreHit', { amount, hp: Math.max(0, state.core.hp) });
  if (state.core.hp <= 0) {
    state.core.hp = 0;
    state.combat.phase = 'defeat';
    state.combat.subPhase = 'normal';
    state.score = 0; // 挂机也要零分：分数只在过关时结算
    emit(state, 'defeat', {});
    return true;
  }
  return false;
}

/* ── F-016 波次推进 ─────────────────────────────────── */

/** 按波次表生成本波的出场队列。 */
function buildWaveQueue(state, waveIndex) {
  const wave = WAVE_TABLE[waveIndex];
  const queue = [];
  let seq = 0;
  for (const spawn of wave.spawns) {
    for (let i = 0; i < spawn.count; i += 1) {
      queue.push({ type: spawn.type, at: spawn.at, seq });
      seq += 1;
    }
  }
  queue.sort((a, b) => (a.at === b.at ? a.seq - b.seq : a.at - b.at));
  return queue;
}

/** 敌人生成点：state.entrance 描述的那条边（默认左边缘、晶核行附近）。 */
function spawnPoint(state, seq) {
  const { x, y: baseY, spread } = state.entrance;
  const span = spread * 2 + 1;
  const offset = (seq % span) - spread;
  for (let k = 0; k < span; k += 1) {
    const y = baseY + offset + k;
    if (!inBounds(x, y)) continue;
    if (isCoreCell(x, y)) continue;
    if (state.grid.cells[cellIndex(x, y)] !== 0) continue;
    return { x, y };
  }
  return { x, y: baseY };
}

/**
 * @feature F-016 —— 波次推进：共 5 波，波间 6 秒，波内按表生成敌人。
 * @param {object} state
 * @param {number} dt
 */
export function updateWaves(state, dt) {
  if (state.combat.phase !== 'combat') return;
  state.waves.waveTime += dt;
  while (state.waves.queue.length > 0 && state.waves.queue[0].at <= state.waves.waveTime) {
    const item = state.waves.queue.shift();
    const type = ENEMY_TYPES[item.type];
    const point = spawnPoint(state, item.seq);
    state.enemies.push({
      id: state.nextId,
      type: item.type,
      x: point.x,
      y: point.y,
      hp: type.hp,
      maxHp: type.hp,
      speed: type.speed,
      damage: type.damage,
      path: null,
      repathTimer: 0,
      atkTimer: 0,
      travel: 0,
    });
    state.nextId += 1;
    state.waves.spawned += 1;
    emit(state, 'spawn', { enemyType: item.type, x: point.x, y: point.y });
  }
}

/** 本波是否打完（队列空且场上无敌人）。 */
function waveCleared(state) {
  return state.waves.queue.length === 0 && state.enemies.length === 0;
}

/* ── F-017 / F-018 / F-020 升级 ─────────────────────── */

/**
 * @feature F-017 —— 三选一升级：给出 3 个互不相同的升级选项。
 * @param {object} state
 * @returns {string[]} 三个升级 id
 */
export function rollUpgrades(state) {
  const pool = UPGRADE_IDS.filter((id) => id !== 'coreLevel' || state.core.level < CORE_LEVEL_MAX);
  const picked = [];
  // 第一张固定是「共振门槛」—— 卡面顺序恒定，玩家能形成肌肉记忆；
  // 代价是「永远选第一张」的挂机路线会一直挑中一个没有成环就用不上的选项。
  picked.push('resonanceThreshold');
  let guard = 0;
  while (picked.length < 3 && pool.length > picked.length && guard < 64) {
    guard += 1;
    const index = Math.floor(nextRandom(state.rng) * pool.length);
    const id = pool[index];
    if (!picked.includes(id)) picked.push(id);
  }
  while (picked.length < 3) {
    const id = UPGRADE_IDS[picked.length];
    if (!picked.includes(id)) picked.push(id);
  }
  state.upgrades.offered = picked;
  return picked;
}

/**
 * @feature F-018 —— 升级生效 + F-020 晶核等级上限。
 *
 * 规则：晶核等级封顶 CORE_LEVEL_MAX；到顶后再选也不再变化。
 *
 * @param {object} state
 * @param {string} id
 * @returns {boolean} 是否生效
 */
export function applyUpgrade(state, id) {
  const def = UPGRADE_DEFS[id];
  if (!def) return false;
  let applied = false;
  if (def.effect === 'level') {
    if (state.core.level < CORE_LEVEL_MAX) {
      state.core.level += 1;
      state.energy.budget = energyBudget(state);
      state.core.energy = Math.min(state.core.energy, state.energy.budget);
      applied = true;
    }
  } else if (def.effect === 'threshold') {
    state.stats.resonanceThreshold = Math.max(4, state.stats.resonanceThreshold + def.amount);
    applied = true;
  } else if (def.effect === 'branchHp') {
    state.stats.branchHp += def.amount;
    for (const branch of state.branches) branch.hp = state.stats.branchHp;
    applied = true;
  } else if (def.effect === 'range') {
    state.stats.turretRange += def.amount;
    applied = true;
  } else if (def.effect === 'growthSpeed') {
    state.stats.growthSpeed += def.amount;
    applied = true;
  }
  if (applied) {
    state.upgrades.taken.push(id);
    emit(state, 'upgrade', { id });
    if (state.combat.phase === 'wave-clear') {
      state.combat.phase = 'wave-intro';
      state.combat.phaseTimer = WAVE_BREAK;
    }
  }
  return applied;
}

/* ── F-021 画质分级 ─────────────────────────────────── */

/**
 * @feature F-021 —— 画质分级：三档画质影响 bloom 与粒子数。
 * @param {object} state
 * @param {'high'|'mid'|'low'} level
 * @returns {object} 该档的预设
 */
export function applyQuality(state, level) {
  if (!QUALITY_PRESETS[level]) return QUALITY_PRESETS[state.settings.quality];
  state.settings.quality = level;
  return QUALITY_PRESETS[level];
}

/** 取当前画质预设。 */
export function qualityPreset(state) {
  return QUALITY_PRESETS[state.settings.quality] || QUALITY_PRESETS.high;
}

/* ── F-022 存档读写 ─────────────────────────────────── */

/**
 * @feature F-022 —— 存档：把战前构筑状态序列化成一段文本。
 * @param {object} state
 * @returns {string}
 */
export function serializeState(state) {
  const payload = {
    version: SAVE_VERSION,
    seed: state.seed,
    time: state.time,
    nextId: state.nextId,
    cells: Array.from(state.grid.cells),
    seeds: state.seeds.map((s) => ({ ...s })),
    branches: state.branches.map((b) => ({ ...b, from: { ...b.from }, to: { ...b.to } })),
    voxels: [...state.voxels.values()]
      .filter((v) => v.type !== 'vein')
      .map((v) => ({ id: v.id, type: v.type, x: v.x, y: v.y, branchId: v.branchId })),
    core: { ...state.core },
    energy: {
      budget: state.energy.budget,
      spent: state.energy.spent,
      recovered: state.energy.recovered,
      bound: state.energy.bound,
    },
    waves: { index: state.waves.index, spawned: state.waves.spawned, total: state.waves.total },
    enemies: state.enemies.map((e) => ({ ...e })),
    combat: {
      phase: state.combat.phase,
      subPhase: state.combat.subPhase,
      tick: state.combat.tick,
      cooldown: { ...state.combat.cooldown },
      growthTimer: state.combat.growthTimer,
    },
    stats: { ...state.stats },
    upgrades: { offered: [...state.upgrades.offered], taken: [...state.upgrades.taken] },
    settings: { ...state.settings },
    score: state.score,
    rng: { state: state.rng.state },
  };
  return JSON.stringify(payload);
}

/**
 * @feature F-022 —— 读档：版本不兼容直接报错，不静默回退到空存档。
 * @param {string} text
 * @returns {{ok: boolean, state?: object, error?: string}}
 */
export function deserializeState(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, error: 'E_PARSE' };
  }
  if (!payload || payload.version !== SAVE_VERSION) {
    return { ok: false, error: 'E_VERSION' };
  }
  const state = createGame({ seed: payload.seed });
  state.time = payload.time;
  state.nextId = payload.nextId;
  state.grid.cells.set(payload.cells);
  state.seeds = payload.seeds;
  state.branches = payload.branches;
  state.core = { ...state.core, ...payload.core };
  state.energy = { ...state.energy, ...payload.energy };
  state.energy.connected = new Set();
  state.waves = { ...state.waves, ...payload.waves };
  state.enemies = payload.enemies;
  state.combat = { ...state.combat, ...payload.combat };
  state.combat.cooldown = { ...payload.combat.cooldown };
  state.stats = { ...state.stats, ...payload.stats };
  state.upgrades = { offered: [...payload.upgrades.offered], taken: [...payload.upgrades.taken] };
  state.settings = { ...state.settings, ...payload.settings };
  state.score = payload.score;
  state.rng = { state: payload.rng.state };
  // 重建玩家体素（矿脉由种子重建，不入存档）
  for (const voxel of payload.voxels) {
    const key = cellIndex(voxel.x, voxel.y);
    state.voxels.set(key, { ...voxel, cooldown: 0 });
    state.grid.cells[key] = voxel.id;
  }
  state.energy.bound = countBoundVoxels(state);
  return { ok: true, state };
}

/* ── F-024 结算面板 ─────────────────────────────────── */

/**
 * @feature F-024 —— 结算面板数据：存活波数、最高共振环数、总击杀。
 * @param {object} state
 * @returns {{wavesSurvived: number, maxCycles: number, kills: number, score: number}}
 */
export function buildSummary(state) {
  return {
    wavesSurvived: state.waves.index,
    maxCycles: state.stats.maxCycles,
    kills: state.stats.kills,
    score: state.score,
  };
}

/* ── 敌人推进 ───────────────────────────────────────── */

/** 敌人推进：重新寻路、移动、攻击挡路结构与晶核。 */
function updateEnemies(state, dt) {
  for (const enemy of state.enemies) {
    enemy.repathTimer -= dt;
    if (enemy.repathTimer <= 0 || !enemy.path) {
      enemy.repathTimer = REPATH_INTERVAL;
      enemy.path = computeEnemyPath(state, enemy);
    }
    const target = enemy.path && enemy.path.length > 0 ? enemy.path[0] : null;
    if (target && !isPlayerStructure(state, target.x, target.y)) {
      // 按速度推进：speed 是「每秒几格」，走满一格才落脚
      enemy.travel = (enemy.travel || 0) + enemy.speed * dt;
      while (enemy.travel >= 1 && enemy.path.length > 0) {
        const next = enemy.path.shift();
        if (isPlayerStructure(state, next.x, next.y)) break; // 刚长出来的结构挡住了
        enemy.x = next.x;
        enemy.y = next.y;
        enemy.travel -= 1;
      }
    }
    // 贴着晶核 → 啃晶核（一次性的接触伤害）
    if (Math.abs(enemy.x - CORE_X) + Math.abs(enemy.y - CORE_Y) <= 1) {
      enemy.atkTimer -= dt;
      if (enemy.atkTimer <= 0) {
        enemy.atkTimer = ENEMY_ATTACK_INTERVAL;
        damageCore(state, enemy.damage);
        const idx = state.enemies.indexOf(enemy);
        if (idx !== -1) state.enemies.splice(idx, 1);
      }
      continue;
    }
    // 被结构挡住 → 啃结构
    if (target && isPlayerStructure(state, target.x, target.y)) {
      enemy.atkTimer -= dt;
      if (enemy.atkTimer <= 0) {
        enemy.atkTimer = ENEMY_ATTACK_INTERVAL;
        damageStructure(state, target.x, target.y, enemy.damage);
      }
    }
  }
}

/** 结构受击：扣枝干耐久，耐久见底就断开这一段。 */
function damageStructure(state, x, y, amount) {
  const key = cellIndex(x, y);
  const voxel = state.voxels.get(key);
  if (!voxel || voxel.branchId === null) return;
  const branch = state.branches.find((b) => b.id === voxel.branchId);
  if (!branch) return;
  branch.hp -= amount;
  if (branch.hp <= 0) {
    pruneBranch(state, branch.id);
    state.energy.bound = countBoundVoxels(state);
  }
}

/* ── 固定步长推进 ───────────────────────────────────── */

/**
 * 推进一帧。定步长由调用方保证（表现层按固定步长喂）。
 * @param {object} state
 * @param {number} dt 秒
 * @returns {object} state
 */
export function advance(state, dt) {
  if (state.combat.phase === 'victory' || state.combat.phase === 'defeat') return state;
  let worldDt = dt;
  if (state.combat.subPhase === 'resonance') {
    state.combat.resonanceTimer -= dt;
    worldDt = dt * RESONANCE_TIME_SCALE;
    // 剩余时间不足一步就收尾：计时器归零，不留浮点残渣
    if (state.combat.resonanceTimer <= dt) {
      state.combat.resonanceTimer = 0;
      state.combat.subPhase = 'normal';
      state.combat.timeScale = 1;
      state.combat.resonanceCooldown = RESONANCE_COOLDOWN;
      emit(state, 'resonanceEnd', {});
    }
  } else if (state.combat.resonanceCooldown > 0) {
    state.combat.resonanceCooldown = Math.max(0, state.combat.resonanceCooldown - dt);
  }
  state.time += dt;
  state.combat.tick += 1;

  if (state.combat.cooldown.rotate > 0) {
    state.combat.cooldown.rotate = Math.max(0, state.combat.cooldown.rotate - dt);
  }
  if (state.combat.cooldown.fire > 0) {
    state.combat.cooldown.fire = Math.max(0, state.combat.cooldown.fire - dt);
  }

  // 阶段机
  if (state.combat.phase === 'wave-intro') {
    state.combat.phaseTimer -= worldDt;
    if (state.combat.phaseTimer <= 0) {
      state.combat.phase = 'combat';
      state.combat.subPhase = 'normal';
      state.waves.queue = buildWaveQueue(state, state.waves.index);
      state.waves.waveTime = 0;
      emit(state, 'waveStart', { index: state.waves.index });
    }
  } else if (state.combat.phase === 'combat') {
    updateWaves(state, worldDt);
    updateEnemies(state, worldDt);
    updateTowers(state, worldDt);
    if (waveCleared(state)) {
      // 晶核被摧毁的同帧即使波次清空，也算失败 —— 判负优先于判胜
      if (state.combat.phase === 'defeat') return state;
      state.waves.index += 1;
      state.core.energy = Math.min(state.energy.budget, state.core.energy + 2); // 波间补给
      if (state.waves.index >= WAVE_COUNT) {
        state.combat.phase = 'victory';
        state.score = computeScore(state);
        emit(state, 'victory', {});
      } else {
        state.combat.phase = 'wave-clear';
        state.combat.phaseTimer = 0;
        rollUpgrades(state);
        emit(state, 'waveClear', { index: state.waves.index });
      }
    }
  }

  // 生长窗口
  state.combat.growthTimer += worldDt;
  let rounds = 0;
  while (state.combat.growthTimer >= GROWTH_INTERVAL && rounds < 8) {
    state.combat.growthTimer -= GROWTH_INTERVAL;
    stepGrowth(state);
    rounds += 1;
  }
  if (rounds > 0 && state.combat.subPhase === 'normal') state.combat.subPhase = 'growing';

  // 共振判定（同一时刻只触发一次）
  if (state.combat.phase === 'combat' && state.combat.subPhase !== 'resonance') {
    const cycles = detectCycles(state);
    if (cycles > state.stats.maxCycles) state.stats.maxCycles = cycles;
    if (checkResonance(state)) triggerResonance(state);
  }
  return state;
}

/** 过关结算分。 */
function computeScore(state) {
  return state.stats.kills * 10 + state.waves.index * 100 + state.stats.resonanceCount * 50;
}

/**
 * 开战：进入第一波。
 * @param {object} state
 */
export function startBattle(state) {
  if (state.combat.phase !== 'briefing') return false;
  state.combat.phase = 'wave-intro';
  state.combat.phaseTimer = WAVE_INTRO;
  emit(state, 'battleStart', {});
  return true;
}

/**
 * 世界快照 —— 用来断言「两次生长之后世界没有变化」（生长幂等）。
 * 只收世界相关内容，不含计数器。
 * @param {object} state
 */
export function worldSnapshot(state) {
  return {
    cells: Array.from(state.grid.cells),
    voxels: [...state.voxels.values()]
      .map((v) => `${v.type}:${v.x},${v.y}`)
      .sort(),
    branches: state.branches.map(
      (b) => `${b.seedId}:${b.from.x},${b.from.y}>${b.to.x},${b.to.y}:${b.dir}:${b.chainLen}:${b.isTip ? 1 : 0}`,
    ),
    seeds: state.seeds.map((s) => `${s.x},${s.y}:${s.pref}:${s.dir}`),
    core: { ...state.core },
    energy: {
      budget: state.energy.budget,
      spent: state.energy.spent,
      recovered: state.energy.recovered,
      bound: state.energy.bound,
    },
  };
}
