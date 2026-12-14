/* ============================================================
   太阳系 · Solar · 太阳远景眩光
   远距离看太阳，它不该是一颗暗黄的小球，而该是一颗刺眼的恒星：
   过曝的亮核 + 内晕 + 外晕，画在屏幕空间定尺寸的加性面片上。
   贴近观察时权重归零（见 sun-glare-math.js），近景外观保持原样。

   两套外观，按 ?glare= 切换（缺省 real）：
   - real（写实）：
     1) 物理线性 HDR 光度学 + Filmic 色调映射 + sRGB 伽马（1/2.2）：
        远至木星/海王星/全景仍保留符合距离衰变的致盲核心与晕圈；近至
        0.15~0.4 AU 改用面亮度饱和与圆盘边缘卷积，避免靶心感。
     2) 行星遮挡边缘：通过 3D 视射线与行星角半径精确求边界（消除偏轴误差），
        结合内外侧对称约束（dOccMin < 0 处严格衰减），保证行星保持不透明实体；
        星芒为斜向动态微芒（?static=1 冻结）。
   - milestone：git 标签 v3.1-sun-glare 的外观（由 ?glare=milestone 切回）。

   共用结构：
   - 分两层画：Layer 0（亮核 / 日面几何像）走深度测试，被前景天体挡住一半就只
     露另一半；Layer 1（PSF 溢光 / 内晕 / 外晕 / 星芒）不测深度，代表镜头与
     人眼里的散射光，会柔和地罩在前景行星边缘之上。
   - 屏幕空间偏移与尺寸一律用 CSS 像素，观感与 devicePixelRatio 无关。
   纯数学部分在 sun-glare-math.js，无 three 依赖，可在 Node 里单测。
   ============================================================ */
import * as THREE from "three";
import { Q } from "./config.js";
import { dotPixels } from "./dot-math.js";
import {
  glareWeight, glareScale, glareFlux, glareSurfaceFlux, glareQuadPx,
  sunVisibility, projectOccluders, computeSolarExposure, GLARE_QUAD_PX,
} from "./sun-glare-math.js";
import {
  LOGDEPTH_PARS_VERT, LOGDEPTH_VERT, LOGDEPTH_PARS_FRAG, LOGDEPTH_FRAG,
} from "./shaders.js";

const MAX_SAMPLES = 21;
const MAX_OCC = 4;

