#!/usr/bin/env node
/**
 * candidate-screen.mjs —— 候选筛选（可复核）
 *
 * 用途：把「277 款商业验证玩法」与「开源游戏审计表」两个来源的候选，
 *       按立项阶段需要的维度量化打分，产出可复核的排序结果。
 *
 * 设计原则（与本仓库既有约定一致）：
 *   1. 评分规则全部写死在本文件里，不藏在脑子里 —— 改规则=改代码，可 diff、可回溯。
 *   2. 每项加分都能指出命中了哪条信号（evidence 字段），便于人工复核与反驳。
 *   3. 机器只负责"排序"，不负责"结论"。最终选谁是人的判断。
 *
 * 用法：
 *   node scripts/candidate-screen.mjs  *     --catalog docs/research/opengame-catalog.tsv  *     --opensource <audit.csv>  *     --out docs/research/candidate-screen.tsv
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const catalogPath = opt('catalog', 'docs/research/opengame-catalog.tsv');
const openPath = opt('opensource', '');
const outPath = opt('out', 'docs/research/candidate-screen.tsv');

// ── 信号词表 ────────────────────────────────────────────────────────────────
// 每一档给出 0..5 分与命中理由。命中为"或"关系，取最高档，不累加。

/** 美术表现力上限：题材能不能被 shader / 程序化图形撑起来 */
const VISUAL = [
  [5, ['3d', '立体', '光影', '反射', '折射', '粒子', '特效', '体积光', '流体', '液态', '雾',
       '辉光', '霓虹', '赛博', '爆炸', '冲击波', '碎裂', '溶解', '变形', '光晕', '倒影',
       '水面', '波纹', '金属', '玻璃', '镜面', '星空', '宇宙', '光束', '火焰', '火焰粒子']],
  [4, ['光', '影', '流光', '渐变', '轨迹', '尾迹', '燃烧', '冲击', '漩涡', '旋涡', '潮', '涌',
       '晶体', '棱镜', '极光', '燃烧', '落日', '夕阳', '深海', '深渊', '风暴', '陨石']],
  [3, ['弹射', '弹道', '碰撞', '物理', '重力', '抛物线', '旋转', '翻滚', '漂移', '冲刺',
       '翻滚', '后仰', '俯冲', '横版', '角色', '英雄', '怪物', ' Boss', 'boss', '机关']],
  [2, ['塔防', '防守', '进攻', '战斗', '攻击', '射击', '赛车', '漂移']],
  [1, ['文字', '数独', '拼字', '消除', '连连看', '记忆', '配色', '换装', '涂色', '拼图',
       '分类', '整理', '归类', '答题', '问答', '填空', '猜']],
];

/** 前沿技术契合度：能否用 WebGPU / Compute / WASM / SDF / OffscreenCanvas 做出差异 */
const FRONTIER = [
  [5, ['3d', '粒子', '流体', '场', '波', '群集', '火', '烟', '雾', '光', '星', '太空',
       '宇宙', '量子', '能量', '磁场', '力场', '着色器']],
  [4, ['物理', '弹射', '碰撞', '重力', '流', '旋', '涡', '轨道', '弹道', '轨迹', '碎片',
       '解构', '重组', '几何', '拓扑', '生成']],
  [3, ['反射', '折射', '阴影', '光照', '镜面', '透明', '半透明', '叠加', '混合', '缩放',
       '旋绕', '穿越', '传送', '时间']],
  [2, ['卡牌', '槽', '格子', '棋盘', '路径', '管道', '连接']],
];

/** 确定性可测性：核心循环能否用固定步长 / 事件注入表达 */
const DETERMINISM = [
  [5, ['弹射', '弹道', '碰撞', '反弹', '投掷', '时机', '反应', '节奏', '精度', '瞄准',
       '连锁', '连击', '重力', '抛物线', '角度', '速度', '轨迹', '路线', '躲避']],
  [4, ['塔防', '防守', '进攻', '建造', '布置', '摆放', '布局', '射击', '赛车', '漂移',
       '跳跃', '冲刺', '躲避', '解谜']],
  [3, ['合成', '合并', '匹配', '消除', '收集', '抽取', '养成', '经营', '模拟']],
  [1, ['剧情', '文字冒险', '视觉小说', '选择分支', '叙事']],
];

