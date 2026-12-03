# 复刻进度追踪

> 本文件由定时任务自动维护。每轮任务结束后必须更新对应条目。
> 状态取值：`待办` / `开发中` / `待验收` / `已交付` / `已交付（已冻结）`
>
> **2026-11-26 起实行四道强制门禁**（流程见 `docs/process/README.md`）：
> 立项评审 → 设计文档+开发计划 → 实现与代码审查 → 交付验收。
> **当前游戏没过 `node scripts/gate.mjs`，绝不允许开始下一款。**
>
---

## ⚠️ 2026-12-02 方向变更（最高优先级，覆盖本文其余部分）

**决定：停止维护已交付的 7 款游戏，重新走立项流程。**
详见 `docs/process/方向变更-2026-12-02.md`。

| 项 | 变更 |
| --- | --- |
| 存量 7 款 | **冻结** —— 不修、不部署、不回滚。仅作为闸门工具箱与审美对照组 |
| 新游戏来源 | 277 款商业验证玩法池 **+ 154 条开源游戏审计池**（`bobeff/open-source-games`） |
| 技术路线 | **WebGPU / WebGL2 / WGSL / Compute / SDF** 为默认（美术基线 L2/L3 双路径） |
| 美术标准 | **`docs/process/美术表现力基线.md`** —— 截图 7 维评分 < 25/35 一律不算做完 |
| 门禁 | 由 8 道增至 **9 道**，新增 `scripts/art-review.mjs`（美术表现力闸门） |

原「阶段 A：只修存量」策略作废。原定时任务 `467915934446272` 已于 2026-12-02 暂停
（它的 prompt 会持续打磨 ripple-song，与本变更冲突）。

---

## 项目清单

| # | 游戏 | 上游参考 | 玩法内核 | 目录 | 单元测试 | 冒烟测试 | 静态审查 | 四道门禁 | 部署 URL | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Kanji Rush | `kanjigacha.com`（ドパ漢字ガチャ） | 汉字扭蛋：频次定稀有度、越抽越快、保底、图鉴、成就 | `games/kanji-rush/` | ✅ 19/19 | ✅ 2/2 | ✅ | ✅ 已过 | https://fe84dtppzvcch.space.mcode.cn | 已交付（已冻结） |
| 2 | Element Forge 元素熔炉 | Infinite Craft 式元素合成 | 两两熔炼：106 词条合成表 + 中文构词法原创合成 + 确定性结果 + 稀有度分层 + 图鉴 + 每日灵感保底（跨日累计） | `games/element-forge/` | ✅ 47/47 | ✅ 10/10 | ✅ | ✅ 已过 | https://sp3dmwi2iirjr.space.mcode.cn | 已交付（已冻结） |
| 3 | Angler's Almanac 渔汛录 | 休闲钓鱼 / 图鉴收集类 | 抛竿 → 咬钩窗口 → 起竿 → 遛鱼收放线：44 鱼种图鉴 + 5 档稀有度 + 水层解锁 + 4 件装备 + 保底 | `games/angler-almanac/` | ✅ 44/44 | ✅ 8/8 | ✅ | ✅ 已过 | https://9of76jadfwjo2.space.mcode.cn | 已交付（已冻结） |
| 4 | Tetra Cascade 无尽方块 | 经典下落消行类 | 7-bag 随机 + 自研旋转踢墙 + 幽灵块 + 暂存 + 消行连击 + 等级加速 + 7 种方块图鉴（21 条里程碑）+ 今日挑战 | `games/tetra-cascade/` | ✅ 56/56 | ✅ 6/6 | ✅ | ✅ 已过 | https://64y65fo9k87yo.space.mcode.cn | 已交付（已冻结） |
| 5 | Ball Foundry 落球坊 | 物理弹球 / 增量经营类 | 确定性物理沙盒：定步长模拟 + 7 种材质手感 + 堆叠结算 + 4 项工坊升级 + 材质图鉴（21 条里程碑）+ 保底 | `games/ball-foundry/` | ✅ 49/49 | ✅ 2/2 | ✅ | ✅ 已过 | https://vakp34u5tijgg.space.mcode.cn | 已交付（已冻结） |
| 6 | Townscript 城痕 | Townscaper 式程序化城镇 | 上下文生成城镇沙盒：值噪声地形 + 地脉扩张 + 起楼叠层 + 10 种地标约束 + 每日岛屿 + 城镇代码分享 + 图鉴里程碑 | `games/townscript/` | ✅ 42/42 | ✅ 6/6 | ✅ | ✅ 已过 | https://2isrtuqlgb8pb.space.mcode.cn | 已交付（已冻结） |
| 7 | Ripple Song 涟歌 | 波场物理解谜（新立项） | 你不能点亮目标，你只能移动波：160×90 波动方程场 + 相干波源 + 礁石吸收 + 驻波干涉 + 共鸣点阈值点亮 + **首屏驻波演示 + 稳态开局** | `games/ripple-song/` | ✅ 36/36 | ✅ 7/7 | ✅ | ✅ 已过 | https://12a3ejt6reerc.space.mcode.cn | 已交付（已冻结） |

## 阶段 B：重启立项（2026-12-02 起，当前唯一进行中的阶段）

| # | 游戏 | 参考 slug | 玩法内核 | 目录 | 立项 | 设计 | 计划 | 部署 URL | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 8 | Starlight Bastion 星辉堡垒 | `starlight-bastion`（体素塔防/射击） | **规则驱动的形态生成**：种生长核 → 堡垒按可见规则自己长 → 成环共振 | `games/starlight-bastion/` | ✅ 已过 | ✅ 已过 | ✅ 已过 | https://pcp2n2woqx0d1.space.mcode.cn | **开发中**（阶段 2 已完成） |

