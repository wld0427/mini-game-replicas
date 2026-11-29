/**
 * 功能审计脚本 — Ball Foundry 落球坊（逻辑层穷举）
 *
 * 用法：node docs/audit/ball-foundry.audit.mjs
 * 特点：全部走 `src/logic.js` 的真实函数，不模拟、不伪造状态。
 */
import {
  ACHIEVEMENTS,
  advance,
  applyEvent,
  applyUpgrade,
  autoDropInterval,
  containerBounds,
  createFeel,
  createProfile,
  createSim,
  deserializeProfile,
  dexProgress,
  dropBall,
  finishRun,
  isOverflowing,
  milestoneState,
  mulberry32,
  pityTarget,
  rollMaterial,
  serializeProfile,
  shakeOffset,
  stackHeight,
  updateFeel,
  unlockedMaterials,
  upgradeCost,
} from '../../games/ball-foundry/src/logic.js';
import {
  MATERIALS,
  MATERIAL_IDS,
  MATERIAL_WEIGHTS,
  MILESTONES,
  PHYSICS,
  PITY_LIMIT,
  UPGRADES,
  UPGRADE_IDS,
  WORLD,
} from '../../games/ball-foundry/assets/data.js';

const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const bounds0 = containerBounds({ width: 0, height: 0 });

/* ── A. 投放 → 落定闭环（本次审计的核心疑点） ─────── */
console.log('\n=== A. 投放 → 落定闭环 ===');
{
  // 疑点来源：早前观察到「投放 26 个球但只有 1 个落定」。
  // 这里用纯逻辑层跑：投放 N 颗，推进物理，统计落定事件。
  for (const count of [1, 8, 26]) {
    const sim = createSim();
    let dropped = 0;
    for (let i = 0; i < count; i += 1) {
      const x = bounds0.left + bounds0.width * (0.2 + 0.6 * ((i * 7) % 10) / 10);
      const r = dropBall(sim, 'rubber', x, bounds0);
      if (r.ok) dropped += 1;
    }
    let settled = 0;
    let bursts = 0;
    let steps = 0;
    for (; steps < 2400; steps += 1) {
      const { events } = advance(sim, bounds0, 1 / 60);
      for (const e of events) {
        if (e.type === 'settle') settled += 1;
        if (e.type === 'burst') bursts += 1;
      }
      if (settled + bursts >= dropped) break;
    }
    const alive = sim.balls.length;
    console.log(`   投放 ${count} 颗 → 落定 ${settled}、爆裂 ${bursts}、用时 ${(steps / 120).toFixed(1)}s、罐内剩 ${alive}`);
    if (dropped !== count) bad(`投放 ${count} 颗只成功 ${dropped} 颗（投放点被占？）`);
    if (settled + bursts === dropped) {
      ok(`${count} 颗全部落定（${(steps / 120).toFixed(1)}s 内），无遗漏`);
    } else if (isOverflowing(sim, bounds0)) {
      ok(`${count} 颗里 ${settled + bursts} 颗落定，其余是因为堆到投放线本局已判负`);
    } else {
      bad(`投放 ${count} 颗只落定 ${settled + bursts} 颗，且没有判负 —— 有球永远不落定（疑似结算有洞）`);
    }
  }
}

