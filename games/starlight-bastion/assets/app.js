/**
 * 星辉堡垒 Starlight Bastion —— 表现层（装配与输入）
 *
 * 本文件只做三件事：**把逻辑状态交给渲染器**、**把玩家动作翻译成逻辑调用**、**刷新 HUD**。
 * 规则一条也不在这里 —— 所有判定都在 src/logic.js。
 * 真正的画面由 assets/renderer.js（three.js）负责。
 *
 * 铁律：不得在这里复刻任何规则（成环判定、共振门槛、伤害结算……），
 * 也不得把规则写进 shader —— 那会让 shader 成为规则的第二实现。
 */

import * as L from '../src/logic.js';
import { ROTATE_COOLDOWN, GRID_W, GRID_H } from '../src/logic/constants.js';
import { buildRenderData } from '../src/render/adapter.js';
import { createRenderer } from './renderer.js';
import { getStrings } from './i18n.js';
import { createAudio } from './audio.js';

/* ── DOM ────────────────────────────────────────────── */

const el = (id) => document.getElementById(id);

const dom = {
  field: el('field'),
  hint: el('hint'),
  toast: el('toast'),
  tip: el('tip'),
  objective: el('objective'),
  briefing: el('briefing'),
  briefingTitle: el('briefing-title'),
  briefingGoal: el('briefing-goal'),
  briefingStep1: el('briefing-step1'),
  briefingStep2: el('briefing-step2'),
  briefingStep3: el('briefing-step3'),
  briefingStep4: el('briefing-step4'),
  briefingTip: el('briefing-tip'),
  briefingStart: el('briefing-start'),
  muteBtn: el('mute-btn'),
  keys: el('keys'),
  paused: el('paused'),
  statWave: el('stat-wave'),
  statCore: el('stat-core'),
  statEnergy: el('stat-energy'),
  statAmmo: el('stat-ammo'),
  statCycles: el('stat-cycles'),
  statResonance: el('stat-resonance'),
  statKills: el('stat-kills'),
  prefs: el('prefs'),
  upgrades: el('upgrades'),
  upgradeBlock: el('upgrade-block'),
  startBtn: el('start-btn'),
  overlay: el('overlay'),
  overlayTitle: el('overlay-title'),
  overlayPhase: el('overlay-phase'),
  overlayRows: el('overlay-rows'),
  overlayAgain: el('overlay-again'),
};

/* ── 状态 ───────────────────────────────────────────── */

const STEP = 1 / 60;
let state = null;
let lang = 'zh';
let pref = 'light';
let acc = 0;
let last = 0;
let toastTimer = 0;
let view = null;
let frozen = false;
let rebuilding = false;
let focusCell = null;
let renderPaused = false;
/** 键盘光标（格坐标）。键盘与鼠标走同一条动作通道，不会行为分叉。 */
let cursor = { x: 15, y: 16 };
/** 玩家按 P 暂停：暂停时不推进逻辑层（时间控制属于表现层，不是规则）。 */
let paused = false;
/** 程序化音频：事件由逻辑层排队，这里只负责播放，不做任何判定。 */
const audio = createAudio({ seed: 20261203 });
/** 升级卡面的签名 —— 只在选项变了才重建 DOM（每帧重建会把点击吞掉）。 */
let upgradeSignature = '';

/**
 * 当前语言的文案表。
 * 刻意用 `s` 这个名字：scripts/static-sweep.mjs 的静态体检正是按 `s.键名`
 * 扫 app.js —— 换成别的名字，它就扫不到这些键，键缺失会一路漏到界面上。
 */
let s = getStrings('zh');

/* ── HUD ────────────────────────────────────────────── */

