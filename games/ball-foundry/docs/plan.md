# 开发计划 — Ball Foundry 落球坊

> 按阶段推进，不跳步。每个阶段都要留下可验证的痕迹（命令 + 输出）。

### 阶段 1：物理内核修复（P0 僵尸堆）

**目标**：让球能真正停下来 —— 这是这个品类能不能玩的前提。

- 落定判据从**瞬时速度**改成**窗口净位移**（最近 30 帧的位置环），
  并要求球**有支撑**（罐底或已睡着的球托着）才允许睡着。
- 接触判定加容差：恰好相切也算接触（否则静止堆叠根本不进解算）。
- 低速接触不反弹（弹性阈值）：否则回弹会形成 `g·dt/(1-e) ≈ 1.53` 的稳态速度，永远高于睡眠阈值。
- 位置修正的修正量钳为非负：`(overlap - slop)` 在重叠量小于 slop 时是负数，
  会把球往里拉，导致两颗相切的球每帧交换位置。
- 重合的球给确定性分离方向（不能跳过：跳过会让它们永远粘在一起）。
- 位置修正之后补一次边界钳制，球不会被挤出罐口。
- 溢出判定改算「堆里的球」（自由下落的球不计入堆顶）。

**验收命令**

```bash
cd games/ball-foundry && node --test "test/*.test.mjs"
```

**期望输出**

```
# tests 47
# pass 47
# fail 0
```

（其中 6 条是本阶段新增的回归用例：同列连投不变成僵尸堆 / 紧密堆叠能落定 /
球不会被挤出罐顶 / 爆裂计入次数 / 结算时成就当场解锁 / 堆叠余量能算出来）

**完成标准**

- [x] 47/47 测试通过
- [x] 同列连投 40 颗：要么全部落定，要么正确判负（不再出现「既没落定也没判负」）
- [x] `node docs/audit/ball-foundry.audit.mjs` 输出「逻辑层未发现问题」
- [x] 回归用例自证：退回速度判据 / 去掉边界再钳制时，对应用例必须失败

### 阶段 2：规则补全（成就可达性 + 结束信号）

**目标**：把「结束」「成就」「余量」还给玩家。

- 表现层把爆裂按 `type:'burst'` 上报，逻辑层单独累计 `stats.bursts`（成就可达）。
- `finishRun()` 在结算时一并评估成就，解锁提示当场弹出。
- 新增 `stackHeadroom()`，HUD 加「距线」一格（≤6 时高亮）。
- `stackHeight()` 的注释改成实际语义（返回的是离顶部的 y，不是离底部的距离）。

**验收命令**

```bash
cd /workspace/mini-game-replicas && node docs/audit/ball-foundry.audit.mjs
cd /workspace/mini-game-replicas && node docs/audit/ball-foundry.audit.browser.mjs
```

**期望输出**

```
=== 结论 ===
逻辑层未发现问题
...
=== 结论 ===
浏览器侧未发现问题
```

**完成标准**

- [x] 审计脚本两则均「未发现问题」
- [x] 「三次爆破」成就可达（逻辑层单测覆盖）
- [x] 「堆叠四十」在结算那一刻解锁
- [x] HUD 有 5 格，第 5 格是「距线」

### 阶段 3：表现层与打磨

**目标**：让玩家看得见「快满了」，别让浮层压住数字。

- 事件条从 `position: fixed` 的浮层改成 HUD 下方的**文档流一行**（高度恒定）。
- 危险线（投放线）确认画在 `y = top + spawnMargin`，与溢出阈值一致。
- 材质手感差异写进断言（反弹高度 玻璃 > 橡皮 > 铁 > 黏）。
- 移动端 HUD 五格不溢出。

**验收命令**

```bash
cd games/ball-foundry && node --test "test/*.test.mjs"
cd /workspace/mini-game-replicas && node scripts/review.mjs games/ball-foundry
```

**期望输出**

```
# tests 47
# pass 47
# fail 0
✓ 静态审查通过：检查了 1 个项目，未发现问题。
```

**完成标准**

- [x] 47/47 测试通过
- [x] `review.mjs` 0 问题
- [x] 桌面 / 移动截图人工核对过（事件条不压 HUD、距线读数可见、堆叠在罐底）

### 阶段 4：交付验收

**目标**：四道门禁全绿、截图核对、部署可用。

- 写 `docs/acceptance.md`：逐条 F-ID 验收 + 难度契约三档实测数据 + 已知差距。
- 截桌面 / 移动各两张（首屏 / 对局），人工核对。
- 跑 `node scripts/gate.mjs games/ball-foundry`。
- 部署并 curl 验证。

**验收命令**

```bash
cd /workspace/mini-game-replicas && node scripts/design-review.mjs games/ball-foundry
cd /workspace/mini-game-replicas && node scripts/feature-trace.mjs games/ball-foundry
cd /workspace/mini-game-replicas && node scripts/gate.mjs games/ball-foundry
```

**期望输出**

```
✓ ball-foundry — 立项评审 / 设计文档 / 开发计划 齐备且达标
── ball-foundry ── 功能 22 项，追溯完整 22 项
✓ 功能追溯矩阵完整：无缺失实现、无缺失测试、无缺失验收、无孤儿实现。
✓ 总门禁通过。
```

**完成标准**

- [x] `design-review.mjs` / `feature-trace.mjs` / `gate.mjs` 全绿
- [x] `docs/acceptance.md` 覆盖全部 F-ID
- [x] 四张截图已人工核对
- [x] 部署地址 curl 200