> 三份文档已通过 `node scripts/design-review.mjs games/starlight-bastion`（EXIT=0）。
>
> **2026-12-03 阶段 1 已完成**（逻辑内核 + 可玩外壳），门禁 `node scripts/gate.mjs` → `GATE_EXIT=0`（9 道闸门全绿）。
>
> - 交付：`src/logic.js`（纯逻辑内核，不碰浏览器 API）+ `src/logic/constants.js`（全部数值常量）
>   + `test/logic.test.mjs`（**91 条**单测，覆盖 F-001 ~ F-024 与三条关键不变量）
>   + `test/difficulty.test.mjs`（**7 条**难度契约）+ 可玩外壳
>   （`index.html` / `assets/app.js` / `app.css` / `i18n.js` / `README.md`）
>   + `docs/acceptance.md`（F-001 ~ F-024 逐条验收）+ 过门禁后浏览器自查脚本
> - 难度契约（三档共用同一套规则代码，只换玩家动作）：
>   参考路线 **带血通关**（5 波全清、剩 8 血、647 步，上限 3000）；
>   弱化路线 第 5 波晶核陷落（共振环数 0）；挂机路线 第 3 波归零、**零分**。
> - 阶段 1 被单测逼出来的三个设计修正（已写进代码注释）：
>   ① 供电图必须建在**枝干边**上 —— 建在几何邻接上时「剪断连接」根本断不了电；
>   ② 晶核格不能被枝干占据，但「枝干紧邻晶核」即通电 → **种核必须贴着晶核才有电**；
>   ③ 生长窗口关闭时未用尽的能量要散逸，否则「生长幂等」这条不变量不成立。
> - 下一轮：**阶段 2 渲染层双路径**（L3 WebGPU 主 + L2 WebGL2 回退，共用同一份逻辑状态，
>   含「两条路径可见体素集合一致」的对照测试）。
>
> **2026-12-03 阶段 2 已完成**（three.js 渲染层），门禁 `node scripts/gate.mjs` → `GATE_EXIT=0`。
>
> - 交付：`assets/vendor/three/`（three.js **0.187.0** vendored 本地，import map 引入，**零打包器**、
>   **零 CDN**）+ `assets/renderer.js`（场景组装 + 后期节点管线）
>   + `src/render/adapter.js`（逻辑状态 → 渲染数据，**纯数据转换**）
>   + `test/render.test.mjs`（15 条）+ `scripts/render-backends.mjs`（后端对照冒烟）
>   + `THIRD-PARTY-NOTICES.md`
> - 后端对照：`node scripts/render-backends.mjs` → **BACKENDS_OK** —— 两条路径渲染同一份状态，
>   **可见体素集合逐项一致**（指纹逐字相同）、实例数一致、截图 229 KB（不是纯色）
> - 依赖守卫（机器断言）：`src/logic.js` / `src/render/adapter.js` **不 import 任何外部包**
>
> **阶段 2 撞出的三件事（都写进文档了）**
> ① **计划里的经典 EffectComposer 链在 three.js 0.187.0 上跑不起来** ——
>    经典后期 addons 从 `three` 导入 `WebGLRenderTarget` / `ShaderMaterial` / `UniformsUtils`，
>    而 `three.webgpu.js` 根本不导出它们，import 即报错。
>    官方给 WebGPU 的后期链是**节点管线**（`RenderPipeline` + `pass()` + `three/addons/tsl/display/*`），
>    一条代码同时覆盖 WebGPU 与 WebGL2 回退 —— 正好是技术路线要的那件事。
>    已同步修正 `docs/process/依赖策略.md` 与本轮 `docs/plan.md`。
> ② **本机没有能用的 WebGPU**：适配器是软件实现（SwiftShader），设备 1~2 秒内必掉。
>    渲染层加了**前置探针**（识别软件适配器就直接走 WebGL2）+ 运行期设备丢失自愈 ——
>    否则页面上会刷一屏 WebGPU 错误，门禁的自查脚本会被误判。
> ③ **敌人速度此前根本没生效**（每帧走一整格 = 10 格/秒），波次因此秒完。
>    修掉后难度整体塌了三档全胜，遂重新标定（敌人更快更厚、伤害更高、炮体更弱），
>    三档契约重新成立：参考路线带 15 环通关 / 弱化路线零环勉强守住 / 挂机路线第 3 波归零。
>
> - 下一轮：**阶段 3 交互与表现层**（输入、悬停信息、冷却环、共振演出、结算面板接线、程序化音频），
>   并把 `ESLint` 接进门禁（当前仓库的 `gate.mjs` 还没有这道，`package.json` 也无 eslint 依赖 —— 本轮按仓库实际状态走）。
>
> **技术路线**：L3 WebGPU 主路径 + L2 WebGL2 回退，共用同一份 `src/logic.js` 状态。
> **核心机制**：Signature Twist「堡垒不是建造出来的，是生长出来的」；
> Peak Moment「晶核共振」（枝干成环 → 形态跃迁 → 清场）。
>
> **候选来源与筛选**：`scripts/candidate-screen.mjs`（规则全在代码里，可 diff 可复核）
> 对 431 条候选量化排序 → `docs/research/candidate-screen.tsv`；
> 决赛三选一对比见 `docs/research/candidate-shortlist.md`。

## 进度快照（2026-11-27）

| 游戏 | 单测 | 冒烟 | 功能项 | 文档 | 门禁 |
| --- | --- | --- | --- | --- | --- |
| kanji-rush | 23 | 12 | 15 | ✅ | ✅ 已过（含 14 项缺陷修复） |
| element-forge | 46 | 9 | 19 | ✅ | ✅ 已过（含 4 处结构性空洞修复） |
| angler-almanac | 43 | 7 | 16 | ✅ | ✅ 已过（审计 9 项缺陷 + 4 项盲区全修，含起竿窗口判负） |
| tetra-cascade | 56 | 6 | 21 | ✅ | ✅ 已过（**修掉 2 条 P0**：消行后堆叠上下翻转「一消行就死」+ I 块贴右墙转不动；另修 3 条 P1 / 2 条 P2 与 6 项打磨） |
| ball-foundry | 49 | 2 | 22 | ✅ | ✅ 已过（**修掉 1 条致命 P0「僵尸堆」+ 2 条 P1 + 3 条 P2**；挖出 3 个真物理缺陷；**过门禁后自查又抓出 1 条 P1「成就解锁了但列表永远不刷新」**） |
| townscript | 42 | 6 | 20 | ✅ | ✅ 已过（3 条 P0 存档级缺陷已修） |
| ripple-song | 36 | 7 | 21 | ✅ | ✅ 已过（**首屏重构：满屏驻波** —— 标题画面从半张黑屏改成满屏驻波演示 + 正式关卡从稳态起步；顺手修掉「标题页放着不管 45 秒自己判负」与「通关画面两个一模一样的『下一关』」两条真缺陷） |

> ⚠️ 平台 Token Plan 额度会耗尽并自动暂停定时任务（`paused_after_failures` / 错误码 2067）。
> 已发生两次（11-25 晚、11-26 20:41），均靠 `cron_update enabled=true` 恢复。
> **每轮开工前先 `cron_read view=detail` 看 `last_result`，被暂停就重新启用。**
> 长期稳定运行需升级 Token Plan 或开启积分自动消耗。

## 门禁待修复清单（2026-11-26 起）

存量 6 款均在**无立项评审、无设计文档、无功能清单**的条件下产出，已被指出
「核心玩法功能错漏、功能不完善、表现粗糙」。按新门禁逐款修复，**一款一款来，
过完门禁才开下一款**。

