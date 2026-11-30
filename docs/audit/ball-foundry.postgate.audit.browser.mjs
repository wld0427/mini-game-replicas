/**
 * 过门禁后的结构性空洞自查 — Ball Foundry 落球坊（浏览器）
 *
 * 审计脚本（tetra 之外的通用排查法）要问四件事：
 *   1. 计数器有阈值，却没有任何路径能把它攒到阈值
 *   2. 事件入口写了，但触发前提不成立
 *   3. 功能实现了，但入口 / 提示不存在
 *   4. 只断言了函数行为，没断言玩家能走到那一步
 *
 * 这一轮专门查**审计脚本没覆盖到的玩家路径**：工坊升级、自动投放器、材质池、
 * 成就、图鉴里程碑、三语切换、清空罐子。
 *
 * 用法：node docs/audit/ball-foundry.postgate.audit.browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, loadChromium } from '../../games/ball-foundry/test/helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../games/ball-foundry');

const chromium = await loadChromium();
const { server, port } = await startServer(root);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const ok = (m) => console.log('  ✓', m);
const bad = (m) => { problems.push(m); console.log('  ✗', m); };

const STORAGE_KEY = 'ball-foundry-profile-v1';

/** 造一份「有材料可玩」的档案：全部材质解锁 + 足够铜钱。 */
function seedProfile() {
  const codex = {};
  for (const id of ['rubber', 'iron', 'sticky', 'glass', 'flame', 'magnet', 'gold']) {
    codex[id] = { dropped: 0, settled: 0, value: 0 };
  }
  codex.rubber = { dropped: 12, settled: 12, value: 36 }; // 够解锁「常客」里程碑
  return {
    version: 1,
    coins: 99999,
    totalEarned: 99999,
    upgrades: { width: 0, height: 0, dropper: 0, unlock: 5 },
    codex,
    achievements: {},
    stats: { games: 0, balls: 0, settled: 0, bursts: 0, bestCoins: 0, bestStack: 0 },
    pity: 0,
  };
}

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [STORAGE_KEY, JSON.stringify(seedProfile())],
  );
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForSelector('#field-svg');
  page.__errs = errs;
  return page;
}

console.log('=== A. 图鉴里程碑：投放满 12 次的材质应点亮「常客」 ===');
{
  const page = await newPage();
  const chips = await page.evaluate(() => Array.from(
    document.querySelectorAll('#codex .codex-item'),
  ).map((item) => ({
    name: item.querySelector('.codex-name')?.textContent?.trim() || '',
    on: Array.from(item.querySelectorAll('.mile')).filter((m) => m.classList.contains('on')).length,
    labels: Array.from(item.querySelectorAll('.mile')).map((m) => m.textContent.trim()),
  })));
  const rubber = chips.find((c) => c.name.includes('橡皮'));
  console.log('   ', JSON.stringify(rubber));
  rubber && rubber.on >= 2
    ? ok(`橡皮球已点亮 ${rubber.on} 条里程碑（投满 12 次 → 常客解锁）`)
    : bad(`投满 12 次的橡皮球只点亮 ${rubber?.on} 条里程碑，徽标没有反映进度`);
  const others = chips.filter((c) => c.on > 0).length;
  others === 1 ? ok('未投放过的材质没有误亮里程碑') : bad(`${others} 种材质亮了里程碑，未投放的材质不该亮`);
  await page.context().close();
}

console.log('\n=== B. 工坊升级：买「加宽容器」后罐子要真的变宽 ===');
{
  const page = await newPage();
  const before = await page.evaluate(() => ({
    viewBox: document.getElementById('field-svg').getAttribute('viewBox'),
    canW: Number(document.getElementById('can').getAttribute('width')),
  }));
  await page.click('#shop [data-upgrade="width"]');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    viewBox: document.getElementById('field-svg').getAttribute('viewBox'),
    canW: Number(document.getElementById('can').getAttribute('width')),
    lv: document.querySelector('#shop [data-upgrade="width"]')?.closest('.shop-item')?.querySelector('.shop-lv')?.textContent?.trim(),
  }));
  console.log('   购买前', JSON.stringify(before), '→ 购买后', JSON.stringify(after));
  after.canW > before.canW && after.viewBox !== before.viewBox
    ? ok(`罐子真的变宽了（${before.canW} → ${after.canW}），viewBox 同步更新`)
    : bad(`买了「加宽容器」但罐子宽度没变（${before.canW} → ${after.canW}）`);
  after.lv === 'Lv.1' ? ok('商店显示等级 +1') : bad(`商店等级没更新（${after.lv}）`);
  await page.context().close();
}