function updateHud() {
  if (!state) return;
  dom.statWave.textContent = state.waves.index + '/' + 5;
  dom.statCore.textContent = state.core.hp + '/' + state.core.maxHp;
  dom.statCore.className = state.core.hp <= state.core.maxHp * 0.3 ? 'warn' : '';
  dom.statEnergy.textContent = state.core.energy + '/' + state.energy.budget;
  dom.statAmmo.textContent = state.core.ammo;
  dom.statCycles.textContent = state.stats.maxCycles;
  dom.statCycles.className = state.stats.maxCycles > 0 ? 'good' : '';
  // 共振进度：门槛按体素数算，玩家必须看得见自己离共振还差多少。
  dom.statResonance.textContent = state.energy.bound + '/' + state.stats.resonanceThreshold;
  dom.statResonance.className = state.energy.bound >= state.stats.resonanceThreshold ? 'good' : '';
  dom.statKills.textContent = state.stats.kills;

  const phase = state.combat.phase;
  let hint;
  if (phase === 'briefing') hint = s.planting_hint;
  else if (phase === 'combat' || phase === 'wave-intro') hint = s.combat_hint;
  else if (phase === 'wave-clear') hint = s.upgrade_title;
  else hint = s.grow_hint;
  if (state.combat.subPhase === 'resonance') hint = s.phase_resonance;
  dom.hint.textContent = hint;

  dom.startBtn.hidden = phase !== 'briefing';
  // 开战守卫：没种核就开战 = 场上什么都没有，敌人直接走过来把晶核拆了，
  // 玩家连自己输在哪都不知道 —— 这是「没法玩」的头号原因。
  dom.startBtn.disabled = phase === 'briefing' && state.seeds.length === 0;
  updateObjective();
  renderUpgrades();
  renderOverlay();
}

/** 当前目标：玩家任何时候都该知道「现在要干什么」。 */
function updateObjective() {
  if (!state) return;
  const phase = state.combat.phase;
  if (phase === 'briefing') {
    dom.objective.textContent = state.seeds.length === 0
      ? s.objective_briefing
      : s.objective_briefing_ready.replace('{n}', String(state.seeds.length));
  } else if (phase === 'combat' || phase === 'wave-intro') {
    dom.objective.textContent = s.objective_combat
      .replace('{n}', String(state.waves.index + 1))
      .replace('{m}', String(state.enemies.length));
  } else if (phase === 'wave-clear') {
    dom.objective.textContent = s.objective_wave_clear;
  } else if (phase === 'victory') {
    dom.objective.textContent = s.objective_victory;
  } else {
    dom.objective.textContent = s.objective_defeat;
  }
}

function renderUpgrades() {
  const offered = state && state.combat.phase === 'wave-clear' ? state.upgrades.offered : [];
  // 没有选项时整块藏掉：留一个空标题在那儿只会让人以为界面坏了。
  dom.upgradeBlock.hidden = offered.length === 0;
  const signature = offered.join('|');
  // 没变就别重建：每帧重建按钮会把玩家正好点下去的那一下吞掉。
  if (signature === upgradeSignature) return;
  upgradeSignature = signature;
  dom.upgrades.innerHTML = '';
  if (!offered.length) return;
  for (const id of offered) {
    const label = s['upgrade_' + id] || id;
    const desc = s['upgrade_' + id + '_desc'] || '';
    const btn = document.createElement('button');
    btn.textContent = label;
    const small = document.createElement('small');
    small.textContent = desc;
    btn.appendChild(small);
    btn.addEventListener('click', () => {
      audio.unlock();
      L.applyUpgrade(state, id);
      btn.blur(); // 焦点回落到页面，键盘才不会被这颗按钮吃掉
      updateHud();
    });
    dom.upgrades.appendChild(btn);
  }
}

