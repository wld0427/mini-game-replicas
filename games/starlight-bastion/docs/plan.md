# 开发计划 — 星辉堡垒 Starlight Bastion

> 阶段之间是**串行门禁**：前一阶段的验收命令跑绿，才允许开下一阶段。
> 每阶段必须留下可验证的痕迹（文件 + 命令输出 + 截图）。

### 阶段 1：逻辑内核（可测的规则先于一切画面）

**做什么**
建立 `src/logic.js`：网格、生长核、生长轮、能量预算、连通分量、成环检测、
共振判定、敌人寻路、伤害结算、波次表、升级表。全部为纯函数 / 定步长，
不引用任何浏览器 API。

**产出文件**
- `games/starlight-bastion/src/logic.js`
- `games/starlight-bastion/src/logic/constants.js`（色板外的纯数值：能量/冷却/时长）
- `games/starlight-bastion/test/logic.test.mjs`

**验收命令**

```bash
cd games/starlight-bastion && node --test test/logic.test.mjs
```

**期望输出**
全部用例通过；其中必须包含 F-001 ~ F-020 每项至少一条 `@covers F-0xx` 断言；
生长幂等、并查集成环数、预算上限三条不变量各有独立用例。

**完成标准**
- `src/logic.js` 不含 `document` / `window` / `localStorage` / `requestAnimationFrame` / `Math.random`
- 三档难度契约的模拟脚本跑通且共用同一批导出函数
- 用例总数 ≥ 60

### 阶段 2：渲染层双路径（WebGPU 主 + WebGL2 回退）

**做什么**
从同一份逻辑状态出发，实现两条渲染路径：
L3 = WebGPU（compute 驱动的体素网格化 + 实例化 + WGSL 后期链）；
L2 = WebGL2（贪心网格合并 + 片元着色器 + 手写 bloom）。
另实现逻辑层状态 → 渲染状态的适配层（`src/render/adapter.js`），
保证两条路径读的是同一份数据。

**产出文件**
- `games/starlight-bastion/assets/renderer-webgpu.js` + `shaders/*.wgsl`
- `games/starlight-bastion/assets/renderer-webgl2.js` + `shaders/*.glsl`
- `games/starlight-bastion/src/render/adapter.js`
- `games/starlight-bastion/test/render.test.mjs`

**验收命令**

```bash
cd games/starlight-bastion && node --test test/render.test.mjs && node scripts/render-parity.mjs
```

**期望输出**
- 渲染测试全绿
- `render-parity` 脚本对同一份状态分别走两条路径，比对产出的体素集合与可见性，
  报告 `PARITY_OK`（两条路径的可见体素数完全一致）

**完成标准**
- `src/logic.js` 中不出现任何渲染调用（反向断言由 `scripts/art-review.mjs` 检查）
- WebGL2 路径在 headless Chromium 下可运行并截图
- WebGPU 路径在有 GPU 的环境下可运行；在无 GPU 环境下降级为 L2 且**不报错**

### 阶段 3：交互与表现层（把规则变成看得见的东西）

**做什么**
实现输入（拖动转向、点射、暂停）、HUD、生长预览、波次预警、共振演出、
结算面板、多语言（zh/en/ja）、程序化音频。

**产出文件**
- `games/starlight-bastion/assets/app.js` / `assets/app.css` / `assets/audio.js`
- `games/starlight-bastion/assets/data.js` / `assets/i18n.js`
- `games/starlight-bastion/test/interaction.browser.test.mjs`

**验收命令**

```bash
cd games/starlight-bastion && node scripts/smoke.mjs && node scripts/static-sweep.mjs .
```

**期望输出**
- 冒烟测试：拖动枝干 → 体素方向改变；点射 → 敌人 HP 下降；共振条件满足 → 演出触发；
  全流程跑通一次胜利结局
- 静态体检：`i18n 键缺失 = 0`、`DOM id 对不上 = 0`

**完成标准**
- 每条功能在代码里有 `@feature F-0xx`、测试里有 `@covers F-0xx`
- 静态体检与冒烟测试全绿

### 阶段 4：美术达标与交付（视觉不是最后一步，但它是交付门槛）

**做什么**
按 `docs/process/美术表现力基线.md` 做视觉实现与调优：
色板落地、光照模型（主光/环境光/边缘光）、≥4 层画面层次、bloom/分级/暗角/颗粒后期链、
材质细节、中文排版规范；产出 `docs/art-direction.md` 与 4 张截图 + 评分卡。

**产出文件**
- `games/starlight-bastion/docs/art-direction.md`
- `games/starlight-bastion/docs/shots/{desktop-idle,desktop-combat,mobile-idle,mobile-combat}.png`
- `games/starlight-bastion/docs/acceptance.md`（含 4 张截图的 7 维评分卡）
- `games/starlight-bastion/docs/audit/starlight-bastion.postgate.audit.browser.mjs`

**验收命令**

```bash
cd games/starlight-bastion && node scripts/art-review.mjs . && node scripts/gate.mjs .
```

**期望输出**
- `art-review`: 色板检查通过、4 张截图齐全、像素方差检测通过（无纯色图）、
  评分卡总分 ≥ 25/35
- `gate.mjs`: 全部 9 道闸门 `GATE_EXIT=0`

**完成标准**
- 桌面/移动 × 首屏/对局中 四张截图**人工看过**并评分
- 部署后 `curl` 验证首页与关键资源返回 200
- `docs/acceptance.md` 记录逐条验收结论与已知差距
