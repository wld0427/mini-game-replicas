/**
 * 星辉堡垒 Starlight Bastion —— 渲染适配层
 *
 * **纯数据转换**：逻辑层状态 → 渲染数据（体素列表 / 敌人列表 / 晶核 / 预览…）。
 *
 * 这一层刻意**不 import three.js**：
 *   ① 规则层与渲染层之间只隔一层纯数据，规则永远只有一份；
 *   ② 它能在 Node 里直接单测（不要浏览器、不需要 GPU）；
 *   ③ three.js 只出现在 assets/renderer.js 里 —— 表现层的边界不会外溢。
 *
 * 色板集中在这里（≤8 主色 + ≤2 强调色）。
 * docs/art-direction.md（阶段 4）会把同一套 hex 抄成美术方向书，两边以那份为准。
 */

/**
 * 受控色板（美术表现力基线 S1：≤8 主色 + ≤2 强调色）。
 *
 * 这是代码里**唯一**允许出现十六进制颜色的地方；`docs/art-direction.md` 抄的是同一套 hex，
 * 第 9 道闸门（scripts/art-review.mjs）按那份文档逐个核对。
 */
export const PALETTE = {
  ink: '#070b16',
  base1: '#101a30',
  base2: '#1b2b4d',
  base3: '#2d4a7c',
  vein: '#46506b',
  nebula: '#6b3fa0',
  starlight: '#dbe6ff',
  enemy: '#ff6b6b',
  crystal: '#7fe3ff',
  branch: '#ffd166',
};

/**
 * 体素类型 → 颜色。
 *
 * 生长核与枝干共用枝干金：它们本来就是同一株「星辉」，靠高度（0.95 / 0.55）
 * 与自发光强度（0.22 / 0.08）区分，而不是靠色相。
 */
export const VOXEL_COLORS = {
  nucleus: PALETTE.branch,
  branch: PALETTE.branch,
  turret: PALETTE.crystal,
  turretDark: PALETTE.base2,
  vein: PALETTE.vein,
  debris: PALETTE.base3,
};

/**
 * 敌人类型 → 颜色（三类共用敌色）。
 *
 * 色板只有 10 个颜色，三类敌人不可能各占一个色相。区分改由**形状语言**承担
 * （见 ENEMY_VISUALS）：方块 / 尖刺 / 厚板，一眼能分出「快、慢、硬」。
 */
export const ENEMY_COLORS = {
  drifter: PALETTE.enemy,
  wisp: PALETTE.enemy,
  brute: PALETTE.enemy,
};

/**
 * 敌人类型 → 纯视觉参数（形状 / 尺寸 / 自发光）。
 *
 * 与 voxelHeight 同性质：只回答「画成什么样」，不参与任何判定。
 */
export const ENEMY_VISUALS = {
  drifter: { shape: 'box', size: 0.62, tall: 0.62, emissive: 0.22 },
  wisp: { shape: 'spike', size: 0.5, tall: 1.25, emissive: 0.95 },
  brute: { shape: 'slab', size: 0.94, tall: 0.46, emissive: 0.04 },
};

/** 场景底色（星云背景的基色）。 */
export const SCENE_COLORS = {
  base: PALETTE.ink,
  nebula: PALETTE.nebula,
  ground: PALETTE.base1,
  crystal: PALETTE.crystal,
  accent: PALETTE.branch,
  starlight: PALETTE.starlight,
};

/** 网格尺寸（与逻辑层一致）。 */
export const GRID_SIZE = 32;

/** 一个格子在世界坐标里的边长。 */
export const CELL_SIZE = 1;

/**
 * 体素在世界坐标里的中心点（网格中心对齐原点）。
 * @param {number} x
 * @param {number} y
 * @returns {{x: number, y: number, z: number}}
 */
export function cellToWorld(x, y) {
  // 让晶核所在格（16,16）正好落在世界原点上：偏移多算半格
  const offset = (GRID_SIZE * CELL_SIZE) / 2 + CELL_SIZE / 2;
  return {
    x: x * CELL_SIZE - offset + CELL_SIZE / 2,
    y: y * CELL_SIZE - offset + CELL_SIZE / 2,
    z: 0,
  };
}

/**
 * 各类型体素的高度（纯视觉，不参与任何判定）。
 * @param {string} type
 * @returns {number}
 */
export function voxelHeight(type) {
  if (type === 'turret') return 1.15;
  if (type === 'nucleus') return 0.95;
  if (type === 'branch') return 0.55;
  if (type === 'vein') return 0.7;
  return 0.35;
}