| 游戏 | 缺失的文档 | 已知待查问题 | 门禁 |
| --- | --- | --- | --- |
| kanji-rush | ✅ 已补齐（proposal/design/plan/acceptance） | 已补：F-011 音效无测试、图鉴格子数无断言、自动模式无测试；已修 toast 遮挡统计栏与移动端语言按钮断字 | ✅ 已过 |
| element-forge | ✅ 已补齐（proposal/design/plan/acceptance，19 项 F-ID） | 已修：F-015 每日灵感产物卡渲染成 `配方: undefined + undefined`、F-010 配方手册是死文本（README 承诺「方便复现」但条目点不动）、F-016 搜索无结果与「还没发现任何元素」共用同一句提示；已补 `composeImprovised` / `computeGenerations` / `morphemesFor` / `describeElement` / `computeStats` 五个零覆盖逻辑函数的行为断言；已修视觉：雾家族 4 元素共用 🌫️ 渲染成无特征白块、桌面左栏比右栏短约 900px 留白、toast 压住移动端原料槽。**门禁全绿后又被另一会话的审计报告 (`docs/audit/element-forge.md`) 查出 4 处结构性空洞，已全部修掉**：每日保底跨日清零导致**永远攒不到阈值**（每日上限 5 < 阈值 12，旧逻辑 365 天 pity 最高仅 5）、拖拽入槽是死代码（chip 是 `<button>` 默认不可拖）、`chain_hint` 文案从未渲染、搜索查不到未发现词条 | ✅ 已过 |
| angler-almanac | ✅ 已补齐（proposal/design/plan/acceptance，16 项 F-ID） | **已审计并修完**（`docs/audit/angler-almanac.md`，审计时测试 45/45 全绿但游戏有洞）：**P0** 起竿窗口超时判负根本不存在（`onHookTimeout` 死代码）→ 卷线器升级零作用、失误统计恒为 0、"抢时机"玩法核心被架空。**本轮已修 9 项缺陷**：起竿窗口判负（`hookWindowOpen` 纯函数 + 超时定时器 + `doHook` 兜底）、饵 Lv.5 显示 `undefined Lv.5`、饵文案「等待更久」与实现相反、幸运漏加权稀有档（文案说稀有但 `LUCK` 无 `r`）、断线后产物卡仍剧透鱼种体长、跳过链接未国际化、遛鱼命中无视觉反馈、投竿/失手/断线统计 UI 从不展示、卷线器零作用；**另修 3 处打磨**：张力条填充条与轨道两套红打架、同屏重复提示、场景信息密度过低。**补 4 项测试盲区**（超时路径零覆盖、卷线器只测纯函数、失败结算无断言、bait Lv.5 无覆盖），并新增 5 条端到端用例 | ✅ 已过 |
| tetra-cascade | ✅ 已补齐（proposal/design/plan/acceptance，21 项 F-ID） | **已审计并修完**（`docs/audit/tetra-cascade.md`，审计时 42/42 全绿但游戏有洞）。**2 条 P0**：① **每次消行把整个堆叠上下翻转** —— `clearRows()` 从下往上重建棋盘且空行补在底部，方块刚垒到底部，第一次消行后瞬间跳到棋盘顶部、下一块出生即撞死，**核心循环「一消行就死」**（早期用例只断言「消行后还剩几个格子」，翻转不改变计数，所以完全没拦住）；② `I` 块贴最右列时**旋转彻底失败**（踢墙表只到 ±2 列，而 I 块横放要占 4 列，需要 -3）→ 玩家卡死。**3 条 P1**：落地判定被绑在重力节拍（1 级 1000ms 一拍），「落地后 0.5s 缓冲」实际最长 1.5s 且玩家微调不算续命；首屏遮罩 82% 不透明把 609px 高的棋盘全盖住；首屏「下一个」预览栏整栏为空。**2 条 P2**：首次单行消行也拿了连消奖励；HUD 没有落子计数。**复核阶段追加 6 项**：事件条是 `fixed; top:78px` 的浮层、**正好压住 HUD 四格数字**（桌面与移动截图都拍到了）；移动端提示键盘按键；桌面常驻触控按钮条；预备队列实际只有 4 个（文档写 5）；幽灵块太淡看不出落点；棋盘上半区没有信息量。全部已修并补断言 | ✅ 已过 |
| ball-foundry | ✅ 已补齐（proposal/design/plan/acceptance，22 项 F-ID） | **已审计并修完**（`docs/audit/ball-foundry.md`，审计时 41/41 测试全绿但游戏有洞）。**P0 僵尸堆**：同一列投到**第 10 颗**起整摞球永不休眠（速度 0.72~1.86 > 落定阈值 0.6）→ 不落定 → **不结算铜钱** → `isOverflowing()` 只数沉睡球 → **永不判负** → 本局变成可以无限投球却什么都不发生的僵尸局；叠加「碰撞位置修正在边界钳制之后」，球还被**挤出罐口**（截图 `docs/audit/ball-foundry-zombie.png`）。**点「投放」按钮就是同一列连投** —— 玩家最自然的玩法。**顺着 P0 又挖出 3 个真物理缺陷**：① 落定判据测错了量（紧密堆叠里瞬时速度在 0.9~3.1 之间抖，但**净位移是 0**）→ 改成窗口净位移 + 要求有支撑；② 位置修正量 `(overlap - slop)` 能为负 → 把相切的两颗球往里拉 → 每帧交换位置；③ 重合的球（`d2<1e-9`）被跳过 → 永远粘在一起。**P1**：「三次爆破」成就**不可达**（表现层把 burst 上报成 settle）；「堆叠四十」晚一事件解锁。**P2**：HUD 没有「距线」读数（移动端还会被挤出首屏）；`stackHeight()` 死代码且注释与实现相反；火球几乎打不出爆裂。全部已修并补 11 条回归/契约用例 | ✅ 已过 |
| townscript | ✅ 已补齐（proposal/design/plan/acceptance，20 项 F-ID） | **本轮自建审计**（`docs/audit/townscript.md`，审计时 36+3 全绿但有 3 条 P0）：**P0** 拓地后刷新整座城被静默丢弃（城镇代码不记拓地等级，解码按 level 0 校验长度必失败）、切换「自由/每日」模式直接覆盖存档把玩家建的城永久毁掉、每日模式状态刷新即丢；**P1** 还原外来城镇白嫖「初基」里程碑（代码不带建造计数）、解码失败静默吞掉；另修「拓地后旧城被搬到网格左上角」。已全部修掉并补端到端用例 | ✅ 已过 |

### 已确认的问题性质（重要）

两次审计的共同结论：**单测全绿 ≠ 游戏可用**。
element-forge 38/38、angler-almanac 45/45 全绿，但存在
「保底机制永不触发」「拖拽入口是死代码」「起竿窗口永不判负」这类**结构性空洞**——
根因是**没有功能清单**，所以没人能说出"应该有什么"，测试自然也测不到。

这正是新门禁要解决的问题：设计文档先定出可判定的功能清单与验收标准，
再让每条功能在代码、测试、验收三处留痕，缺失与半成品都无处藏身。

