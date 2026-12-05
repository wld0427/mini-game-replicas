#!/usr/bin/env node
/**
 * 星辉堡垒 Starlight Bastion —— 阶段 4 截图工具
 *
 * 产出 4 张截图（美术表现力基线第四节）：桌面首屏 / 桌面对局中 / 移动首屏 / 移动对局中。
 *
 * 怎么保证截图是「真实画面」而不是摆拍：
 *   · 局面由**逻辑层**构造（`L.createGame` / `plantSeed` / `stepGrowth` / `advance`），
 *     规则仍然只有一份，脚本不自己造局面；
 *   · 画面由页面自己的渲染循环画（`freeze` 之后照常 render），脚本只负责按下快门；
 *   · 首屏截的是**玩家真能走到的布防局面**（种了核、还没开战），不是摆出来的热闹。
 *
 * 软渲染（swiftshader）下的三个坑，都是实测踩出来的：
 *   ① rAF 照样 60fps，但 GPU 进程在排队 —— 截图会卡十几秒甚至超时。
 *      所以一进页面就 `pauseRender(true)` 停止排帧，截之前再用 `readPixels`
 *      同步等 GPU 把队列清空。
 *   ② 事件队列只在下一次 `frame()` 里被消费，而渲染暂停时 `pushFx` 会被跳过
 *      —— 事件被取走却没人画。所以「冻结 → 放开渲染 → 跑一帧 → 停画」必须放进
 *      同一个 evaluate，中间不能有帧插进来。
 *   ③ 光束只活 170ms，软渲染下一帧要 ~250ms —— 只能等一帧，等第二帧它们就灭了。
 *
 * 用法：cd games/starlight-bastion && node scripts/shots.mjs
 *       node scripts/shots.mjs --only desktop-combat,mobile-combat
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer, loadChromium } from '../test/helpers.mjs';

// 本仓库的静态审查禁 console.log（那是留给游戏代码的规则），
// 但截图脚本的进度输出是正经用途 —— 用 stdout 直写，不改规则。
// 与 scripts/render-backends.mjs 同一套做法。
const say = (...args) => process.stdout.write(args.map((a) => String(a)).join(' ') + '\n');

const here = path.dirname(fileURLToPath(import.meta.url));
const gameDir = path.resolve(here, '..');
const outDir = path.join(gameDir, 'docs', 'shots');

/** 两种机位：桌面（1280×900）与手机（390×844 @2x）。 */
const VIEWPORTS = [
  { key: 'desktop', width: 1280, height: 900, deviceScaleFactor: 1 },
  { key: 'mobile', width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
];

/** 两种局面：首屏（布防阶段）与对局中（场上有敌人、炮体在开火）。 */
const SCENES = ['idle', 'combat'];

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

/**
 * 在页面里用逻辑层造一个局面 → 冻结 → 放开渲染跑一帧 → 停画。
 *
 * 这三步必须放在**同一个 evaluate** 里：中间只要隔一帧，
 * 事件队列就会被那一帧取走，而那一帧渲染是暂停的 → 特效永远画不出来。
 *
 * @param {import('playwright').Page} page
 * @param {'idle'|'combat'} scene
 */
async function stageScene(page, scene) {
  return page.evaluate((kind) => new Promise((resolve) => {
    const b = window.__bastion;
    const L = b.logic;
    const state = L.createGame({ seed: 20261203 });

    if (kind === 'idle') {
      // 真实的布防局面：玩家在晶核四周种了四枚核，还没开战。
      //
      // 刻意不调 stepGrowth：生长只发生在开战后（规则如此），布防阶段场上只有
      // 晶核 + 生长核 + 下一轮的半透明预览。之前为了热闹在布防阶段手动长了几轮，
      // 结果是一屏「断电炮体」—— 那个局面玩家根本走不到，截出来等于骗人。
      for (const [x, y, pref] of [[15, 16, 'light'], [17, 16, 'vein'], [16, 15, 'high'], [16, 17, 'enemy']]) {
        L.plantSeed(state, x, y, pref);
      }
      L.drainEvents(state);
    } else {
      // 对局中：两枚核（向光 + 向矿脉）长 8 轮的堡垒。
      //
      // 为什么不是四枚：实测四枚核的堡垒有 19 座炮体，敌人一出生就被集火秒掉，
      // 场上同时最多只有 1 个敌人 —— 截出来的「对局中」根本没有交战。
      // 两枚核的堡垒才有得打（参数是在 Node 里用同一份逻辑层扫出来的）。
      for (const [x, y, pref] of [[15, 16, 'light'], [17, 16, 'vein']]) {
        L.plantSeed(state, x, y, pref);
      }
      for (let i = 0; i < 8; i += 1) {
        state.core.energy = state.energy.budget;
        L.stepGrowth(state);
      }
      L.startBattle(state);
      // 推进 405 步（第 3 波）：场上 4 个敌人 —— 2 个游走体（方块）+ 2 个幽灵（尖刺），
      // 这一步有 2 发炮击 + 1 次击杀，所以画面上有敌人、有光束、有爆点。
      //
      // 逻辑层是确定性的（固定种子 PRNG，不碰时间）：同种子 + 同操作序列 → 同一步局面。
      // 每一步先清空事件队列再推进，冻结时队列里就只剩「最后这一步发生了什么」。
      // 波间必须选强化才继续推进（规则如此），这里替玩家选第一项。
      for (let i = 0; i < 405; i += 1) {
        if (state.combat.phase === 'wave-clear' && state.upgrades.offered.length > 0) {
          L.applyUpgrade(state, state.upgrades.offered[0]);
        }
        L.drainEvents(state);
        L.advance(state, 0.1);
      }
    }

    const info = {
      phase: state.combat.phase,
      wave: state.waves.index,
      voxels: state.voxels.size,
      enemies: state.enemies.length,
      preview: L.previewGrowth(state).count,
      coreHp: state.core.hp,
    };
    b.freeze(state);
    // 放开渲染 → 等一帧（这一帧里消费事件、画出来）→ 立刻停画
    b.pauseRender(false);
    requestAnimationFrame(() => {
      b.pauseRender(true);
      resolve(info);
    });
  }), scene);
}

/** 同步等 GPU 进程把排队的命令全部执行完（readPixels 是同步的）。 */
async function drainGpu(page) {
  return page.evaluate(() => {
    const canvas = document.getElementById('field');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return true;
  });
}

async function main() {
  const only = arg('--only');
  const onlySet = only ? new Set(only.split(',')) : null;
  const chromium = await loadChromium();
  if (!chromium) {
    console.error('✗ 找不到 Playwright（本地或全局都没有）');
    process.exit(2);
  }
  await mkdir(outDir, { recursive: true });
  const { server, port } = await startServer(gameDir);
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });

  let failed = false;
  const t0 = Date.now();
  const lap = (label) => say(`  · ${label} (+${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  try {
    for (const viewport of VIEWPORTS) {
      // --only 只点名了某个机位时，另一个机位连页面都不要开（开页面本身就要十几秒）
      if (onlySet && ![...onlySet].some((name) => name.startsWith(viewport.key))) continue;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.deviceScaleFactor,
        isMobile: !!viewport.isMobile,
        hasTouch: !!viewport.hasTouch,
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__bastion && window.__bastion.view, null, { timeout: 120000 });
      // 关掉简报遮罩：它盖住整个战场，截图信息量太低
      await page.click('#briefing-start');
      // 立刻停画：别让 GPU 队列在后台越排越长
      await page.evaluate(() => window.__bastion.pauseRender(true));
      await drainGpu(page);
      lap(`${viewport.key} 页面就绪`);

      for (const scene of SCENES) {
        const name = `${viewport.key}-${scene}`;
        if (onlySet && !onlySet.has(name)) continue;
        const info = await stageScene(page, scene);
        lap(`${name} 局面已冻结并画出一帧`);
        await page.evaluate(() => window.scrollTo(0, 0));
        const drained = await drainGpu(page);
        const clip = { x: 0, y: 0, width: viewport.width, height: viewport.height };
        const buffer = await page.screenshot({ clip, timeout: 60000 });
        const file = path.join(outDir, `${name}.png`);
        await writeFile(file, buffer);
        const fx = await page.evaluate(() => {
          const stats = window.__bastion.stats;
          return stats && stats.fx ? { beams: stats.fx.beams, bursts: stats.fx.bursts } : null;
        });
        say(`✓ ${name}.png  ${(buffer.length / 1024).toFixed(0)} KB  `
          + `阶段=${info.phase} 波次=${info.wave} 体素=${info.voxels} 敌人=${info.enemies} `
          + `预览=${info.preview} 晶核=${info.coreHp} 特效=${JSON.stringify(fx)} 排空=${drained}`);
        if (errors.length) {
          failed = true;
          say(`  ✗ 页面报错：${errors.slice(0, 3).join(' | ')}`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('截图脚本出错：', err);
  process.exit(2);
});
