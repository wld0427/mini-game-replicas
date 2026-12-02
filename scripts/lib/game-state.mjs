/**
 * game-state.mjs —— 游戏目录状态判定（共享）
 *
 * 背景（2026-12-02）：仓库新增了两类合法的中间状态，
 * 旧工具不认识它们，导致总门禁崩溃或误判：
 *
 *   ① **已立项未实现**（planned）
 *      按 `docs/process/README.md` 的流程，一款游戏要先过立项评审 + 设计文档 +
 *      开发计划，**才允许开工写代码**。所以 `games/<slug>/` 里会先出现一份
 *      只有 docs/、还没有 assets/ 与 src/ 的目录。
 *      旧工具会直接 `readFile(assets/app.js)` 崩掉（ENOENT）。
 *      → 实现类检查（静态审查 / 追溯矩阵 / 测试 / 静态体检 / 过门禁后自查）
 *        对这一状态一律**跳过**，但**立项评审必须通过**（否则更早的一道门会拦住）。
 *
 *   ② **已交付（已冻结）**（frozen，见 gate.mjs）
 *      存量游戏被明确冻结，不再维护，因此**不阻塞**新的开发。
 *
 * 判定依据：有没有实现入口。
 *   assets/app.js —— 表现层入口
 *   src/logic.js  —— 逻辑层入口
 * 两个都没有 ⇒ 处于「已立项未实现」。
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** @returns {Promise<{state: 'planned'|'implemented', reason: string|null}>} */
export async function classifyGame(gameDir) {
  const hasApp = await exists(path.join(gameDir, 'assets', 'app.js'));
  const hasLogic = await exists(path.join(gameDir, 'src', 'logic.js'));
  if (!hasApp && !hasLogic) {
    return {
      state: 'planned',
      reason: '已立项未实现（缺 assets/app.js 与 src/logic.js）—— 按流程处于立项阶段，跳过实现类检查',
    };
  }
  return { state: 'implemented', reason: null };
}

/**
 * 解析 TRACKER.md 的项目登记表，返回三类集合。
 *
 *   registered —— games/ 下所有项目都必须在 TRACKER 登记（漏登记 = 查不到状态）
 *   delivered  —— 标记为「已交付」且**未冻结**的项目（必须全部通过门禁）
 *   frozen     —— 标记为「已交付（已冻结）」的项目（按 2026-12-02 决定，不再维护，不阻塞新开发）
 *
 * ⚠️ 「已交付（已冻结）」必须**先于** /已交付/ 判断 —— 否则它会被误当成在役的已交付项目，
 *    一次旧游戏的失败就会把全部新工作卡住（2026-12-02 实测踩过）。
 */
export function parseTrackerStates(trackerText) {
  const registered = new Set();
  const delivered = new Set();
  const frozen = new Set();
  // 用 \x60 表示 markdown 的反引号：源码里不出现裸反引号，
  // 免得这个文件被模板字符串或 markdown 解析时把行截断。
  const rowRe = new RegExp(
    '^\\|\\s*\\d+\\s*\\|[^|]*\\|[^|]*\\|[^|]*\\|\\s*\\x60games\\/([^/]+)\\/\\x60',
  );
  for (const line of String(trackerText || '').split('\n')) {
    const m = line.match(rowRe);
    if (!m) continue;
    registered.add(m[1]);
    if (/已交付（已冻结）/.test(line)) frozen.add(m[1]);
    else if (/已交付/.test(line)) delivered.add(m[1]);
  }
  return { registered, delivered, frozen };
}
