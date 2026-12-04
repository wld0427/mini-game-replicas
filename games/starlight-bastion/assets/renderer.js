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
  SCENE_COLORS, VOXEL_COLORS, ENEMY_COLORS, cellToWorld, GRID_SIZE, CELL_SIZE,
} from '../src/render/adapter.js';
// 共振时长是纯数值：演出要按它算进度（0→1），但「有没有共振」仍然只由逻辑层给。
import { RESONANCE_DURATION } from '../src/logic/constants.js';

/** 网格最多多少个体素（32×32）。 */
const MAX_VOXELS = GRID_SIZE * GRID_SIZE;
/** 敌人最多同时多少个。 */
const MAX_ENEMIES = 64;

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
  const size = 128;
  const noise = new ImprovedNoise();
  const data = new Uint8Array(size * size * 4);
  const nebula = new THREE.Color(SCENE_COLORS.nebula);
  const lift = new THREE.Color('#141c33');
  const mixed = new THREE.Color();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let v = 0;
      let amp = 0.5;
      let freq = 0.035;
      for (let o = 0; o < 4; o += 1) {
        v += amp * noise.noise(x * freq, y * freq, seed % 17);
        amp *= 0.5;
        freq *= 2.1;
      }
      v = Math.max(0, Math.min(1, v * 1.4 + 0.18));
      mixed.copy(lift).lerp(nebula, v * 0.62);
      const i = (y * size + x) * 4;
      data[i] = Math.round(mixed.r * 255);
      data[i + 1] = Math.round(mixed.g * 255);
      data[i + 2] = Math.round(mixed.b * 255);
      data[i + 3] = 255;
    }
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
  g.strokeStyle = 'rgba(125, 141, 177, 0.30)';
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

/** 星点（Points）。 */
function makeStars(seed) {
  const count = 420;
  const positions = new Float32Array(count * 3);
  const random = makeRandom(seed);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (random() - 0.5) * 120;
    positions[i * 3 + 1] = (random() - 0.5) * 120;
    positions[i * 3 + 2] = 24 + random() * 40;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xdbe6ff,
    size: 0.32,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  return new THREE.Points(geometry, material);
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

  const camera = new THREE.PerspectiveCamera(48, 1, 0.5, 300);
  // 场景的「上」是 +z，而 three.js 相机的默认 up 是 (0,1,0) ——
  // 不改的话相机会侧躺，画面上下翻转，**点击映射到对面格子**（玩家会完全摸不着头脑）。
  camera.up.set(0, 0, 1);
  // 机位：俯角要大一点 —— 晶核、敌人入口（左侧）与生长区必须**都在画面里**,
  // 否则玩家想点的地方点不到（实测这一组能把 8 个关键格全部框住）。
  camera.position.set(0, -13, 36);
  camera.lookAt(0, -2, 0);

  // 光照：主光（带阴影）+ 环境光 + 半球光（天顶冷、地面暖）
  const key = new THREE.DirectionalLight(0xfff2d8, 1.45);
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
  scene.add(new THREE.AmbientLight(0x4a6ea8, 0.55));
  scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x2a1a3a, 0.45));

  // 地面：星云底纹
  const groundTex = makeNebulaTexture(seed);
  groundTex.repeat.set(1, 1);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.98, metalness: 0.0, color: 0xc8d2f0 }),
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

  // 远处淡出：给画面一点纵深
  scene.fog = new THREE.Fog(SCENE_COLORS.base, 26, 74);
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
    { key: 'vein', color: VOXEL_COLORS.vein, emissive: 0.0 },
    { key: 'debris', color: VOXEL_COLORS.debris, emissive: 0.0 },
  ];
  const voxelMeshes = new Map();
  /** 各类型体素的基础自发光强度 —— 共振演出结束后要还原回这个值。 */
  const VOXEL_EMISSIVE = new Map(VOXEL_MESH_DEFS.map((def) => [def.key, def.emissive]));
  for (const def of VOXEL_MESH_DEFS) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(def.color),
      roughness: def.key === 'vein' || def.key === 'debris' ? 0.95 : 0.42,
      metalness: def.key === 'vein' || def.key === 'debris' ? 0.0 : 0.16,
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
      opacity: 0.24,
      depthWrite: false,
    }),
    MAX_VOXELS,
  );
  previewMesh.count = 0;
  scene.add(previewMesh);

  // 敌人：同样按类型分网格
  const enemyGeo = new THREE.BoxGeometry(CELL_SIZE * 0.62, CELL_SIZE * 0.62, 0.62);
  enemyGeo.translate(0, 0, 0.31);
  const enemyMeshes = new Map();
  for (const [type, color] of Object.entries(ENEMY_COLORS)) {
    const mesh = new THREE.InstancedMesh(
      enemyGeo,
      new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.45, metalness: 0.1, emissive: new THREE.Color(color), emissiveIntensity: 0.12 }),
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
    },
  };

  // 运行期自愈：WebGPU 设备中途被丢掉时，交给上层重建（退到 WebGL2）
  if (renderer.backend && renderer.backend.isWebGPUBackend && renderer.backend.device) {
    renderer.backend.device.lost.then(() => {
      state.deviceLost = true;
    });
  }

  /** 把渲染数据刷进 GPU 实例（按类型分组，每个类型一个实例网格）。 */
  function update(data) {
    state.data = data;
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

    const coreWorld = cellToWorld(data.core.x, data.core.y);
    state.coreWorld = coreWorld;
    coreMesh.position.set(coreWorld.x, coreWorld.y, 1.1);
    coreRing.position.set(coreWorld.x, coreWorld.y, 0.06);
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
      };
    },
    update,
    render,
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
      hoverMesh.position.set(world.x, world.y, 0.06);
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
      cursorMesh.position.set(world.x, world.y, 0.1);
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
      focusMesh.position.set(world.x, world.y, 0.08);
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