console.log('\n=== C. 自动投放器：打开后球要自己落 ===');
{
  const page = await newPage();
  const before = await page.evaluate(() => document.querySelectorAll('#balls circle').length);
  await page.click('#auto-btn');
  const pressed = await page.getAttribute('#auto-btn', 'aria-pressed');
  await page.waitForTimeout(4200);
  const after = await page.evaluate(() => document.querySelectorAll('#balls circle').length);
  const state = await page.textContent('#auto-state');
  console.log(`   开启后 ${(4200)}ms：球 ${before} → ${after}，状态 ${state}`);
  pressed === 'true' ? ok('自动投放开关状态正确') : bad(`自动投放按钮 aria-pressed=${pressed}`);
  after > before ? ok(`自动投放生效（自动落了 ${after - before} 颗）`) : bad('自动投放开着却没有球落下');
  await page.click('#auto-btn');
  await page.waitForTimeout(200);
  const off = await page.getAttribute('#auto-btn', 'aria-pressed');
  off === 'false' ? ok('自动投放能关掉') : bad(`关不掉自动投放（aria-pressed=${off}）`);
  await page.context().close();
}

console.log('\n=== D. 材质池：解锁到 5 级后应当能抽到多种材质 ===');
{
  const page = await newPage();
  for (let i = 0; i < 26; i += 1) {
    await page.click('#field-svg', { position: { x: 120 + (i % 7) * 40, y: 140 } });
    await page.waitForTimeout(90);
  }
  await page.waitForTimeout(3000);
  const counts = await page.evaluate(() => Array.from(
    document.querySelectorAll('#codex .codex-item'),
  ).map((item) => ({
    name: item.querySelector('.codex-name')?.textContent?.trim() || '',
    used: Number(item.querySelector('.codex-nums')?.textContent?.match(/(\d+)/)?.[1] || 0),
  })));
  const used = counts.filter((c) => c.used > 0);
  console.log('   各材质投放数：', used.map((c) => `${c.name}:${c.used}`).join(' '));
  used.length >= 4
    ? ok(`材质池真的有多样性（出现 ${used.length} 种材质）`)
    : bad(`26 次投放只出现 ${used.length} 种材质，材质池可能没按解锁等级扩张`);
  await page.context().close();
}

console.log('\n=== E. 成就：首次投球后「初次投球」要真的解锁并高亮 ===');
{
  const page = await newPage();
  const before = await page.evaluate(() => {
    const li = document.querySelector('#achievements li[data-ach="first_ball"]');
    return { unlocked: li?.classList.contains('is-unlocked'), text: li?.textContent?.trim() };
  });
  await page.click('#field-svg', { position: { x: 200, y: 140 } });
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => {
    const li = document.querySelector('#achievements li[data-ach="first_ball"]');
    return { unlocked: li?.classList.contains('is-unlocked'), text: li?.textContent?.trim() };
  });
  console.log('   投球前', JSON.stringify(before), '→ 投球后', JSON.stringify(after));
  !before.unlocked && after.unlocked
    ? ok('「初次投球」成就当场点亮')
    : bad(`「初次投球」成就没点亮（${before.unlocked} → ${after.unlocked}）`);
  await page.context().close();
}