**element-forge 已按此流程走完**：四道门禁全绿后，又按审计逐条修掉 4 处结构性空洞
（保底跨日累计、芯片显式可拖、链式合成提示、搜索可查未发现词条），
并把「保底」那条断言从**伪造状态**改成**只走真实抽取路径**。详见
`games/element-forge/docs/acceptance.md` 的「门禁之外的自查」一节。

### 结构性空洞的通用排查法（element-forge 实证）

门禁全绿 ≠ 游戏可用。element-forge 过完全部四道门禁后，仍被审计查出 4 处结构性空洞，
共同特征是**代码写了、测试也绿了，但玩家路径根本走不到**：

1. **计数器有阈值，却没有任何路径能把它攒到阈值** —— 每日保底 12 次，但每天只抽 5 次且跨日清零。
2. **事件监听写了，但触发前提不成立** —— 写了 `dragstart`，但芯片是 `<button>`，浏览器默认不可拖。
3. **功能实现了，但入口/提示不存在** —— 产物卡可点击链式合成，但 `chain_hint` 文案从未渲染。
4. **只断言了函数行为，没断言玩家能走到那一步** —— 旧 F-008 用例直接把 `pity` 填成 12 再抽一次。

排查法（每款游戏过门禁后必做一遍）：
- 把每个「数值上限 / 阈值 / 计数器」算一遍：**单周期内玩家最多能攒多少？够不够触达阈值？**
- 把每个事件入口的**触发前提**验一遍：元素真的可拖吗？按钮真的可点吗？监听真的绑在正确的节点上吗？
- 把每个「文案 / 提示」搜一遍：i18n 里有的字符串，真的有地方渲染吗？
- **断言必须走玩家真实会走的路径**，不许把状态伪造出来再断言。

### 修复流程（每款一套）
1. `docs/proposal.md` — 立项评审：这一版补齐什么、凭什么值得留
2. `docs/design.md` — 功能清单 `F-xxx` + 状态机 + 边界 + 打磨清单
3. `docs/plan.md` — ≥3 个带验收命令的阶段
4. 代码补 `@feature` 标记、测试补 `@covers` 标记，**补真实缺失功能**
5. `docs/acceptance.md` — 逐条验收 + 桌面/移动截图人工核对
6. `node scripts/gate.mjs games/<slug>` 必须全绿
7. **过门禁后再按上面的「结构性空洞通用排查法」自审一轮**，并对照 `docs/audit/<slug>.md`（若有）

### 2026-12-01 轮次：Ripple Song 首屏重构（满屏驻波）

这一轮没开新游戏（ripple-song 已交付），做的是**把它从「能玩」推到「一眼惊艳」**。
起因是真去看截图 —— 旧截图里首屏**左边 60% 是纯黑**，
而验收记录里早就写着「首屏波场铺开需要时间…首屏的壮观感依赖玩家等上几秒」。
**这条已知差距正是和用户「让人眼前一亮、令人震惊」那条标准正面撞上的。**

**改了什么**（`games/ripple-song/`，F-021）

| # | 改动 | 为什么 |
| --- | --- | --- |
| 1 | 标题画面改成 **attract 演示态**：波场预热到稳态（420 步）、波源每 620ms 漂移一次（不钻礁石不越界）、**不计时不判负** | 首屏第一帧就是满屏驻波，不再是半张黑屏 |
| 2 | **正式关卡也从稳态起步**（与关卡生成器取共鸣点阈值时同一个稳态，共用 `STEADY_STEPS` 常量） | 首屏→开局不再「清零再荡开」；且开局状态与关卡设计所依据的状态**逐格一致** |
| 3 | 顺手修掉：**标题画面其实是个会走完 45 秒时限然后自己判负的真实对局** | 放着不管 45 秒，「波散了」会自己弹出来 |
| 4 | 顺手修掉：**通关画面并排两个一模一样的「下一关」按钮**（上一轮加 `canAdvance()` 守卫时带出来的回归） | 主按钮 =「下一关」，次要按钮 =「重玩本关」，各司其职；幽灵按钮不再推进关卡 |
| 5 | 版式：布局上限 1320→1560px、海面列占比提高、整块垂直居中 | 底部那片空白分到上下两侧，不再像「内容堆在上面」 |

**难度契约有没有被破坏？——逐条重验了**（预热开局下）
参考路线能通关 ✅ / 挂机路线判负且零分无一点亮 ✅ / **200 次随机走位仍 0 通关** ✅。
预热跑的是 `stepWave()` + `updateEnvelope()`（关卡里那套波动方程），**规则仍然只有一份**。

> 📌 两条方法论：
> ① **看截图才能发现这类问题** —— 读代码时「标题画面渲染了一个场」看着完全正常，
>    只有真看图才发现那半张黑屏、那两个撞名的按钮。
>    所以 `scripts/shoot.mjs`（新增，可复现截图 + `--solve` 自动通关）进仓库了。
> ② **设计文档与实现不符时，标出来而不是删掉** —— 设计文档状态机里写了 `P`/`Esc` 暂停，
>    但代码里从来没有 `paused` 态。本轮把它标成「⚠️ 尚未实现」并记进验收的已知问题，
>    **没有悄悄删掉这条设计**（删掉就成了「为了过闸门而降标准」）。

**本轮新立项**：`ripple-song`（涟歌）—— 核心循环引擎 `puzzle-pressure`，
签名钩子「你不能点亮目标，你只能移动波」，峰值时刻「驻波收敛」。
架构铁律：**波场模拟只在 JS 里跑，GPU 只负责把波场画出来，绝不让 shader 成为规则的第二实现。**
详见 `games/ripple-song/docs/{proposal,design,plan}.md`。

**Ripple Song 已完成**：四道门禁全绿（`gate.mjs games/ripple-song` 通过），
20 项 F-ID 四向追溯完整，39 条测试全绿，玩法链路**端到端验证可通关**
（方向键把波源挪到标准解 → 全部共鸣点点亮 → 结算 → 下一关解锁），
桌面 + 移动四张截图（首屏 / 通关态）已人工核对。
部署 https://1kmv6wsqypd39.space.mcode.cn（curl 200）。

**阶段 A（存量 6 款）已于 2026-11-29 收官**：6 款全部走完四道门禁并交付 ——
kanji-rush、element-forge、angler-almanac、tetra-cascade、townscript、ripple-song、ball-foundry
共 7 款全部 `gate.mjs` 通过（ball-foundry 是最后一款）。
2026-11-30 起又给这 7 款**全部补做了「过门禁后的结构性空洞自查」**，
共抓出 5 条真缺陷（ball-foundry 1、ripple-song 4、angler-almanac 1、kanji-rush 1、
element-forge 5 条上轮遗留），全部已修并补了回归用例。