function renderOverlay() {
  if (!state) return;
  const over = state.combat.phase === 'victory' || state.combat.phase === 'defeat';
  dom.overlay.hidden = !over;
  if (!over) return;
  dom.overlayTitle.textContent = state.combat.phase === 'victory' ? s.phase_victory : s.phase_defeat;
  dom.overlayPhase.textContent = s.summary_title;
  const summary = L.buildSummary(state);
  const rows = [
    [s.summary_waves, summary.wavesSurvived],
    [s.summary_cycles, summary.maxCycles],
    [s.summary_kills, summary.kills],
    [s.summary_score, summary.score],
  ];
  dom.overlayRows.innerHTML = '';
  for (const [label, value] of rows) {
    const span = document.createElement('span');
    span.textContent = label;
    const b = document.createElement('b');
    b.textContent = String(value);
    dom.overlayRows.appendChild(span);
    dom.overlayRows.appendChild(b);
  }
}

/* ── 交互 ───────────────────────────────────────────── */

function toast(text) {
  dom.toast.textContent = text;
  dom.toast.classList.add('is-on');
  toastTimer = 1.6;
}

function cellFromEvent(event) {
  // 拾取交给渲染器：相机是斜俯视透视，必须用射线求交，
  // 不能按矩形线性换算 —— 那样点到的格子会整体偏掉。
  if (!view) return null;
  return view.pickCell(event.clientX, event.clientY);
}

/**
 * 对某一格执行「当前阶段该做的事」。
 *
 * 鼠标点击与键盘 Enter 共用这一条通道 —— 两条输入路径不可能出现行为分叉。
 * 判定全在逻辑层（plantSeed / fireAt / rotateBranch），这里只负责「选哪个格子」。
 *
 * @feature F-025 —— 键盘操作：方向键移动光标，Enter / 空格 对光标格执行动作。
 * @param {{x: number, y: number}} cell
 * @returns {boolean} 是否产生了动作
 */
function actOnCell(cell) {
  if (!state) return false;
  if (!L.inBounds(cell.x, cell.y)) return false;

  if (state.combat.phase === 'briefing') {
    if (!L.plantSeed(state, cell.x, cell.y, pref)) toast(s.toast_grid_full);
    return true;
  }
  if (state.combat.phase === 'combat' || state.combat.phase === 'wave-intro') {
    // 指着敌人 → 手动点射
    const enemy = state.enemies.find((e) => e.x === cell.x && e.y === cell.y);
    if (enemy) {
      if (!L.fireAt(state, cell.x, cell.y)) toast(s.toast_no_energy);
      return true;
    }
    // 指着枝干末端 → 顺时针拧一格。
    // 尖端每 0.4 秒会长一格，玩家指到时它可能已经挪了 —— 所以在 1 格半径内就近吸附，
    // 免得出现「明明点到了却没反应」。
    let tip = state.branches.find((b) => b.isTip && b.to.x === cell.x && b.to.y === cell.y);
    if (!tip) {
      let bestDist = Infinity;
      for (const branch of state.branches) {
        if (!branch.isTip) continue;
        const dist = Math.abs(branch.to.x - cell.x) + Math.abs(branch.to.y - cell.y);
        if (dist <= 1 && dist < bestDist) {
          bestDist = dist;
          tip = branch;
        }
      }
    }
    if (tip) {
      const next = (tip.dir + 1) % 4;
      if (!L.rotateBranch(state, tip.id, next)) {
        toast(s.toast_cooldown);
      } else {
        focusCell = { x: tip.to.x, y: tip.to.y };
      }
      return true;
    }
  }
  return false;
}

dom.field.addEventListener('click', (event) => {
  audio.unlock();
  const cell = cellFromEvent(event);
  if (!cell) return;
  cursor = { x: cell.x, y: cell.y }; // 光标跟到鼠标点的格子，键鼠切换不迷路
  actOnCell(cell);
  updateHud();
});

/** 移动键盘光标（越界就停在边上）。 */
function moveCursor(dx, dy) {
  cursor = {
    x: Math.max(0, Math.min(GRID_W - 1, cursor.x + dx)),
    y: Math.max(0, Math.min(GRID_H - 1, cursor.y + dy)),
  };
}

