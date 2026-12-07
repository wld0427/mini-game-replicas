/**
 * 星辉堡垒 Starlight Bastion —— 渲染层测试
 *
 * 覆盖两块：
 *   ① 适配层（src/render/adapter.js）的数据转换 —— 纯函数，直接在 Node 里测；
 *   ② **依赖守卫**：src/ 下的文件不得 import 任何外部包（three.js / 任何 npm 包）。
 *
 * 为什么要写成机器断言：three.js 提供了 material / TSL 这些极其方便写规则的地方，
 * 一不小心就会把「敌人什么时候被打死」塞进 shader —— 那样单测就测不了，
 * 「规则只有一份」这条铁律也就没了。靠自觉是守不住的。
 *
 * 用法：cd games/starlight-bastion && node --test test/render.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as L from '../src/logic.js';
import {
  buildRenderData, visibleVoxelFingerprint, cellToWorld,
  voxelHeight, VOXEL_COLORS, ENEMY_COLORS, GRID_SIZE,
} from '../src/render/adapter.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const gameDir = path.resolve(here, '..');

/** 造一座小堡垒：贴着晶核种一枚核，长两轮。 */
function buildFortress() {
  const state = L.createGame({ seed: 4242 });
  L.plantSeed(state, 15, 16, 'enemy');
  state.core.energy = state.energy.budget;
  L.stepGrowth(state);
  state.core.energy = state.energy.budget;
  L.stepGrowth(state);
  return state;
}

/* ── 适配层 ─────────────────────────────────────────── */

test('适配层：格坐标换算到世界坐标，网格居中于原点', () => {
  const center = cellToWorld(16, 16);
  assert.ok(Math.abs(center.x) < 0.001, `网格中心应贴近 x=0，实际 ${center.x}`);
  assert.ok(Math.abs(center.y) < 0.001, `网格中心应贴近 y=0，实际 ${center.y}`);
  const left = cellToWorld(0, 0);
  const right = cellToWorld(GRID_SIZE - 1, GRID_SIZE - 1);
  assert.ok(left.x < right.x);
  assert.ok(left.y < right.y);
});

test('适配层：体素高度按类型区分，炮体最高、残骸最矮', () => {
  assert.ok(voxelHeight('turret') > voxelHeight('branch'));
  assert.ok(voxelHeight('branch') > voxelHeight('debris'));
  assert.ok(voxelHeight('nucleus') > voxelHeight('branch'));
});

test('适配层：渲染数据里每个体素都有坐标、颜色与高度', () => {
  const data = buildRenderData(buildFortress());
  assert.ok(data.voxels.length > 0);
  for (const voxel of data.voxels) {
    assert.equal(typeof voxel.x, 'number');
    assert.equal(typeof voxel.y, 'number');
    assert.ok(voxel.color.startsWith('#'), `体素颜色必须是 hex：${voxel.color}`);
    assert.ok(voxel.height > 0);
  }
});

test('适配层：体素颜色都来自受控色板', () => {
  const data = buildRenderData(buildFortress());
  const allowed = new Set(Object.values(VOXEL_COLORS));
  for (const voxel of data.voxels) {
    assert.ok(allowed.has(voxel.color), `色板外的颜色：${voxel.color}`);
  }
});

test('适配层：断电的炮体被标记出来（画面据此变暗，不改判定）', () => {
  const state = buildFortress();
  const data = buildRenderData(state);
  const turrets = data.voxels.filter((v) => v.type === 'turret' || v.type === 'turretDark');
  assert.ok(turrets.length > 0);
  for (const turret of turrets) {
    assert.equal(typeof turret.powered, 'boolean');
    // 通电的炮体与断电的炮体必须是两种类型，渲染层才能给它们不同颜色
    if (turret.powered) assert.equal(turret.type, 'turret');
    else assert.equal(turret.type, 'turretDark');
  }
});

test('适配层：敌人列表带颜色与血量比例', () => {
  const state = buildFortress();
  state.enemies.push({
    id: 1, type: 'drifter', x: 3, y: 15, hp: 5, maxHp: 10,
    speed: 1, damage: 6, path: null, repathTimer: 0, atkTimer: 0,
  });
  const data = buildRenderData(state);
  assert.equal(data.enemies.length, 1);
  assert.equal(data.enemies[0].color, ENEMY_COLORS.drifter);
  assert.equal(data.enemies[0].hp, 5);
  assert.equal(data.enemies[0].maxHp, 10);
});

test('适配层：晶核数据原样带出，血量与等级不丢', () => {
  const state = buildFortress();
  const data = buildRenderData(state);
  assert.equal(data.core.hp, state.core.hp);
  assert.equal(data.core.maxHp, state.core.maxHp);
  assert.equal(data.core.level, state.core.level);
});

test('适配层：简报阶段给出生长预览，开战后不再预告', () => {
  const state = buildFortress();
  state.core.energy = state.energy.budget;
  const briefing = buildRenderData(state);
  assert.ok(Array.isArray(briefing.preview));
  state.combat.phase = 'combat';
  const combat = buildRenderData(state);
  assert.equal(combat.preview.length, 0);
});

test('适配层：共振状态被如实带出', () => {
  const state = buildFortress();
  const normal = buildRenderData(state);
  assert.equal(normal.resonance.active, false);
  state.combat.subPhase = 'resonance';
  state.combat.resonanceTimer = 0.4;
  const active = buildRenderData(state);
  assert.equal(active.resonance.active, true);
  assert.equal(active.resonance.timer, 0.4);
});