/* ---------- 外观参数（CSS 像素，1 AU 处） ---------- */
const LOOKS = {
  real: {
    kind: "flux",          // 幅度按光通量 (1 AU/d)² 缩放，HDR 色调映射后转 sRGB
    coreMinPx: 0,          // 亮核不设最小半径：日面小于 1px 时由 PSF 核心接管
    coreSoftPx: 0.85,
    // PSF 核心：峰值取日面相对「向阳白色表面」的过曝倍数（~5e4），
    // 贴近时随面亮度饱和（uSurfAmp），远景随通量衰减。
    psf: { gain: 5e4, radiusPx: 0.5, beta: 1.7 },
    // 线性 HDR 空间的镜头散射翼（在 1 AU 处标定）
    glow: { gain: 0.95, radiusPx: 11.5, disc: 0.65, minPx: 0, beta: 2.1 },
    halo: { gain: 0.010, radiusPx: 46.0, disc: 0.65, beta: 2.1 },
    veil: { gain: 0.0008, radiusPx: 82.0, beta: 2.3 },
    // 星芒：斜向不对称的动态星芒（避免死板的正十字直线），随时间微弱呼吸闪烁
    spike: {
      widthPx: 0.85, minPx: 0.55,
      mains: [
        { deg: 24,  gain: 0.13, lengthPx: 36, phase: 0.0 },
        { deg: 112, gain: 0.11, lengthPx: 31, phase: 1.7 },
        { deg: 201, gain: 0.12, lengthPx: 34, phase: 3.1 },
        { deg: 295, gain: 0.10, lengthPx: 29, phase: 4.6 },
      ],
      shorts: { count: 8, gain: 0.042, lengthPx: 17, jitter: 0.3, seed: 20261213 },
    },
    // 5772 K 黑体在**线性** sRGB 空间下的微暖白（转 sRGB gamma 2.2 后约 (1.0, 0.96, 0.90)）
    warmLin: [1.0, 0.91, 0.80],
    amberLin: [1.0, 0.89, 0.76],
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
      phase: rnd() * Math.PI * 2,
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
  uniform float uTanHalfFov;
  uniform float uAspect;
  varying vec2 vPx;         // 片元相对日心的偏移（CSS 像素）
  varying vec3 vRayV;       // 视空间像素视线（与 3D 球面网格共享同一透视投影）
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
    // clip.w 在四角相等，ndc 在面片内线性插值即为精确视线方向
    vec2 ndc = clip.xy / clip.w;
    vRayV = vec3(ndc.x * uTanHalfFov * uAspect, ndc.y * uTanHalfFov, -1.0);
    gl_Position = clip;
    ${LOGDEPTH_VERT}
  }
`;

// 共通工具函数（Moffat 剖面、抖动噪声、衍射星芒）
const COMMON_GLSL = (S, shorts) => {
  const hasCross = (S.gain || 0) > 0 || (S.gain2 || 0) > 0;
  const hasRays = shorts.length > 0 || (S.mains && S.mains.length > 0);
  return /* glsl */ `
  // Moffat 剖面 (1 + r²/a²)^(-β)：比高斯尾巴长，适合模拟镜头/眼睛的眩光翼
  float moffat(float r, float a, float beta) {
    return pow(1.0 + (r * r) / (a * a), -beta);
  }
  float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }
  ${hasCross ? /* glsl */ `
  // 正交对称星芒（里程碑外观用）
  float spike(vec2 p, float L, float w, float wMin) {
    vec2 q = abs(p);
    float a = q.x / L, b = q.y / L;
    float wH = max(w / (1.0 + a), wMin);
    float wV = max(w / (1.0 + b), wMin);
    return max(exp(-q.y * q.y / (wH * wH) - 1.4 * a) / (1.0 + a * a),
               exp(-q.x * q.x / (wV * wV) - 1.4 * b) / (1.0 + b * b));
  }` : ""}
  ${hasRays ? /* glsl */ `
  // 单向射线星芒：沿 p 的 +x 半轴延伸（避免正十字死板直线），端头按指数平滑收尾
  float ray1(vec2 p, float L, float w, float wMin) {
    if (p.x <= 0.0) return 0.0;
    float a = p.x / L;
    float wH = max(w / (1.0 + a), wMin);
    return exp(-p.y * p.y / (wH * wH) - 1.45 * a) / (1.0 + a * a);
  }
  // 双向全轴星芒（短芒用）
  float spike1(vec2 p, float L, float w, float wMin) {
    vec2 q = abs(p);
    float a = q.x / L;
    float wH = max(w / (1.0 + a), wMin);
    return exp(-q.y * q.y / (wH * wH) - 1.45 * a) / (1.0 + a * a);
  }` : ""}
