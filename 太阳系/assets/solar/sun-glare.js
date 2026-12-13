/* ============================================================
   太阳系 · Solar · 太阳远景眩光
   远距离看太阳，它不该是一颗暗黄的小球，而该是一颗刺眼的恒星：
   过曝的亮核 + 内晕 + 外晕，画在屏幕空间定尺寸的加性面片上。
   贴近观察时权重归零（见 sun-glare-math.js），近景外观保持原样。

   两套外观，按 ?glare= 切换（缺省 real）：
   - real（写实）：镜头 PSF 的形状固定，幅度按太阳光通量 (1 AU/d)² 缩放
     （固定曝光的线性传感器：像 = 通量 × PSF）。于是过曝区半径按 d^(-1/β)
     收缩、外晕亮度按 1/d² 变暗；太阳是 5772 K 的白色，眩光偏暖白；星芒是
     4 条长的（略短）+ 若干条角度不规则的短的，幅度同样按光通量缩放。
   - milestone：git 标签 v3.1-sun-glare 的外观。尺寸按 d^(-0.15) 缓慢收缩、
     幅度不变，金色外晕 + 八芒星。行星着色器不随日心距变暗，等价于相机按
     当地光照自动曝光——自动曝光下眩光的角半径本来就基本不随距离变。

   两套共用的部分：
   - 分两层画：亮核是日面的几何像，走深度测试，被前景天体挡住一半就只露
     另一半；眩光翼（内晕 / 外晕 / 星芒）是镜头里的散射光，不测深度，会罩在
     前景天体之上，只按 sunVisibility 整体变暗。光晕面片是日冕的真实延伸，
     只被几何遮挡（见 space.js）。
   - 屏幕空间偏移与尺寸一律用 CSS 像素，观感与 devicePixelRatio 无关。
   纯数学部分在 sun-glare-math.js，无 three 依赖，可在 Node 里单测。
   ============================================================ */
import * as THREE from "three";
import { Q } from "./config.js";
import { dotPixels } from "./dot-math.js";
import {
  glareWeight, glareScale, glareFlux, glareQuadPx, sunVisibility, GLARE_QUAD_PX,
} from "./sun-glare-math.js";
import {
  LOGDEPTH_PARS_VERT, LOGDEPTH_VERT, LOGDEPTH_PARS_FRAG, LOGDEPTH_FRAG,
} from "./shaders.js";

/* ---------- 外观参数（CSS 像素，1 AU 处） ----------
   改这里等于重新调色：自定义着色器绕过 three 的色彩管线，直接输出显示值，
   加性混合后每通道在 1.0 截断——中心区各通道都顶到 1 就是「过曝的纯白」。 */
const LOOKS = {
  real: {
    kind: "flux",          // 幅度按光通量 (1 AU/d)² 缩放，PSF 形状固定
    coreMinPx: 0,          // 亮核不设最小半径：日面小于 1px 时由 PSF 核心接管
    coreSoftPx: 1.0,
    // PSF 核心：峰值取日面相对「向阳白色表面」的过曝倍数
    // （1.6e9 cd/m² ÷ 2.9e4 cd/m² ≈ 5e4），核心半径 0.5px。
    // 1 AU 处过曝区半径约 12px；30 AU 处约 1.5px，仍是纯白。
    psf: { gain: 5e4, radiusPx: 0.5, beta: 1.7 },
    // 内晕：1 AU 处的肩部，角半径固定
    glow: { gain: 3.2, radiusPx: 13.5, disc: 0, minPx: 0, beta: 1.7 },
    halo: { gain: 0.30, radiusPx: 68.5, disc: 0, beta: 1.6 },
    veil: { gain: 0.06, radiusPx: 140, beta: 1.3 },
    // 星芒：水平 / 竖直 4 条长的（比里程碑略短）+ 8 条短的，角度 / 长度 / 亮度
    // 各自随机（固定种子），不再是对称的八瓣
    spike: {
      gain: 1.0, gain2: 0, lengthPx: 30, length2Px: 16, widthPx: 1.2, minPx: 0.75,
      shorts: { count: 8, gain: 0.4, lengthPx: 16, jitter: 0.3, seed: 20261213 },
    },
    // 5772 K 黑体在 sRGB 下接近白色、略偏暖
    warm: [1.0, 0.96, 0.90],
    amber: [1.0, 0.96, 0.90],
  },
  milestone: {
    kind: "scaled",        // 尺寸按距离缩放，幅度不变
    coreMinPx: 2.4,        // 亮核最小半径：日面小于它时按它画（点光源的最小光斑）
    coreSoftPx: 1.0,
    psf: { gain: 0, radiusPx: 0.5, beta: 1.7 },
    glow: { gain: 3.2, radiusPx: 9, disc: 0.8, minPx: 7.5, beta: 1.7 },
    halo: { gain: 0.30, radiusPx: 60, disc: 1.5, beta: 1.6 },
    veil: { gain: 0.06, radiusPx: 140, beta: 1.3 },
    spike: { gain: 1.0, gain2: 0.4, lengthPx: 36, length2Px: 16, widthPx: 1.2, minPx: 0.75 },
    warm: [1.0, 0.94, 0.82],    // 内晕：偏暖的白
    amber: [1.0, 0.74, 0.42],   // 外晕：金橙色
  },
};

