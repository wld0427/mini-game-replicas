/**
 * 截图工具 —— 把某个游戏的画面截成 PNG。
 *
 * 为什么要有它：交付验收要求「**实际截桌面 + 移动两张图并看过**」。
 * 截图不是装饰，是判断「这一屏好不好看」的唯一依据 ——
 * 文本描述永远说不清「画面左边 60% 是黑的」这种问题。
 *
 * 用法：
 *   node scripts/shoot.mjs <slug> <输出.png> [选项]
 *
 * 选项：
 *   --mobile            用移动端视口（390×844，触摸）
 *   --wait <毫秒>        截图前等待（默认 1200）
 *   --click <选择器>     截图前点一下（例如 #start-btn）
 *   --press <按键>       截图前按一下（例如 ArrowRight，可重复）
 *   --width/--height     覆盖视口尺寸
 *   --full               整页截图（默认只截视口）
 *
 * 例：
 *   node scripts/shoot.mjs ripple-song games/ripple-song/docs/shots/desktop.png
 *   node scripts/shoot.mjs ripple-song /tmp/m.png --mobile --wait 2000
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { startServer, loadChromium } from '../games/ripple-song/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

const args = process.argv.slice(2);
const slug = args[0];
const outPath = args[1];
if (!slug || !outPath) {
  console.error('用法：node scripts/shoot.mjs <slug> <输出.png> [--mobile] [--wait ms] [--click sel] [--press key]');
  process.exit(2);
}

const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const allValues = (name) => args.reduce((acc, a, i) => (a === `--${name}` ? [...acc, args[i + 1]] : acc), []);

const mobile = flag('mobile');
const width = Number(value('width', mobile ? 390 : 1280));
const height = Number(value('height', mobile ? 844 : 900));
const waitMs = Number(value('wait', 1200));
const clickSel = value('click', '');
const pressKeys = allValues('press');
const solve = flag('solve');

const root = path.join(repoRoot, 'games', slug);
const chromium = await loadChromium();
if (!chromium) {
  console.error('找不到 playwright');
  process.exit(2);
}

const { server, port } = await startServer(root);
const browser = await chromium.launch({
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({
  viewport: { width, height },
  isMobile: mobile,
  hasTouch: mobile,
  locale: 'zh-CN',
  deviceScaleFactor: 1,
});
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
await page.waitForTimeout(waitMs);
if (clickSel) {
  await page.click(clickSel).catch((e) => console.error(`点击 ${clickSel} 失败：${e.message.split('\n')[0]}`));
  await page.waitForTimeout(Number(value('after', 1500)));
}
for (const key of pressKeys) {
  await page.keyboard.press(key);
  await page.waitForTimeout(120);
}

// --solve：把波源挪到第 0 关的标准解（用游戏自己的逻辑层算，不作弊）
if (solve) {
  const plan = await page.evaluate(async () => {
    const mod = await import('/src/logic.js');
    const lv = mod.createLevel(20261127, 0);
    return { dx: lv.solution.x - lv.start.x, dy: lv.solution.y - lv.start.y };
  });
  const horiz = plan.dx >= 0 ? 'ArrowRight' : 'ArrowLeft';
  const vert = plan.dy >= 0 ? 'ArrowDown' : 'ArrowUp';
  for (let i = 0; i < Math.abs(plan.dx); i += 1) await page.keyboard.press(horiz);
  for (let i = 0; i < Math.abs(plan.dy); i += 1) await page.keyboard.press(vert);
  console.log(`   已把波源挪到标准解（${plan.dx}, ${plan.dy}）`);
  await page.waitForTimeout(Number(value('after', 3000)));
}

await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
await page.screenshot({ path: path.resolve(outPath), fullPage: flag('full') });

const stats = await page.evaluate(() => ({
  title: document.title,
  errors: window.__errors || null,
}));
console.log(`已截图：${path.resolve(outPath)}（${width}×${height}${mobile ? ' 移动端' : ''}）`);
if (errs.length) console.log(`页面报错 ${errs.length} 条：\n  ${errs.join('\n  ')}`);
else console.log('页面零报错');
void stats;

await browser.close();
server.close();