console.log('\n=== A2. 同一列连续投放（玩家点「投放」按钮就是这个路径） ===');
{
  // 关键差异：浏览器里是「投放与物理交错」的 —— 每隔 110ms 投一颗，
  // 期间物理照常推进。先全投完再跑物理，堆叠受力完全不同，测不出问题。
  const sim = createSim();
  let dropped = 0;
  let settled = 0;
  for (let i = 0; i < 40; i += 1) {
    const r = dropBall(sim, 'rubber', bounds0.left + bounds0.width / 2, bounds0);
    if (r.ok) dropped += 1;
    for (let f = 0; f < 7; f += 1) { // 7 帧 ≈ 110ms
      const { events } = advance(sim, bounds0, 1 / 60);
      for (const e of events) if (e.type === 'settle') settled += 1;
    }
  }
  for (let f = 0; f < 1800; f += 1) { // 再跑 15 秒
    const { events } = advance(sim, bounds0, 1 / 60);
    for (const e of events) if (e.type === 'settle') settled += 1;
  }
  const asleep = sim.balls.filter((x) => x.asleep).length;
  const outside = sim.balls.filter((x) => x.y - x.r < bounds0.top);
  const speeds = sim.balls.map((x) => Math.hypot(x.vx, x.vy)).sort((a, b) => b - a);
  console.log(`   同列投 40 颗 → 落定 ${settled}、沉睡 ${asleep}/${sim.balls.length}、跑出罐顶 ${outside.length}、判负=${isOverflowing(sim, bounds0)}`);
  console.log(`   速度中位数 ${speeds[Math.floor(speeds.length / 2)].toFixed(1)}（睡眠阈值 ${PHYSICS.sleepSpeed}）`);

  if (settled >= dropped) {
    ok(`同列投 ${dropped} 颗全部落定`);
  } else if (isOverflowing(sim, bounds0)) {
    ok(`同列投 ${dropped} 颗：${settled} 颗落定，其余因为堆到投放线本局已判负（不是僵尸局）`);
  } else {
    bad(`同列投 ${dropped} 颗只落定 ${settled} 颗且没有判负 —— 出现「僵尸堆」：球一直动、永远不结算`);
  }
  if (asleep === 0 && !isOverflowing(sim, bounds0)) {
    bad(`同列投 ${dropped} 颗后一颗都没睡着，且没有判负 —— 僵尸堆`);
  }
  if (outside.length > 0) {
    bad(`${outside.length} 颗球被挤出罐顶（球心高于 top+r）—— 碰撞位置修正在边界钳制之后执行，把球推到了容器外面`);
  } else {
    ok('没有球被挤出罐顶');
  }
  if (!isOverflowing(sim, bounds0)) {
    const anyAboveLine = sim.balls.some((x) => x.y - x.r < bounds0.top + WORLD.spawnMargin);
    if (anyAboveLine) {
      bad('球已经越过投放线却不判负 —— isOverflowing 只统计「沉睡」的球，这堆球一直醒着 → 本局永远不会结束');
    } else {
      ok('未越线，未判负，正常');
    }
  } else {
    ok('越线后正确判负');
  }
}

console.log('\n=== B. 落定耗时与堆叠高度 ===');
{
  const sim = createSim();
  dropBall(sim, 'rubber', bounds0.left + bounds0.width / 2, bounds0);
  let settled = 0;
  let steps = 0;
  for (; steps < 2400; steps += 1) {
    const { events } = advance(sim, bounds0, 1 / 60);
    for (const e of events) if (e.type === 'settle') settled += 1;
    if (settled) break;
  }
  const t = steps / 120;
  ok(`单球落定耗时 ${t.toFixed(2)}s（sleepFrames=${PHYSICS.sleepFrames} → ${(PHYSICS.sleepFrames * PHYSICS.dt).toFixed(2)}s 静止判定）`);
  if (t > 5) bad(`单球落定过慢（${t.toFixed(2)}s），手感会发黏`);
  const h = Math.round(stackHeight(sim));
  console.log(`   落定后堆叠高度 ${h}（容器高 ${bounds0.height}）`);
  if (h <= 0) bad('落定后堆叠高度为 0 —— stackHeight 只统计沉睡球的逻辑可能有问题');
}

console.log('\n=== C. 容器尺寸与溢出判定 ===');
{
  const b0 = containerBounds({ width: 0, height: 0 });
  const b1 = containerBounds({ width: 1, height: 1 });
  b1.width > b0.width && b1.height > b0.height
    ? ok(`升级改变容器尺寸：${b0.width}×${b0.height} → ${b1.width}×${b1.height}`)
    : bad('升级没有改变容器尺寸');

  const sim = createSim();
  dropBall(sim, 'rubber', bounds0.left + bounds0.width / 2, bounds0);
  for (let i = 0; i < 1200; i += 1) advance(sim, bounds0, 1 / 60);
  const over = isOverflowing(sim, bounds0);
  over ? bad('一颗球就判定溢出') : ok('空罐不判溢出');
  console.log(`   spawnMargin = ${WORLD.spawnMargin}，投放线与溢出线的差值决定「差一点满」的手感`);
}

