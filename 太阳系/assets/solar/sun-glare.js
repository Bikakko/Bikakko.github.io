/* ============================================================
   太阳系 · Solar · 太阳远景眩光
   远距离看太阳，它不该是一颗暗黄的小球，而该是一颗刺眼的恒星：
   过曝的亮核 + 内晕 + 大范围外晕 + 八芒星，画在屏幕空间定尺寸的加性面片上。
   贴近观察时权重归零（见 sun-glare-math.js），近景外观保持原样。

   - 尺寸随距离只缓慢收缩（glareScale）。固定曝光的相机里，眩光半径按
     d^(-2/k) 收缩（PSF 幂律翼，k≈2~3）；但本应用的行星亮度不随日心距变暗，
     等价于相机始终按当地光照自动曝光——自动曝光下太阳眩光与场景的相对亮度
     不随距离变，角半径也应基本不变。取 d^(-0.15) 是这个口径下的轻微收缩。
   - 分两层画：亮核是日面的几何像，走深度测试，被前景天体挡住一半就只露
     另一半；眩光翼（内晕 / 外晕 / 星芒）是镜头里的散射光，不测深度，会罩在
     前景天体之上，只按 sunVisibility 整体变暗——日面被挡掉多少，进入镜头
     的光就少多少。光晕面片是日冕的真实延伸，只被几何遮挡（见 space.js）。
   - 屏幕空间偏移与尺寸一律用 CSS 像素，观感与 devicePixelRatio 无关。
   纯数学部分在 sun-glare-math.js，无 three 依赖，可在 Node 里单测。
   ============================================================ */
import * as THREE from "three";
import { dotPixels } from "./dot-math.js";
import {
  glareWeight, glareScale, glareQuadPx, sunVisibility, GLARE_QUAD_PX,
} from "./sun-glare-math.js";
import {
  LOGDEPTH_PARS_VERT, LOGDEPTH_VERT, LOGDEPTH_PARS_FRAG, LOGDEPTH_FRAG,
} from "./shaders.js";

/* ---------- 外观参数（CSS 像素，1 AU 处尺度为 1） ----------
   改这里等于重新调色：自定义着色器绕过 three 的色彩管线，直接输出显示值，
   加性混合后每通道在 1.0 截断——中心区各通道都顶到 1 就是「过曝的纯白」。 */
const LOOK = {
  coreMinPx: 2.4,      // 亮核最小半径：日面小于它时按它画（点光源的最小光斑）
  coreSoftPx: 1.0,     // 亮核边缘软化
  glowRadiusPx: 9,     // 内晕特征半径（Moffat 剖面）
  glowDisc: 0.8,       // 内晕半径随日面半径的增量：日面可分辨时晕圈贴着日面边缘
  glowMinPx: 7.5,      // 内晕半径下限：再远也保留一颗过曝的亮核（外晕与星芒照常收缩）
  glowBeta: 1.7,
  glowGain: 3.2,
  haloRadiusPx: 60,    // 外晕特征半径
  haloDisc: 1.5,
  haloBeta: 1.6,
  haloGain: 0.30,
  veilRadiusPx: 140,   // 眩光幕：范围最大、亮度最低，把太阳周围的画面整体抬亮一点
  veilBeta: 1.3,
  veilGain: 0.06,
  spikeLengthPx: 36,   // 主星芒（水平/竖直）沿长度方向的半衰尺度
  spikeWidthPx: 1.2,   // 星芒根部横截面（高斯 σ），向外收窄
  spikeMinPx: 0.75,    // 收窄后的下限（设备像素），太细的线在低分屏上会断成虚线
  spikeGain: 1.0,
  spike2LengthPx: 16,  // 次级星芒（45°）：更短更暗，凑成八芒星
  spike2Gain: 0.4,
  warm: [1.0, 0.94, 0.82],    // 内晕：偏暖的白
  amber: [1.0, 0.74, 0.42],   // 外晕：金橙色（压暗后不发棕）
};
const f = (n) => Number(n).toFixed(4);
const v3 = (c) => `vec3(${c.map(f).join(", ")})`;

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