**ball-foundry 已完成**（2026-11-29）：四道门禁全绿，22 项 F-ID 四向追溯完整，50 条测试全绿，
难度契约三档实测 **90 颗（轮转铺开）/ 20 颗（同列不规划）/ 0 颗（挂机零产出）**，
四张截图人工核对过，部署 https://w926zl3ou2xcg.space.mcode.cn（curl 200，线上浏览器实测 8/8 全部落定并结算铜钱）。

> ⚠️ **过门禁后一定要再自查一轮**（ball-foundry 实证）：门禁全绿之后，
> 按「结构性空洞通用排查法」查**审计脚本没覆盖到的玩家路径**，
> 又抓出一条 P1：**成就其实解锁了、提示条也弹了，但成就列表永远不刷新**
> （`renderAchievements()` 只在 `renderAll()` 里被调用，三条事件路径都漏了）——
> 玩家看到的是「提示说解锁了、列表还是 —」的错位画面。
> 旧冒烟用例只断言了成就**条数**（8 条），完全没验过解锁状态，所以一直没被发现。
> 自查脚本：`docs/audit/ball-foundry.postgate.audit.browser.mjs`。

> 📋 **过门禁后自查的进度**（每款都要做一遍，查审计没覆盖到的玩家路径）：
> tetra-cascade ✅ 已做（8 条路径全部正常，见 `docs/audit/tetra-cascade.md` 的 E2 节）；
> ball-foundry ✅ 已做（抓出 1 条 P1，见上一条）；
> ripple-song ✅ 已做（**抓出 3 条 P1 + 1 条渲染 bug，全在关卡解锁链上**，见 `games/ripple-song/docs/acceptance.md`）；
> townscript ✅ 已做（未发现问题，顺手补掉拆除路径漏刷成就面板的潜在隐患，见 `docs/audit/townscript.md` 的 D2 节）；
> element-forge ✅ 已做（**挖出一件更值得记的事：上一轮审计列成「本轮必修」的 5 条，代码里一条都没动** —— 审计报告本身也要被验证，见 `docs/audit/element-forge.md` 的 D2 节）；
> angler-almanac ✅ 已做（上一轮审计的修复逐条核实**全部真落地**；抓到 1 条 P2「抛竿后统计面板不刷新」并修掉，见 `docs/audit/angler-almanac.md` 的 D2 节）；
> **还剩 1 款没做**：kanji-rush。

> 📌 **静态体检脚本**（新增，2026-11-30）：`node scripts/static-sweep.mjs`
> （**已接进门禁 `gate.mjs` 当第 7 道闸门**；`--selftest` 可跑坏样本自测）
> 门禁现在共 **8 道**：静态代码审查 / 立项评审 / 功能追溯矩阵 / 全量测试 /
> **静态体检（i18n 键 / DOM id 自洽）** / **过门禁后自查（浏览器实证）** /
> 追踪表登记完整 / 已交付项目均达标。
>

> ✅ **2026-11-30：8 道闸门在接入第 8 道之后完整跑通（`GATE_EXIT=0`）**。
> 第 8 道闸门上线当天就抓出 **2 条自查脚本自身的「假失败」** ——
> ball-foundry「火球爆裂」与 kanji-rush「加速徽标」，
> 两条都是**依赖随机结果**的断言（前者火球只有 5% 权重、且爆裂只在撞罐底时判定；
> 后者传说以上档位权重 (5+1)/169，40 次抽不中的概率 23.5%）。
> 换句话说：**断言会掷骰子，就不能当闸门**。两条都已改成确定性验证。

> 📌 第 8 道闸门是关键：7 款游戏各有一个 `docs/audit/<slug>.postgate.audit.browser.mjs`，
> 专查机器闸门看不见的「事件路径漏刷面板」类缺陷 ——
> 2026-11-30 那一轮就抓出 5 条真缺陷（ball-foundry 1、ripple-song 4、angler-almanac 1、
> kanji-rush 1、element-forge 5 条上轮遗留）。**这类洞静态扫不出来**：
> 静态分析只能发现「任何事件路径都不刷」的面板，发现不了「某条路径漏刷」——
> 试过做静态扫描器（`scripts/stale-panel-sweep.mjs`），结论是它抓不住真实案例，
> 所以只留作辅助诊断，**不进闸门**；真正守住这条的是浏览器自查。
> 一次扫全仓 7 款的「静默失效」两类洞 —— 它们**不会让任何测试变红**，只让界面悄悄坏掉：
> ① **i18n 键不存在** → 界面出现 "undefined"（本轮就抓到 2 条：tetra-cascade 的
>    `reset_confirm`、townscript 的 `toast_buy`）；② **DOM id 对不上** → `el()` 返回 null
>    → 运行时抛错或什么都不发生。
> 扫描器已用坏样本自证（删键必报、还原即净）。**改完 i18n 或 DOM 后跑一遍。**
> ③ **静态体检第 6 类检查（2026-11-30 新增）**：**过门禁后自查脚本引用的 DOM id 必须在
>    游戏 index.html 里存在**。自查脚本引用了不存在的 id 时，那条断言会**恒假**
>    （读到的永远是 undefined / 0），而且不报任何错 —— 实测 ball-foundry 的「火球爆裂」
>    断言读了 `#stat-bursts`，而爆裂次数压根没渲染到界面上，那条验证从来没成立过。
>    已用坏样本 + 真实文件双重自证。

> ⚠️ **审计报告里的「本轮必修」清单本身也要被核实**（element-forge 实证）：
> 上一轮审计把 B-4/B-5/B-6/B-7/B-8 明确列成「本轮必修」，TRACKER 也写了「已修 4 处结构性空洞」，
> 但那 5 条**代码里一条都没动** —— 审计结论和实现脱节了。
> 教训：**审计报告不能只当文档存档**，下一轮要逐条对照代码核实，
> 确认「修好了」而不是只确认「报告里写了」。

> ⚠️ ball-foundry 这次修复挖出的三个真物理缺陷，是这一类手写物理沙盒的通用坑，值得抄进后续新项目：
> ① **「停没停」不能只看瞬时速度**：位置修正会不断把球推回原处，瞬时速度一直在抖，
>    但球的**净位移是 0**。要用「窗口净位移」判，而且要用**窗口起点**而不是每帧重置的参考点。
> ② **位置修正量不能为负**：`(overlap - slop)` 在重叠量小于 slop 时是负的，
>    会把两颗相切的球往里拉 → 每帧交换位置 → 谁也停不下。修正量必须钳成非负。
> ③ **完全重合的球不能跳过**：`d2 < 1e-9` 时法向没有定义，跳过会让它们永远粘在一起，
>    邻居的接触判定跟着一起退化。要给一个确定性的分离方向。