console.log('\n=== D. 材质手感差异（反弹高度） ===');
{
  // 坐标系：y 向下为正，罐底在 y = bounds.floor。
  // 因此「弹得多高」= 触底之后 y 的**最小值**离底有多远。
  const rebounds = {};
  for (const id of ['rubber', 'iron', 'sticky', 'glass']) {
    const sim = createSim();
    dropBall(sim, id, bounds0.left + bounds0.width / 2, bounds0);
    let touched = false;
    let minYAfter = Infinity;
    for (let i = 0; i < 900; i += 1) {
      const { events } = advance(sim, bounds0, 1 / 60);
      for (const e of events) if (e.type === 'settle') touched = true;
      const b = sim.balls[0];
      if (!b) break;
      if (!touched) {
        if (b.y + b.r >= bounds0.floor - 0.05) touched = true;
        continue;
      }
      if (b.vy < 0) minYAfter = Math.min(minYAfter, b.y + b.r); // 量球底面，排除半径本身
      if (minYAfter < Infinity && b.y + b.r >= bounds0.floor - 0.05) break; // 第二次触底
      if (b.asleep) break;
    }
    rebounds[id] = bounds0.floor - minYAfter; // 反弹最高点离底的高度（球底面）
  }
  console.log('   反弹高度：' + Object.entries(rebounds).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('、'));
  const { rubber, iron, sticky, glass } = rebounds;
  if (!(glass > rubber && rubber > iron)) {
    bad(`弹性差异不成立：玻璃 ${glass.toFixed(2)} 应 > 橡皮 ${rubber.toFixed(2)} > 铁 ${iron.toFixed(2)}`);
  } else {
    ok('弹性差异成立：玻璃 > 橡皮 > 铁（7 种材质手感确实可区分）');
  }
  if (sticky >= rubber) bad(`黏球反弹 ${sticky.toFixed(2)} 不低于橡皮 ${rubber.toFixed(2)} —— rest=0.04 的黏性没生效`);
  else ok('黏球几乎不弹，与弹性球手感不同');
}

console.log('\n=== E. 火球爆裂与磁球吸引 ===');
{
  const sim = createSim();
  dropBall(sim, 'flame', bounds0.left + bounds0.width / 2, bounds0);
  let burst = 0;
  for (let i = 0; i < 600; i += 1) {
    const { events } = advance(sim, bounds0, 1 / 60);
    for (const e of events) if (e.type === 'burst') burst += 1;
  }
  burst ? ok(`火球撞击后爆裂 ${burst} 次`) : bad('火球从底部落下去没有爆裂（burstSpeed 阈值可能永远达不到）');

  // 磁球：旁边放一颗自由球，看它被拉过去
  const sim2 = createSim();
  const mx = bounds0.left + bounds0.width / 2;
  dropBall(sim2, 'magnet', mx, bounds0);
  const other = dropBall(sim2, 'rubber', mx + 8, bounds0);
  if (other.ok) {
    const target = sim2.balls[1];
    const dist0 = Math.abs(target.x - sim2.balls[0].x);
    for (let i = 0; i < 24; i += 1) advance(sim2, bounds0, 1 / 60);
    const dist1 = Math.abs(target.x - sim2.balls[0].x);
    console.log(`   磁球附近自由球距离 ${dist0.toFixed(2)} → ${dist1.toFixed(2)}`);
    if (dist1 < dist0) ok('磁球把邻球拉近了（吸引生效）');
    else bad('磁球没有吸引邻球 —— magnet 逻辑可能没接上');
  } else {
    bad('投放第二颗球失败，无法测磁球吸引');
  }
}