/** 闭环完整度：一局是否有清晰的开始-进行-结束与胜负反馈 */
const LOOP = [
  [5, ['生存', '闯关', '挑战', '对战', '竞技', '通关', '击败', '消灭', '坚持', '守护',
       '守卫', '救援', '逃脱', '冲线', '第一名']],
  [4, ['关卡', '波次', '敌人', 'boss', '倒计时', '得分', '连击', '分数']],
  [2, ['沙盒', '建造', '自由', '收集', '搭配', '装饰']],
];

/**
 * 与仓库已有 7 款游戏的重复度惩罚。
 * 已有核心循环：随机抽取+图鉴 / 两两合成+图鉴 / 时机窗口+力学 / 消除+随机+图鉴 /
 *               物理堆叠沙盒+经营 / 程序化生成城镇 / 波场摆放解谜
 */
const REPEAT_PENALTY = [
  { game: 'kanji-rush',     words: ['抽取', '扭蛋', '开箱', '抽卡'] },
  { game: 'element-forge', words: ['合成', '融合', '组合出', '进化出'] },
  { game: 'angler-almanac',words: ['钓鱼', '垂钓', '咬钩', '上钩'] },
  { game: 'tetra-cascade', words: ['消除', '消行', '方块', 'match'] },
  { game: 'ball-foundry',  words: ['堆叠', '叠高', '投球', '落球', '堆积'] },
  { game: 'townscript',    words: ['城镇', '城市建造', '程序化生成', '地块'] },
  { game: 'ripple-song',   words: ['波场', '驻波', '干涉', '波源', '共鸣点'] },
];

/** 实现可行性：零外部素材、零构建前提下可完成的程度（3D 降分，但要配合前沿技术加分） */
function feasibility(text, style) {
  let s = 3;
  if (style === '3d') s = 2;        // 3D 需要自建相机/材质/光照管线
  if (style === 'voxel') s = 2;
  if (style === 'ascii' || style === 'minimal') s = 4;
  if (style === 'pixel') s = 3;
  if (/剧情|文字冒险|视觉小说/.test(text)) s = Math.min(s, 3);
  if (/多关|战役|关卡包|大型/.test(text)) s = Math.min(s, 2);
  return s;
}

function hitScore(text, table) {
  const t = text.toLowerCase();
  for (const [score, words] of table) {
    const found = words.filter((w) => t.includes(w.toLowerCase()));
    if (found.length) return { score, evidence: found.slice(0, 4).join(',') };
  }
  return { score: 1, evidence: '' };
}

function readTsv(p) {
  const lines = fs.readFileSync(p, 'utf8').replace(/\r/g, '').split('\n').filter(Boolean);
  const head = lines[0].split('\t');
  return lines.slice(1).map((l) => {
    const c = l.split('\t');
    const o = {};
    head.forEach((h, i) => (o[h] = c[i] ?? ''));
    return o;
  });
}

// ── 主流程 ──────────────────────────────────────────────────────────────────
const out = [];

for (const r of readTsv(catalogPath)) {
  const text = [r['标题'], r['描述(中文)'], r['description(EN)'], r['style'], r['genre']].join(' ');
  const vis = hitScore(text, VISUAL);
  const fro = hitScore(text, FRONTIER);
  const det = hitScore(text, DETERMINISM);
  const loop = hitScore(text, LOOP);
  const feas = feasibility(text, r['style']);

  // 差异化：命中已有游戏关键词则扣分，最多扣 3
  const t = text.toLowerCase();
  const repeats = [];
  for (const { game, words } of REPEAT_PENALTY) {
    if (words.some((w) => t.includes(w))) repeats.push(game);
  }
  const diff = Math.max(1, 5 - repeats.length);

  const total = vis.score + fro.score + det.score + loop.score + feas + diff;
  out.push({
    来源: 'opengame-catalog', slug: r['slug'], 标题: r['标题'],
    genre: r['genre'], style: r['style'], orientation: r['orientation'],
    美术上限: vis.score, 前沿契合: fro.score, 可测性: det.score,
    闭环完整: loop.score, 可行性: feas, 差异化: diff,
    总分: total, 命中信号: vis.evidence + (fro.evidence ? ' | ' + fro.evidence : ''),
    与已有重复: repeats.join(',') || '-',
    描述: r['描述(中文)'],
  });
}

