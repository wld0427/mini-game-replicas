/**
 * 星辉堡垒 Starlight Bastion — 逻辑层常量表
 *
 * 这个文件只放**纯数值与纯数据**：网格尺寸、能量额度、冷却时长、波次表、
 * 敌人参数、升级池、画质预设。
 *
 * 为什么要单独拆一份：
 *   ① 平衡数值是**会被反复调**的东西，混在逻辑代码里改一次要翻半个文件；
 *   ② 表现层（GPU/Canvas）也要读同一份数值（网格尺寸、射程、波次），
 *      放一份就够，两边不会打架；
 *   ③ 这里不许出现任何**规则判断** —— 判断留在 src/logic.js，
 *      常量表只回答「是多少」，不回答「该怎么办」。
 *
 * 铁律：本文件（以及整个逻辑层）不得触碰任何浏览器全局对象，
 *      随机一律走固定种子 PRNG，不允许出现时间相关的隐式来源。
 */

/* ── 网格与核心 ─────────────────────────────────────── */

/** 网格宽（格）。 */
export const GRID_W = 32;
/** 网格高（格）。 */
export const GRID_H = 32;
/** 晶核所在格 x。 */
export const CORE_X = 16;
/** 晶核所在格 y。 */
export const CORE_Y = 16;
/** 晶核最大耐久。 */
export const CORE_MAX_HP = 44;

/* ── 生长与能量 ─────────────────────────────────────── */

/** 每级晶核的能量额度：每轮最多长出 level × 4 个体素。 */
export const ENERGY_PER_LEVEL = 4;
/** 晶核等级上限（超过就不再涨）。 */
export const CORE_LEVEL_MAX = 6;
/** 生长轮间隔（秒）。 */
export const GROWTH_INTERVAL = 0.4;
/** 生长轮内单个枝干一次延伸的格数。 */
export const GROWTH_STEP = 2;
/** 修剪枝干时能回收的能量比例（0~1）。 */
export const PRUNE_REFUND_RATE = 0.5;

/* ── 炮体 ───────────────────────────────────────────── */

/** 每隔几格长出一个炮体。 */
export const TURRET_EVERY = 2;
/** 炮体基础射程（格）。 */
export const TURRET_RANGE = 5;
/** 炮体单发伤害。 */
export const TURRET_DAMAGE = 3;
/** 炮体射击间隔（秒）。 */
export const TURRET_COOLDOWN = 0.5;
/** 枝干硬度（受击耐久）：游走体 6 点伤害 / 秒，啃穿一格要 4 秒。 */
export const BRANCH_HP = 24;

/* ── 玩家操作 ───────────────────────────────────────── */

/** 转向冷却（秒）。 */
export const ROTATE_COOLDOWN = 0.35;
/** 转向缓入时长（毫秒）—— 表现层用它做拉伸动画。 */
export const ROTATE_EASE_MS = 180;
/** 手动点射间隔（秒）。 */
export const FIRE_COOLDOWN = 0.2;
/** 手动点射消耗的能量。 */
export const FIRE_COST = 1;
/** 手动点射伤害。 */
export const FIRE_DAMAGE = 5;

/* ── 共振 ───────────────────────────────────────────── */

/** 共振演出时长（秒，真实时间）。 */
export const RESONANCE_DURATION = 0.6;
/** 共振期间世界推进的时间倍率。 */
export const RESONANCE_TIME_SCALE = 0.35;
/** 共振的能量门槛（体素数）：总能量 ≥ 门槛且环数 ≥ 1 才共振。 */
export const RESONANCE_THRESHOLD = 10;
/** 共振时环上炮体齐射的额外伤害。 */
export const RESONANCE_CLEAR_DAMAGE = 30;
/** 共振时齐射的射程倍率。 */
export const RESONANCE_RANGE_MULT = 2;
/** 两次共振之间的冷却（秒）—— 共振不是连点，不能一直放。 */
export const RESONANCE_COOLDOWN = 3;

/* ── 波次 ───────────────────────────────────────────── */