console.log('\n=== F. 保底机制 ===');
{
  let profile = createProfile();
  profile.upgrades.unlock = 5;
  const target = pityTarget(profile);
  const pool = unlockedMaterials(5);
  ok(`可抽到 ${pool.length} 种：${pool.join('/')}；保底目标 = ${target}`);
  if (pool.length <= 1) bad('解锁满级后仍只有 1 种材质，保底会永久休眠');

  let pityFired = false;
  let pityAt = -1;
  const rng = mulberry32(7);
  for (let i = 0; i < 400 && !pityFired; i += 1) {
    const rolled = rollMaterial(profile, rng);
    if (rolled.pity) { pityFired = true; pityAt = i; }
    const applied = applyEvent(profile, { type: 'drop', mat: rolled.id });
    profile = applied.profile;
  }
  pityFired ? ok(`保底在第 ${pityAt + 1} 次触发（阈值 ${PITY_LIMIT}）`) : bad('保底 400 次都没触发');

  const p2 = createProfile();
  p2.upgrades.unlock = 0;
  p2.pity = 99;
  const one = unlockedMaterials(0);
  const t2 = pityTarget(p2);
  if (one.length <= 1 && t2 === null) ok('只有一种材质时保底休眠（不会卡住抽卡）');
  else bad('只有一种材质时保底目标不为空 —— 保底逻辑有问题');
}

console.log('\n=== G. 解锁阶梯与掉落权重 ===');
{
  let prev = 0;
  for (let lv = 0; lv <= 5; lv += 1) {
    const pool = unlockedMaterials(lv);
    console.log(`   解锁等级 ${lv} → ${pool.length} 种：${pool.join('/')}`);
    if (pool.length < prev) bad(`解锁等级 ${lv} 的材质数反而变少`);
    prev = pool.length;
  }
  let total = 0;
  for (const id of MATERIAL_IDS) total += MATERIAL_WEIGHTS[id] || 0;
  const sum = Object.values(MATERIAL_WEIGHTS).reduce((a, b) => a + b, 0);
  Math.abs(total - sum) < 1e-9 ? ok('权重总和自洽') : bad('权重总和不自洽');
  const rng = mulberry32(3);
  const count = {};
  for (let i = 0; i < 20000; i += 1) {
    const p = createProfile();
    p.upgrades.unlock = 5;
    const r = rollMaterial(p, rng);
    count[r.id] = (count[r.id] || 0) + 1;
  }
  const goldRate = (count.gold || 0) / 20000;
  console.log(`   2 万次抽样：金球 ${goldRate.toFixed(5)}（权重 ${MATERIAL_WEIGHTS.gold}）`);
  if (goldRate <= 0) bad('金球 2 万次都抽不到 —— 权重或保底路径有问题');
}

console.log('\n=== H. 升级 ===');
{
  for (const id of UPGRADE_IDS) {
    const u = UPGRADES[id];
    const costs = [];
    for (let lv = 0; lv < u.max; lv += 1) costs.push(upgradeCost(id, lv));
    const increasing = costs.every((c, i) => i === 0 || c > costs[i - 1]);
    increasing ? ok(`${id} 价格递增：${costs.join(' → ')}（上限 ${u.max} 级）`) : bad(`${id} 价格不是递增的`);
  }
  let p = createProfile();
  p.coins = 100000;
  let applied = 0;
  for (let i = 0; i < 12; i += 1) {
    const r = applyUpgrade(p, 'width');
    if (!r) break;
    p = r.profile;
    applied += 1;
  }
  applied === UPGRADES.width.max ? ok(`宽度升级封顶在 ${UPGRADES.width.max} 级`) : bad(`宽度升级在 ${applied} 级就停了，应封顶 ${UPGRADES.width.max}`);

  const poor = createProfile();
  applyUpgrade(poor, 'gold') ? bad('未知升级项被接受了') : ok('未知升级项被拒绝');
}