/**
 * 逻辑层状态 → 渲染数据。
 *
 * @param {object} state 逻辑层状态（src/logic.js 的 state）
 * @param {{preview?: Array<{x: number, y: number}>, cycles?: number}} [options]
 *   preview —— 布防阶段的生长预览格（由调用方用 previewGrowth 算好传进来，
 *   适配层不自己去问逻辑层，也不往逻辑状态里写东西）
 *   cycles —— 当前环数（由调用方用 detectCycles 算好传进来，同上）
 * @returns {{
 *   voxels: Array<object>, enemies: Array<object>, core: object,
 *   preview: Array<object>, resonance: object, grid: object, stats: object
 * }}
 */
export function buildRenderData(state, options = {}) {
  const voxels = [];
  for (const voxel of state.voxels.values()) {
    const powered = state.energy.connected.has(voxel.y * GRID_SIZE + voxel.x);
    // 断电的炮体单列一种类型：渲染层按类型分网格，它需要不同的颜色
    const type = voxel.type === 'turret' && !powered ? 'turretDark' : voxel.type;
    voxels.push({
      id: voxel.id,
      type,
      x: voxel.x,
      y: voxel.y,
      color: VOXEL_COLORS[type] || VOXEL_COLORS.branch,
      height: voxelHeight(voxel.type),
      powered,
    });
  }
  // 绘制顺序：先地面级的（vein/debris/branch），再炮体与晶核，最后晶核压轴
  voxels.sort((a, b) => a.height - b.height);

  const enemies = state.enemies.map((enemy) => ({
    id: enemy.id,
    type: enemy.type,
    x: enemy.x,
    y: enemy.y,
    color: ENEMY_COLORS[enemy.type] || ENEMY_COLORS.drifter,
    hp: enemy.hp,
    maxHp: enemy.maxHp,
  }));

  const core = {
    x: state.core.x,
    y: state.core.y,
    hp: state.core.hp,
    maxHp: state.core.maxHp,
    level: state.core.level,
    energy: state.core.energy,
    ammo: state.core.ammo,
  };

  const preview = state.combat.phase === 'briefing'
    ? (options.preview || [])
    : [];

  /**
   * @feature F-030 —— 规则指向物上屏：把「向高台 / 向敌 / 点枝干末端」指向的东西
   * 交给渲染层。这里只做转换与归一化，不做任何判定。
   */
  // 地形高度（0..1）。逻辑层早就算好了起伏（buildTerrain），但渲染层从来没读过它 ——
  // 于是「向高台」这条偏好指向的东西在画面上根本不存在，玩家无从预测生长方向。
  // 这里只做归一化，不做任何判定。
  const terrain = Array.from(state.elevation, (v) => Math.max(0, Math.min(1, v / 100)));

  // 敌人入口：与逻辑层 spawnPoint 读的是同一个字段（单一真相）。
  const entrance = { x: state.entrance.x, y: state.entrance.y, spread: state.entrance.spread };

  // 可点击的枝干末端：玩法说明叫玩家「点枝干末端」，末端就必须看得见。
  const tips = state.branches
    .filter((branch) => branch.isTip)
    .map((branch) => ({ x: branch.to.x, y: branch.to.y, dir: branch.dir }));

  return {
    grid: { w: GRID_SIZE, h: GRID_SIZE, cell: CELL_SIZE },
    voxels,
    enemies,
    core,
    preview,
    terrain,
    entrance,
    tips,
    resonance: {
      active: state.combat.subPhase === 'resonance',
      timer: state.combat.resonanceTimer,
      // 共振进度：玩家必须看得见自己离共振还差多少（门槛按体素数算）。
      bound: state.energy.bound,
      threshold: state.stats.resonanceThreshold,
      cycles: Number.isFinite(options.cycles) ? options.cycles : state.stats.maxCycles,
    },
    stats: {
      wave: state.waves.index,
      cycles: state.stats.maxCycles,
      kills: state.stats.kills,
      phase: state.combat.phase,
    },
  };
}

/**
 * 可见体素集合（渲染实例真正画出来的那批）的稳定指纹。
 *
 * 后端对照测试用它比对「WebGPU 后端」与「WebGL2 后端」画出来的是不是同一批体素 ——
 * 这条比「两边的像素长得像」更硬：像素会受光照与后期影响，集合不会。
 *
 * @param {object} data buildRenderData 的结果
 * @returns {string} 形如 "type@x,y;type@x,y" 的有序字符串
 */
export function visibleVoxelFingerprint(data) {
  return data.voxels
    .map((voxel) => `${voxel.type}@${voxel.x},${voxel.y}`)
    .sort()
    .join(';');
}
