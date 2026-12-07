/**
 * 星辉堡垒 Starlight Bastion —— three.js 渲染层
 *
 * 技术路线（见 docs/process/依赖策略.md）：
 *   · WebGPURenderer（`three/webgpu` 入口）—— WebGPU 后端，**不可用时自动回退 WebGL2**，
 *     一套代码覆盖两种后端，不需要自己写两遍；
 *   · InstancedMesh 渲染体素（32×32 = 1024 格 = 1 个 draw call）；
 *   · 后期链用 three.js 的**节点管线**（`PostProcessing` + `pass()` + `bloom()`
 *     + 色散 / 颗粒 / 暗角节点）—— 一条代码同时跑 WebGPU 与 WebGL2；
 *   · ImprovedNoise 生成星云背景。
 *
 * 为什么用节点管线而不是经典 EffectComposer：
 *   three.js 0.187.0 的经典后期 addons 依赖 `WebGLRenderTarget` / `ShaderMaterial`
 *   等**经典构建**的导出，而 `three.webgpu.js` 根本不导出它们 ——
 *   经典 EffectComposer 链在 WebGPURenderer 上跑不起来（实测：import 即报错）。
 *   官方给 WebGPU 的后期链就是节点管线（`three/addons/tsl/display/*`）✓
 *
 * 铁律：**本文件不参与任何判定。** 它只把适配层给出的纯数据画出来；
 * 「谁通电、谁死了、有没有成环」全部在 src/logic.js 里。
 */

import * as THREE from 'three/webgpu';
import { pass, uv, smoothstep, mix, float, uniform } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { film } from 'three/addons/tsl/display/FilmNode.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';

import {
  buildRenderData, visibleVoxelFingerprint,
  PALETTE, SCENE_COLORS, VOXEL_COLORS, ENEMY_COLORS, ENEMY_VISUALS,
  cellToWorld, GRID_SIZE, CELL_SIZE,
} from '../src/render/adapter.js';
// 共振时长是纯数值：演出要按它算进度（0→1），但「有没有共振」仍然只由逻辑层给。
import { RESONANCE_DURATION } from '../src/logic/constants.js';

/** 网格最多多少个体素（32×32）。 */
const MAX_VOXELS = GRID_SIZE * GRID_SIZE;
/** 敌人最多同时多少个。 */
const MAX_ENEMIES = 64;

/** 把色板里的 hex 拆成 sRGB 字节（贴图要的是字节，不是 three.js 的线性值）。 */
function paletteBytes(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/**
 * 地形高度贴图：一格一个像素，高处亮、低处暗。
 *
 * 逻辑层早就算好了起伏（buildTerrain），但渲染层从来没读过它 —— 于是「向高台」这条偏好
 * 指向的东西在画面上根本不存在，玩家只能从三个字猜。这里把高度画成透明度：
 * 颜色固定取色板 base3，只有 alpha 随高度变，不引入新色相。
 */
function makeTerrainTexture() {
  const size = GRID_SIZE;
  const data = new Uint8Array(size * size * 4);
  const [r, g, b] = paletteBytes(PALETTE.base3);
  for (let i = 0; i < size * size; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 0;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/** 固定种子的伪随机（背景星点用，不参与任何判定）。 */
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** 用 ImprovedNoise 生成星云底纹（RGBA DataTexture）。 */
function makeNebulaTexture(seed) {
  const size = 512;
  const noise = new ImprovedNoise();
  const data = new Uint8Array(size * size * 4);
  const nebula = new THREE.Color(SCENE_COLORS.nebula);
  const lift = new THREE.Color(SCENE_COLORS.ground);
  const cold = new THREE.Color(PALETTE.base3);
  const star = new THREE.Color(SCENE_COLORS.starlight);
  const random = makeRandom(seed + 7);
  const mixed = new THREE.Color();
  const half = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let v = 0;
      let amp = 0.5;
      let freq = 0.009;
      for (let o = 0; o < 4; o += 1) {
        v += amp * noise.noise(x * freq, y * freq, seed % 17);
        amp *= 0.5;
        freq *= 2.1;
      }
      v = Math.max(0, Math.min(1, v * 1.4 + 0.18));
      // 第二层：另一组噪声的冷色云带。两种云叠起来才像星云，而不是一张紫色渐变。
      let w = 0;
      let amp2 = 0.5;
      let freq2 = 0.014;
      for (let o = 0; o < 3; o += 1) {
        w += amp2 * noise.noise(x * freq2 + 31.7, y * freq2 - 12.3, (seed % 13) + 5);
        amp2 *= 0.5;
        freq2 *= 2.2;
      }
      w = Math.max(0, Math.min(1, w * 1.5 + 0.12));
      // 中心亮、四周暗：把视线往晶核那一带推（构图上的视觉重心）
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const radial = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 1.3);
      mixed.copy(lift).lerp(nebula, v * 0.85 * (0.3 + radial * 0.7));
      mixed.lerp(cold, w * 0.55 * (0.35 + radial * 0.65));
      const i = (y * size + x) * 4;
      data[i] = Math.round(mixed.r * 255);
      data[i + 1] = Math.round(mixed.g * 255);
      data[i + 2] = Math.round(mixed.b * 255);
      data[i + 3] = 255;
    }
  }
  // 星点：稀疏的亮点直接烘进底纹 —— 战场是「看得见星空的玻璃平台」，
  // 远景层不靠额外几何体，俯视机位下也照样有纵深。
  for (let s = 0; s < 620; s += 1) {
    const x = Math.floor(random() * size);
    const y = Math.floor(random() * size);
    const bright = 0.3 + random() * 0.7;
    const i = (y * size + x) * 4;
    data[i] = Math.round(data[i] + (star.r * 255 - data[i]) * bright);
    data[i + 1] = Math.round(data[i + 1] + (star.g * 255 - data[i + 1]) * bright);
    data[i + 2] = Math.round(data[i + 2] + (star.b * 255 - data[i + 2]) * bright);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** 战场网格贴图（Canvas 生成：一格一条细线 + 中心十字）。 */
function makeGridTexture() {
  const cells = GRID_SIZE;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, size, size);
  const step = size / cells;
  g.strokeStyle = 'rgba(219, 230, 255, 0.32)';
  g.lineWidth = 1;
  g.beginPath();
  for (let i = 0; i <= cells; i += 1) {
    g.moveTo(Math.round(i * step) + 0.5, 0);
    g.lineTo(Math.round(i * step) + 0.5, size);
    g.moveTo(0, Math.round(i * step) + 0.5);
    g.lineTo(size, Math.round(i * step) + 0.5);
  }
  g.stroke();
  g.strokeStyle = 'rgba(127, 227, 255, 0.35)';
  g.lineWidth = 1.5;
  g.strokeRect(size / 2 - step / 2, size / 2 - step / 2, step, step);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * 前景浮尘（Points）：飘在战场上方的细小光点。
 *
 * 机位是俯视，地面铺满整帧 —— 放在地面以下的星空永远看不见。
 * 所以把星点改成**前景层**：离镜头近、尺寸小、透明度低，
 * 画面因此多一层「隔着星尘看战场」的纵深。
 */
function makeStars(seed) {
  const count = 150;
  const positions = new Float32Array(count * 3);
  const random = makeRandom(seed);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (random() - 0.5) * 44;
    positions[i * 3 + 1] = (random() - 0.5) * 44 - 1;
    positions[i * 3 + 2] = 5 + random() * 11;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: new THREE.Color(SCENE_COLORS.starlight),
    size: 0.17,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    fog: false,
  });
  return new THREE.Points(geometry, material);
}