/** 总波次。 */
export const WAVE_COUNT = 5;
/** 波间休整（秒）。 */
export const WAVE_BREAK = 6;
/** 波次提示（秒）。 */
export const WAVE_INTRO = 1.2;
/** 敌人重新寻路间隔（秒）。 */
export const REPATH_INTERVAL = 0.25;
/** 敌人攻击间隔（秒）。 */
export const ENEMY_ATTACK_INTERVAL = 1;

/** 敌人种类参数。 */
export const ENEMY_TYPES = {
  drifter: { hp: 16, speed: 1.8, damage: 8, fragments: 1 },
  wisp: { hp: 10, speed: 2.6, damage: 5, fragments: 1 },
  brute: { hp: 48, speed: 1.1, damage: 14, fragments: 2 },
};

/**
 * 波次表 —— 第 5 波的敌人总数必须与 F-016 的验收一致。
 * 每项 { type, count, at }：at 是本波内的出场时刻（秒，相对本波开始）。
 */
export const WAVE_TABLE = [
  { spawns: [{ type: 'drifter', count: 3, at: 0 }] },
  {
    spawns: [
      { type: 'drifter', count: 3, at: 0 },
      { type: 'wisp', count: 1, at: 4 },
    ],
  },
  {
    spawns: [
      { type: 'drifter', count: 3, at: 0 },
      { type: 'wisp', count: 2, at: 5 },
    ],
  },
  {
    spawns: [
      { type: 'drifter', count: 4, at: 0 },
      { type: 'wisp', count: 2, at: 6 },
      { type: 'brute', count: 1, at: 9 },
    ],
  },
  {
    spawns: [
      { type: 'drifter', count: 5, at: 0 },
      { type: 'wisp', count: 3, at: 7 },
      { type: 'brute', count: 1, at: 11 },
    ],
  },
];

/** 全局敌人总数（与波次表一致，供校验用）。 */
export const TOTAL_ENEMIES = WAVE_TABLE.reduce(
  (sum, wave) => sum + wave.spawns.reduce((s, sp) => s + sp.count, 0),
  0,
);

/* ── 升级池 ─────────────────────────────────────────── */

/**
 * 升级 id 列表 —— 顺序即**默认选项顺序**。
 * 挂机路线总是取第一个（共振门槛），而共振门槛在没有成环时毫无用处，
 * 这正是「挂机必败」在数值上的落点。
 */
export const UPGRADE_IDS = [
  'resonanceThreshold',
  'energyBudget',
  'coreLevel',
  'branchHardness',
  'range',
  'growthSpeed',
];

/** 升级定义。 */
export const UPGRADE_DEFS = {
  resonanceThreshold: { label: '共振门槛', effect: 'threshold', amount: -2 },
  energyBudget: { label: '能量预算', effect: 'level', amount: 1 },
  coreLevel: { label: '晶核等级', effect: 'level', amount: 1 },
  branchHardness: { label: '枝干硬度', effect: 'branchHp', amount: 6 },
  range: { label: '射程', effect: 'range', amount: 1 },
  growthSpeed: { label: '生长速度', effect: 'growthSpeed', amount: 0.05 },
};

/* ── 画质 ───────────────────────────────────────────── */

/** 三档画质预设。 */
export const QUALITY_PRESETS = {
  high: { bloom: true, particles: 120, starOctaves: 4, grain: true },
  mid: { bloom: true, particles: 70, starOctaves: 3, grain: true },
  low: { bloom: false, particles: 30, starOctaves: 2, grain: false },
};

/* ── 体素类型与方向 ─────────────────────────────────── */

/** 体素类型。 */
export const VOXEL_TYPES = {
  nucleus: { hp: 0 },
  branch: { hp: 0 },
  turret: { hp: 0 },
  vein: { hp: 0 },
};

/** 方向表：0 上、1 右、2 下、3 左。 */
export const DIRECTIONS = [
  { dx: 0, dy: -1 },
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
];

/** 生长偏好。 */
export const PREFERENCES = ['light', 'enemy', 'vein', 'high'];

/** 存档版本号 —— 不兼容时拒绝载入，不静默回退。 */
export const SAVE_VERSION = 1;

/** 模拟用的固定步长（秒）。 */
export const FIXED_STEP = 0.1;