/** @param {boolean} on */
function setPaused(on) {
  paused = !!on;
  dom.paused.hidden = !paused;
}

/** 刷新静音按钮上的文字（切语言后也要重刷）。 */
function updateMuteLabel() {
  dom.muteBtn.textContent = audio.muted ? s.sound_off : s.sound_on;
  dom.muteBtn.classList.toggle('is-active', !audio.muted);
  dom.muteBtn.setAttribute('aria-pressed', audio.muted ? 'true' : 'false');
}

function toggleMute() {
  audio.unlock();
  audio.setMuted(!audio.muted);
  updateMuteLabel();
}

/** 键位表：只记「键 → 动作」，不记任何规则。 */
const KEY_MOVES = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
};

/**
 * @feature F-025 —— 键盘操作：移动光标 / 执行 / 选强化 / 暂停 / 静音。
 *
 * 键位：
 *   方向键或 WASD 移动光标；Enter 或空格对光标格执行动作；
 *   1 / 2 / 3 选强化；P 暂停；M 静音；Esc 关简报；R 或 Enter（结算时）再来一局。
 */
globalThis.addEventListener('keydown', (event) => {
  if (!state) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const code = event.code;

  // 简报遮罩开着：只认「关掉它」，战场不许被键盘操作
  if (!dom.briefing.hidden) {
    if (code === 'Escape' || code === 'Enter' || code === 'Space') {
      event.preventDefault();
      audio.unlock();
      dom.briefing.hidden = true;
    }
    return;
  }

  audio.unlock();

  // 结算遮罩：Enter / R 再来一局
  if (!dom.overlay.hidden) {
    if (code === 'Enter' || code === 'KeyR') {
      event.preventDefault();
      newGame();
      updateHud();
    }
    return;
  }

  if (KEY_MOVES[code]) {
    event.preventDefault();
    const [dx, dy] = KEY_MOVES[code];
    moveCursor(dx, dy);
    return;
  }

  if (code === 'Enter' || code === 'Space') {
    event.preventDefault();
    actOnCell(cursor);
    updateHud();
    return;
  }

  if (/^(Digit|Numpad)[123]$/.test(code)) {
    const index = Number(code.slice(-1)) - 1;
    if (state.combat.phase === 'wave-clear' && state.upgrades.offered[index]) {
      event.preventDefault();
      L.applyUpgrade(state, state.upgrades.offered[index]);
      updateHud();
    }
    return;
  }

  if (code === 'KeyP') {
    event.preventDefault();
    setPaused(!paused);
    return;
  }

  if (code === 'KeyM') {
    event.preventDefault();
    toggleMute();
  }
});

/** 某一格是什么、通没通电。 */
function cellInfo(cell) {
  if (!state) return '';
  if (cell.x === state.core.x && cell.y === state.core.y) return s.tip_core;
  const key = L.cellIndex(cell.x, cell.y);
  const voxel = state.voxels.get(key);
  if (!voxel) return '';
  const labels = {
    nucleus: s.tip_nucleus,
    branch: s.tip_branch,
    turret: s.tip_turret,
    vein: s.tip_vein,
    debris: s.tip_debris,
  };
  const label = labels[voxel.type] || '';
  const powered = voxel.type === 'vein' || voxel.type === 'debris'
    ? ''
    : (state.energy.connected.has(key) ? s.tip_powered : s.tip_unpowered);
  return [label, powered].filter(Boolean).join(' · ');
}

dom.field.addEventListener('mousemove', (event) => {
  if (!view || !state) return;
  const cell = view.pickCell(event.clientX, event.clientY);
  if (!cell) {
    dom.tip.hidden = true;
    view.setHover(null);
    return;
  }
  view.setHover(cell);
  const info = cellInfo(cell);
  if (!info) {
    dom.tip.hidden = true;
    return;
  }
  dom.tip.hidden = false;
  dom.tip.textContent = info;
});