> ⚠️ **过门禁后自查脚本自己也会假阳性 / 假阴性**（2026-11-30 第 2 轮实证）——
> 自查接进门禁后，脚本自身的缺陷会直接变成「假故障」和「假安全」，两类各抓到 1 例：
> ① **假阳性（ripple-song B3）**：判负用「遮罩标题含『失败』两个字」判断，
>    而判负标题其实是「**波散了**」→ 断言永远不成立，每轮白等 4 分钟再报一条不存在的缺陷。
>    → 判据要挑**结构性信号**（判负时提示行为空、标题与标题场景不同），
>    **不要依赖本地化文案** —— 文案会改、会换语言。
> ② **假阴性（angler-almanac D）**：图鉴解锁数用 `dexAfter >= dexBefore` 断言，
>    而那一条鱼**断线跑了** → `0 → 0` 空转，等于什么都没验；
>    同时收线一直点 `#stage`，但收线输入其实绑在 `#reel-panel` 的 pointerdown 上
>    → 每竿都必然跑掉，**永远走不到成功分支**，那条路径等于没被测过。
>    → 「只断言存在性」和「`>=` 这种弱比较」在自查脚本里同样是糊弄；
>    断言必须**要求状态真的推进**（图鉴条数必须变多、必须真的钓上鱼）。
> ③ **判定落在「一帧之后」的机制，不能靠外部轮询点击**：收线判定发生在下一帧，
>    而外部点击有几十毫秒往返延迟 → 大量点击落在甜区外（张力 +14），鱼反而被扯断。
>    → 改成**页面内 rAF 自动操作**（走游戏自己的处理器），零往返延迟。
> ④ **秒级窗口的按钮，Playwright 的可操作性检查就可能把它耗过去**：
>    起竿按钮在窗口过期后变 hidden，`page.click()` 会一直等到超时并**抛异常打断整个脚本**。
>    → 给短超时 + 页面内派发兜底，且**重试整轮**而不是让异常冒出去。
> 教训：**「校验器必须用坏样本自证」这条要求同样适用于自查脚本** ——
>
> ⚠️ **断言依赖随机结果 = 掷骰子**（第 8 道闸门上线当天就抓到 2 条）：
> ① **ball-foundry「火球爆裂」**：火球在掉落池里权重只有 5%（橡皮 44 / 铁 26 / 黏 14 /
>    玻璃 9 / **火 5** / 磁 1.6 / 金 0.4），40 次不出火球有 13% 概率；
>    而且**爆裂只在撞到罐底时判定**（`src/logic.js:290-296`，落在球堆上不炸，是有意设计），
>    前面投的球把罐子垫高了，火球落在堆上就永远炸不开。
>    → 改成「**每次投球前先清空罐子** + 一直投到图鉴里真的出现火球为止」
>    （图鉴每项带 `data-material` / `data-dropped`，是确定的观察点）。
> ② **kanji-rush「加速徽标」**：档位权重 n100 / r45 / sr18 / **ssr5** / ur1，
>    抽中传说以上的概率 (5+1)/169 = 3.55%，**40 次都抽不中的概率 23.5%**。
>    → 改用游戏自己的**保底**机制：预置 `pity = 60`（= PITY_LIMIT），
>    按规则下一抽必定出传说（`src/logic.js:172`）→ 加速徽标必定点亮。
> 通用判据：**断言要么给出确定的前置条件（保底 / 预置状态 / 清场），
> 要么就不断重试直到命中 —— 不能靠「多试几次大概能中」。**
> 一个会假阳性的自查脚本比没有自查更糟：它把闸门变成了随机数。
>
> ⚠️ **第 8 道闸门第一次跑就抓到了自查脚本里一条「结构性不可达」的断言**
> （ball-foundry F 段「火球在真实页面里炸出粒子」）。这条断言有两个致命前提，脚本一个都没满足：
> ① 火球是**随机摇**出来的（掉落池权重：橡皮 44 / 铁 26 / 黏 14 / 玻璃 9 / **火 5** / 磁 1.6 / 金 0.4）
>    —— 「投 40 次然后看看有没有粒子」等于赌运气，40 次不出火球有 13% 概率；
>    并发时帧率更低、球落地更慢，更容易一颗都摇不到（闸门实测：并发下 40 次投放 0 次爆裂）。
> ② **爆裂只在撞到罐底时判定**（`games/ball-foundry/src/logic.js:290-296`）——
>    落在球堆上不炸，是有意设计。而前面投的球把罐子垫高了，火球落在堆上 → 永远炸不开。
> 修法：**每次投球前先清空罐子**，让这颗球必然落到罐底；
> 一直投到图鉴里**真的出现火球**为止（图鉴每项带 `data-material` / `data-dropped`，是确定的观察点）。
> 教训：**断言要同时校验「前置条件」和「结果」** ——
> 只查结果、不查前置条件，断言就会在「前置条件不满足」时退化成随机数，
> 这样的断言比没有断言更危险：它会让闸门变成掷骰子。
>
> **下一轮目标**：由用户对 tetra-cascade 的答复决定 ——
> ① 若选「重做核心」：按四道门禁重开 `tetra-cascade` 的核心重设计（候选内核：方块即装置 / 流沙化 / 重力可编辑）；
> ② 若选「保持定位」：存量线已收官，按「每轮执行清单」第 3 条从 `docs/research/opengame-catalog.tsv`
>    （277 款已验证玩法机制）里挑新立项；
> ③ 无论哪种，**继续按四道门禁走**。
>
> **ripple-song 侧还有一条待办**（不依赖 tetra-cascade 的答复，可随时做）：
> **补上 `P` / `Esc` 暂停**（`paused` 态，冻结积分与计时）——
> 它在设计文档的状态机里写着，但代码里从来没实现过；
> 本轮把它标成「⚠️ 尚未实现」而不是删掉（见 `games/ripple-song/docs/design.md` 与
> `docs/acceptance.md` 的已知问题）。限时解谜里给玩家一个思考的时间窗，
> 对「核心玩法足够有吸引力」这条标准是加分项。
>
> **这两轮的方法论**：
> ① **看截图才能发现这类问题** —— 读代码时「标题画面渲染了一个场」看着完全正常，
>    只有真看图才发现那半张黑屏、那两个撞名的按钮。
>    所以 `scripts/shoot.mjs`（可复现截图 + `--solve` 自动通关）进仓库了。
> ② **设计文档与实现不符时，标出来而不是删掉** ——
>    删掉就成了「为了过闸门而降标准」。
> ③ 物理堆叠的测试必须复刻「投放与物理交错」的真实时序；计数类断言对「位置错了」这类缺陷完全无感。

## 已部署