/**
 * 体素表面贴图：一圈斜面高光 + 接缝压暗 + 颗粒（灰度，乘到材质色上）。
 *
 * 灰度值全部由代码算出来（不用颜色字面量）：它表达的是「表面起伏」而不是色相，
 * 所以不占用色板名额。没有这层贴图，每个体素就是一块纯色 —— 美术基线 S5 判不通过。
 */
function makePanelTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  const random = makeRandom(90210);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const edge = Math.min(x, y, size - 1 - x, size - 1 - y);
      let v = 0.84;
      if (edge < 2) v = 0.52;
      else if (edge < 5) v = 1.0;
      v += (random() - 0.5) * 0.1;
      const byte = Math.max(0, Math.min(255, Math.round(v * 255)));
      const i = (y * size + x) * 4;
      image.data[i] = byte;
      image.data[i + 1] = byte;
      image.data[i + 2] = byte;
      image.data[i + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/** 战场边框贴图：一圈亮线 + 向内收的柔光 —— 把 32×32 的可种区域框成一块「平台」。 */
function makeFieldFrameTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  const tint = new THREE.Color(SCENE_COLORS.crystal);
  const line = 5;
  const glow = 22;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.min(x, y, size - 1 - x, size - 1 - y);
      let a = 0;
      if (d < line) a = 0.55;
      else if (d < line + glow) a = 0.2 * (1 - (d - line) / glow);
      const i = (y * size + x) * 4;
      image.data[i] = Math.round(tint.r * 255);
      image.data[i + 1] = Math.round(tint.g * 255);
      image.data[i + 2] = Math.round(tint.b * 255);
      image.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/** 晶核光晕贴图：中心亮、边缘淡出的径向渐变（加色混合用）。 */
function makeHaloTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  const tint = new THREE.Color(SCENE_COLORS.crystal);
  const half = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const falloff = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
      const i = (y * size + x) * 4;
      image.data[i] = Math.round(tint.r * 255);
      image.data[i + 1] = Math.round(tint.g * 255);
      image.data[i + 2] = Math.round(tint.b * 255);
      image.data[i + 3] = Math.round(falloff * falloff * 255);
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/** 晶核光柱贴图：两侧淡出、越往上越淡的竖条（加色混合用）。 */
function makePillarTexture() {
  const width = 64;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const image = g.createImageData(width, height);
  const tint = new THREE.Color(SCENE_COLORS.crystal);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const across = 1 - Math.abs((x + 0.5) / width - 0.5) * 2;
      const up = 1 - (y + 0.5) / height;
      const i = (y * width + x) * 4;
      image.data[i] = Math.round(tint.r * 255);
      image.data[i + 1] = Math.round(tint.g * 255);
      image.data[i + 2] = Math.round(tint.b * 255);
      image.data[i + 3] = Math.round(across * across * Math.pow(up, 1.4) * 255);
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/** 敌人几何体：按 ENEMY_VISUALS 的形状语言生成（方块 / 尖刺 / 厚板）。 */
function makeEnemyGeometry(visual) {
  if (visual.shape === 'spike') {
    const geometry = new THREE.ConeGeometry(visual.size * 0.62, visual.tall, 4);
    // 圆锥默认沿 +y，而场景的「上」是 +z
    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, 0, visual.tall / 2);
    return geometry;
  }
  const geometry = new THREE.BoxGeometry(visual.size, visual.size, visual.tall);
  geometry.translate(0, 0, visual.tall / 2);
  return geometry;
}

/** 等 n 帧（让渲染管线真正跑起来）。 */
function nextFrames(n) {
  return new Promise((resolve) => {
    let left = n;
    const tick = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * WebGPU 设备是否在短时间内丢失（无 GPU 的环境里会）。
 * @param {object} renderer
 * @param {number} ms
 * @returns {Promise<boolean>}
 */
async function deviceLostWithin(renderer, ms) {
  const device = renderer.backend && renderer.backend.device;
  if (!device || !device.lost) return false;
  const lost = device.lost.then(() => true);
  const timeout = new Promise((resolve) => setTimeout(() => resolve(false), ms));
  return Promise.race([lost, timeout]);
}

/**
 * WebGPU 前置探针：**真写一次 GPU 数据**，看这条管线在本机是不是真的能用。
 *
 * 为什么不能只看 `navigator.gpu` 存在就上：
 *   无 GPU 的环境（容器 / headless CI）里 `navigator.gpu` 往往存在，
 *   但 GPU 进程一写就崩，three.js 随后报「Device Lost」并在控制台刷错误 ——
 *   那种噪声会污染日志、让门禁的自查脚本误判。
 *   所以先探：探不通就直接走 WebGL2，一步都不碰 WebGPU。
 *
 * @returns {Promise<boolean>} WebGPU 是否真的可用
 */
async function probeWebGPU() {
  const gpu = globalThis.navigator && globalThis.navigator.gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return false;
    // 软件适配器（SwiftShader / llvmpipe 等）：它的 WebGPU 设备会在一两秒内被丢掉，
    // 与其等它崩了再救，不如一开始就不碰 —— 直接走 WebGL2，画面一样出得来。
    const info = adapter.info || {};
    const signature = [info.architecture, info.description, info.vendor]
      .map((v) => String(v || '').toLowerCase())
      .join(' ');
    if (/swiftshader|llvmpipe|lavapipe|software|basic render/.test(signature)) return false;
    const device = await adapter.requestDevice();
    const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, new Float32Array([1, 2, 3, 4]));
    await device.queue.onSubmittedWorkDone();
    const lost = await Promise.race([
      device.lost.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 600)),
    ]);
    return !lost;
  } catch {
    return false;
  }
}