/** 当前外观：?glare=milestone 切回里程碑外观，其余（含缺省）用写实外观。 */
export function glareLookName() {
  return Q.get("glare") === "milestone" ? "milestone" : "real";
}

const f = (n) => Number(n).toFixed(4);
const v3 = (c) => `vec3(${c.map(f).join(", ")})`;

/* 短星芒：count 条，角度在等分点上各自随机偏移，长度与亮度各自随机浮动。
   固定种子：同一页面每次刷新、同一 ?static=1 截图完全一致。 */
function shortSpikes(cfg) {
  const out = [];
  let s = cfg.seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < cfg.count; i++) {
    const deg = (i + 0.5 + (rnd() * 2 - 1) * cfg.jitter) * (360 / cfg.count);
    out.push({
      cos: Math.cos(deg * Math.PI / 180),
      sin: Math.sin(deg * Math.PI / 180),
      length: cfg.lengthPx * (0.75 + 0.5 * rnd()),
      gain: cfg.gain * (0.7 + 0.6 * rnd()),
    });
  }
  return out;
}

// 太阳被掩时过渡带的最小角宽：约 3 个屏幕像素对应的张角
const SOFT_PX = 3;

const VERT = /* glsl */ `
  uniform vec2 uViewport;   // 视口（CSS 像素）
  uniform float uSizePx;    // 面片半边长（CSS 像素）
  uniform float uFront;     // 深度前移量（世界单位）
  varying vec2 vPx;         // 片元相对日心的偏移（CSS 像素）
  ${LOGDEPTH_PARS_VERT}
  void main() {
    // 太阳中心在视图空间的位置：取 modelViewMatrix 的平移列——three 在 CPU
    // 用 double 算好 V·M，相机相对量不会在 float32 下相消
    vec3 c = modelViewMatrix[3].xyz;
    float depth = max(-c.z, 1e-9);
    // 沿视线把深度前移到「日面最近点」之前：亮核才画得在日面之上，
    // 比这更近的天体仍按深度正确遮挡眩光
    float k = max(depth - uFront, depth * 0.5) / depth;
    vec4 clip = projectionMatrix * vec4(c * k, 1.0);
    vPx = position.xy * uSizePx;
    // 屏幕空间定尺寸：像素偏移 → NDC，乘 clip.w 抵消透视除法
    clip.xy += position.xy * (uSizePx * 2.0 / uViewport) * clip.w;
    gl_Position = clip;
    ${LOGDEPTH_VERT}
  }
`;

