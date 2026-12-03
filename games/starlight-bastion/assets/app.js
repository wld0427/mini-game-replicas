/**
 * 星辉堡垒 Starlight Bastion —— 表现层（阶段 1 外壳）
 *
 * 本文件只做三件事：**把逻辑状态画出来**、**把玩家动作翻译成逻辑调用**、**刷新 HUD**。
 * 规则一条也不在这里 —— 所有判定都在 src/logic.js。
 * 阶段 2 会把这里的 Canvas2D 换成 WebGPU / WebGL2 双路径，届时仍然读同一份逻辑状态。
 *
 * 铁律：不得在这里复刻任何规则（成环判定、共振门槛、伤害结算……），
 * 也不得把规则写进 shader —— 那会让 shader 成为规则的第二实现。
 */

import * as L from '../src/logic.js';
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

const ctx = dom.field.getContext('2d');
const CELL = dom.field.width / 32;

/* ── 状态 ───────────────────────────────────────────── */

const STEP = 1 / 60;
let state = null;
let lang = 'zh';
let pref = 'light';
let acc = 0;
let last = 0;
let bg = null;
let toastTimer = 0;

/**
 * 当前语言的文案表。
 * 刻意用 `s` 这个名字：scripts/static-sweep.mjs 的静态体检正是按 `s.键名`
 * 扫 app.js —— 换成别的名字，它就扫不到这些键，键缺失会一路漏到界面上。
 */
let s = getStrings('zh');

/* ── 背景（星云 + 星点，一次性画好） ────────────────── */

function paintBackground() {
  const c = document.createElement('canvas');
  c.width = dom.field.width;
  c.height = dom.field.height;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, '#0d1428');
  grad.addColorStop(0.55, '#101a30');
  grad.addColorStop(1, '#070b16');
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);

  // 星云：几团低透明度的紫雾
  let seed = 20261203;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 7; i += 1) {
    const x = rnd() * c.width;
    const y = rnd() * c.height;
    const r = 60 + rnd() * 150;
    const blob = g.createRadialGradient(x, y, 0, x, y, r);
    blob.addColorStop(0, 'rgba(107, 63, 160, 0.20)');
    blob.addColorStop(1, 'rgba(107, 63, 160, 0)');
    g.fillStyle = blob;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // 星点
  for (let i = 0; i < 160; i += 1) {
    const x = rnd() * c.width;
    const y = rnd() * c.height;
    const a = 0.15 + rnd() * 0.5;
    g.fillStyle = 'rgba(219, 230, 255, ' + a.toFixed(2) + ')';
    g.fillRect(x, y, 1.4, 1.4);
  }
  bg = c;
}

/* ── 绘制 ───────────────────────────────────────────── */

function cellToPx(x, y) {
  return [x * CELL, y * CELL];
}