/**
 * 创建渲染器。
 *
 * 先探 WebGPU 能不能用；能用就走 WebGPU，**不能用就直接走 WebGL2**；
 * 即便中途设备被丢掉，也有运行期自愈兜底。
 * 无 GPU 环境必须照样出画面，不许白屏、不许报错。
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{forceWebGL?: boolean, seed?: number}} [options]
 */
export async function createRenderer(canvas, options = {}) {
  const webgpuUsable = options.forceWebGL ? false : await probeWebGPU();
  let lastError = null;
  for (const forceWebGL of [webgpuUsable ? false : true]) {
    if (options.forceWebGL && !forceWebGL) continue;
    try {
      const view = await buildRenderer(canvas, { ...options, forceWebGL });
      view.render(0);
      await nextFrames(2);
      if (forceWebGL) return view;
      const lost = await deviceLostWithin(view.renderer, 1200);
      if (!lost) return view;
      lastError = new Error('WebGPU 设备丢失');
      view.dispose();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('渲染器初始化失败');
}

/**
 * 搭一套完整的渲染场景。
 * @param {HTMLCanvasElement} canvas
 * @param {{forceWebGL?: boolean, seed?: number}} options
 */
async function buildRenderer(canvas, options = {}) {
  const seed = options.seed || 20261203;
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL: !!options.forceWebGL,
    // 保留绘制缓冲：这样外部可以用 drawImage 从画布取样做「画面不是纯色」的检查
    // （无头软件渲染下截图常常等不到稳定帧，取样更硬也更稳）。
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.setSize(canvas.clientWidth || 640, canvas.clientHeight || 640, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  await renderer.init();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCENE_COLORS.base);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 300);
  // 场景的「上」是 +z，而 three.js 相机的默认 up 是 (0,1,0) ——
  // 不改的话相机会侧躺，画面上下翻转，**点击映射到对面格子**（玩家会完全摸不着头脑）。
  camera.up.set(0, 0, 1);
  // 机位：俯角要大一点 —— 晶核、敌人入口（左侧）与生长区必须**都在画面里**，
  // 否则玩家想点的地方点不到。
  //
  // 这一组是量出来的：把 32×32 网格的四个角投影到画布上，四边都留 30px 余量
  // （680px 画布）。之前那组（-13/36、fov 48）把近处的两个角切掉了 24px ——
  // 玩家点不到左下角与右下角的格子。
  camera.position.set(0, -15, 40);
  camera.lookAt(0, -1.5, 0);

  // 光照三层（美术基线 S2）：主光（带阴影）+ 环境光 + 边缘光，另加半球光补天顶/地面
  const key = new THREE.DirectionalLight(new THREE.Color(PALETTE.starlight), 1.45);
  key.position.set(14, -12, 26);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -26;
  key.shadow.camera.right = 26;
  key.shadow.camera.top = 26;
  key.shadow.camera.bottom = -26;
  key.shadow.camera.far = 90;
  key.shadow.bias = -0.0015;
  scene.add(key);
  scene.add(new THREE.AmbientLight(new THREE.Color(PALETTE.base3), 0.62));
  scene.add(new THREE.HemisphereLight(new THREE.Color(PALETTE.starlight), new THREE.Color(PALETTE.ink), 0.45));
  // 边缘光：从机位对面的斜后方打过来，只勾形体的暗面轮廓 —— 形体不再是一坨明暗
  const rim = new THREE.DirectionalLight(new THREE.Color(PALETTE.crystal), 0.9);
  rim.position.set(-20, 22, 9);
  scene.add(rim);

  // 地面：星云底纹
  const groundTex = makeNebulaTexture(seed);
  groundTex.repeat.set(1, 1);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    // 地面必须用 MeshStandardMaterial：实测换成 MeshLambertMaterial 之后，
    // 这张 DataTexture 在节点管线里采出来是黑的（星云与星点全没了，地面变成一片墨色）。
    // 粗糙度 0.98 的哑光面用 PBR 并不浪费 —— 换材质省下的那点帧时间抵不上画面塌掉。
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.98, metalness: 0.0, color: new THREE.Color(PALETTE.starlight) }),
  );
  ground.position.z = -0.55;
  ground.receiveShadow = true;
  scene.add(ground);

  // 战场网格：让「哪 32×32 格是可以种核的地方」一眼看得清
  const gridTex = makeGridTexture();
  const gridPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE, GRID_SIZE * CELL_SIZE),
    new THREE.MeshBasicMaterial({ map: gridTex, transparent: true, depthWrite: false, opacity: 0.5 }),
  );
  gridPlane.position.z = -0.5;
  scene.add(gridPlane);

  // 平台边框：把可种区域框出来，构图上有个「舞台」边界，视线不会漫出去
  const framePlane = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE + 1, GRID_SIZE * CELL_SIZE + 1),
    new THREE.MeshBasicMaterial({ map: makeFieldFrameTexture(), transparent: true, depthWrite: false, opacity: 0.85 }),
  );
  framePlane.position.z = -0.48;
  scene.add(framePlane);

  /**
   * @feature F-030 —— 规则指向物上屏：地形高度层 / 光带 / 敌人入口 / 枝干末端。
   * 这四样东西以前在画面上都不存在，玩家只能从偏好名字里猜它们朝哪儿。
   */
  // 地形高度层：把「向高台」指向的东西画出来（逻辑层算好的起伏，渲染层此前从没读过）。
  const terrainPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE, GRID_SIZE * CELL_SIZE),
    new THREE.MeshBasicMaterial({ map: makeTerrainTexture(), transparent: true, depthWrite: false }),
  );
  terrainPlane.position.z = -0.52;
  scene.add(terrainPlane);
  let terrainSum = -1;

  // 「向光」指向的东西：沿 y=0 那条边（画面下缘）的光带。
  // 逻辑层 prefScore('light') 偏好更小的 y —— 也就是朝这条光带长。
  // 之前画面上没有任何光源，玩家只能从「向光」两个字猜。
  const lightBand = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_SIZE * CELL_SIZE, 0.55),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.starlight),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  lightBand.position.set(0, -(GRID_SIZE * CELL_SIZE) / 2 - 0.1, -0.4);
  scene.add(lightBand);

  // 敌人入口：位置由逻辑层的 state.entrance 决定（与 spawnPoint 读同一份，单一真相）。
  // 「向敌」这条偏好指向的就是这里 —— 之前入口没有任何标记。
  const entranceMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.55, 1),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.enemy),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  entranceMesh.position.z = -0.4;
  scene.add(entranceMesh);

  // 枝干末端标记：玩法说明叫玩家「点枝干末端」，末端就必须看得见。
  // 用**圆形**环 —— 悬停 / 光标 / 焦点都是方形菱形框，形状不同才不会被当成同一类东西。
  const tipMesh = new THREE.InstancedMesh(
    new THREE.RingGeometry(0.30, 0.40, 32),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.starlight),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    MAX_VOXELS,
  );
  tipMesh.count = 0;
  scene.add(tipMesh);

  // 远处淡出：给画面一点纵深
  scene.fog = new THREE.Fog(SCENE_COLORS.base, 30, 90);
  scene.add(makeStars(seed));

  // 体素：**按类型分实例网格**。
  // 为什么不用一个网格 + instanceColor：three.js 0.187 的 WebGPU 节点路径
  // 并没有真正实现 instanceColor（'instanceColorStart' 属性无人创建），
  // 结果是整座堡垒一个颜色。按类型分网格，每个网格用自己的材质色，
  // 两个后端都稳，draw call 也只多几个。
  const voxelGeo = new THREE.BoxGeometry(CELL_SIZE * 0.92, CELL_SIZE * 0.92, 1);
  voxelGeo.translate(0, 0, 0.5);
  const VOXEL_MESH_DEFS = [
    { key: 'nucleus', color: VOXEL_COLORS.nucleus, emissive: 0.22 },
    { key: 'branch', color: VOXEL_COLORS.branch, emissive: 0.08 },
    { key: 'turret', color: VOXEL_COLORS.turret, emissive: 0.35 },
    { key: 'turretDark', color: VOXEL_COLORS.turretDark, emissive: 0.02 },
    // 石头（矿脉 / 碎石）必须自发光托底。实测：顶面只吃到主光 1.45x0.815 和偏蓝的环境光，
    // 经 ACES 压缩后 #46506b 掉到 (22,39,70) —— 正好撞上断电炮体 base2 那一档 (0,7,35)，
    // 玩家分不出「石头」和「没电的炮」。0.7 是按渲染管线（主光 + 环境 + 半球 + 边缘光
    // -> ACES -> sRGB）标定出来的，落点约 (62,80,124)，接近色板标称的灰 (70,80,107)。
    { key: 'vein', color: VOXEL_COLORS.vein, emissive: 0.7 },
    { key: 'debris', color: VOXEL_COLORS.debris, emissive: 0.7 },
  ];
  const voxelMeshes = new Map();
  /** 各类型体素的基础自发光强度 —— 共振演出结束后要还原回这个值。 */
  const VOXEL_EMISSIVE = new Map(VOXEL_MESH_DEFS.map((def) => [def.key, def.emissive]));
  // 表面贴图：斜面 + 接缝 + 颗粒。矿脉/残骸是石头，不给高光变化（粗糙度贴图只给金属质感的）
  const panelTex = makePanelTexture();
  const isRock = (key) => key === 'vein' || key === 'debris';
  for (const def of VOXEL_MESH_DEFS) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(def.color),
      map: panelTex,
      roughness: isRock(def.key) ? 0.95 : 0.42,
      roughnessMap: isRock(def.key) ? null : panelTex,
      metalness: isRock(def.key) ? 0.0 : 0.16,
      emissive: new THREE.Color(def.color),
      emissiveIntensity: def.emissive,
    });
    const mesh = new THREE.InstancedMesh(voxelGeo, mat, MAX_VOXELS);
    mesh.castShadow = def.key !== 'vein' && def.key !== 'debris';
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    scene.add(mesh);
    voxelMeshes.set(def.key, mesh);
  }

  // 预览：半透明的预告体素
  const previewGeo = new THREE.BoxGeometry(CELL_SIZE * 0.86, CELL_SIZE * 0.86, 0.5);
  const previewMesh = new THREE.InstancedMesh(
    previewGeo,
    new THREE.MeshBasicMaterial({
      color: SCENE_COLORS.crystal,
      transparent: true,
      // 预览是「下一步会长成什么样」的唯一画面提示，太淡就等于没有
      opacity: 0.45,
      depthWrite: false,
    }),
    MAX_VOXELS,
  );
  previewMesh.count = 0;
  scene.add(previewMesh);

  // 敌人：同样按类型分网格
  const enemyMeshes = new Map();
  for (const [type, color] of Object.entries(ENEMY_COLORS)) {
    const visual = ENEMY_VISUALS[type] || ENEMY_VISUALS.drifter;
    const mesh = new THREE.InstancedMesh(
      makeEnemyGeometry(visual),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.4,
        metalness: 0.15,
        emissive: new THREE.Color(color),
        emissiveIntensity: visual.emissive,
      }),
      MAX_ENEMIES,
    );
    mesh.castShadow = true;
    mesh.count = 0;
    scene.add(mesh);
    enemyMeshes.set(type, mesh);
  }

  // 晶核：发光的多面体
  const coreMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.78, 0),
    new THREE.MeshStandardMaterial({
      color: SCENE_COLORS.crystal,
      emissive: new THREE.Color(SCENE_COLORS.crystal),
      emissiveIntensity: 1.5,
      roughness: 0.15,
      metalness: 0.35,
    }),
  );
  scene.add(coreMesh);
  const coreRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.25, 0.05, 8, 48),
    new THREE.MeshBasicMaterial({ color: SCENE_COLORS.crystal, transparent: true, opacity: 0.55 }),
  );
  scene.add(coreRing);
  // 晶核光晕：贴地的加色光斑，把视线钉在晶核上（视觉重心 + 前景特效层）
  const coreHalo = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 11),
    new THREE.MeshBasicMaterial({
      map: makeHaloTexture(),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  coreHalo.position.z = 0.02;
  scene.add(coreHalo);
  // 晶核光柱：全场唯一的竖向元素 —— 俯视机位下画面太平，
  // 一根从晶核升起的光柱把视线钉在主体上（构图 + 光影）。
  const PILLAR_HEIGHT = 7;
  const pillar = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, PILLAR_HEIGHT),
    new THREE.MeshBasicMaterial({
      map: makePillarTexture(),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  // 平面默认躺在 XY 面（法线 +z）；绕 x 轴立 90° 让它沿 +z 站起来、法线朝相机
  pillar.rotation.x = Math.PI / 2;
  pillar.position.z = 1 + PILLAR_HEIGHT / 2;
  scene.add(pillar);

  // 后期链（节点管线）：泛光 → 色散 → 暗角 → 颗粒
  // r187 起 PostProcessing 更名为 RenderPipeline（旧的仍可用，但会打警告）
  const Pipeline = THREE.RenderPipeline || THREE.PostProcessing;
  const postProcessing = new Pipeline(renderer);
  const scenePass = pass(scene, camera);
  const scenePassColor = scenePass.getTextureNode('output');
  const bloomPass = bloom(scenePassColor, 0.72, 0.62, 0.72);
  const aberration = uniform(0.0016);
  const grain = uniform(0.045);
  // 暗角的「边缘压暗程度」做成 uniform：共振时把边缘压得更暗，视线被推回晶核。
  // 后期链随游戏状态变化（美术基线 S4），而不是一条固定参数的链。
  const vignetteFloor = uniform(0.55);
  let outputNode = scenePassColor.add(bloomPass);
  outputNode = chromaticAberration(outputNode, aberration, new THREE.Vector2(0.5, 0.5), new THREE.Vector2(1.0, 1.0));
  const dist = uv().sub(0.5).length();
  const vignette = smoothstep(0.18, 0.95, dist.mul(1.05)).oneMinus();
  outputNode = outputNode.mul(mix(vignetteFloor, float(1.0), vignette));
  outputNode = film(outputNode, grain);
  postProcessing.outputNode = outputNode;

  // 拾取：屏幕坐标 → 格坐标。
  // 相机是**斜俯视透视**，所以不能用「矩形宽高 ÷ 32」那种线性换算 ——
  // 那样点到的格子会整体偏掉（点左下角可能落到右上角去）。
  // 正确做法是把指针变成射线，与 z=0 的地面平面求交，再换算成格坐标。
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hitPoint = new THREE.Vector3();

  /**
   * 屏幕坐标 → 网格格坐标。
   * @param {number} clientX
   * @param {number} clientY
   * @returns {{x: number, y: number}|null}
   */
  /** 射线命中地面平面的世界坐标（调试与测试用）。 */
  function pickWorld(clientX, clientY) {
    camera.updateMatrixWorld();
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const point = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(groundPlane, point)) return null;
    return { x: point.x, y: point.y, z: point.z };
  }

  function pickCell(clientX, clientY) {
    // 相机矩阵必须是最新的：投影用 matrixWorldInverse、射线用 matrixWorld，
    // 两者只要有一份没刷新，点到的格子就会整体偏掉（投影和拾取对不上）。
    camera.updateMatrixWorld();
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectPlane(groundPlane, hitPoint)) return null;
    // 用 round 而不是 floor：格心正好落在整数值上，floor 会因 -1e-16 的浮点残渣
    // 把每一格都判成上一行 —— 玩家点哪儿都偏一行。格子边界在半整数上，round 才对。
    const gx = Math.round(hitPoint.x + GRID_SIZE / 2);
    const gy = Math.round(hitPoint.y + GRID_SIZE / 2);
    if (gx < 0 || gy < 0 || gx >= GRID_SIZE || gy >= GRID_SIZE) return null;
    return { x: gx, y: gy };
  }

  /** 某个格子的世界坐标投影到屏幕像素（测试与引导线用）。 */
  function projectCell(x, y) {
    camera.updateMatrixWorld();
    const rect = canvas.getBoundingClientRect();
    const world = cellToWorld(x, y);
    const point = new THREE.Vector3(world.x, world.y, 0).project(camera);
    return {
      x: rect.left + ((point.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - point.y) / 2) * rect.height,
    };
  }

  // 悬停高亮：告诉玩家「我现在指的是哪一格」
  const hoverMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.40, 0.48, 4),
    new THREE.MeshBasicMaterial({ color: SCENE_COLORS.crystal, transparent: true, opacity: 0.7, depthWrite: false }),
  );
  hoverMesh.rotation.z = Math.PI / 4;
  hoverMesh.position.z = 0.06;
  hoverMesh.visible = false;
  scene.add(hoverMesh);

  // 焦点环：刚拧过的枝干末端，环的大小随冷却收缩
  const focusMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.52, 0.60, 4),
    new THREE.MeshBasicMaterial({ color: SCENE_COLORS.accent, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  focusMesh.rotation.z = Math.PI / 4;
  focusMesh.position.z = 0.08;
  focusMesh.visible = false;
  scene.add(focusMesh);

  // 键盘光标：比悬停环更粗、金色 —— 玩家要能一眼看出「键盘现在指着哪一格」
  const cursorMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.56, 0.68, 4),
    new THREE.MeshBasicMaterial({ color: SCENE_COLORS.accent, transparent: true, opacity: 0.95, depthWrite: false }),
  );
  cursorMesh.rotation.z = Math.PI / 4;
  cursorMesh.position.z = 0.1;
  cursorMesh.visible = false;
  scene.add(cursorMesh);

  // 共振演出：两道冲击波环从晶核向外扩散（加色混合，叠在 bloom 上）。
  // 「有没有共振」由逻辑层给（data.resonance.active），这里只把进度画出来。
  const shockMeshes = [0, 1].map((i) => {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.86, 1.0, 64),
      new THREE.MeshBasicMaterial({
        color: SCENE_COLORS.crystal,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    mesh.position.z = 0.12 + i * 0.02;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  });


  // 射击光束与击杀爆点：逻辑层事件里带着「从哪打到哪 / 死在哪一格」，
  // 这里只负责画出来 —— 表现层不做任何判定。
  const BEAM_MAX = 28;
  const BEAM_MS = 170;
  const beamGeo = new THREE.BoxGeometry(0.16, 1, 0.16);
  beamGeo.translate(0, 0.5, 0);
  const beams = [];
  for (let i = 0; i < BEAM_MAX; i += 1) {
    const mesh = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(PALETTE.crystal),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    mesh.visible = false;
    scene.add(mesh);
    beams.push({ mesh, born: -1 });
  }
  const BURST_MAX = 16;
  const BURST_MS = 420;
  const bursts = [];
  for (let i = 0; i < BURST_MAX; i += 1) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.7, 0.92, 32),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(PALETTE.enemy),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    mesh.visible = false;
    scene.add(mesh);
    bursts.push({ mesh, born: -1 });
  }
  const UP = new THREE.Vector3(0, 1, 0);
  const beamDir = new THREE.Vector3();
  const beamFrom = new THREE.Vector3();
  const beamTo = new THREE.Vector3();

  /** 取一个空闲槽位；全满就覆盖最老的那一个。 */
  function takeSlot(pool) {
    const free = pool.find((item) => item.born < 0);
    if (free) return free;
    return pool.reduce((a, b) => (a.born < b.born ? a : b));
  }

  function spawnBeam(from, fromZ, to, toZ) {
    beamFrom.set(from.x, from.y, fromZ);
    beamTo.set(to.x, to.y, toZ);
    beamDir.subVectors(beamTo, beamFrom);
    const length = beamDir.length();
    if (length < 0.001) return;
    const slot = takeSlot(beams);
    slot.mesh.position.copy(beamFrom);
    slot.mesh.quaternion.setFromUnitVectors(UP, beamDir.normalize());
    slot.mesh.scale.set(1, length, 1);
    slot.mesh.visible = true;
    slot.born = performance.now();
  }

  function spawnBurst(at) {
    const slot = takeSlot(bursts);
    slot.mesh.position.set(at.x, at.y, 0.4);
    slot.mesh.visible = true;
    slot.born = performance.now();
  }

  /**
   * 消费逻辑层事件 → 画面特效。
   *
   * @feature F-028 —— 开火与击杀的视觉反馈：光束 + 爆点。
   * 事件里只有「从哪打到哪」「死在哪一格」，画成什么样全由这里决定。
   *
   * @param {Array<object>} events drainEvents 的结果
   */
  function pushFx(events) {
    if (!Array.isArray(events) || events.length === 0) return;
    for (const event of events) {
      if (event.type === 'towerShot' && Array.isArray(event.hits)) {
        for (const hit of event.hits) {
          spawnBeam(cellToWorld(hit.from.x, hit.from.y), 1.15, cellToWorld(hit.to.x, hit.to.y), 0.45);
        }
      } else if (event.type === 'fire') {
        spawnBeam(state.coreWorld, 1.1, cellToWorld(event.x, event.y), 0.45);
      } else if (event.type === 'kill') {
        spawnBurst(cellToWorld(event.x, event.y));
      }
    }
  }

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();

  const state = {
    backend: renderer.backend && renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl',
    instanceCount: 0,
    enemyCount: 0,
    fingerprint: '',
    data: null,
    /** 每格体素的顶面高度（空地 = 0）。标记环必须画在顶面之上，否则被体素自己挡住。 */
    heights: new Map(),
    /** 末端标记环：画了几只；离体素顶面最近的那只还差多少（必须 > 0，否则被体素挡住）。 */
    tipCount: 0,
    tipMinClearance: 0,
    deviceLost: false,
    coreWorld: { x: 0, y: 0, z: 0 },
    /** 演出状态（只读给测试与自查脚本用）。 */
    fx: {
      resonance: false,
      progress: 0,
      shockVisible: false,
      cursor: false,
      /** 后期链当前参数 —— 用来证明「后期链随游戏状态变化」（美术基线 S4）。 */
      aberration: 0.0016,
      vignette: 0.55,
      /** 当前还亮着的光束 / 爆点数量（测试与截图脚本用）。 */
      beams: 0,
      bursts: 0,
    },
  };

  // 运行期自愈：WebGPU 设备中途被丢掉时，交给上层重建（退到 WebGL2）
  if (renderer.backend && renderer.backend.isWebGPUBackend && renderer.backend.device) {
    renderer.backend.device.lost.then(() => {
      state.deviceLost = true;
    });
  }

  /**
   * 这一格上面的东西有多高（空地 = 0）。
   *
   * 标记环（悬停 / 键盘光标 / 焦点 / 枝干末端）以前都写死贴在地面 z≈0.06~0.62，
   * 而体素是 0.35~1.15 高的盒子 —— 只要指着已占用的格子，环就被体素顶面挡死，
   * 玩家指着末端什么反馈都看不到。改成一律浮在顶面之上。
   */
  function topOf(cell) {
    return state.heights.get(cell.x + ',' + cell.y) || 0;
  }

  /** 把渲染数据刷进 GPU 实例（按类型分组，每个类型一个实例网格）。 */
  function update(data) {
    state.data = data;
    state.heights.clear();
    for (const voxel of data.voxels) {
      const key = voxel.x + ',' + voxel.y;
      const prev = state.heights.get(key);
      if (prev === undefined || voxel.height > prev) state.heights.set(key, voxel.height);
    }
    // 晶核本体是独立网格，浮在 z=1.1 —— 指到晶核那一格时环也得比它高
    if (data.core) {
      const coreKey = data.core.x + ',' + data.core.y;
      state.heights.set(coreKey, Math.max(state.heights.get(coreKey) || 0, 1.1));
    }
    const buckets = new Map();
    for (const voxel of data.voxels) {
      if (!buckets.has(voxel.type)) buckets.set(voxel.type, []);
      buckets.get(voxel.type).push(voxel);
    }
    let n = 0;
    for (const [type, list] of buckets) {
      const mesh = voxelMeshes.get(type);
      if (!mesh) continue;
      let i = 0;
      for (const voxel of list) {
        if (i >= MAX_VOXELS) break;
        const world = cellToWorld(voxel.x, voxel.y);
        position.set(world.x, world.y, 0);
        scale.set(1, 1, voxel.height);
        matrix.compose(position, quat, scale);
        mesh.setMatrixAt(i, matrix);
        i += 1;
        n += 1;
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
    }
    state.instanceCount = n;

    const enemyBuckets = new Map();
    for (const enemy of data.enemies) {
      if (!enemyBuckets.has(enemy.type)) enemyBuckets.set(enemy.type, []);
      enemyBuckets.get(enemy.type).push(enemy);
    }
    let e = 0;
    for (const [type, list] of enemyBuckets) {
      const mesh = enemyMeshes.get(type);
      if (!mesh) continue;
      let i = 0;
      for (const enemy of list) {
        if (i >= MAX_ENEMIES) break;
        const world = cellToWorld(enemy.x, enemy.y);
        position.set(world.x, world.y, 0);
        const hurt = 1 - enemy.hp / Math.max(1, enemy.maxHp);
        scale.set(1, 1, 1 + hurt * 0.5);
        matrix.compose(position, quat, scale);
        mesh.setMatrixAt(i, matrix);
        i += 1;
        e += 1;
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
    }
    state.enemyCount = e;

    let p = 0;
    for (const cell of data.preview) {
      if (p >= MAX_VOXELS) break;
      const world = cellToWorld(cell.x, cell.y);
      position.set(world.x, world.y, 0);
      scale.set(1, 1, 1);
      matrix.compose(position, quat, scale);
      previewMesh.setMatrixAt(p, matrix);
      p += 1;
    }
    previewMesh.count = p;
    previewMesh.instanceMatrix.needsUpdate = true;

    // 地形高度：只在真的变了才重传贴图（每帧重传是白烧带宽）。
    if (Array.isArray(data.terrain)) {
      let sum = 0;
      for (let i = 0; i < data.terrain.length; i += 1) sum += data.terrain[i];
      if (sum !== terrainSum) {
        terrainSum = sum;
        const tex = terrainPlane.material.map;
        const bytes = tex.image.data;
        for (let i = 0; i < data.terrain.length; i += 1) {
          bytes[i * 4 + 3] = Math.round((0.05 + data.terrain[i] * 0.45) * 255);
        }
        tex.needsUpdate = true;
      }
    }

    // 敌人入口标记：位置与宽度都来自 state.entrance（单一真相）。
    if (data.entrance) {
      const ex = cellToWorld(data.entrance.x, data.entrance.y);
      entranceMesh.position.set(ex.x - 0.6, ex.y, -0.4);
      entranceMesh.scale.set(1, data.entrance.spread * 2 + 1, 1);
    }

    // 枝干末端标记（可点击的把手）。
    let t = 0;
    let clearance = Infinity;
    for (const tip of data.tips || []) {
      if (t >= MAX_VOXELS) break;
      const world = cellToWorld(tip.x, tip.y);
      const top = topOf(tip);
      const ringZ = top + 0.06;
      position.set(world.x, world.y, ringZ);
      scale.set(1, 1, 1);
      matrix.compose(position, quat, scale);
      tipMesh.setMatrixAt(t, matrix);
      clearance = Math.min(clearance, ringZ - top);
      t += 1;
    }
    tipMesh.count = t;
    tipMesh.instanceMatrix.needsUpdate = true;
    state.tipCount = t;
    state.tipMinClearance = t > 0 ? clearance : 0;

    const coreWorld = cellToWorld(data.core.x, data.core.y);
    state.coreWorld = coreWorld;
    coreMesh.position.set(coreWorld.x, coreWorld.y, 1.1);
    coreRing.position.set(coreWorld.x, coreWorld.y, 0.06);
    coreHalo.position.set(coreWorld.x, coreWorld.y, 0.02);
    pillar.position.set(coreWorld.x, coreWorld.y, 1 + PILLAR_HEIGHT / 2);
    const hpRatio = Math.max(0, data.core.hp / Math.max(1, data.core.maxHp));
    coreMesh.material.emissiveIntensity = 0.6 + hpRatio * 1.6;
    coreRing.material.opacity = 0.2 + hpRatio * 0.5;

    state.fingerprint = visibleVoxelFingerprint(data);
  }

  /**
   * 渲染一帧。
   *
   * @feature F-027 —— 共振演出动效：冲击波环 + 体素自发光脉冲 + 后期链随状态变化。
   *
   * 共振演出（只画，不判）：逻辑层给 active + timer，这里把 timer 换算成 0→1 的进度，
   * 驱动冲击波半径、体素自发光脉冲、色散与暗角。**演出里没有任何规则判定。**
   */
  function render(time) {
    const t = time || 0;
    camera.updateMatrixWorld();
    const pulse = 1 + Math.sin(t * 3) * 0.04;
    coreMesh.rotation.z = t * 0.6;
    coreMesh.scale.setScalar(pulse);
    coreRing.rotation.z = -t * 0.9;
    // 光晕缓慢呼吸：静态画面里也能看出「晶核是活的」
    coreHalo.material.opacity = 0.44 + 0.12 * Math.sin(t * 1.7);
    pillar.material.opacity = 0.42 + 0.14 * Math.sin(t * 1.7 + 0.6);
    coreHalo.scale.setScalar(1 + 0.05 * Math.sin(t * 1.7));
    // 末端标记呼吸：告诉玩家「这里可以点」
    tipMesh.material.opacity = 0.55 + 0.35 * Math.sin(t * 4);
    entranceMesh.material.opacity = 0.38 + 0.22 * Math.sin(t * 2.4);

    const resonance = state.data && state.data.resonance ? state.data.resonance : null;
    const active = !!(resonance && resonance.active);
    const progress = active
      ? Math.min(1, Math.max(0, 1 - resonance.timer / RESONANCE_DURATION))
      : 0;
    state.fx.resonance = active;
    state.fx.progress = progress;

    if (active) {
      // 两道环：一道跟着进度走，一道慢半拍 —— 冲击波才有层次
      shockMeshes.forEach((mesh, i) => {
        const local = Math.min(1, progress * (i === 0 ? 1 : 0.8));
        mesh.visible = true;
        mesh.position.set(state.coreWorld.x, state.coreWorld.y, mesh.position.z);
        mesh.scale.setScalar(1.2 + local * 15);
        mesh.material.opacity = 0.85 * (1 - local) + 0.04;
      });
      state.fx.shockVisible = true;
      aberration.value = 0.006 + 0.004 * Math.sin(progress * Math.PI);
      vignetteFloor.value = 0.3;
      coreMesh.material.emissiveIntensity = 2.6;
      coreHalo.material.opacity = 0.9;
      coreHalo.scale.setScalar(1.3 + progress * 0.6);
      pillar.material.opacity = 0.95;
      pillar.scale.set(1.6 + progress, 1, 1);
      coreMesh.scale.setScalar(pulse * (1 + 0.35 * Math.sin(progress * Math.PI)));
      for (const [key, mesh] of voxelMeshes) {
        mesh.material.emissiveIntensity = (VOXEL_EMISSIVE.get(key) || 0) + 0.9 * (1 - progress);
      }
    } else {
      for (const mesh of shockMeshes) mesh.visible = false;
      state.fx.shockVisible = false;
      aberration.value = 0.0016;
      vignetteFloor.value = 0.55;
      for (const [key, mesh] of voxelMeshes) {
        mesh.material.emissiveIntensity = VOXEL_EMISSIVE.get(key) || 0;
      }
    }
    // 放在分支之后读：读的是**这一帧真正生效**的后期参数（先读后改会读到上一帧的旧值）
    state.fx.aberration = aberration.value;
    state.fx.vignette = vignetteFloor.value;

    // 光束与爆点按真实时间老化（与逻辑时间解耦：暂停时它们照样会熄灭）
    const now = performance.now();
    let liveBeams = 0;
    for (const slot of beams) {
      if (slot.born < 0) continue;
      const age = (now - slot.born) / BEAM_MS;
      if (age >= 1) {
        slot.mesh.visible = false;
        slot.born = -1;
      } else {
        slot.mesh.material.opacity = 0.95 * (1 - age);
        liveBeams += 1;
      }
    }
    let liveBursts = 0;
    for (const slot of bursts) {
      if (slot.born < 0) continue;
      const age = (now - slot.born) / BURST_MS;
      if (age >= 1) {
        slot.mesh.visible = false;
        slot.born = -1;
      } else {
        slot.mesh.scale.setScalar(0.5 + age * 1.5);
        slot.mesh.material.opacity = 0.9 * (1 - age);
        liveBursts += 1;
      }
    }
    state.fx.beams = liveBeams;
    state.fx.bursts = liveBursts;
    postProcessing.render();
  }

  /** 调整尺寸。 */
  function resize(width, height) {
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }

  return {
    renderer,
    scene,
    camera,
    postProcessing,
    get backend() {
      return state.backend;
    },
    get stats() {
      return {
        backend: state.backend,
        instanceCount: state.instanceCount,
        enemyCount: state.enemyCount,
        fingerprint: state.fingerprint,
        deviceLost: state.deviceLost,
        fx: { ...state.fx },
        /** 末端环与体素顶面的关系 —— minClearance 必须 > 0，否则环被体素自己挡住。 */
        tipRings: { count: state.tipCount, minClearance: state.tipMinClearance },
      };
    },
    update,
    render,
    pushFx,
    resize,
    pickCell,
    pickWorld,
    projectCell,
    /** 悬停高亮（传 null 取消）。 */
    setHover(cell) {
      if (!cell) {
        hoverMesh.visible = false;
        return;
      }
      const world = cellToWorld(cell.x, cell.y);
      hoverMesh.position.set(world.x, world.y, topOf(cell) + 0.06);
      hoverMesh.visible = true;
    },
    /** 键盘光标（传 null 取消）。 */
    setCursor(cell) {
      if (!cell) {
        cursorMesh.visible = false;
        state.fx.cursor = false;
        return;
      }
      const world = cellToWorld(cell.x, cell.y);
      cursorMesh.position.set(world.x, world.y, topOf(cell) + 0.1);
      cursorMesh.visible = true;
      state.fx.cursor = true;
    },
    /** 焦点标记：{x, y, ratio} —— ratio 是冷却剩余比例（1 = 刚拧完）。 */
    setFocus(focus) {
      if (!focus) {
        focusMesh.visible = false;
        return;
      }
      const world = cellToWorld(focus.x, focus.y);
      focusMesh.position.set(world.x, world.y, topOf(focus) + 0.08);
      focusMesh.scale.setScalar(0.7 + (1 - focus.ratio) * 0.6);
      focusMesh.material.opacity = 0.25 + focus.ratio * 0.65;
      focusMesh.visible = true;
    },
    dispose() {
      renderer.dispose();
    },
  };
}

/** 把逻辑层状态直接转成渲染数据（方便页面与测试共用同一条路径）。 */
export { buildRenderData };
