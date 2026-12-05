#!/usr/bin/env node
/**
 * 总门禁（gate）
 *
 * 一票否决：任何一项不过 → 退出码 1，本轮不得交付、**不得开始下一款游戏**。
 *
 * 依次执行：
 *   1. 静态代码审查      scripts/review.mjs（仓库特有规则：资源 / 密钥 / 残留 / 禁止 CDN）
 *   1b. ESLint            通用 JS 规则（npx eslint scripts games）
 *   2. 立项/设计/计划评审 scripts/design-review.mjs
 *   3. 功能追溯矩阵      scripts/feature-trace.mjs
 *   4. 全量测试          scripts/run-tests.mjs
 *   4b. 静态体检         scripts/static-sweep.mjs（i18n 键 / DOM id 自洽）
 *   4c. 过门禁后自查     docs/audit/<slug>.postgate.audit.browser.mjs（浏览器实证）
 *   4e. 美术表现力        scripts/art-review.mjs（第 9 道闸门：色板 / 截图 / 规则只有一份）
 *   4f. 第 9 道闸门自测   scripts/art-review.mjs --selftest（坏样本自证）
 *   5. 验收记录核对      docs/acceptance.md 覆盖全部功能 ID
 *   6. 追踪表一致性      games/ 下的项目必须在 TRACKER.md 登记；
 *                       标记为「已交付」的项目必须全部通过以上检查
 *
 * 用法：
 *   node scripts/gate.mjs                 # 全仓门禁
 *   node scripts/gate.mjs games/foo-bar   # 只门禁指定游戏（仍会跑全仓测试）
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { classifyGame } from './lib/game-state.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function run(script, args = []) {
  return new Promise((resolve) => {
    // script 可以是 scripts/ 下的相对名，也可以是仓库内的绝对路径
    const target = path.isAbsolute(script) ? script : path.join(here, script);
    const child = spawn('node', [target, ...args], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}

function check(label, ok, detail = '') {
  const mark = ok ? '✓' : '✗';
  console.log(`  ${mark} ${label}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

/**
 * 跑 ESLint（通用 JS 规则）。
 *
 * 用仓库本地安装的那一份（node_modules/eslint），不联网、不走 npx。
 * 没装依赖时**明确判失败**并提示 npm install —— 静默跳过等于没有这道闸门。
 */