dom.field.addEventListener('mouseleave', () => {
  dom.tip.hidden = true;
  if (view) view.setHover(null);
});

dom.prefs.addEventListener('click', (event) => {
  const btn = event.target.closest('.pref-btn');
  if (!btn) return;
  pref = btn.dataset.pref;
  for (const other of dom.prefs.querySelectorAll('.pref-btn')) {
    other.classList.toggle('is-active', other === btn);
  }
  if (state && state.seeds.length > 0) {
    const lastSeed = state.seeds[state.seeds.length - 1];
    L.setSeedPreference(state, lastSeed.id, pref);
  }
  btn.blur();
  updateHud();
});

/**
 * @feature F-029 —— 规则可见性：没种核不许开战（按钮 disabled + 兜底提示）、
 * 侧栏常驻图例、四条偏好各带「朝哪儿长」说明、共振门槛进度、阶段化目标文案。
 */
dom.startBtn.addEventListener('click', () => {
  if (!state) return;
  // 按钮已 disabled，这里再挡一道：任何绕过 disabled 的路径都不该让空棋盘开战。
  if (state.seeds.length === 0) {
    toast(s.start_need_seed);
    return;
  }
  audio.unlock();
  L.startBattle(state);
  dom.startBtn.blur();
  updateHud();
});

dom.overlayAgain.addEventListener('click', () => {
  audio.unlock();
  newGame();
  dom.overlayAgain.blur();
  updateHud();
});

dom.briefingStart.addEventListener('click', () => {
  audio.unlock();
  dom.briefing.hidden = true;
  dom.briefingStart.blur();
});

dom.muteBtn.addEventListener('click', () => {
  toggleMute();
  dom.muteBtn.blur();
});

for (const btn of document.querySelectorAll('.lang-btn')) {
  btn.addEventListener('click', () => {
    lang = btn.dataset.lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    s = getStrings(lang);
    applyStrings();
    updateHud();
  });
}

function applyStrings() {
  for (const node of document.querySelectorAll('[data-i18n]')) {
    const key = node.dataset.i18n;
    const value = s[key];
    if (value) node.textContent = value;
  }
  updateMuteLabel();
}

/**
 * 布防阶段的生长预览（F-005 的画面那一半）。
 *
 * 逻辑层 `previewGrowth` 负责预演（不改状态），这里只把结果交给适配层画成半透明体素。
 * 之前这段是空的：适配层读的 `state.previewCells` 从来没人写，
 * 于是「玩家能看到下一步会长成什么样」这条卖点只存在于单测里，画面上从来没有过。
 *
 * @returns {Array<{x: number, y: number}>}
 */
function previewCells() {
  if (!state || state.combat.phase !== 'briefing') return [];
  return L.previewGrowth(state).cells;
}

/* ── 主循环（定步长喂逻辑层） ──────────────────────── */

function frame(now) {
  const delta = last ? Math.min(0.25, (now - last) / 1000) : 0;
  last = now;
  acc += delta;

  while (acc >= STEP) {
    acc -= STEP;
    if (state && !frozen && !paused) L.advance(state, STEP);
  }

  // 逻辑层判完的离散事件 → 程序化音频 + 画面特效。表现层只播放，不判定。
  // 队列只取一次：音频和特效看到的是同一批事件。
  if (state) {
    const events = L.drainEvents(state);
    audio.playAll(events);
    if (view && !renderPaused) view.pushFx(events);
  }

  if (toastTimer > 0) {
    toastTimer -= delta;
    if (toastTimer <= 0) dom.toast.classList.remove('is-on');
  }

  if (view && state && !renderPaused) {
    view.setCursor(cursor);
    if (focusCell) {
      const ratio = Math.min(1, state.combat.cooldown.rotate / ROTATE_COOLDOWN);
      view.setFocus({ x: focusCell.x, y: focusCell.y, ratio });
      if (ratio <= 0) focusCell = null;
    }
    if (view.stats && view.stats.deviceLost) {
      // WebGPU 设备中途被丢掉 → 重建到 WebGL2，画面不能停在这里
      rebuildWebGL();
    } else {
      view.update(buildRenderData(state, { preview: previewCells(), cycles: L.detectCycles(state) }));
      view.render(state.time);
    }
  }

  updateHud();
  requestAnimationFrame(frame);
}