`;
};

// 写实外观着色器：物理线性 HDR + 圆盘边缘卷积 + 遮挡比调制 + 动态斜向星芒
const buildRealFrag = (L) => {
  const S = L.spike;
  const shorts = S.shorts ? shortSpikes(S.shorts) : [];
  const mains = (S.mains || []).map((m) => ({
    cos: Math.cos((m.deg * Math.PI) / 180),
    sin: Math.sin((m.deg * Math.PI) / 180),
    length: m.lengthPx,
    gain: m.gain,
    phase: m.phase,
  }));
  return /* glsl */ `
  uniform float uTime;          // 动态星芒呼吸与微颤时间（?static=1 冻结为 0）
  uniform float uDiscPx;        // 日面半径（CSS 像素）
  uniform float uWeight;        // 仅远近权重（0..1，近景为 0）
  uniform float uVis;           // 遮挡可见比例（0..1）
  uniform float uScale;         // 距离尺度
  uniform float uAmp;           // 总通量
  uniform float uSurfAmp;       // 面亮度饱和因子 2F/(1+F)
  uniform float uSizePx;        // 面片半边长（CSS 像素）
  uniform float uPx;            // devicePixelRatio
  uniform float uLayer;         // 0 = 日面几何像（测深度）；1 = 散射眩光翼（不测深度）
  uniform vec2  uVisCenter;     // 露出日面质心（CSS 像素，默认 0,0）
  uniform float uSampleCount;   // >0 表示有前景遮挡
  uniform float uFocalPx;       // (viewH/2) / tan(fov/2)
  uniform vec4  uSunV;          // (视空间太阳单位方向, sin(aS))
  uniform float uOccCount;      // 精确 3D 遮挡体数量（≤ 4）
  uniform vec4  uOccV[${MAX_OCC}]; // (拉伸空间天体单位方向, sin(aB))
  uniform vec4  uOccPoleV[${MAX_OCC}]; // (视空间极轴单位向量, 极/赤道扁率比 s)
  uniform vec4  uSunSamples[${MAX_SAMPLES}]; // (x, y, exposedOcc, fullOcc)
  varying vec2 vPx;
  varying vec3 vRayV;
  ${LOGDEPTH_PARS_FRAG}
  ${COMMON_GLSL(S, shorts)}

  void main() {
    float r = length(vPx);
    float win = 1.0 - smoothstep(0.55 * uSizePx, uSizePx, r);

    vec3 col;
    if (uLayer < 0.5) {
      float core = 1.0 - smoothstep(max(uDiscPx - ${f(L.coreSoftPx)}, 0.0), uDiscPx + ${f(L.coreSoftPx)}, r);
      float mu = uDiscPx > 0.2 ? sqrt(max(0.0, 1.0 - (r * r) / (uDiscPx * uDiscPx))) : 1.0;
      float limb = 0.30 + 0.93 * mu - 0.23 * mu * mu;
      float discMask = smoothstep(0.4, 1.4, uDiscPx);
      float expCurve = pow(uWeight, 1.15) * (0.85 + 2.4 * uWeight);
      col = vec3(1.0, 0.98, 0.94) * (core * discMask * limb * expCurve * uWeight);
    } else {
      // 始终以同一组圆盘边缘卷积 PSF 为基准（uVis==1 时不切核宽，绝不会瞬间暴涨）
      float dLimb = max(0.0, r - uDiscPx);
      float psfHdr;
      // 广角散射与星芒焦点在遮挡推进至 ~80%（uVis <= 0.20）时锁定在露出的太阳微点（uVisCenter）上，
      // 保证 80% 以后星芒刚显现时焦点就已对准露出日面
      vec2 flareOrigin = uVisCenter * smoothstep(0.55, 0.18, uVis);
      // 遮挡分段曲线（80% 遮挡即 uVis=0.20 为分界）：
      // - 80% 之前：光晕幅度与半径缓慢缩小；
      // - 80% 之后：光晕尺寸与散射幅度随遮挡继续增大急剧收拢，凸出核心日体与钻石星芒，
      //   并在全食闭合前保留一缕紧贴日点的微弱暖晕下限（0.018），不在极限边缘彻底归零（仅在 uVis→0 闭合时熄灭）。
      float resolvedMask = smoothstep(0.4, 1.5, uDiscPx);
      float pre80Amp = mix(0.58, 1.0, smoothstep(0.18, 1.0, uVis));
      float post80Ramp = smoothstep(0.0, 0.23, uVis);
      float post80Amp = mix(0.018, 1.0, pow(post80Ramp, 1.35));
      float wingScaleResolved = pre80Amp * post80Amp;
      float wingScale = mix(uVis, wingScaleResolved, resolvedMask);
      float pre80Size = mix(0.75, 1.0, smoothstep(0.18, 1.0, uVis));
      float post80Size = mix(0.24, 1.0, post80Ramp);
      float haloSize = mix(1.0, pre80Size * post80Size, resolvedMask);

      if (uOccCount < 0.5) {
        psfHdr = uSurfAmp * ${f(L.psf.gain)} * moffat(dLimb, ${f(L.psf.radiusPx)}, ${f(L.psf.beta)});
      } else {
        // 用精确 3D 视射线求片元到太阳边缘与遮挡行星边缘的像素级角距：
        // 在画面任意角落都与 3D 球面网格轮廓严格对齐（消除平面投影偏轴拉伸误差与点阵凹凸）。
        vec3 ray = normalize(vRayV);
        float aS = asin(clamp(uSunV.w, 0.0, 1.0));
        float thSun = atan(length(cross(ray, uSunV.xyz)), dot(ray, uSunV.xyz));
        float dSunPx = (thSun - aS) * uFocalPx;

        float dOccMin = 1e6;
        for (int j = 0; j < ${MAX_OCC}; j++) {
          if (float(j) >= uOccCount) break;
          vec4 oc = uOccV[j];
          vec4 op = uOccPoleV[j];
          float s = op.w;
          vec3 rS = ray;
          float scaleJ = 1.0;
          if (s < 0.9999) {
            // 扁球行星沿极轴 op.xyz 拉伸 1/s 后化为赤道半径的球体，再用 Jacobian scaleJ 换算回真实屏幕像素距离
            float k = 1.0 / s - 1.0;
            rS = normalize(ray + k * dot(ray, op.xyz) * op.xyz);
            vec3 nRaw = oc.xyz - dot(rS, oc.xyz) * rS;
            float nLen = length(nRaw);
            if (nLen > 1e-6) {
              float nu = dot(nRaw / nLen, op.xyz);
              scaleJ = sqrt(max(0.01, 1.0 - (1.0 - s * s) * nu * nu));
            }
          }
          float aB = asin(clamp(oc.w, 0.0, 1.0));
          float thOcc = atan(length(cross(rS, oc.xyz)), dot(rS, oc.xyz));
          dOccMin = min(dOccMin, (thOcc - aB) * scaleJ * uFocalPx);
        }

        // 到「真正露出日面」的精确距离与透明感防护：
        // - 露出核心（dSunPx <= 0 且 dOccMin >= 0）始终维持高过曝纯白太阳本体；
        // - 外围散射半径 psfA 与幅度 wingScale 遵循 80% 分界曲线：80% 前缓降、80% 后急剧收拢贴紧最后一点太阳。
        float beadCore = mix(uVis, clamp(uVis * 30.0, 0.0, 1.0), resolvedMask);
        float psfA = mix(0.26, ${f(L.psf.radiusPx)}, post80Size);
        float dBleed = length(vec2(max(0.0, dSunPx), max(0.0, -dOccMin)));
        float psfExact = uSurfAmp * ${f(L.psf.gain)} * moffat(dBleed, psfA, ${f(L.psf.beta)});

        float outerAtten = 1.0;
        if (uSampleCount >= 0.5 && dSunPx > 0.0 && dOccMin >= 0.0) {
          float aProx = max(1.5, uDiscPx * 0.40);
          float sumExp = 0.0, sumTot = 0.0;
          for (int i = 0; i < ${MAX_SAMPLES}; i++) {
            if (float(i) >= uSampleCount) break;
            vec4 s = uSunSamples[i];
            float k = moffat(length(vPx - s.xy), aProx, 1.8);
            sumExp += s.z * k;
            sumTot += s.w * k;
          }
          float sv = clamp(sumExp / max(sumTot, 1e-6), 0.0, 1.0);
          float svLocal = mix(wingScale, sv * wingScale, smoothstep(0.0, 1.5, dSunPx));
          outerAtten = mix(beadCore, min(beadCore, svLocal), smoothstep(0.0, 0.75, dSunPx));
        }

        float inFade = exp(max(dOccMin, -24.0) * mix(1.45, 1.05, smoothstep(0.5, 8.0, uDiscPx)));

        float sideScale;
        if (dOccMin < 0.0) {
          sideScale = wingScale * inFade;
        } else if (dSunPx <= 0.0) {
          sideScale = beadCore;
        } else {
          sideScale = outerAtten;
        }
        psfHdr = psfExact * sideScale;
      }

      // 广角散射（内晕 / 外晕 / 星芒）：80% 遮挡前缓慢收缩、80% 后急剧收紧尺寸与幅度，最后仍保留一缕微弱紧贴光晕并凸显星芒
      vec2 pRel = vPx - flareOrigin;
      float rRel = length(pRel);
      float discEff = uDiscPx * mix(0.10, 1.0, haloSize);
      float dWide = max(0.0, rRel - ${f(L.glow.disc)} * discEff);
      float fluxVis = uAmp * wingScale;
      float glowRad = ${f(L.glow.radiusPx)} * haloSize;
      float haloRad = ${f(L.halo.radiusPx)} * mix(0.28, 1.0, haloSize);

      float g = fluxVis * (${f(L.glow.gain)} * moffat(dWide, glowRad, ${f(L.glow.beta)}));
      float h = fluxVis * (
        ${f(L.halo.gain)} * moffat(dWide, haloRad, ${f(L.halo.beta)})
        + ${f(L.veil.gain)} * moffat(rRel, ${f(L.veil.radiusPx)} * mix(0.32, 1.0, haloSize), ${f(L.veil.beta)})
      );

      float wMin = ${f(S.minPx)} / uPx;
      // 星芒：整组微幅缓慢旋转呼吸 + 沿射线轻微动态闪烁，避免僵硬的正上下直线
      float rot = 0.06 * sin(uTime * 0.28);
      float cr = cos(rot), sr = sin(rot);
      vec2 pRot = vec2(cr * pRel.x - sr * pRel.y, sr * pRel.x + cr * pRel.y);
      // 80% 遮挡后随着等效光源 discEff 急剧收拢，洗白抑制释放，凸显聚焦于露出太阳微点的钻石星芒
      float discWash = 1.0 / (1.0 + pow(discEff / 18.0, 2.0));
      float spScale = pow(clamp(uScale, 0.5, 1.4), 1.5);
      float spLenScale = spScale * mix(0.58, 1.0, post80Ramp);
      float spW = ${f(S.widthPx)} * mix(0.72, 1.05, clamp(spScale, 0.45, 1.3)) * mix(0.70, 1.0, post80Ramp);
      float sp = 0.0;
      ${mains.length ? /* glsl */ `
      sp += (
${mains.map((m) => `        ${f(m.gain)} * (0.82 + 0.18 * sin(uTime * 1.7 + ${f(m.phase)} - rRel * 0.06)) * ray1(vec2(${f(m.cos)} * pRot.x + ${f(m.sin)} * pRot.y, ${f(m.cos)} * pRot.y - ${f(m.sin)} * pRot.x), ${f(m.length)} * spLenScale * (0.94 + 0.06 * sin(uTime * 1.1 + ${f(m.phase)})) + discEff * 0.40, spW, wMin)`).join(" +\n")}
      );` : ""}
      ${shorts.length ? /* glsl */ `
      sp += (
${shorts.map((k) => `        ${f(k.gain)} * (0.78 + 0.22 * sin(uTime * 2.3 + ${f(k.phase)} - rRel * 0.09)) * spike1(vec2(${f(k.cos)} * pRot.x + ${f(k.sin)} * pRot.y, ${f(k.cos)} * pRot.y - ${f(k.sin)} * pRot.x), ${f(k.length)} * spLenScale * (0.90 + 0.10 * cos(uTime * 1.4 + ${f(k.phase)})) + discEff * 0.28, spW, wMin)`).join(" +\n")}
      );` : ""}
      sp *= discWash;

      // 写实衍射星芒：遵循真实 1/d² 光通量的同时，在木星及更远外太阳系（uAmp < 1）
      // 作为点源保留克制而清晰的单调微芒；遮挡超过 80%（uVis < 0.20）后随着光晕急剧收缩，星芒同步抬升聚焦于最后露出的太阳本体
      float distAmp = uAmp >= 1.0 ? pow(uAmp, 0.35) : mix(0.42, 1.0, pow(uAmp, 0.25));
      float diamondBoost = smoothstep(0.0, 0.010, uVis) * (1.0 - smoothstep(0.06, 0.22, uVis));
      float resolvedVis = mix(uVis, pow(uVis, 0.85), resolvedMask) + 3.0 * diamondBoost * resolvedMask;
      float spAmp = distAmp * resolvedVis;
      vec3 hdr = vec3(psfHdr) + ${v3(L.warmLin)} * (g + spAmp * sp) + ${v3(L.amberLin)} * h;
      vec3 tone = vec3(1.0) - exp(-max(hdr, 0.0));
      // 仅在全食彻底闭合（uVis -> 0）的最终极窄区间熄灭；只要尚有一点日面露出，光晕与星芒便保留微弱余韵不归零
      float visFade = smoothstep(0.0, mix(0.0025, 0.0004, resolvedMask), uVis);
      col = pow(tone, vec3(1.0 / 2.2)) * (uWeight * visFade);
    }

    col *= win;
    col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(max(col, 0.0), 1.0);
    ${LOGDEPTH_FRAG}
  }