function runEslint() {
  return new Promise((resolve) => {
    const bin = path.join(repoRoot, 'node_modules', 'eslint', 'bin', 'eslint.js');
    if (!existsSync(bin)) {
      resolve({ code: 1, out: '未安装 ESLint：请先跑 npm install（总门禁需要它）' });
      return;
    }
    const child = spawn(process.execPath, [bin, 'scripts', 'games'], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}

/** 限并发的任务池：浏览器自查很吃内存，不能一次全开；但串行又太慢。 */
async function runPool(items, limit, worker) {
  const results = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const targets = process.argv.slice(2);
  const entries = await readdir(path.join(repoRoot, 'games'), { withFileTypes: true });
  const allGames = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();

  const scope = targets.length
    ? targets.map((t) => path.basename(path.resolve(t)))
    : allGames;

  console.log('════════ 总门禁 ════════\n');
  let passed = true;

  // ── 状态分类 ────────────────────────────────────────────────
  // 两类合法的中间状态，2026-12-02 起被显式承认：
  //   ① planned（已立项未实现）：只有 docs/，还没写代码 —— 实现类检查对它不适用
  //   ② frozen（已交付已冻结）：存量游戏被明确冻结，不再维护 —— **不阻塞新开发**
  const gameState = new Map();
  for (const slug of allGames) {
    const st = await classifyGame(path.join(repoRoot, 'games', slug));
    gameState.set(slug, st.state);
  }

  // TRACKER 登记表要早读：冻结状态与「已交付」判定都要用它。
  let trackerText = '';
  try {
    trackerText = await readFile(path.join(repoRoot, 'TRACKER.md'), 'utf8');
  } catch {
    /* 读不到则跳过 */
  }

  const registered = new Set();
  const delivered = new Set();
  const frozen = new Set();
  for (const line of trackerText.split('\n')) {
    const m = line.match(/^\|\s*\d+\s*\|[^|]*\|[^|]*\|[^|]*\|\s*`games\/([^/]+)\/`/);
    if (!m) continue;
    registered.add(m[1]);
    // 「已交付（已冻结）」要先判，否则它会被 /已交付/ 误当成在役的已交付项目。
    if (/已交付（已冻结）/.test(line)) frozen.add(m[1]);
    else if (/已交付/.test(line)) delivered.add(m[1]);
  }

  // 1. 静态代码审查
  const review = await run('review.mjs', targets);
  passed = check('静态代码审查', review.code === 0) && passed;
  if (review.code !== 0) console.log(review.out.split('\n').map((l) => `      ${l}`).join('\n'));

  // 1b. ESLint（通用 JS 规则）—— 与 review.mjs 分工：那边管仓库特有规矩，这边管 JS 本身
  const eslint = await runEslint();
  passed = check('ESLint（通用 JS 规则）', eslint.code === 0,
    eslint.code === 0 ? '0 problems' : '见下方输出') && passed;
  if (eslint.code !== 0) {
    console.log(eslint.out.split('\n').slice(-25).map((l) => `      ${l}`).join('\n'));
  }

  // 2. 立项 / 设计 / 计划评审
  const design = await run('design-review.mjs', targets);
  passed = check('立项评审 + 设计文档 + 开发计划', design.code === 0) && passed;
  if (design.code !== 0) console.log(design.out.split('\n').map((l) => `      ${l}`).join('\n'));

  // 3. 功能追溯矩阵
  const trace = await run('feature-trace.mjs', targets);
  passed = check('功能追溯矩阵（设计 ↔ 实现 ↔ 测试 ↔ 验收）', trace.code === 0) && passed;
  if (trace.code !== 0) console.log(trace.out.split('\n').map((l) => `      ${l}`).join('\n'));

  // 4. 全量测试
  const tests = await run('run-tests.mjs');
  const activeForTests = allGames.filter((g) => gameState.get(g) !== 'planned' && !frozen.has(g));
  passed = check('全量测试', tests.code === 0,
    activeForTests.length
      ? `在役 ${activeForTests.length} 款：${activeForTests.join(', ')}`
      : '当前无在役游戏（存量 7 款已冻结，新立项开工后恢复）') && passed;
  if (tests.code !== 0) {
    // 失败时只打最后 25 行会把「哪个项目挂了、哪条用例挂了」截掉 ——
    // 实测因此白跑了一轮定位。改成：**先把失败行单独拎出来**，再附上尾部输出。
    const lines = tests.out.split('\n');
    const failLines = lines.filter((l) => /✗ .*测试未通过|^not ok/.test(l));
    if (failLines.length) {
      console.log('      ── 失败的项目 / 用例 ──');
      console.log(failLines.map((l) => `      ${l}`).join('\n'));
    }
    console.log(lines.slice(-40).map((l) => `      ${l}`).join('\n'));
  }

  // 4b. 静态体检：i18n 键与 DOM id 的「静默失效」
  // 这两类洞不会让任何测试变红，只会让界面上出现 "undefined" 或某个数字悄悄不动，
  // 所以必须单独设一道闸门（扫描器自带坏样本自测，证明自己抓得到东西）。
  const sweep = await run('static-sweep.mjs');
  passed = check('静态体检（i18n 键 / DOM id 自洽）', sweep.code === 0) && passed;
  if (sweep.code !== 0) console.log(sweep.out.split('\n').slice(-20).map((l) => `      ${l}`).join('\n'));

  // 4c. 过门禁后的结构性空洞自查（浏览器实证）
  // 这一步是仓库自己的规矩（「每款游戏过门禁后必做一遍」）：
  // 2026-11-30 那一轮自查就在 7 款里抓出 5 条真缺陷，
  // 全都是机器闸门看不见的（成就解锁了但列表不刷新、纪录面板停在旧数据、
  // 切语言后卡面还停在旧语言……）。所以它必须由闸门强制，不能靠自觉。
  const postgateMissing = [];
  const postgateFailed = [];
  const toRun = [];
  for (const slug of allGames) {
    // 已立项未实现 → 还没有实现可查；已冻结 → 按决定不再维护，不阻塞新开发。
    if (gameState.get(slug) === 'planned' || frozen.has(slug)) continue;
    const script = path.join(repoRoot, 'docs', 'audit', `${slug}.postgate.audit.browser.mjs`);
    try {
      await readFile(script);
    } catch {
      postgateMissing.push(slug);
      continue;
    }
    if (!scope.includes(slug)) continue; // 只跑本次门禁范围内的游戏
    toRun.push({ slug, script });
  }
  // 并发上限 2：本机只有 2 个 CPU 核，每个自查脚本都要起一个 chromium，
  // 开太多会互相抢 CPU，把页面帧率拖到 2fps 以下 —— 而 headless 软渲染本来就只有 ~4fps，
  // 帧率一低，游戏钟就跟不上真实时间（「等时限走完」那种用例会假超时）。
  //
  // ripple-song 用的是 swiftshader 软件渲染（WebGL2），最吃 CPU，
  // 所以让它**独占机器**先跑完，其余的再两两并行。
  const QUIET = ['ripple-song'];
  const quietJobs = toRun.filter((j) => QUIET.includes(j.slug));
  const restJobs = toRun.filter((j) => !QUIET.includes(j.slug));

  const runPostgate = async ({ slug, script }) => {
    const r = await run(script);
    if (r.code !== 0) {
      postgateFailed.push(slug);
      console.log(`   ── ${slug} ──`);
      console.log(r.out.split('\n').filter((l) => l.includes('✗') || l.includes('发现')).map((l) => `      ${l}`).join('\n'));
    } else {
      console.log(`      ✓ ${slug}`);
    }
  };

  for (const job of quietJobs) await runPostgate(job);
  await runPool(restJobs, 2, runPostgate);
  passed = check('过门禁后自查（浏览器实证）', postgateFailed.length === 0,
    postgateFailed.length ? `不通过：${postgateFailed.join(', ')}` : `范围内 ${toRun.length} 款全部通过`) && passed;
  const activeGames = allGames.filter((g) => gameState.get(g) !== 'planned' && !frozen.has(g));
  passed = check('每款在役游戏都有过门禁后自查脚本', postgateMissing.length === 0,
    postgateMissing.length ? `缺少：${postgateMissing.join(', ')}` : `${activeGames.length} 款齐全`) && passed;

  // 4d. 工具自测：状态分类逻辑必须用坏样本自证（抓得住该抓的）
  // 这一步跑的是 scripts/lib/game-state.test.mjs —— 它证明「已立项未实现」会被跳过、
  // 「已交付（已冻结）」不会被误算成在役已交付。校验器自己不证明自己抓得到东西，
  // 等于没有校验器（2026-12-02 补上）。
  const toolSelfTest = await run('lib/game-state.test.mjs', ['--test']);
  passed = check('门禁工具自测（坏样本自证）', toolSelfTest.code === 0,
    toolSelfTest.code === 0 ? '7/7 通过' : '自测未通过') && passed;

  // 4e. 美术表现力（第 9 道闸门）：色板落地 / 4 张截图不是纯色 / 规则只有一份。
  // 「好不好看」机器判不了，由人按 7 维评分卡打分（docs/acceptance.md）；
  // 这一道管的是机器判得了的那部分。
  const art = await run('art-review.mjs', targets);
  passed = check('美术表现力（色板 / 截图 / 规则只有一份）', art.code === 0,
    art.code === 0 ? '色板外颜色 0 处，截图非纯色' : '见下方输出') && passed;
  if (art.code !== 0) {
    console.log(art.out.split('\n').slice(-25).map((l) => `      ${l}`).join('\n'));
  }

  // 4f. 第 9 道闸门自测：坏样本必须被抓出来
  // （纯色截图 / 缺色板的 art-direction / 把渲染写进 logic.js / 色板外的颜色）
  const artSelfTest = await run('art-review.mjs', ['--selftest']);
  passed = check('第 9 道闸门自测（坏样本自证）', artSelfTest.code === 0,
    artSelfTest.code === 0 ? '4 个坏样本全部被抓，合格样本通过' : '自测未通过') && passed;
  if (artSelfTest.code !== 0) {
    console.log(artSelfTest.out.split('\n').map((l) => `      ${l}`).join('\n'));
  }

  // 5 + 6. 追踪表一致性：games/ 必须在 TRACKER.md 登记；「已交付」必须过门禁
  // （registered / delivered / frozen 已在开头读过 TRACKER 时解析好）
  const unregistered = allGames.filter((g) => !registered.has(g));
  passed = check('追踪表登记完整', unregistered.length === 0,
    unregistered.length ? `未登记: ${unregistered.join(', ')}` : `${allGames.length} 款均已登记`) && passed;

  // 作用域内的「已交付」项目必须全部通过门禁。
  // 指定了游戏时只检查该游戏；全仓模式下检查所有已交付项目。
  const deliveredInScope = [...delivered].filter((g) => scope.includes(g));
  const deliveredNotPassed = deliveredInScope.filter(
    () => design.code !== 0 || trace.code !== 0 || tests.code !== 0,
  );
  passed = check('标记为「已交付」的项目均通过门禁', deliveredNotPassed.length === 0,
    deliveredNotPassed.length ? `未通过: ${deliveredNotPassed.join(', ')}` : `${deliveredInScope.length} 款已交付项目均达标`) && passed;

  // 7. 已立项未实现的项目：只要求立项评审通过（那是开工前的那道门）。
  //    这一项让「立项阶段」成为一个**被机器承认的合法状态**，而不是被当成半成品。
  const plannedGames = allGames.filter((g) => gameState.get(g) === 'planned');
  const plannedMissingDocs = [];
  for (const slug of plannedGames) {
    for (const doc of ['proposal.md', 'design.md', 'plan.md']) {
      try {
        await readFile(path.join(repoRoot, 'games', slug, 'docs', doc));
      } catch {
        plannedMissingDocs.push(`${slug}/${doc}`);
      }
    }
  }
  passed = check('已立项未实现的项目三份文档齐全', plannedMissingDocs.length === 0,
    plannedMissingDocs.length
      ? `缺少：${plannedMissingDocs.join(', ')}`
      : plannedGames.length
        ? `${plannedGames.length} 款已立项（${plannedGames.join(', ')}）—— 开工前只要求过立项评审`
        : '无') && passed;

  if (plannedGames.length) {
    console.log(`      ⏭ 已立项未实现（跳过实现类检查）：${plannedGames.join(', ')}`);
  }
  if (frozen.size) {
    console.log(`      ⏭ 已交付已冻结（按决定不再维护，不阻塞新开发）：${[...frozen].join(', ')}`);
  }

  console.log('');
  if (passed) {
    console.log('✓ 总门禁通过。');
    console.log('  → 允许交付当前游戏，并允许开始下一款。');
    process.exit(0);
  }
  console.log('✗ 总门禁未通过。');
  console.log('  → 本轮不得交付，**不得开始下一款游戏**。请先修复上述问题。');
  process.exit(1);
}

main().catch((err) => {
  console.error('门禁自身出错：', err);
  process.exit(2);
});
