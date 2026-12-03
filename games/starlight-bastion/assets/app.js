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
import { buildRenderData } from '../src/render/adapter.js';
import { createRenderer } from './renderer.js';
import { getStrings } from './i18n.js';

/* ── DOM ────────────────────────────────────────────── */

const el = (id) => document.getElementById(id);

const dom = {
  field: el('field'),
  hint: el('hint'),
  toast: el('toast'),
  statWave: el('stat-wave'),
  statCore: el('stat-core'),
  statEnergy: el('stat-energy'),
  statAmmo: el('stat-ammo'),
  statCycles: el('stat-cycles'),
  statKills: el('stat-kills'),
  prefs: el('prefs'),
  upgrades: el('upgrades'),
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
  renderUpgrades();
  renderOverlay();
}

function renderUpgrades() {
  if (!state || state.combat.phase !== 'wave-clear') {
    dom.upgrades.innerHTML = '';
    return;
  }
  dom.upgrades.innerHTML = '';
  for (const id of state.upgrades.offered) {
    const label = s['upgrade_' + id] || id;
    const desc = s['upgrade_' + id + '_desc'] || '';
    const btn = document.createElement('button');
    btn.textContent = label;
    const small = document.createElement('small');
    small.textContent = desc;
    btn.appendChild(small);
    btn.addEventListener('click', () => {
      L.applyUpgrade(state, id);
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
  const rect = dom.field.getBoundingClientRect();
  const px = ((event.clientX - rect.left) / rect.width) * 32;
  const py = ((event.clientY - rect.top) / rect.height) * 32;
  return { x: Math.floor(px), y: Math.floor(py) };
}

dom.field.addEventListener('click', (event) => {
  if (!state) return;
  const cell = cellFromEvent(event);
  if (!L.inBounds(cell.x, cell.y)) return;

  if (state.combat.phase === 'briefing') {
    if (!L.plantSeed(state, cell.x, cell.y, pref)) toast(s.toast_grid_full);
    updateHud();
    return;
  }
  if (state.combat.phase === 'combat' || state.combat.phase === 'wave-intro') {
    // 点敌人 → 手动点射
    const enemy = state.enemies.find((e) => e.x === cell.x && e.y === cell.y);
    if (enemy) {
      if (!L.fireAt(state, cell.x, cell.y)) toast(s.toast_no_energy);
      updateHud();
      return;
    }
    // 点枝干末端 → 顺时针拧一格
    const tip = state.branches.find((b) => b.isTip && b.to.x === cell.x && b.to.y === cell.y);
    if (tip) {
      const next = (tip.dir + 1) % 4;
      if (!L.rotateBranch(state, tip.id, next)) toast(s.toast_cooldown);
      updateHud();
    }
  }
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
  updateHud();
});

dom.startBtn.addEventListener('click', () => {
  if (!state) return;
  L.startBattle(state);
  updateHud();
});

dom.overlayAgain.addEventListener('click', () => {
  newGame();
  updateHud();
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
}

/* ── 主循环（定步长喂逻辑层） ──────────────────────── */

function frame(now) {
  const delta = last ? Math.min(0.25, (now - last) / 1000) : 0;
  last = now;
  acc += delta;

  while (acc >= STEP) {
    acc -= STEP;
    if (state && !frozen) L.advance(state, STEP);
  }

  if (toastTimer > 0) {
    toastTimer -= delta;
    if (toastTimer <= 0) dom.toast.classList.remove('is-on');
  }

  if (view && state) {
    if (view.stats && view.stats.deviceLost) {
      // WebGPU 设备中途被丢掉 → 重建到 WebGL2，画面不能停在这里
      rebuildWebGL();
    } else {
      view.update(buildRenderData(state));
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
}

/* ── 启动 ───────────────────────────────────────────── */

async function main() {
  applyStrings();
  newGame();
  updateHud();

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
      state,
      lang,
      pref,
      backend: view ? view.backend : 'none',
      stats: view ? view.stats : null,
      /** 冻结在指定局面上（后端对照测试要用同一份状态画两遍） */
      freeze(next) {
        state = next;
        frozen = true;
        updateHud();
      },
      thaw() {
        frozen = false;
      },
    }),
  });
}

main();