`;
};

// 里程碑外观着色器（?glare=milestone 原样保留）
const buildMilestoneFrag = (L) => {
  const S = L.spike;
  const hasSpikes = S.gain > 0 || S.gain2 > 0;
  return /* glsl */ `
  uniform float uDiscPx;
  uniform float uWeight;
  uniform float uVis;
  uniform float uScale;
  uniform float uAmp;
  uniform float uSizePx;
  uniform float uPx;
  uniform float uLayer;
  varying vec2 vPx;
  ${LOGDEPTH_PARS_FRAG}
  ${COMMON_GLSL(S, [])}

  void main() {
    float r = length(vPx);
    float win = 1.0 - smoothstep(0.55 * uSizePx, uSizePx, r);

    float rc = max(uDiscPx, ${f(L.coreMinPx)} * uScale);
    float core = 1.0 - smoothstep(rc - ${f(L.coreSoftPx)}, rc + ${f(L.coreSoftPx)}, r);

    vec3 col;
    if (uLayer < 0.5) {
      col = vec3(1.0) * core;
    } else {
      float a1 = max(${f(L.glow.radiusPx)} * uScale + ${f(L.glow.disc)} * uDiscPx, ${f(L.glow.minPx)});
      float g = uAmp * (${f(L.glow.gain)} * moffat(r, a1, ${f(L.glow.beta)}));
      float h = uAmp * (${f(L.halo.gain)} * moffat(r, ${f(L.halo.radiusPx)} * uScale + ${f(L.halo.disc)} * uDiscPx, ${f(L.halo.beta)})
        + ${f(L.veil.gain)} * moffat(r, ${f(L.veil.radiusPx)} * uScale, ${f(L.veil.beta)}));
      col = ${v3(L.warm)} * g + ${v3(L.amber)} * h;
      ${hasSpikes ? /* glsl */ `
      float wMin = ${f(S.minPx)} / uPx;
      float sp = ${f(S.gain)} * spike(vPx, ${f(S.lengthPx)} * uScale + uDiscPx, ${f(S.widthPx)} * uScale, wMin)
        + ${f(S.gain2)} * spike(vec2(vPx.x + vPx.y, vPx.x - vPx.y) * 0.70710678, ${f(S.length2Px)} * uScale + uDiscPx, ${f(S.widthPx)} * uScale, wMin);
      col += ${v3(L.warm)} * (uAmp * sp);` : ""}
    }
    col *= win;
    col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(max(col, 0.0) * (uWeight * uVis), 1.0);
    ${LOGDEPTH_FRAG}
  }