// 片元着色器按外观生成：参数烘焙成常量，星芒在增益为 0 时整段不编译
const buildFrag = (L) => {
  const S = L.spike;
  const shorts = S.shorts ? shortSpikes(S.shorts) : [];
  const hasSpikes = S.gain > 0 || S.gain2 > 0 || shorts.length > 0;
  return /* glsl */ `
  uniform float uDiscPx;    // 日面半径（CSS 像素）
  uniform float uWeight;    // 远近权重 × 遮挡可见度
  uniform float uScale;     // 距离尺度（里程碑外观用；写实外观恒为 1）
  uniform float uAmp;       // 幅度：里程碑恒为 1；写实为 (1 AU / d)²
  uniform float uSizePx;    // 面片半边长（CSS 像素）
  uniform float uPx;        // devicePixelRatio：把 CSS 像素换算成设备像素
  uniform float uLayer;     // 0 = 亮核（日面的几何像）；1 = 眩光翼（镜头里的光晕）
  varying vec2 vPx;
  ${LOGDEPTH_PARS_FRAG}

  // Moffat 剖面 (1 + r²/a²)^(-β)：比高斯尾巴长，适合模拟镜头/眼睛的眩光翼
  float moffat(float r, float a, float beta) {
    return pow(1.0 + (r * r) / (a * a), -beta);
  }
  float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }
  ${hasSpikes ? /* glsl */ `
  // 衍射星芒：沿长度按洛伦兹衰减；横截面是根部粗、尖端细的高斯线
  float spike(vec2 p, float L, float w, float wMin) {
    vec2 q = abs(p);
    float a = q.x / L, b = q.y / L;
    float wH = max(w / (1.0 + a), wMin);
    float wV = max(w / (1.0 + b), wMin);
    return max(exp(-q.y * q.y / (wH * wH)) / (1.0 + a * a),
               exp(-q.x * q.x / (wV * wV)) / (1.0 + b * b));
  }` : ""}
  ${shorts.length ? /* glsl */ `
  // 单条星芒：沿 p 的 x 轴
  float spike1(vec2 p, float L, float w, float wMin) {
    vec2 q = abs(p);
    float a = q.x / L;
    float wH = max(w / (1.0 + a), wMin);
    return exp(-q.y * q.y / (wH * wH)) / (1.0 + a * a);
  }` : ""}

  void main() {
    float r = length(vPx);
    // 边缘窗口：最外圈平滑归零，面片边界不露方形硬边
    float win = 1.0 - smoothstep(0.45 * uSizePx, uSizePx, r);

    // 亮核：盖住日面本身
    float rc = max(uDiscPx, ${f(L.coreMinPx)} * uScale);
    float core = 1.0 - smoothstep(rc - ${f(L.coreSoftPx)}, rc + ${f(L.coreSoftPx)}, r);

    vec3 col;
    if (uLayer < 0.5) {
      // 亮核：日面本身的几何像 + PSF 核心（写实外观的过曝区），会被前景天体挡住。
      // PSF 核心必须放在这一层：它才是「过曝的日面」，行星挡在前面就该被裁掉；
      // 放进不测深度的眩光翼里，行星遮挡时就只剩「圆球变小」，看不出遮挡
      col = vec3(1.0) * (core + uAmp * ${f(L.psf.gain)} * moffat(r, ${f(L.psf.radiusPx)}, ${f(L.psf.beta)}));
    } else {
      // 眩光翼：内晕（偏暖白）+ 外晕 / 眩光幕
      float a1 = max(${f(L.glow.radiusPx)} * uScale + ${f(L.glow.disc)} * uDiscPx, ${f(L.glow.minPx)});
      float g = uAmp * (${f(L.glow.gain)} * moffat(r, a1, ${f(L.glow.beta)}));
      float h = uAmp * (${f(L.halo.gain)} * moffat(r, ${f(L.halo.radiusPx)} * uScale + ${f(L.halo.disc)} * uDiscPx, ${f(L.halo.beta)})
        + ${f(L.veil.gain)} * moffat(r, ${f(L.veil.radiusPx)} * uScale, ${f(L.veil.beta)}));
      col = ${v3(L.warm)} * g + ${v3(L.amber)} * h;
      ${hasSpikes ? /* glsl */ `
      // 星芒：水平 / 竖直的长星芒（+ 里程碑外观的 45° 次级星芒），幅度随 uAmp 缩放
      float wMin = ${f(S.minPx)} / uPx;
      float sp = ${f(S.gain)} * spike(vPx, ${f(S.lengthPx)} * uScale + uDiscPx, ${f(S.widthPx)} * uScale, wMin)
        + ${f(S.gain2)} * spike(vec2(vPx.x + vPx.y, vPx.x - vPx.y) * 0.70710678, ${f(S.length2Px)} * uScale + uDiscPx, ${f(S.widthPx)} * uScale, wMin);
      col += ${v3(L.warm)} * (uAmp * sp);` : ""}
      ${shorts.length ? /* glsl */ `
      // 短星芒：${S.shorts.count} 条，角度 / 长度 / 亮度各自随机（固定种子）
      col += ${v3(L.warm)} * (uAmp * (
${shorts.map((k) => `        ${f(k.gain)} * spike1(vec2(${f(k.cos)} * vPx.x + ${f(k.sin)} * vPx.y, ${f(k.cos)} * vPx.y - ${f(k.sin)} * vPx.x), ${f(k.length)} * uScale + uDiscPx, ${f(S.widthPx)} * uScale, wMin)`).join(" +\n")}));` : ""}
    }
    col *= win;
    // 抖动：暗部渐变在 8 位帧缓冲里会出等高线，±0.5 级的噪声把它打散
    col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
    // 权重在这里预乘、alpha 恒为 1：定点帧缓冲的混合（ANGLE/D3D、Vulkan）会先把
    // 片元颜色钳到 [0,1] 再混合，若把权重放在 alpha 上，权重 < 1 时亮区会被削成
    // 一圈灰色（实测日面半掩时最明显）。预乘后各后端结果一致：亮区照样过曝。
    gl_FragColor = vec4(max(col, 0.0) * uWeight, 1.0);
    ${LOGDEPTH_FRAG}
  }
`;
};

