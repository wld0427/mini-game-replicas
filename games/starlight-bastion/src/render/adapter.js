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

/** 体素类型 → 颜色（十六进制字符串）。 */
export const VOXEL_COLORS = {
  nucleus: '#ffd166',
  branch: '#e8a33d',
  turret: '#7fe3ff',
  turretDark: '#2b4a63',
  vein: '#46506b',
  debris: '#39415c',
};

/** 敌人类型 → 颜色。 */
export const ENEMY_COLORS = {
  drifter: '#ff6b6b',
  wisp: '#ffb36b',
  brute: '#c46bff',
};

/** 场景底色（星云背景的基色）。 */
export const SCENE_COLORS = {
  base: '#070b16',
  nebula: '#6b3fa0',
  ground: '#101a30',
  crystal: '#7fe3ff',
  accent: '#ffd166',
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
 * @returns {{
 *   voxels: Array<object>, enemies: Array<object>, core: object,
 *   preview: Array<object>, resonance: object, grid: object, stats: object
 * }}
 */
export function buildRenderData(state) {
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
    ? state.previewCells || []
    : [];

  return {
    grid: { w: GRID_SIZE, h: GRID_SIZE, cell: CELL_SIZE },
    voxels,
    enemies,
    core,
    preview,
    resonance: {
      active: state.combat.subPhase === 'resonance',
      timer: state.combat.resonanceTimer,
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
