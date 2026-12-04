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

### 阶段 2：渲染层（three.js 前沿实现，不自造轮子）

**做什么**
用 **three.js 0.187.0** 实现渲染层：
- `WebGPURenderer`（`three/webgpu` 入口）—— WebGPU 后端，**不可用时自动回退 WebGL2**，
  一套代码覆盖两种后端，**不需要自己写两遍**；
- `InstancedMesh` 渲染体素（网格 32×32 = 1024 格 = 1 个 draw call）；
- 后期链用 three.js 的**节点管线**（`RenderPipeline` + `pass()` + `bloom()` + 色散 / 颗粒 / 暗角节点）——
  **不是**经典 `EffectComposer` 链：three.js 0.187.0 的经典后期 addons 依赖
  `WebGLRenderTarget` / `ShaderMaterial` 等**经典构建**的导出，而 `three.webgpu.js`
  根本不导出它们 —— 实测经典链在 `WebGPURenderer` 上 import 即报错。
  官方给 WebGPU 的后期链就是节点管线（`three/addons/tsl/display/*`）✓
- 内置方向光 + 环境光 + 阴影贴图 + `ACESFilmicToneMapping` + `outputColorSpace`；
- `three/addons/math/ImprovedNoise.js` 生成星云背景。

**入库方式**
vendored 到 `games/starlight-bastion/assets/vendor/three/`（**禁止 CDN**，
`scripts/review.mjs` 的 `external-dep` 规则会判失败），用 **import map** 引入，
**不需要打包器**（three.js 原生 ESM）。版本精确固定 `0.187.0`，
并写 `games/starlight-bastion/THIRD-PARTY-NOTICES.md`。

**产出文件**
- `games/starlight-bastion/assets/vendor/three/build/{three.core,three.webgpu,three.tsl}.js`
  + `addons/tsl/display/{BloomNode,ChromaticAberrationNode,FilmNode}.js`
  + `addons/math/ImprovedNoise.js` + `LICENSE`
- `games/starlight-bastion/assets/renderer.js`（场景组装 + 材质 + 后期节点管线配置）
- `games/starlight-bastion/src/render/adapter.js`（逻辑层状态 → 渲染数据，纯数据转换）
- `games/starlight-bastion/scripts/render-backends.mjs`（后端对照冒烟）
- `games/starlight-bastion/THIRD-PARTY-NOTICES.md`
- `games/starlight-bastion/test/render.test.mjs`

**验收命令**

```bash
cd games/starlight-bastion && node --test test/render.test.mjs && node scripts/render-backends.mjs
```

**期望输出**
- 渲染测试全绿
- `render-backends` 在 **WebGPU 后端**与 **WebGL2 回退后端**各跑一遍渲染冒烟，
  报告 `BACKENDS_OK`（两个后端都能出画面，且可见体素集合一致）
- `logic.js` 的依赖守卫断言通过：**`src/logic.js` 不 import 任何外部包**

**完成标准**
- `src/logic.js` 与 `src/render/adapter.js` 中不出现 `three` 或任何非相对导入
  （**机器断言**，见 `test/render.test.mjs` 的依赖守卫，不是靠自觉）
- WebGL2 回退路径在 headless Chromium 下可运行并截图
- 有 GPU 的环境下 WebGPU 后端可运行；无 GPU 环境自动降级且**不报错**
  （渲染器先做**前置探针**：WebGPU 适配器是软件实现（SwiftShader / llvmpipe）时直接走 WebGL2 ——
  那类适配器的设备会在一两秒内被丢掉，碰它只会留下一屏控制台错误；
  即便中途掉设备，也有运行期自愈重建到 WebGL2）
- vendored 文件版本与 `THIRD-PARTY-NOTICES.md` 一致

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
cd games/starlight-bastion && node --test test/*.test.mjs
cd /workspace/mini-game-replicas && node scripts/static-sweep.mjs && npx eslint scripts games
```

**期望输出**
- 浏览器冒烟（`test/interaction.browser.test.mjs`，真实浏览器真手点）：点格子种核 / 拧枝干 /
  点射 / 键盘操作 / 音频真的合成 / 共振演出触发并恢复；全程零 JS 报错
- 静态体检：`i18n 键缺失 = 0`、`DOM id 对不上 = 0`
- ESLint：`0 problems`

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