`;
};

export function makeSunGlare(lookName = glareLookName()) {
  const look = LOOKS[lookName];
  const frag = lookName === "milestone" ? buildMilestoneFrag(look) : buildRealFrag(look);
  const sampleArray = Array.from({ length: MAX_SAMPLES }, () => new THREE.Vector4(0, 0, 0, 0));
  const occArray = Array.from({ length: MAX_OCC }, () => new THREE.Vector4(0, 0, -1, 0));
  const occPoleArray = Array.from({ length: MAX_OCC }, () => new THREE.Vector4(0, 1, 0, 1));
  const shared = {
    uTime: { value: 0 },
    uViewport: { value: new THREE.Vector2(1, 1) },
    uSizePx: { value: GLARE_QUAD_PX },
    uFront: { value: 0 },
    uTanHalfFov: { value: Math.tan(24 * Math.PI / 180) },
    uAspect: { value: 1 },
    uDiscPx: { value: 0 },
    uScale: { value: 1 },
    uAmp: { value: 1 },
    uSurfAmp: { value: 1 },
    uWeight: { value: 0 },
    uVis: { value: 1 },
    uPx: { value: 1 },
    uVisCenter: { value: new THREE.Vector2(0, 0) },
    uSampleCount: { value: 0 },
    uFocalPx: { value: 1 },
    uSunV: { value: new THREE.Vector4(0, 0, -1, 0) },
    uOccCount: { value: 0 },
    uOccV: { value: occArray },
    uOccPoleV: { value: occPoleArray },
    uSunSamples: { value: sampleArray },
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
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  };
  const group = new THREE.Group();
  group.add(makeLayer(0, true), makeLayer(1, false));
  group.visible = false;
  group.userData.state = null;
  group.userData.uniforms = shared;
  group.userData.look = lookName;
  group.userData._sampleBuf = new Float32Array(MAX_SAMPLES * 4);
  return group;
}

const _v = new THREE.Vector3();
const _vSunS = new THREE.Vector3();
const _vOcc = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _rotM3 = new THREE.Matrix3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();

/**
 * 每帧在相机就位之后调用：按本帧相机更新日面像素半径、距离尺度 / 光通量、
 * 精确遮挡可见度与屏幕空间遮挡采样（用于边缘溢光与钻石环定位）。
 */
export function updateSunGlare(glare, camera, viewW, viewH, sunPos, sunRadius, bodies, pixelRatio = 1, time = 0) {
  const u = glare.userData.uniforms;
  const look = LOOKS[glare.userData.look];
  const state = glare.userData.state || (glare.userData.state = {
    look: glare.userData.look, discPx: 0, weight: 0, scale: 1, amp: 1, vis: 1, inFront: false, occluded: false,
  });
  state.discPx = 0; state.weight = 0; state.scale = 1; state.amp = 1; state.vis = 1;
  state.inFront = false; state.occluded = false;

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
  // 写实外观也同步传入距离尺度 uScale，让星芒随观测距离收敛/展开，
  // 仅光度幅度走 1/d²（uAmp）与面亮度饱和（uSurfAmp）
  const scale = glareScale(camDist);
  const rawAmp = look.kind === "flux" ? glareFlux(camDist) : 1;
  // 严格遵循真实 1/d² 物理光通量衰减：从地球到木星、土星、海王星及全景，
  // 过曝眩光核按物理光学自然收缩为锐利亮星，由衍射星芒突出太阳身份
  const amp = rawAmp;
  const surfAmp = glareSurfaceFlux(amp);
  const softRad = (SOFT_PX * 2 * Math.tan(camera.fov * Math.PI / 360)) / viewH;
  const vis = sunVisibility(camera.position, sunPos, sunRadius, bodies, softRad);

  const sizePx = glareQuadPx(scale, discPx);
  const tanHalfFov = Math.tan(camera.fov * Math.PI / 360);
  const focalPx = (viewH / 2) / tanHalfFov;
  let sampleCount = 0;
  let visCx = 0;
  let visCy = 0;
  let occCount = 0;

  if (state.inFront && weight > 0.001 && glare.userData.look === "real") {
    // 太阳在视空间的方向与角半径正弦，供精确 3D 视射线对比
    const sSin = Math.min(1, sunRadius / Math.max(camDist, 1e-9));
    _v.copy(sunPos).applyMatrix4(camera.matrixWorldInverse);
    if (_v.lengthSq() > 0) _v.normalize();
    u.uSunV.value.set(_v.x, _v.y, _v.z, sSin);

    // 筛选在太阳之前的最近前景遮挡体（≤ MAX_OCC），扁球行星先在视空间沿极轴拉伸 1/s 化为球体再传递
    _rotM3.setFromMatrix4(camera.matrixWorldInverse);
    const nearOccs = [];
    for (const b of bodies) {
      const db = camera.position.distanceTo(b.pos);
      if (!(db > 0) || db >= camDist) continue;
      _vOcc.copy(b.pos).applyMatrix4(camera.matrixWorldInverse);
      if (_vOcc.z >= 0) continue;

      const eqR = b.eqRadius > 0 ? b.eqRadius : b.radius;
      const s = b.polarRatio > 0 && b.polarRatio < 1 && b.pole ? b.polarRatio : 1;
      if (s < 1) {
        _vPole.set(b.pole.x, b.pole.y, b.pole.z).applyMatrix3(_rotM3).normalize();
        const k = 1 / s - 1;
        _vOcc.addScaledVector(_vPole, k * _vOcc.dot(_vPole));
        _vSunS.copy(_v).addScaledVector(_vPole, k * _v.dot(_vPole)).normalize();
      } else {
        _vPole.set(0, 1, 0);
        _vSunS.copy(_v);
      }

      const len = _vOcc.length();
      if (!(len > 0)) continue;
      _vOcc.divideScalar(len);
      const sinB = Math.min(1, eqR / len);
      const aB = Math.asin(sinB);
      const th = Math.atan2(
        Math.hypot(
          _vSunS.y * _vOcc.z - _vSunS.z * _vOcc.y,
          _vSunS.z * _vOcc.x - _vSunS.x * _vOcc.z,
          _vSunS.x * _vOcc.y - _vSunS.y * _vOcc.x,
        ),
        _vSunS.x * _vOcc.x + _vSunS.y * _vOcc.y + _vSunS.z * _vOcc.z,
      );
      if ((th - aB) * s * focalPx <= sizePx) {
        nearOccs.push({
          x: _vOcc.x, y: _vOcc.y, z: _vOcc.z, sinB,
          px: _vPole.x, py: _vPole.y, pz: _vPole.z, s, db,
        });
      }
    }
    nearOccs.sort((a, b) => a.db - b.db);
    occCount = Math.min(MAX_OCC, nearOccs.length);
    for (let i = 0; i < occCount; i++) {
      const o = nearOccs[i];
      u.uOccV.value[i].set(o.x, o.y, o.z, o.sinB);
      u.uOccPoleV.value[i].set(o.px, o.py, o.pz, o.s);
    }

    _right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    _up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    _fwd.setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();
    const occList = projectOccluders(
      camera.position, _right, _up, _fwd, focalPx, sunPos, bodies, sizePx,
    );
    const buf = glare.userData._sampleBuf;
    const exp = computeSolarExposure(discPx, occList, vis, buf, MAX_SAMPLES);
    state.occluded = exp.occluded;
    visCx = exp.cx;
    visCy = exp.cy;
    sampleCount = exp.sampleCount;
    const arr = u.uSunSamples.value;
    for (let i = 0; i < sampleCount; i++) {
      arr[i].set(buf[i * 4], buf[i * 4 + 1], buf[i * 4 + 2], buf[i * 4 + 3]);
    }
  }

  state.discPx = discPx;
  state.weight = weight;
  state.scale = scale;
  state.amp = amp;
  state.vis = vis;

  u.uTime.value = time;
  u.uTanHalfFov.value = tanHalfFov;
  u.uAspect.value = viewW / viewH;
  u.uFocalPx.value = focalPx;
  u.uOccCount.value = occCount;
  u.uDiscPx.value = discPx;
  u.uScale.value = scale;
  u.uAmp.value = amp;
  u.uSurfAmp.value = surfAmp;
  u.uSizePx.value = sizePx;
  u.uWeight.value = weight;
  u.uVis.value = vis;
  u.uFront.value = sunRadius * 1.05;
  u.uPx.value = pixelRatio > 0 ? pixelRatio : 1;
  u.uViewport.value.set(viewW, viewH);
  u.uVisCenter.value.set(visCx, visCy);
  u.uSampleCount.value = sampleCount;

  // 可见性只看「是否还有日面露出」：着色器里的 visFade 已按 uVis 做连续渐隐，
  // 提前用 CPU 硬阈值切断会把仍处于过曝纯白的极窄环食直接抹黑（等效完全遮挡）
  glare.visible = state.inFront && weight > 0.001 && vis > 0;
  return state;
}