console.log('\n=== F. 火球爆裂：真实页面里要能炸出粒子 ===');
{
  const page = await newPage();
  // 这段老写法有两个毛病，都会让「火球炸不出粒子」变成常态（而不是偶发）：
  //
  //  ① 火球是**随机摇**出来的（掉落池权重：橡皮 44 / 铁 26 / 黏 14 / 玻璃 9 / **火 5** /
  //     磁 1.6 / 金 0.4）。「投 40 次然后看看有没有粒子」等于赌运气 ——
  //     40 次不出火球有 13% 概率；并发时帧率更低，球落地更慢，更容易一颗都摇不到。
  //     （2026-11-30 第 8 道闸门实测：并发下 40 次投放 0 次爆裂。）
  //  ② **爆裂只在撞到罐底时判定**（src/logic.js:290-296）—— 落在球堆上不炸，是有意设计。
  //     前面投的球把罐子垫高了，火球落在堆上 → 永远炸不开。
  //
  // 正确姿势：**每次投球前先把罐子清空**，让这颗球必然落到罐底；
  // 一直投到图鉴里真的出现火球为止（观察点确定，不靠运气）。
  const flameDropped = () => page.evaluate(() => Number(
    document.querySelector('#codex [data-material="flame"]')?.dataset?.dropped || 0,
  ));
  const particleCount = () => page.evaluate(() => document.querySelectorAll('#particles circle').length);
  const box = await page.evaluate(() => {
    const r = document.getElementById('field-svg').getBoundingClientRect();
    return { w: r.width, h: r.height };
  });

  let flame = 0;
  let sawParticles = false;
  for (let i = 0; i < 60 && !sawParticles; i += 1) {
    await page.click('#clear-btn'); // 清空罐子 → 这颗球必然落到罐底
    await page.waitForTimeout(120);
    await page.click('#field-svg', { position: { x: box.w / 2, y: 60 } });
    await page.waitForTimeout(140);
    const dropped = await flameDropped();
    if (dropped > flame) {
      flame = dropped;
      // 这一颗是火球 → 等它落到罐底炸开
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        if (await particleCount() > 0) { sawParticles = true; break; }
        await page.waitForTimeout(60);
      }
    }
  }
  console.log(`   火球计数=${flame}｜粒子出现过=${sawParticles}`);
  flame > 0
    ? ok(`真的摇出了火球（图鉴计数 ${flame}）`)
    : bad('投了 60 次都没摇出火球 —— 掉落池或权重可能有问题');
  sawParticles
    ? ok('火球落到罐底炸出了粒子')
    : bad('火球已经投出去了，但没看到爆裂粒子 —— 爆裂路径可能不可达');
  await page.context().close();
}

console.log('\n=== G. 清空罐子 / 三语切换 ===');
{
  const page = await newPage();
  for (let i = 0; i < 5; i += 1) {
    await page.click('#field-svg', { position: { x: 200 + i * 30, y: 140 } });
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => document.querySelectorAll('#balls circle').length);
  await page.click('#clear-btn');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => document.querySelectorAll('#balls circle').length);
  before > 0 && after === 0 ? ok(`「清空罐子」生效（${before} → ${after}）`) : bad(`「清空罐子」没生效（${before} → ${after}）`);

  await page.click('.lang-btn[data-lang="en"]');
  await page.waitForTimeout(300);
  const en = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    hud: Array.from(document.querySelectorAll('#hud dt')).map((n) => n.textContent.trim()),
  }));
  await page.click('.lang-btn[data-lang="ja"]');
  await page.waitForTimeout(300);
  const ja = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    hud: Array.from(document.querySelectorAll('#hud dt')).map((n) => n.textContent.trim()),
  }));
  console.log('   EN:', JSON.stringify(en), 'JA:', JSON.stringify(ja));
  en.lang === 'en' && en.hud[0] === 'Coins' ? ok('切到英文后 HUD 文案跟着变') : bad(`英文 HUD 文案没变（${en.hud.join('/')}）`);
  ja.lang === 'ja' ? ok('切到日文生效') : bad(`切日文失败（lang=${ja.lang}）`);
  await page.context().close();
}

console.log('\n=== H. 错误日志 ===');
{
  const page = await newPage();
  await page.click('#field-svg', { position: { x: 200, y: 140 } });
  await page.waitForTimeout(800);
  const errs = page.__errs;
  errs.length ? bad(`页面报错：${errs.join(' | ')}`) : ok('无 JS 报错 / console error');
  await page.context().close();
}

await browser.close();
server.close();
console.log('\n=== 结论 ===');
console.log(problems.length ? `发现 ${problems.length} 个问题：\n` + problems.map((p) => ' - ' + p).join('\n') : '过门禁后自查未发现问题');
// 有问题就以非零退出：门禁要靠退出码判断，不能靠人读输出
if (problems.length) process.exit(1);