| 游戏 | 公网地址 | 部署时间 |
| --- | --- | --- |
| Kanji Rush | https://g9b1erxsbe91s.space.mcode.cn | 2026-11-27（14 项缺陷修复后重新部署；前一版 https://fe84dtppzvcch.space.mcode.cn） |
| Element Forge | https://sp3dmwi2iirjr.space.mcode.cn | 2026-11-30（**补修上一轮审计列了却没动的 5 条**：配方手册只留 40 条 / README 层数路径与稀有度描述不实 / 孤儿词素 / 跳过链接不翻译；过门禁后自查未发现问题；前一版 https://zr6vv3h2bn8e3.space.mcode.cn，更早 https://glihx7ovioszc.space.mcode.cn） |
| Angler's Almanac | https://9of76jadfwjo2.space.mcode.cn | 2026-11-30（过门禁后自查：上一轮审计的修复逐条核实**全部真落地**；抓到 1 条 P2「抛竿后统计面板不刷新」并修掉后重新部署；前一版 https://sw066j4tihcyh.space.mcode.cn） |
| Tetra Cascade | https://64y65fo9k87yo.space.mcode.cn | 2026-11-30（全仓静态体检：补 `reset_confirm` 缺失键 —— 重置确认框原本显示 "undefined"；前一版 https://jueu578et2o4k.space.mcode.cn） |
| Ball Foundry | https://vakp34u5tijgg.space.mcode.cn | 2026-11-29（四道门禁全绿 + 僵尸堆 P0 修复 + 过门禁后自查再修「成就列表不刷新」后重新部署；前一版 https://w926zl3ou2xcg.space.mcode.cn，更早 https://rhgu3kwxcpak6.space.mcode.cn） |
| Townscript 城痕 | https://2isrtuqlgb8pb.space.mcode.cn | 2026-11-30（全仓静态体检：补 `toast_buy` 缺失键 —— 买装备的提示条原本显示 "undefined"；前一版 https://85jd0yydoqp74.space.mcode.cn） |
| Ripple Song 涟歌 | https://12a3ejt6reerc.space.mcode.cn | 2026-12-01（**首屏重构：满屏驻波** —— 标题画面改成满屏驻波演示态 + 正式关卡从稳态起步；顺手修掉「标题页放着不管 45 秒自己判负」与「通关画面两个一模一样的『下一关』」两条真缺陷；前一版 https://odylj9znjbjti.space.mcode.cn，更早 https://1kmv6wsqypd39.space.mcode.cn） |

## GitHub 同步状态

- 仓库：`wld0427/mini-game-replicas`（单仓库多目录，**公开**）
- 当前状态：✅ **正常** —— 2026-11-25 凭证恢复有效，`bash scripts/sync-github.sh` 已成功推送。
- 可见性：已设为公开（与账号既有的 12 个 fork + 自建 `claw` 保持一致）；要改回私有：
  `PATCH /repos/wld0427/mini-game-replicas {"private":true}`
- topics：`mini-game` `web-game` `html5` `javascript` `replica` `game` `canvas-game` `showcase`
- 备注：沙箱出口 IP 共享，偶发 `gnutls_handshake()` TLS 中断；推送走 `scripts/push-retry.sh`（8 次指数退避重试）。
- ⚠️ 定时任务在**独立工作区**执行，多会话并发推同一分支会分叉。`sync-github.sh` 会先
  `fetch` + `rebase` 再推；遇到冲突脚本会中止 rebase 并报错，不要硬推。
- 2026-11-25 实测：另一会话先推了 5 个提交（CI / push-retry / TRACKER），本轮首次推送被
  non-fast-forward 拒绝；`git fetch origin main && git rebase origin/main` 干净合并后，
  `sync-github.sh` 第 3 次尝试推送成功。**每轮开工先 fetch + rebase**，别等推送失败再补。
- ⚠️ 2026-11-26 记录：定时任务曾被平台因 **Token Plan 用量触顶**自动置为
  `paused_after_failures`（错误码 2067）。恢复办法：补充额度/升级套餐后重新启用任务。
  任务频率已按用户要求从每 30 分钟改为 **每 2 小时**（`0 */2 * * *`），token 消耗降为 1/4。
- ⚠️ `git fetch` 和 `git push` 一样会因 TLS 中断失败，**fetch 也必须重试**
  （实测第 3 次才成功）。`sync-github.sh` 里的 fetch 目前只试 1 次，
  遇到失败会跳过 rebase 直接 push —— 有分叉风险，后续可改为复用 `push-retry.sh` 的退避逻辑。

## CI 状态

- 配置存放：`ci/github-actions.yml`（**不在** `.github/workflows/` 下）
- 原因：当前 classic PAT 的 scopes 只有 `repo`，GitHub 拒绝写入 `.github/workflows/`，
  硬放会导致**每一次推送都被 remote rejected**。
- 启用方式：token 补上 `workflow` scope 后执行 `bash scripts/enable-ci.sh`，
  脚本会自动把它搬进 `.github/workflows/ci.yml` 并推送。
- CI 内容：`node scripts/review.mjs` + `node scripts/run-tests.mjs`，与本地质量闸门一致。

## 候选池（下一轮可做）

> 定时任务每轮从这里挑一个未被做过的候选；做完后移入上方项目清单。
>
> **选品来源升级（2026-11-27）**：新增 `docs/research/opengame-catalog.tsv` ——
> 277 款**已商业验证**的玩法机制（中文标题 / 描述 / 体裁 / 朝向 / 操控说明 / 变现标签）。
> 候选池从"随机搜网"改为"查表"。调研报告见 `docs/research/opengame.md`。

> **选品来源再升级（2026-12-02）**：并入**开源游戏审计池** 154 条
> （`bobeff/open-source-games` 清单的逐条健康度审计：许可 / 语言 / 维护状态 / star）。
> 筛选改为**可复核脚本**：`scripts/candidate-screen.mjs` → `docs/research/candidate-screen.tsv`。
> 筛选维度已按新方向改为：美术上限 / 前沿契合 / 可测性 / 闭环完整 / 可行性 / 差异化。

| 候选 | 上游 | 玩法内核 | 备注 |
| --- | --- | --- | --- |
| 元素周期表配对 | 常见记忆游戏 | 元素符号配对翻牌 | 简单，但可加入倒计时 |
| 像素画画板 | doodle 类 | 画笔/橡皮/调色板 + 导出 PNG | |
| 星球折叠 | fold 类 | 折纸网格判定覆盖 | 算法可测 |
| 反应力测试 | 反应测试类 | 点击变色计分，防作弊 | |
| 2048 变体 | 2048 | 加同色合并/网格锁 | |

### 从 opengame 选品目录筛出的候选（`docs/research/opengame-catalog.tsv`）

> 以下是**进入立项评审的候选**，不是开工名单。开工仍需走 `docs/process/` 四道门禁。
> 筛选条件：纯 2D、逻辑可单测、与已有 6 款不重复、中文市场已验证。