const FRAG = /* glsl */ `
  uniform float uDiscPx;    // 日面半径（CSS 像素）
  uniform float uWeight;    // 远近权重 × 遮挡可见度
  uniform float uScale;     // 距离尺度（1 AU 处为 1）
  uniform float uSizePx;    // 面片半边长（CSS 像素）
  uniform float uPx;        // devicePixelRatio：把 CSS 像素换算成设备像素
  uniform float uLayer;     // 0 = 亮核（日面的几何像）；1 = 眩光翼（镜头里的光晕）
  varying vec2 vPx;
  ${LOGDEPTH_PARS_FRAG}

  // Moffat 剖面 (1 + r²/a²)^(-β)：比高斯尾巴长，适合模拟镜头/眼睛的眩光翼
  float moffat(float r, float a, float beta) {
    return pow(1.0 + (r * r) / (a * a), -beta);
  }
  // 衍射星芒：沿长度按洛伦兹衰减；横截面是根部粗、尖端细的高斯线
  float spike(vec2 p, float L, float w, float wMin) {
    vec2 q = abs(p);
    float a = q.x / L, b = q.y / L;
    float wH = max(w / (1.0 + a), wMin);
    float wV = max(w / (1.0 + b), wMin);
    return max(exp(-q.y * q.y / (wH * wH)) / (1.0 + a * a),
               exp(-q.x * q.x / (wV * wV)) / (1.0 + b * b));
  }
  float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    float r = length(vPx);
    // 边缘窗口：最外圈平滑归零，面片边界不露方形硬边
    float win = 1.0 - smoothstep(0.45 * uSizePx, uSizePx, r);

    // 1) 亮核：盖住日面本身
    float rc = max(uDiscPx, ${f(LOOK.coreMinPx)} * uScale);
    float core = 1.0 - smoothstep(rc - ${f(LOOK.coreSoftPx)}, rc + ${f(LOOK.coreSoftPx)}, r);

    // 2) 内晕：中心区顶到过曝
    float a1 = max(${f(LOOK.glowRadiusPx)} * uScale + ${f(LOOK.glowDisc)} * uDiscPx, ${f(LOOK.glowMinPx)});
    float g1 = moffat(r, a1, ${f(LOOK.glowBeta)});

    // 3) 外晕 + 眩光幕：范围大、亮度低，给画面铺一层暖色
    float g2 = moffat(r, ${f(LOOK.haloRadiusPx)} * uScale + ${f(LOOK.haloDisc)} * uDiscPx, ${f(LOOK.haloBeta)});
    float g3 = moffat(r, ${f(LOOK.veilRadiusPx)} * uScale, ${f(LOOK.veilBeta)});

    // 4) 星芒：水平/竖直的主星芒 + 45° 方向的次级星芒
    float wMin = ${f(LOOK.spikeMinPx)} / uPx;
    float s1 = spike(vPx, ${f(LOOK.spikeLengthPx)} * uScale + uDiscPx, ${f(LOOK.spikeWidthPx)} * uScale, wMin);
    vec2 diag = vec2(vPx.x + vPx.y, vPx.x - vPx.y) * 0.70710678;
    float s2 = spike(diag, ${f(LOOK.spike2LengthPx)} * uScale + uDiscPx, ${f(LOOK.spikeWidthPx)} * uScale, wMin);

    vec3 col;
    if (uLayer < 0.5) {
      // 亮核：日面本身的几何像，会被前景天体挡住
      col = vec3(1.0) * core;
    } else {
      // 眩光翼：内晕 + 外晕 + 眩光幕 + 星芒
      col = ${v3(LOOK.warm)} * (${f(LOOK.glowGain)} * g1)
        + ${v3(LOOK.amber)} * (${f(LOOK.haloGain)} * g2 + ${f(LOOK.veilGain)} * g3)
        + ${v3(LOOK.warm)} * (${f(LOOK.spikeGain)} * s1 + ${f(LOOK.spike2Gain)} * s2);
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

export function makeSunGlare() {
  // 两层共用同一组 uniform（同一个对象），只有 uLayer 与深度测试不同
  const shared = {
    uViewport: { value: new THREE.Vector2(1, 1) },
    uSizePx: { value: GLARE_QUAD_PX },
    uFront: { value: 0 },
    uDiscPx: { value: 0 },
    uScale: { value: 1 },
    uWeight: { value: 0 },
    uPx: { value: 1 },
  };
  const geo = new THREE.PlaneGeometry(2, 2);
  const makeLayer = (layer, depthTest) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uLayer: { value: layer } },
      vertexShader: VERT,
      fragmentShader: FRAG,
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
  return group;
}

const _v = new THREE.Vector3();

/**
 * 每帧在相机就位之后调用：按本帧相机更新日面像素半径、距离尺度与遮挡可见度。
 * bodies：[{ pos, radius }]，世界坐标（行星 group.position、月球世界位置）。
 * 返回本帧状态（调试探针用）；近景权重为 0 时面片直接隐藏，不占填充率。
 */
export function updateSunGlare(glare, camera, viewW, viewH, sunPos, sunRadius, bodies, pixelRatio = 1) {
  const u = glare.userData.uniforms;
  // 状态对象只建一次、逐帧原地改写，避免每帧产生垃圾
  const state = glare.userData.state || (glare.userData.state = {
    discPx: 0, weight: 0, scale: 1, vis: 1, inFront: false,
  });
  state.discPx = 0; state.weight = 0; state.scale = 1; state.vis = 1; state.inFront = false;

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
  const scale = glareScale(camDist);
  const softRad = (SOFT_PX * 2 * Math.tan(camera.fov * Math.PI / 360)) / viewH;
  const vis = sunVisibility(camera.position, sunPos, sunRadius, bodies, softRad);

  state.discPx = discPx;
  state.weight = weight;
  state.scale = scale;
  state.vis = vis;

  const alpha = weight * vis;
  u.uDiscPx.value = discPx;
  u.uScale.value = scale;
  u.uSizePx.value = glareQuadPx(scale, discPx);
  u.uWeight.value = alpha;
  u.uFront.value = sunRadius * 1.05;
  u.uPx.value = pixelRatio > 0 ? pixelRatio : 1;
  u.uViewport.value.set(viewW, viewH);
  glare.visible = state.inFront && alpha > 0.002;
  return state;
}