if (openPath && fs.existsSync(openPath)) {
  const raw = fs.readFileSync(openPath, 'utf8').replace(/^\uFEFF/, '').split('\n');
  const head = raw[0].split(',');
  for (const line of raw.slice(1)) {
    if (!line.trim()) continue;
    const c = line.split(',');
    const o = {};
    head.forEach((h, i) => (o[h] = c[i] ?? ''));
    const text = [o['名称'], o['章节'], o['语言']].join(' ');
    const lic = o['许可证'];
    const licScore = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'Zlib', 'ISC', 'CC0-1.0', 'MPL-2.0'].includes(lic) ? 5
      : ['GPL-3.0', 'GPL-2.0', 'LGPL-3.0', 'AGPL-3.0'].includes(lic) ? 2 : 1;
    const langScore = ['JavaScript', 'TypeScript', 'HTML'].includes(o['语言']) ? 5
      : ['Lua', 'Python'].includes(o['语言']) ? 3 : 1;
    const alive = o['状态'] === '正常' ? 5 : o['状态'] === '僵尸(24月+无提交)' ? 2 : 0;
    const star = Number(o['star']) || 0;
    const sizeScore = star >= 100 && star <= 5000 ? 4 : star < 100 ? 3 : star <= 15000 ? 2 : 1;
    const vis = hitScore(text + ' ' + o['章节'], VISUAL);
    const fro = hitScore(text, FRONTIER);
    const det = hitScore(text, DETERMINISM);
    const loop = hitScore(text, LOOP);
    const diff = Math.max(1, 5 - REPEAT_PENALTY.filter(({ words }) => words.some((w) => text.toLowerCase().includes(w))).length);
    const total = licScore + langScore + alive + sizeScore + vis.score + fro.score + det.score + loop.score + diff;
    out.push({
      来源: 'open-source-games', slug: o['仓库'] || o['名称'], 标题: o['名称'],
      genre: o['章节'], style: o['语言'] || '-', orientation: '-',
      美术上限: vis.score, 前沿契合: fro.score, 可测性: det.score,
      闭环完整: loop.score, 可行性: licScore + langScore + alive + sizeScore,
      差异化: diff, 总分: total,
      命中信号: '许可=' + lic + ' 语言=' + o['语言'] + ' 状态=' + o['状态'],
      与已有重复: '-', 描述: (o['章节'] || '') + ' / ' + (o['许可证'] || '') + ' / ★' + (o['star'] || '?'),
    });
  }
}

out.sort((a, b) => b['总分'] - a['总分']);
const cols = ['来源', 'slug', '标题', 'genre', 'style', 'orientation', '美术上限', '前沿契合',
  '可测性', '闭环完整', '可行性', '差异化', '总分', '命中信号', '与已有重复', '描述'];
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, cols.join('\t') + '\n' + out.map((r) => cols.map((c) => String(r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n'));

console.log('候选总数:', out.length, '→ ', outPath);
console.log('\n=== TOP 20 (opengame-catalog) ===');
out.filter((r) => r['来源'] === 'opengame-catalog').slice(0, 20).forEach((r, i) =>
  console.log(`  ${String(i + 1).padStart(2)}. [${r['总分']}] ${r['标题'].padEnd(22)} ${r['style'].padEnd(8)} 美术${r['美术上限']} 前沿${r['前沿契合']} 可测${r['可测性']} 闭环${r['闭环完整']} 可行${r['可行性']} 差异${r['差异化']}  重复:${r['与已有重复']}`));
console.log('\n=== TOP 12 (open-source-games) ===');
out.filter((r) => r['来源'] === 'open-source-games').slice(0, 12).forEach((r, i) =>
  console.log(`  ${String(i + 1).padStart(2)}. [${r['总分']}] ${String(r['标题']).slice(0, 26).padEnd(28)} ${String(r['genre']).slice(0, 16).padEnd(18)} ${r['命中信号']}`));