function draw() {
  ctx.drawImage(bg, 0, 0);
  if (!state) return;

  // 网格底纹
  ctx.strokeStyle = 'rgba(125, 141, 177, 0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 32; i += 1) {
    ctx.moveTo(i * CELL, 0);
    ctx.lineTo(i * CELL, dom.field.height);
    ctx.moveTo(0, i * CELL);
    ctx.lineTo(dom.field.width, i * CELL);
  }
  ctx.stroke();

  // 矿脉（岩体）
  for (const vein of state.veins) {
    const [x, y] = cellToPx(vein.x, vein.y);
    ctx.fillStyle = '#46506b';
    ctx.fillRect(x + 3, y + 3, CELL - 6, CELL - 6);
    ctx.fillStyle = 'rgba(219, 230, 255, 0.10)';
    ctx.fillRect(x + 3, y + 3, CELL - 6, 2);
  }

  // 残骸
  for (const voxel of state.voxels.values()) {
    if (voxel.type !== 'debris') continue;
    const [x, y] = cellToPx(voxel.x, voxel.y);
    ctx.fillStyle = 'rgba(70, 80, 107, 0.5)';
    ctx.fillRect(x + 6, y + 6, CELL - 12, CELL - 12);
  }

  // 生长预览
  if (state.combat.phase === 'briefing') {
    const preview = L.previewGrowth(state);
    ctx.fillStyle = 'rgba(127, 227, 255, 0.16)';
    for (const cell of preview.cells) {
      const [x, y] = cellToPx(cell.x, cell.y);
      ctx.fillRect(x + 2, y + 2, CELL - 4, CELL - 4);
    }
  }

  // 枝干：带明暗的线段（主光在上方，边缘光在右）
  for (const branch of state.branches) {
    if (branch.kind === 'contact') continue;
    const [x1, y1] = cellToPx(branch.from.x + 0.5, branch.from.y + 0.5);
    const [x2, y2] = cellToPx(branch.to.x + 0.5, branch.to.y + 0.5);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.25)';
    ctx.lineWidth = CELL * 0.62;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = branch.isTip ? '#ffd166' : 'rgba(255, 209, 102, 0.55)';
    ctx.lineWidth = CELL * 0.3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    // 顶部高光
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1 - 2);
    ctx.lineTo(x2, y2 - 2);
    ctx.stroke();
  }

  // 炮体
  for (const voxel of state.voxels.values()) {
    if (voxel.type !== 'turret') continue;
    const [x, y] = cellToPx(voxel.x, voxel.y);
    const live = state.energy.connected.has(voxel.y * 32 + voxel.x);
    const glow = ctx.createRadialGradient(x + CELL / 2, y + CELL / 2, 1, x + CELL / 2, y + CELL / 2, CELL * 0.8);
    glow.addColorStop(0, live ? 'rgba(127, 227, 255, 0.55)' : 'rgba(70, 80, 107, 0.4)');
    glow.addColorStop(1, 'rgba(127, 227, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - CELL * 0.3, y - CELL * 0.3, CELL * 1.6, CELL * 1.6);
    ctx.fillStyle = live ? '#7fe3ff' : '#46506b';
    ctx.beginPath();
    ctx.arc(x + CELL / 2, y + CELL / 2, CELL * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }

  // 晶核
  {
    const [x, y] = cellToPx(state.core.x, state.core.y);
    const pulse = 0.5 + 0.5 * Math.sin(state.time * 3);
    const glow = ctx.createRadialGradient(x + CELL / 2, y + CELL / 2, 2, x + CELL / 2, y + CELL / 2, CELL * 2.2);
    glow.addColorStop(0, 'rgba(127, 227, 255, ' + (0.5 + pulse * 0.3).toFixed(2) + ')');
    glow.addColorStop(1, 'rgba(127, 227, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - CELL * 1.6, y - CELL * 1.6, CELL * 4.2, CELL * 4.2);
    ctx.fillStyle = '#7fe3ff';
    ctx.beginPath();
    ctx.arc(x + CELL / 2, y + CELL / 2, CELL * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(127, 227, 255, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x + CELL / 2, y + CELL / 2, CELL * (0.6 + pulse * 0.12), 0, Math.PI * 2);
    ctx.stroke();
  }

  // 敌人
  for (const enemy of state.enemies) {
    const [x, y] = cellToPx(enemy.x, enemy.y);
    const hurt = enemy.hp / enemy.maxHp;
    ctx.fillStyle = enemy.type === 'brute' ? '#ff9f6b' : '#ff6b6b';
    ctx.fillRect(x + 4, y + 4, CELL - 8, CELL - 8);
    ctx.fillStyle = 'rgba(7, 11, 22, 0.45)';
    ctx.fillRect(x + 4, y + CELL - 9, (CELL - 8) * hurt, 3);
  }

  // 共振：整屏提亮 + 边缘光
  if (state.combat.subPhase === 'resonance') {
    const a = Math.min(1, state.combat.resonanceTimer / 0.6);
    ctx.fillStyle = 'rgba(127, 227, 255, ' + (a * 0.18).toFixed(3) + ')';
    ctx.fillRect(0, 0, dom.field.width, dom.field.height);
    ctx.strokeStyle = 'rgba(127, 227, 255, ' + (a * 0.5).toFixed(3) + ')';
    ctx.lineWidth = 2;
    for (const branch of state.branches) {
      if (branch.kind === 'contact') continue;
      const [x1, y1] = cellToPx(branch.from.x + 0.5, branch.from.y + 0.5);
      const [x2, y2] = cellToPx(branch.to.x + 0.5, branch.to.y + 0.5);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }
}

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
    const last = state.seeds[state.seeds.length - 1];
    L.setSeedPreference(state, last.id, pref);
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
    if (state) L.advance(state, STEP);
  }

  if (toastTimer > 0) {
    toastTimer -= delta;
    if (toastTimer <= 0) dom.toast.classList.remove('is-on');
  }

  draw();
  updateHud();
  requestAnimationFrame(frame);
}

function newGame() {
  state = L.createGame({ seed: 20261203 });
  acc = 0;
  dom.overlay.hidden = true;
}

paintBackground();
applyStrings();
newGame();
updateHud();
requestAnimationFrame(frame);

/**
 * 只读钩子：给过门禁后的浏览器自查脚本用。
 * 自查脚本要核对「界面显示的数」与「逻辑状态里的数」是不是同一个 ——
 * 没有这个钩子，那类断言就只能读界面，读不到真相。
 */
Object.defineProperty(window, '__bastion', {
  get: () => ({ state, lang, pref }),
});