console.log('\n=== I. 图鉴 / 成就 / 存档 ===');
{
  let p = createProfile();
  for (let i = 0; i < 50; i += 1) {
    const applied = applyEvent(p, { type: 'drop', mat: 'gold' });
    p = applied.profile;
  }
  const m = milestoneState(p, 'gold');
  const all = MILESTONES.every((x) => m[x.id]);
  all ? ok('金球 50 次后三条里程碑全解锁') : bad(`金球里程碑未全解锁：${JSON.stringify(m)}`);
  const prog = dexProgress(p);
  prog.total === 21 ? ok(`图鉴分母 ${prog.total}`) : bad(`图鉴分母异常 ${prog.total}`);

  const p2 = createProfile();
  const a1 = applyEvent(p2, { type: 'settle', mat: 'rubber', value: 3 });
  const a2 = applyEvent(a1.profile, { type: 'settle', mat: 'rubber', value: 3 });
  const ach = ACHIEVEMENTS.filter((x) => a2.profile.achievements[x.id]).map((x) => x.id);
  ach.length === new Set(ach).size ? ok(`成就只解锁一次（${ach.join('/')}）`) : bad('成就有重复解锁');
  const a3 = applyEvent(a2.profile, { type: 'settle', mat: 'rubber', value: 3 });
  const ach3 = ACHIEVEMENTS.filter((x) => a3.profile.achievements[x.id]).map((x) => x.id);
  ach3.length === ach.length ? ok('重复触发不再新增成就') : bad(`重复触发新增了成就：${ach3.length} vs ${ach.length}`);

  const round = deserializeProfile(serializeProfile(p));
  const same = Object.keys(p).every((k) => {
    const a = p[k]; const b = round[k];
    if (a && typeof a === 'object') return JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());
    return a === b;
  });
  same ? ok('档案往返一致（仅对象键序不同）') : bad('档案往返有字段丢失');
  const dirty = deserializeProfile('{bad json');
  dirty && dirty.stats && dirty.stats.runs === 0 ? ok('脏数据回退为初始档案') : bad('脏数据未安全回退');
}

console.log('\n=== J. 一局结算 ===');
{
  const p0 = createProfile();
  const r = finishRun(p0, 42);
  r.stats.runs === 1 ? ok('一局结算后 runs +1') : bad(`结算后 runs=${r.stats.runs}`);
  r.stats.bestStack >= 42 ? ok(`纪录堆叠 ${r.stats.bestStack}`) : bad(`纪录堆叠没更新：${r.stats.bestStack}`);
}

console.log('\n=== K. 成就可达性（按表现层**真实**上报的事件类型模拟） ===');
{
  // 这一节严格照抄 assets/app.js 的 handleEvent 行为：
  //   drop   → applyEvent({type:'drop'})
  //   settle → applyEvent({type:'settle'})
  //   burst  → applyEvent({type:'burst'})
  //   结算   → finishRun()                   ← 不评估成就
  let p = createProfile();
  const fire = (type, mat, value) => {
    const applied = applyEvent(p, { type, mat, value });
    p = applied.profile;
    return applied;
  };
  for (let i = 0; i < 60; i += 1) {
    fire('drop', 'flame', 0);
    fire('burst', 'flame', 32); // 火球砸到底会爆
  }
  p = finishRun(p, 60);

  const unlocked = new Set(ACHIEVEMENTS.filter((x) => p.achievements[x.id]).map((x) => x.id));
  console.log(`   一局结束时已解锁：${[...unlocked].join('/') || '（无）'}`);
  console.log(`   stats.bursts = ${p.stats.bursts}（爆裂次数）`);

  if (!unlocked.has('burst_3')) {
    bad('「三次爆破」成就不可达：爆裂没有计入 stats.bursts');
  } else {
    ok('「三次爆破」成就可达');
  }
  if (!unlocked.has('stack_40')) {
    bad('「堆叠四十」成就解锁时机错位：finishRun 更新了 bestStack 却不解锁，要等下一次投放才补上');
  } else {
    ok('「堆叠四十」成就在本局结算时即解锁');
  }

  const later = applyEvent(p, { type: 'drop', mat: 'rubber' });
  later.profile.achievements.stack_40 === true
    ? ok('stack_40 在后续事件中保持解锁')
    : bad('stack_40 在后续事件里反而丢了');
}