/** WebGPU 设备掉了 → 重建渲染器并退到 WebGL2。 */
async function rebuildWebGL() {
  if (rebuilding) return;
  rebuilding = true;
  try {
    if (view) view.dispose();
    view = await createRenderer(dom.field, { forceWebGL: true, seed: 20261203 });
    const rect = dom.field.getBoundingClientRect();
    view.resize(Math.round(rect.width), Math.round(rect.height));
  } catch (err) {
    view = null;
    dom.hint.textContent = String(err && err.message ? err.message : err);
  }
  rebuilding = false;
}

function newGame() {
  state = L.createGame({ seed: 20261203 });
  acc = 0;
  dom.overlay.hidden = true;
  setPaused(false);
  upgradeSignature = '';
}

/* ── 启动 ───────────────────────────────────────────── */

async function main() {
  applyStrings();
  newGame();
  updateHud();
  dom.briefing.hidden = false;

  // ?backend=webgl 可以强制走 WebGL2 回退路径（后端对照测试用）
  const params = new URLSearchParams(globalThis.location.search);
  const forceWebGL = params.get('backend') === 'webgl';

  try {
    view = await createRenderer(dom.field, { forceWebGL, seed: 20261203 });
  } catch (err) {
    // 渲染器起不来（没 GPU、没 WebGL2）也不能让页面变成白屏：
    // 逻辑层照常跑，HUD 照常刷新，只是没有画面。
    view = null;
    dom.hint.textContent = String(err && err.message ? err.message : err);
  }

  const resize = () => {
    if (!view) return;
    const rect = dom.field.getBoundingClientRect();
    view.resize(Math.round(rect.width), Math.round(rect.height));
  };
  globalThis.addEventListener('resize', resize);
  resize();

  requestAnimationFrame(frame);

  /**
   * 只读钩子：给过门禁后的浏览器自查脚本与后端对照测试用。
   * 自查脚本要核对「界面显示的数」与「逻辑状态里的数」是不是同一个 ——
   * 没有这个钩子，那类断言就只能读界面，读不到真相。
   */
  Object.defineProperty(window, '__bastion', {
    get: () => ({
      // 全部用 getter：钩子返回的是一个**快照对象**，如果直接写 state: state，
      // 调用方拿到的 b.state 会停在取钩子的那一刻（重开一局后就是上一局的旧状态）。
      // 浏览器自查脚本已经因为这个踩过一次坑。
      get state() { return state; },
      get lang() { return lang; },
      get pref() { return pref; },
      get cursor() { return { ...cursor }; },
      get paused() { return paused; },
      get muted() { return audio.muted; },
      audio,
      /** 逻辑层模块本身：自查脚本要用它构造局面（规则仍然只有一份）。 */
      logic: L,
      backend: view ? view.backend : 'none',
      stats: view ? view.stats : null,
      view,
      /** 冻结在指定局面上（后端对照测试要用同一份状态画两遍） */
      freeze(next) {
        state = next;
        frozen = true;
        updateHud();
      },
      thaw() {
        frozen = false;
      },
      /** 重开一局（与「再来一局」按钮同一条路径）。 */
      restart() {
        newGame();
        updateHud();
      },
      /** 暂停/恢复绘制（截图前停画，画布才不会一直重绘导致截不到稳定帧）。 */
      pauseRender(on) {
        renderPaused = !!on;
      },
    }),
  });
}

main();
