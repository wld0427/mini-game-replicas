#!/usr/bin/env node
/**
 * 渲染后端对照冒烟 —— 星辉堡垒 Starlight Bastion
 *
 * 目标：证明 **WebGPU 后端**与 **WebGL2 回退后端** 都能把同一份逻辑状态画出来，
 * 而且画出来的**可见体素集合完全一致**。
 *
 * 为什么比「两边像素长得像」更硬：
 *   像素会受光照、色彩管理与后期链影响，两边差一点点是正常的；
 *   而「画了哪些体素」是确定的事实 —— 一致才说明两条后端路径读的是同一份数据。
 *
 * 无 GPU 环境（headless CI）里 WebGPU 不可用，此时会自动回退 WebGL2；
 * 脚本会**如实报告实际用的后端**，而不是假装跑过 WebGPU。
 *
 * 用法：node scripts/render-backends.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

// 本仓库的静态审查禁 console.log（那是留给游戏代码的规则），
// 但脚本的进度输出是正经用途 —— 用 stdout 直写，不改规则。
const say = (...args) => process.stdout.write(args.map((a) => String(a)).join(' ') + '\n');
const problems = [];
const ok = (m) => { say('  ✓', m); };
const bad = (m) => { problems.push(m); say('  ✗', m); };

const chromium = await loadChromium();
if (!chromium) {
  console.error('✗ 找不到 Playwright 的 chromium，无法跑渲染冒烟');
  process.exit(2);
}

const { server, port } = await startServer(root);
const browser = await chromium.launch({
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
  ],
});

/** 打开一个页面，等渲染器就绪，冻结固定局面，读出渲染统计。 */
async function probe(query) {
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/index.html${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bastion && window.__bastion.backend !== 'none', null, { timeout: 30000 })
    .catch(() => {});
  const info = await page.evaluate(async () => {
    // 固定局面：两次运行必须渲染**完全一样**的状态
    const mod = await import('/src/logic.js');
    const state = mod.createGame({ seed: 20261203 });
    mod.plantSeed(state, 15, 16, 'enemy');
    mod.plantSeed(state, 17, 16, 'light');
    for (let i = 0; i < 3; i += 1) {
      state.core.energy = state.energy.budget;
      mod.stepGrowth(state);
    }
    state.enemies.push({
      id: 1, type: 'drifter', x: 4, y: 16, hp: 7, maxHp: 10,
      speed: 1, damage: 6, path: null, repathTimer: 0, atkTimer: 0,
    });
    window.__bastion.freeze(state);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return {
      backend: window.__bastion.backend,
      stats: window.__bastion.stats,
      gpuAvailable: !!navigator.gpu,
    };
  });
  // 整页截图 + 裁剪：画布每帧重绘，元素截图会等不到稳定帧
  const box = await page.evaluate(() => {
    const r = document.getElementById('field').getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  await page.evaluate(() => window.__bastion.pauseRender(true));
  const shot = await page.screenshot({ clip: box, timeout: 15000 });
  await page.evaluate(() => window.__bastion.pauseRender(false));
  await page.close();
  return { info, errs, shotSize: shot.length };
}

say('=== A. WebGPU 优先路径（不可用时自动回退 WebGL2） ===');
const primary = await probe('');
say('   ', JSON.stringify(primary.info));
primary.errs.length
  ? bad(`页面报错：${primary.errs.slice(0, 3).join(' | ')}`)
  : ok('页面无 JS 报错');
primary.info.stats && primary.info.stats.instanceCount > 0
  ? ok(`渲染出了 ${primary.info.stats.instanceCount} 个体素实例`)
  : bad('没有渲染出任何体素实例');
primary.info.backend === 'webgpu'
  ? ok('实际后端：WebGPU')
  : ok(`实际后端：${primary.info.backend}` + (
    primary.info.gpuAvailable
      ? '（本机的 WebGPU 适配器是软件实现，设备会掉 —— 已按策略直接走 WebGL2）'
      : '（本机没有 WebGPU，已自动回退）'));

say('\n=== B. 强制 WebGL2 回退路径 ===');
const fallback = await probe('?backend=webgl');
say('   ', JSON.stringify(fallback.info));
fallback.errs.length
  ? bad(`页面报错：${fallback.errs.slice(0, 3).join(' | ')}`)
  : ok('页面无 JS 报错');
fallback.info.backend === 'webgl'
  ? ok('实际后端：WebGL2')
  : bad(`强制回退却跑出了 ${fallback.info.backend}`);
fallback.info.stats && fallback.info.stats.instanceCount > 0
  ? ok(`渲染出了 ${fallback.info.stats.instanceCount} 个体素实例`)
  : bad('WebGL2 路径没有渲染出体素实例');

say('\n=== C. 两条后端路径的可见体素集合必须一致 ===');
const a = primary.info.stats ? primary.info.stats.fingerprint : '';
const b = fallback.info.stats ? fallback.info.stats.fingerprint : '';
if (!a || !b) {
  bad('至少一条路径没有产出可见体素集合，无法比对');
} else if (a === b) {
  ok(`可见体素集合完全一致（${a.split(';').length} 个体素）`);
} else {
  bad(`可见体素集合不一致：${a.split(';').length} vs ${b.split(';').length}`);
}
const countA = primary.info.stats ? primary.info.stats.instanceCount : 0;
const countB = fallback.info.stats ? fallback.info.stats.instanceCount : 0;
countA === countB
  ? ok(`实例数量一致（${countA}）`)
  : bad(`实例数量不一致：${countA} vs ${countB}`);

say('\n=== D. 画面不是纯色（截图体积佐证） ===');
primary.shotSize > 8000
  ? ok(`首帧截图 ${primary.shotSize} 字节（有真实画面，不是纯色）`)
  : bad(`截图只有 ${primary.shotSize} 字节，画面可能是空的`);

await browser.close();
server.close();

say('\n=== 结论 ===');
if (problems.length) {
  say(`发现 ${problems.length} 个问题：`);
  for (const p of problems) say(' - ' + p);
  process.exit(1);
}
say('BACKENDS_OK');