test('适配层：可见体素指纹与顺序无关、内容变了就变', () => {
  const a = buildRenderData(buildFortress());
  const b = buildRenderData(buildFortress());
  assert.equal(visibleVoxelFingerprint(a), visibleVoxelFingerprint(b));
  const c = buildRenderData(buildFortress());
  c.voxels.push({ id: 999, type: 'branch', x: 1, y: 1, color: '#fff', height: 1, powered: false });
  assert.notEqual(visibleVoxelFingerprint(c), visibleVoxelFingerprint(a));
});

test('适配层：渲染数据不改变逻辑状态（适配层只读）', () => {
  const state = buildFortress();
  const before = JSON.stringify(L.worldSnapshot(state));
  buildRenderData(state);
  assert.equal(JSON.stringify(L.worldSnapshot(state)), before);
});

/* ── 依赖守卫 ───────────────────────────────────────── */

/** 抽出文件里的 import 说明符。 */
function collectImports(text) {
  const specs = [];
  const re = /\bimport\s+(?:[^'"]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(text)) !== null) specs.push(m[1]);
  return specs;
}

for (const rel of ['src/logic.js', 'src/logic/constants.js', 'src/render/adapter.js']) {
  test(`依赖守卫：${rel} 不 import 任何外部包`, async () => {
    const text = await readFile(path.join(gameDir, rel), 'utf8');
    const specs = collectImports(text);
    for (const spec of specs) {
      assert.ok(
        spec.startsWith('./') || spec.startsWith('../'),
        `${rel} 不得 import 外部包（规则层必须保持纯逻辑）：${spec}`,
      );
      assert.equal(
        /^(three|three\/|react|vue|zustand|redux)/.test(spec),
        false,
        `${rel} 引入了运行时依赖：${spec}`,
      );
    }
  });
}

test('依赖守卫：规则层里不出现渲染调用与浏览器 API', async () => {
  const text = await readFile(path.join(gameDir, 'src/logic.js'), 'utf8');
  for (const banned of ['document.', 'window.', 'localStorage', 'requestAnimationFrame', 'Math.random']) {
    assert.equal(text.includes(banned), false, `src/logic.js 不得出现 ${banned}`);
  }
});

/** @covers F-005 */
test('F-005 布防阶段把预览格交给渲染层，开战后不再预告', () => {
  // 真实的布防局面：种了核、还没开战（能量没被生长轮烧掉，所以有下一轮可预告）
  const state = L.createGame({ seed: 4242 });
  L.plantSeed(state, 15, 16, 'enemy');
  L.plantSeed(state, 17, 16, 'light');
  const preview = L.previewGrowth(state).cells;
  assert.ok(preview.length > 0, '布防阶段应当有下一轮的预览格');
  const briefing = buildRenderData(state, { preview });
  assert.deepEqual(briefing.preview, preview, '渲染数据里的预览格必须与 previewGrowth 完全一致');
  state.combat.phase = 'combat';
  const combat = buildRenderData(state, { preview });
  assert.equal(combat.preview.length, 0, '开战后不再预告');
});

/** @covers F-030 */
test('F-030 规则指向的东西都交给渲染层：地形 / 敌人入口 / 枝干末端', () => {
  const state = buildFortress();
  const data = buildRenderData(state);

  // 地形：「向高台」指向的起伏必须真的存在，而且每格一个值
  assert.equal(data.terrain.length, GRID_SIZE * GRID_SIZE, '地形必须每格一个值');
  for (const v of data.terrain) {
    assert.ok(v >= 0 && v <= 1, `地形高度必须归一化到 0..1，实际 ${v}`);
  }
  assert.ok(data.terrain.some((v) => v > 0), '地形不能是一片平地 —— 那「向高台」就指向了不存在的东西');

  // 敌人入口：与逻辑层同一份（单一真相，画面标记与 spawnPoint 读同一个字段）
  assert.deepEqual(data.entrance, {
    x: state.entrance.x, y: state.entrance.y, spread: state.entrance.spread,
  });

  // 枝干末端：玩法说明叫玩家「点枝干末端」，末端就必须画得出来
  const tips = state.branches.filter((b) => b.isTip).map((b) => ({ x: b.to.x, y: b.to.y }));
  assert.ok(tips.length > 0, '长过两轮的堡垒必须有末端');
  assert.deepEqual(data.tips.map((t) => ({ x: t.x, y: t.y })), tips);
});

/** @covers F-029 */
test('F-029 规则说明层：三语键集一致，图例 6 项与共振门槛都在', async () => {
  const { STRINGS } = await import('../assets/i18n.js');
  const langs = Object.keys(STRINGS).sort();
  assert.deepEqual(langs, ['en', 'ja', 'zh']);
  const base = Object.keys(STRINGS.zh).sort();
  for (const lang of langs) {
    assert.deepEqual(Object.keys(STRINGS[lang]).sort(), base, `${lang} 的键集必须与 zh 完全一致`);
  }

  // 图例：5 种体素 + 通电/断电，一共 6 项，每项都要有名字和说明
  for (const key of ['core', 'nucleus', 'branch', 'turret', 'dark', 'vein']) {
    assert.ok(STRINGS.zh[`legend_${key}`], `缺图例名 legend_${key}`);
    assert.ok(STRINGS.zh[`legend_${key}_desc`], `缺图例说明 legend_${key}_desc`);
  }
  // 共振门槛与开战守卫的文案
  assert.ok(STRINGS.zh.stat_resonance, '缺共振能量标签');
  assert.ok(STRINGS.zh.start_need_seed, '缺「先种一枚核」提示');

  // 界面上真的挂了这些节点（只有文案没有 DOM 等于没做）
  const html = await readFile(path.join(gameDir, 'index.html'), 'utf8');
  assert.equal((html.match(/<li><i class="sw /g) || []).length, 6, '图例必须正好 6 项');
  assert.ok(html.includes('id="stat-resonance"'), '状态栏必须有共振能量');
});