| slug | 中文名 | 引擎 | 一句话机制 |
| --- | --- | --- | --- |
| `unbolt-screw-51` | 拆螺丝 51 关 | puzzle-pressure | 拧松螺丝让废料掉落，目标板不能碰 |
| `hanzi-brain-spot` | 汉字脑洞找茬 | puzzle-pressure | 拆字/找视觉双关，抖音全民爆火 |
| `idiom-chain-pro` | 经典成语接龙 | progression-rng | 首尾相连填词，题库层层解锁 |
| `bottle-fill-puzzle` | 烧脑挑战装满瓶子 | puzzle-pressure | 尺寸匹配的物理投放与收纳 |
| `pin-rescue` | 熔金拔针 | skill-flow | 拔针改变物理路径，水与熔岩混合成石 |
| `meme-spotter-king` | 玩梗找茬王 30 关 | puzzle-pressure | 点击拖拽道具触发隐藏剧情 |
| `merge-to-ten` | 数字合成十 | strategy-combo | 相同数字相邻即合并，规划空间 |
| `one-stroke-dots` | 一笔画连点成线 | puzzle-pressure | 不回头不重复一笔点完所有格 |
| `happy-glass-draw` | 欢乐水杯画线 | skill-flow | 自由画线搭导流槽，星评级 |
| `cut-the-rope-mini` | 割绳子 | skill-flow | 算准摆动时机切断绳索 |
| `catch-piggy` | 抓小猪：全堆里揪三只 | skill-flow | 倒计时内翻找三个同款配对 |
| `goods-sort-master` | 货柜消除大师 | strategy-combo | 多层货架挪动凑三消 |

> 已完成并移出候选池：
> - 单词合成器 → `games/element-forge/`（Element Forge 元素熔炉）。把「AI 兜底造词」换成
>   **本地确定性构词引擎**（定语 + 中心语），避免外部 API 依赖，同时保留「同一配方永远同一结果、可抄配方」。
> - 钓鱼图鉴 → `games/angler-almanac/`（Angler's Almanac 渔汛录）。做成了**三段式技巧循环**
>   （抛竿 → 咬钩窗口抢起竿 → 遛鱼收放线），遛鱼是纯逻辑层里的确定性力学
>   （三角波标记 + 甜区 + 张力），所以既能单测也能让冒烟测试真的玩通关。
> - 无尽方块 → `games/tetra-cascade/`（Tetra Cascade 无尽方块）。旋转态**机械生成**并由单测守护
>   （每个旋转态必须等于上一个旋转 90°），踢墙表自研；收集层做成「7 种方块 × 3 条里程碑」共 21 条。
> - 落球物理沙盒 → `games/ball-foundry/`（Ball Foundry 落球坊）。物理写成**定步长确定性模拟**，
>   于是「帧率无关 / 防穿模 / 堆叠不穿透 / 手感层」都能直接写成断言，而不是只能靠肉眼。

> 已完成并移出候选池：单词合成器 → 实际落成 `games/element-forge/`（Element Forge 元素熔炉）。
> 本作把「AI 兜底造词」换成了**本地确定性构词引擎**（定语 + 中心语），
> 避免外部 API 依赖，同时保留「同一配方永远同一结果、可抄配方」的核心体验。

## 外部资源：游戏开发 skills

- 已安装 [gamedev-skills/awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)
  的**全部 80 个 skill**（79 个 + router）到 `/workspace/.skills/`，扁平结构 `<name>/SKILL.md`，
  frontmatter 与目录名逐个校验通过。
  - 引擎无关 16 个：`physics-tuning` / `game-feel` / `input-systems` / `audio-design` /
    `game-ui-ux` / `save-systems` / `performance-optimization` / `camera-systems` /
    `level-design` / `procedural-gen` / `game-ai` / `dialogue-systems` / `create-game-assets` /
    `shader-programming` / `ai-behavior-trees-utility-ai` / `pixijs-rendering`
  - 品类范式 9 个：`puzzle` / `platformer` / `roguelike` / `rpg` / `card-game` / `tower-defense` /
    `survival-crafting` / `fps-shooter` / `visual-novel`
  - 流程 5 个：`game-jam` / `game-docs` / `prototype-fast` / `itch-publish` / `steam-publish`
  - 引擎专属 49 个（Godot / Unity / Unreal / Phaser / three.js / Roblox / Bevy / Defold / LÖVE / pygame / Ebitengine）
- 每个 skill 末尾都追加了「本仓库适配」小节：把 Godot / Unity 写法映射到本仓库的
  **零构建 vanilla JS 静态站**（定步长物理、无引擎相机 / 粒子节点、DOM / SVG 渲染、
  WebAudio 合成音效、命名动作表输入）。引擎专属的 skill 额外标注「API 部分不适用，只取设计原则」。
- 落地效果：`games/ball-foundry/` 直接按 `physics-tuning` 实现了定步长 + 渲染插值 + 单帧步数上限
  + 速度上限防穿模 + 多趟求解器迭代；按 `game-feel` 实现了创伤抖动与打击停顿，
  并把技能要求的「同一事件 30ms 内触发两次 → 时间倍率必须回到 1.0」写成了单测；
  按 `performance-optimization` 把满罐物理的耗时写成了性能预算断言。

## 每轮执行清单（2026-12-02 起）

1. 读取本文件，确认上一轮是否收尾；若有 `开发中` 条目，**接着做**而不是开新坑
2. **存量 7 款已冻结** —— 除非用户点名要求，否则不投入任何一轮。
   当前唯一进行中的阶段是 **阶段 B**（新立项）。
3. 选候选：优先查 `docs/research/candidate-screen.tsv`（431 条，已按美术上限/前沿契合/
   可测性/闭环/可行性/差异化量化排序）；命中信号列可复核每一条加分来自哪条规则
4. **先做立项评审**（`docs/proposal.md`）：核心循环引擎 / 独特钩子（Signature Twist + Peak Moment）/
   参考调研，三节缺一不可，`node scripts/design-review.mjs` 必须过
5. 再做功能设计文档（`docs/design.md`，含 **16 项左右的功能清单 + 难度契约**）与开发计划（`docs/plan.md`）
6. 在 `games/<slug>/` 实现原创版本：逻辑层（`src/logic.js`，不碰浏览器 API）+ 表现层 + 样式 + 多语言 + 音效
7. 写单元测试（核心规则，确定性）与 Playwright 冒烟测试（真实浏览器），
   每条功能在代码与测试里分别留 `@feature F-xxx` / `@covers F-xxx` 标记
8. 跑 `node scripts/gate.mjs` —— **全部通过**才算完成；有失败 → 修复后重跑
9. 通过后：部署到公网 → 回填本文件 → 提交 git → 推送 GitHub

> **审计报告要写 P0/P1/P2 分级**（见 `docs/process/README.md` 第 ⑥ 节），
> 同一核心循环连续两轮出 P0 就换机制，不要一直调参数。
