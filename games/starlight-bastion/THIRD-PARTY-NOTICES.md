# 第三方组件声明 —— 星辉堡垒 Starlight Bastion

本项目为**零打包器**的原生 ESM 静态站。所有第三方代码都 **vendored 到仓库本地**，
运行时不引用任何 CDN（`scripts/review.mjs` 的 `external-dep` 规则会判失败）。

## three.js

| 项 | 内容 |
| --- | --- |
| 库名 | three.js |
| 版本 | **0.187.0**（精确固定；构建产物内 `REVISION = '187'`） |
| 许可 | MIT |
| 来源 | <https://github.com/mrdoob/three.js> · npm 包 `three@0.187.0` |
| 版权声明 | Copyright 2010-2026 Three.js Authors（见 `assets/vendor/three/LICENSE`） |
| 用途 | 渲染管线 / 光照与阴影 / 色调映射 / 后期处理链 / 程序化噪声 |
| 入库位置 | `assets/vendor/three/` |

### 入库文件清单

| 文件 | 说明 |
| --- | --- |
| `build/three.core.js` | three.js 核心（几何 / 材质 / 场景图 / 色彩管理） |
| `build/three.webgpu.js` | WebGPU 入口构建（含 WebGL2 回退后端） |
| `build/three.tsl.js` | TSL 节点构建层（`three.webgpu.js` 依赖它） |
| `addons/tsl/display/BloomNode.js` | 泛光节点（后期链） |
| `addons/tsl/display/ChromaticAberrationNode.js` | 色散节点（后期链） |
| `addons/tsl/display/FilmNode.js` | 胶片颗粒节点（后期链） |
| `addons/math/ImprovedNoise.js` | 星云底纹的程序化噪声 |
| `LICENSE` | MIT 原文（**MIT 要求保留版权声明，勿删**） |

> **为什么后期链是节点管线而不是经典 `EffectComposer`**：
> three.js 0.187.0 的经典后期 addons 从 `three` 导入 `WebGLRenderTarget` / `ShaderMaterial` /
> `UniformsUtils` 等导出，而 `three.webgpu.js` **不导出它们** ——
> 经典链在 `WebGPURenderer` 上 import 即报错，跑不起来。
> 官方给 WebGPU 的后期链就是节点管线（`three/addons/tsl/display/*`），
> 而且它**一条代码同时覆盖 WebGPU 与 WebGL2 回退** —— 正好是技术路线要的那件事。
> 详见 `docs/process/依赖策略.md` 的「已知上游限制」。

### 复现方式

```bash
npm pack three@0.187.0          # 得到 three-0.187.0.tgz
tar -xzf three-0.187.0.tgz
# 把 package/build/*.js 与 package/examples/jsm/** 拷进 assets/vendor/three/
#   （本项目实际用到：build/{three.core,three.webgpu,three.tsl}.js
#     + examples/jsm/tsl/display/{BloomNode,ChromaticAberrationNode,FilmNode}.js
#     + examples/jsm/math/ImprovedNoise.js + LICENSE）
```

> 注：npm 包发布的是**未压缩**构建（官方 release 资产里的 `.min.js` 不在 npm 包内），
> 因此入库体积约 3.9 MB —— 这是「与 npm 上那个版本逐字节一致」的代价。
> 换来的是：版本可复现、来源单一、不引入任何构建步骤。

## 引入方式

用 **import map**（无打包器）：

```html
<script type="importmap">
{
  "imports": {
    "three": "./assets/vendor/three/build/three.webgpu.js",
    "three/webgpu": "./assets/vendor/three/build/three.webgpu.js",
    "three/tsl": "./assets/vendor/three/build/three.tsl.js",
    "three/addons/": "./assets/vendor/three/addons/"
  }
}
</script>
```

## 边界

- **`src/logic.js` 与 `src/render/adapter.js` 不得 import 任何外部包** ——
  由 `test/render.test.mjs` 的依赖守卫断言强制（机器断言，不靠自觉）。
  理由：规则层一旦引入渲染库，就很容易把判定塞进 material/shader，
  那样单测就测不了，「规则只有一份」的铁律也就没了。