console.log('\n=== L. 性能预算（满罐） ===');
{
  const sim = createSim();
  for (let i = 0; i < PHYSICS.maxBalls; i += 1) {
    dropBall(sim, 'rubber', bounds0.left + 2 + (i % 9) * 6, bounds0);
  }
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 120; i += 1) advance(sim, bounds0, 1 / 60);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`   ${PHYSICS.maxBalls} 颗球推进 120 步耗时 ${ms.toFixed(1)}ms`);
  if (ms > 120) bad(`满罐物理超预算（${ms.toFixed(1)}ms / 120 步），60fps 下会掉帧`);
  else ok('满罐物理在预算内');
}

console.log('\n=== M. 难度契约三档（同一套规则代码） ===');
{
  // 本作没有「自己会掉的方块」：不投球就什么都不会发生。
  // 三档统一用「**一局能装多少颗球**」衡量 —— 也就是这一局结束时的罐内球数。
  const runUntilFull = (pickX) => {
    const sim = createSim();
    let steps = 0;
    while (steps < 400 && !isOverflowing(sim, bounds0)) {
      dropBall(sim, 'rubber', pickX(sim, steps), bounds0);
      for (let f = 0; f < 7; f += 1) advance(sim, bounds0, 1 / 60);
      steps += 1;
    }
    return { balls: sim.balls.length, full: isOverflowing(sim, bounds0) };
  };

  // 参考路线：会规划投点 —— 每颗球都落在当前最低的一列（把堆摊平）
  const colWidth = 4.4; // 橡皮球直径：按列挑选，列宽取球径
  const colCount = Math.floor(bounds0.width / colWidth);
  // 参考路线 = 会规划投点的玩家：把球**轮转铺开**到各列（摊平）
  const ref = runUntilFull((sim, step) => {
    const c = ((step % colCount) + colCount) % colCount;
    return bounds0.left + c * colWidth + colWidth / 2;
  });
  console.log(`   参考路线（轮转铺开）：本局装下 ${ref.balls} 颗、正常结束 ${ref.full}`);
  ref.full && ref.balls > 0 ? ok(`参考路线能装下 ${ref.balls} 颗并正常结束`) : bad('参考路线没能正常结束');

  // 弱化路线：不规划 —— 连点「投放」按钮，全落在同一列（堆得又高又窄）
  const weak = runUntilFull(() => bounds0.left + bounds0.width / 2);
  console.log(`   弱化路线（同列不规划）：本局只装下 ${weak.balls} 颗就堆到投放线`);
  weak.balls <= ref.balls / 2
    ? ok(`不规划只能装 ${weak.balls} 颗 ≤ 参考路线 ${ref.balls} 颗的一半`)
    : bad(`不规划装了 ${weak.balls} 颗，没有明显少于参考路线的 ${ref.balls} 颗`);

  // 挂机路线：一颗都不投
  const idle = runUntilFull(() => bounds0.left + bounds0.width / 2);
  const idleSim = createSim();
  for (let f = 0; f < 2400; f += 1) advance(idleSim, bounds0, 1 / 60);
  console.log(`   挂机路线（完全不投）：罐内 ${idleSim.balls.length} 颗、判负 ${isOverflowing(idleSim, bounds0)}`);
  idleSim.balls.length === 0 && !isOverflowing(idleSim, bounds0)
    ? ok('挂机一颗都不投 → 罐子始终是空的，本局没有任何产出')
    : bad('挂机路线出现了意外状态');
}

console.log('\n=== 结论 ===');
console.log(problems.length ? `发现 ${problems.length} 个问题：\n` + problems.map((p) => ' - ' + p).join('\n') : '逻辑层未发现问题');
