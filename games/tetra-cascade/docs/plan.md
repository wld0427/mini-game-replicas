# 开发计划 — Tetra Cascade 无尽方块

## 总览

本轮目标：把存量首版的无尽方块补到**四道门禁全绿**，而且补的是**真功能**而不是补文档。

审计（`docs/audit/townscript` 同款做法：`docs/audit/tetra-cascade.md`）查出本作在
42/42 测试全绿的情况下仍有 **1 条 P0 + 3 条 P1 + 2 条 P2**：
`I` 块贴右墙转不动、锁定延迟不是真窗口、首屏看不到棋盘、首屏「下一个」是空的、
首次消行多拿连消奖励、HUD 缺落子数。

四个阶段串行推进，前一阶段的验收命令跑绿才允许开下一阶段。

| 阶段 | 目标 | 产出 |
| --- | --- | --- |
| 1 | 文档地基：立项评审 + 功能设计 + 开发计划 | `docs/proposal.md` `docs/design.md` `docs/plan.md` |
| 2 | 修 P0/P1 + 补行为测试 + 四向追溯标记 | `src/logic.js` `assets/*` `test/*.test.mjs` |
| 3 | 视觉打磨与双端截图人工核对 | `docs/shots/*.png` |
| 4 | 交付验收：验收记录 + 总门禁 + 部署 | `docs/acceptance.md` + 部署 URL |

## 阶段

### 阶段 1：文档地基

**做什么**：按 `docs/process/` 模板写三份文档，把 21 项功能清单与难度契约三档定下来。

**产出文件**：`games/tetra-cascade/docs/proposal.md`、`design.md`、`plan.md`

**验收命令**：

```bash
node scripts/design-review.mjs games/tetra-cascade
```

**期望输出**：

```
✓ tetra-cascade — 立项评审 / 设计文档 / 开发计划 齐备且达标

✓ 设计评审全部通过。
```

**完成标准**：设计评审退出码 0；`design.md` 的功能清单能被 `scripts/feature-trace.mjs` 解析出 21 个 F-ID。

---

### 阶段 2：修 P0/P1 + 补行为测试

**做什么**：

1. **修 P0（踢墙）**：`KICKS` 补 `-3`；加一条**穷举用例**：7 种方块 × 4 旋转态 × 左右墙
   共 56 种组合全部旋转成功。
2. **修 P1（锁定延迟）**：`tick()` 里落地判定改为**每帧**做，不再等重力节拍；
   加用例断言「落地判定 → 锁定」的间隔在 500 ± 120ms 内，且落地后微调能续命。
3. **修 P1（首屏遮罩）**：菜单态遮罩降到 0.34 不透明，棋盘透出；暂停/结束态保持压暗。
4. **修 P1（首屏「下一个」）**：无对局时也渲染 3 个占位框。
5. **修 P2**：连消奖励按「本次消行之前的连击数」计；HUD 补「落子」一格（用 `game.pieces`）。
6. **给 21 项功能在代码里加 `@feature` 标记、在测试里加 `@covers` 标记**，
   并补难度契约三档的断言（参考 / 弱化 / 挂机，同一套规则代码）。

**产出文件**：`games/tetra-cascade/src/logic.js`、`assets/app.js`、`assets/app.css`、
`assets/data.js`、`assets/i18n.js`、`index.html`、`test/logic.test.mjs`、`test/smoke.test.mjs`

**验收命令**：

```bash
cd games/tetra-cascade && node --test "test/*.test.mjs"
node scripts/review.mjs games/tetra-cascade
node scripts/feature-trace.mjs games/tetra-cascade
```

**期望输出**：

```
# tests 52
# pass 52
# fail 0

✓ 静态审查通过：检查了 1 个项目，未发现问题。

✓ 功能追溯矩阵完整：无缺失实现、无缺失测试、无缺失验收、无孤儿实现。
```

**完成标准**：三条命令全部退出码 0；追溯矩阵 21 项全部 ✅；
**P0 必须有穷举用例守住**（56 种贴墙组合全部能转），不许只测一两个例子。

---

### 阶段 3：视觉打磨与双端截图

**做什么**：

1. 桌面 + 移动双端截图**人工看过**，逐条核对布局错位 / 遮挡 / 文字截断 / 按钮反馈。
2. 截图核对中发现的问题**当场改代码**，不只写进「已知问题」。
3. 截图用「拉高视口再截」而非 Playwright `fullPage`，避免 sticky 顶栏的拼接伪影造成误判。

**产出文件**：`games/tetra-cascade/docs/shots/desktop.png`、`mobile.png`

**验收命令**：

```bash
cd games/tetra-cascade && node --test "test/*.test.mjs"
```

**期望输出**：

```
# tests 52
# pass 52
# fail 0
```

**完成标准**：双端截图已人工看过；发现的问题已改代码；移动端 `scrollWidth - clientWidth = 0`。

---

### 阶段 4：交付验收

**做什么**：

1. 写 `docs/acceptance.md` 逐条记录 21 项功能的验收结果。
2. `node scripts/gate.mjs games/tetra-cascade` 通过。
3. 部署并 curl 验证 200。

**产出文件**：`games/tetra-cascade/docs/acceptance.md`

**验收命令**：

```bash
node scripts/gate.mjs games/tetra-cascade
curl -s -o /dev/null -w '%{http_code}\n' https://<部署域名>/
```

**期望输出**：

```
  ✓ 静态代码审查 — 检查了 1 个项目，未发现问题
  ✓ 立项评审 + 设计文档 + 开发计划
  ✓ 功能追溯矩阵（设计 ↔ 实现 ↔ 测试 ↔ 验收）
  ✓ 全量测试
  ✓ 追踪表登记完整

✓ 总门禁通过。
```

**完成标准**：总门禁退出码 0；21 项功能四向追溯完整；部署后首页 200。

## 阶段门禁规则

- 阶段 1 不绿 → 不许写代码（否则功能清单会与实现脱节，追溯矩阵失去基准）。
- 阶段 2 不绿 → 不许写截图与验收记录（没有测试背书的验收是假的）。
- 阶段 3 不绿 → 不许写验收记录。
- 阶段 4 不绿 → **不许交付**。

## 风险登记

| 风险 | 概率 | 影响 | 应对 |
| --- | --- | --- | --- |
| 踢墙表扩容让旋转"飘" | 中 | 中 | 偏移按 0/±1/±2/±3 顺序尝试，只有原位转不动时才启用更大偏移，行为变化被限制在原本会失败的组合上 |
| 落地每帧判定让低等级锁定变快 | 高 | 低 | 这才是 README 承诺的 500ms；1 级重力本就有 1000ms，落地后立刻给 0.5s 缓冲仍然宽松 |
| 首屏遮罩变透明后标题卡可读性下降 | 中 | 低 | 标题卡自带不透明底板，压暗的是卡片外的区域 |
| HUD 加到 5 格后窄屏挤压 | 中 | 低 | ≤560px 仍按 5 列排布，数字用 `tabular-nums`，实测无溢出 |
| 难度契约用 bot 模拟被判"造假逻辑" | 中 | 高 | bot 只用 `tryMove` / `tryRotate` / `hardDrop` 这些玩家能用的接口，不直接改棋盘 |