export function makeSunGlare(lookName = glareLookName()) {
  const look = LOOKS[lookName];
  const frag = buildFrag(look);
  // 两层共用同一组 uniform（同一个对象），只有 uLayer 与深度测试不同
  const shared = {
    uViewport: { value: new THREE.Vector2(1, 1) },
    uSizePx: { value: GLARE_QUAD_PX },
    uFront: { value: 0 },
    uDiscPx: { value: 0 },
    uScale: { value: 1 },
    uAmp: { value: 1 },
    uWeight: { value: 0 },
    uPx: { value: 1 },
  };
  const geo = new THREE.PlaneGeometry(2, 2);
  const makeLayer = (layer, depthTest) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uLayer: { value: layer } },
      vertexShader: VERT,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      depthTest,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    // 屏幕空间定尺寸，物体包围球没有意义
    mesh.frustumCulled = false;
    // 在轨道线/光晕（0、-1）之后叠加，行星光点（2）仍画在它上面
    mesh.renderOrder = 1;
    return mesh;
  };
  const group = new THREE.Group();
  // 亮核走深度测试：日面被行星挡住一半，亮核就只露出那一半。
  // 眩光翼不测深度：它是镜头/眼睛里的散射光，会罩在前景天体之上
  // （真实照片里行星或月面的边缘会被太阳的眩光洗白），只按可见度整体变暗。
  group.add(makeLayer(0, true), makeLayer(1, false));
  group.visible = false;
  group.userData.state = null;
  group.userData.uniforms = shared;
  group.userData.look = lookName;
  return group;
}

const _v = new THREE.Vector3();

/**
 * 每帧在相机就位之后调用：按本帧相机更新日面像素半径、距离尺度 / 光通量与遮挡可见度。
 * bodies：[{ pos, radius }]，世界坐标（行星 group.position、月球世界位置）。
 * 返回本帧状态（调试探针用）；近景权重为 0 时面片直接隐藏，不占填充率。
 */
export function updateSunGlare(glare, camera, viewW, viewH, sunPos, sunRadius, bodies, pixelRatio = 1) {
  const u = glare.userData.uniforms;
  const look = LOOKS[glare.userData.look];
  // 状态对象只建一次、逐帧原地改写，避免每帧产生垃圾
  const state = glare.userData.state || (glare.userData.state = {
    look: glare.userData.look, discPx: 0, weight: 0, scale: 1, amp: 1, vis: 1, inFront: false,
  });
  state.discPx = 0; state.weight = 0; state.scale = 1; state.amp = 1; state.vis = 1; state.inFront = false;

  if (!(viewW > 0) || !(viewH > 0)) {
    glare.visible = false;
    return state;
  }

  camera.updateMatrixWorld();
  _v.copy(sunPos).applyMatrix4(camera.matrixWorldInverse);
  state.inFront = _v.z < 0;

  const camDist = camera.position.distanceTo(sunPos);
  const discPx = dotPixels(sunRadius * 2, camDist, camera.fov, viewH) / 2;
  const weight = glareWeight(discPx);
  // 里程碑：尺寸随距离缩放；写实：PSF 形状固定，幅度随光通量变
  const scale = look.kind === "scaled" ? glareScale(camDist) : 1;
  const amp = look.kind === "flux" ? glareFlux(camDist) : 1;
  const softRad = (SOFT_PX * 2 * Math.tan(camera.fov * Math.PI / 360)) / viewH;
  const vis = sunVisibility(camera.position, sunPos, sunRadius, bodies, softRad);

  state.discPx = discPx;
  state.weight = weight;
  state.scale = scale;
  state.amp = amp;
  state.vis = vis;

  const alpha = weight * vis;
  u.uDiscPx.value = discPx;
  u.uScale.value = scale;
  u.uAmp.value = amp;
  u.uSizePx.value = glareQuadPx(scale, discPx);
  u.uWeight.value = alpha;
  u.uFront.value = sunRadius * 1.05;
  u.uPx.value = pixelRatio > 0 ? pixelRatio : 1;
  u.uViewport.value.set(viewW, viewH);
  glare.visible = state.inFront && alpha > 0.002;
  return state;
}
