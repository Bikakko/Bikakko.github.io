/* ============================================================
   太阳系 · Solar · 场景
   星空、太阳、行星、轨道、土星环、月球
   - 每个天体的数据与专属参数在 bodies.js 中按天体分段
   - 行星表面：程序化噪声兜底；带 mapUrl 的天体异步加载真实位图覆盖（textures.js）
   - 扁球体：几何取赤道半径，scale.y=极/赤道（pck00011 RADII）
   - 自定义 ShaderMaterial 都注入对数深度片段，与内建材质共用同一深度编码
   ============================================================ */
import * as THREE from "three";
import { PLANETS, SUN_CFG } from "./bodies.js";
import { TAU, kmToUnit, qT } from "./config.js";
import {
  NOISE_GLSL, makePlanetMaterial,
  LOGDEPTH_PARS_VERT, LOGDEPTH_VERT, LOGDEPTH_PARS_FRAG, LOGDEPTH_FRAG,
} from "./shaders.js";
import { makeMinDot } from "./dots.js";
import { makeSunGlare } from "./sun-glare.js";
import { orbitalPointAtE } from "./orbit-math.js";
import {
  buildOrbitTable, nearestOnOrbit, coarseThreshold, planAdaptive, fillCameraRelative,
} from "./orbit-tess.js";
import { makePose } from "./pose.js";
import { attachBodyMap } from "./textures.js";
import { makeRingMaterial } from "./ring-shading.js";
import {
  LIMB_DARKENING, LIMB_DARKENING_RGB, granuleFreq, supergranuleFreq,
  DIFF_ROTATION, CARRINGTON_DEG_PER_DAY,
} from "./solar-physics.js";

/* ============================================================
   1. 星空背景
   ============================================================ */
function buildStars(renderer) {
  const N = 4200;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const size = new Float32Array(N);
  const seed = new Float32Array(N);

  let s = 90210;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };

  const c1 = new THREE.Color(0xffffff);
  const c2 = new THREE.Color(0xa8c4ff);
  const c3 = new THREE.Color(0xffd9b0);

  for (let i = 0; i < N; i++) {
    const r = 900 + rnd() * 900;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    pos[i*3]   = Math.sin(ph) * Math.cos(th) * r;
    pos[i*3+1] = Math.cos(ph) * r;
    pos[i*3+2] = Math.sin(ph) * Math.sin(th) * r;

    const pick = rnd();
    const c = pick < 0.7 ? c1 : (pick < 0.9 ? c2 : c3);
    const b = 0.45 + rnd() * 0.55;
    col[i*3] = c.r * b; col[i*3+1] = c.g * b; col[i*3+2] = c.b * b;

    size[i] = 0.7 + Math.pow(rnd(), 3) * 3.2;
    seed[i] = rnd();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPixel: { value: renderer.getPixelRatio() } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aSeed;
      uniform float uTime;
      uniform float uPixel;
      varying vec3 vCol;
      varying float vA;
      ${LOGDEPTH_PARS_VERT}
      void main() {
        vCol = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 轻微闪烁
        vA = 0.55 + 0.45 * sin(uTime * 1.4 + aSeed * 62.0);
        gl_PointSize = aSize * uPixel;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      varying float vA;
      ${LOGDEPTH_PARS_FRAG}
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float a = pow(smoothstep(0.5, 0.0, d), 1.6);
        gl_FragColor = vec4(vCol, a * vA);
        ${LOGDEPTH_FRAG}
      }
    `,
  });

  const p = new THREE.Points(geo, mat);
  p.frustumCulled = false;
  return { points: p, uniforms: mat.uniforms };
}

/* ============================================================
   2. 太阳
   ============================================================ */
function buildSun(sunUniforms, sunGroup) {
  const geo = new THREE.SphereGeometry(SUN_CFG.radius, 96, 64);
  const mat = new THREE.ShaderMaterial({
    uniforms: sunUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      varying vec3 vView;
      varying vec3 vCenter;
      varying float vRadius;
      ${LOGDEPTH_PARS_VERT}
      void main() {
        vPos = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        // 太阳是球体（pck BODY10 无扁率）：球心 = 局部原点，半径 = 均匀缩放 × 几何半径。
        // 这两个量供片元里解析求 μ 用，避免依赖网格法线插值。
        vCenter = modelViewMatrix[3].xyz;
        vRadius = length(modelViewMatrix[0].xyz) * ${SUN_CFG.radius.toFixed(8)};
        gl_Position = projectionMatrix * mv;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uProx;   // 0 = 远观, 1 = 贴近（由主循环按相机距离写入）
      uniform float uGlareWeight; // 0 = 近景星历太阳, 1 = 远景致盲恒星
      uniform vec4 uDrift;   // xy = 两路漂移时间（天），zw = 交叉淡化权重（和恒为 1）
      varying vec3 vPos;
      varying vec3 vView;
      varying vec3 vCenter;
      varying float vRadius;
      ${LOGDEPTH_PARS_FRAG}
      ${NOISE_GLSL}

      // 无 sin 精度漂移的 3D 哈希（用于高频 Voronoi 米粒与稀疏黑子）
      vec3 hash33(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.xxy + p.yxx) * p.zyx);
      }

      // 绕局部 +Y（自转极轴）旋转单位向量
      vec3 rotY(vec3 p, float a) {
        float c = cos(a), s = sin(a);
        return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
      }

      // 球面投影 3D Voronoi 对流元胞：采样点必须严格落在单位球面上（否则随时间偏离球壳会
      // 在球面相交大圆上形成一条异常明亮的经线亮带）。返回 [0, 1]（0=暗纹，1=热胞中心）。
      float cellGranule(vec3 sp, float freq) {
        vec3 p = normalize(sp) * freq;
        vec3 ip = floor(p);
        float d1 = 8.0, d2 = 8.0;
        for (int dz = -1; dz <= 1; dz++) {
          for (int dy = -1; dy <= 1; dy++) {
            for (int dx = -1; dx <= 1; dx++) {
              vec3 c = ip + vec3(float(dx), float(dy), float(dz));
              vec3 h = hash33(c);
              vec3 seed = normalize(c + 0.12 + 0.76 * h) * freq;
              float d = length(seed - p);
              if (d < d1) { d2 = d1; d1 = d; }
              else if (d < d2) { d2 = d; }
            }
          }
        }
        return smoothstep(0.04, 0.36, d2 - d1);
      }

      // 太阳活动区（黑子本影/半影与临边光斑）：集中于南北纬 7°–32° 活动带。
      // 在 Carrington 黑子参考系（sp）中以连续多尺度湍流磁通场（fbm3）自然聚集成斑，
      // 彻底避免固定模板/双点“脚印”感；半球总覆盖率按 NASA SDO / NOAA 活跃期 ~0.1%–0.4% 标定。
      vec3 sunActivity(vec3 sp) {
        float belt = smoothstep(0.08, 0.20, abs(sp.y)) * smoothstep(0.56, 0.34, abs(sp.y));
        if (belt < 0.001) return vec3(0.0);

        // 东西向略拉伸的域扭曲，模拟差速剪切下磁通浮现带的自然形态
        vec3 warp = vec3(
          fbm3(sp * vec3(6.5, 11.0, 6.5) + vec3(1.3, 4.2, -2.7), 3) - 0.5,
          fbm3(sp * vec3(6.5, 11.0, 6.5) + vec3(-3.1, 1.8, 5.2), 3) - 0.5,
          fbm3(sp * vec3(6.5, 11.0, 6.5) + vec3(4.7, -2.6, 0.9), 3) - 0.5
        );
        vec3 sw = sp + vec3(0.14, 0.09, 0.14) * warp;

        // 大尺度活动区磁通包络（宁静-微活动太阳：全盘面通常仅偶现 1–2 处细小黑子群与少量临边光斑）
        float ar1 = fbm3(sw * vec3(4.2, 9.5, 4.2) + vec3(2.1, -1.7, 3.4), 3);
        float ar2 = fbm3(sw * vec3(9.0, 16.0, 9.0) + vec3(-4.3, 2.8, -1.1), 2);
        float ar = ar1 * 0.68 + ar2 * 0.32;
        float envSpot = smoothstep(0.635, 0.76, ar) * belt;
        float envFac  = smoothstep(0.54, 0.72, ar) * belt;
        if (envFac < 0.001) return vec3(0.0);

        // 活动区内部的湍流磁通聚集：仅极少数峰顶形成 1–2 个细小黑子或气孔（总面积 ~0.03%–0.06%）
        float fCoarse = fbm3(sw * vec3(28.0, 34.0, 28.0) + vec3(7.1, -3.2, 1.9), 3);
        float fFine   = fbm3(sw * 72.0 + vec3(-2.4, 5.6, -4.1), 3);
        float flux = envSpot * (0.65 * fCoarse + 0.35 * fFine);

        float penFil = 0.72 + 0.28 * fbm3(sw * 135.0 + vec3(3.1, -4.7, 2.2), 2);
        float umbra = smoothstep(0.555, 0.625, flux);
        float penumbra = smoothstep(0.475, 0.575, flux) * (1.0 - umbra) * penFil;

        // 细丝状光斑网络围绕活动区分布（仅在临边斜视区间显著）
        float facula = envFac * smoothstep(0.50, 0.75, fFine) * (1.0 - umbra) * (1.0 - penumbra * 0.6);
        return vec3(umbra, penumbra, facula);
      }

      // 采样单路漂移帧的光球温度扰动 [0, 1]（严格保持球面单位长度，时间仅驱动高频对流微脉动）
      float samplePhotosphere(vec3 sp, float mesoW, float midGranW, float cellW, float fineW) {
        float superg = fbm3(sp * ${supergranuleFreq().toFixed(3)} + vec3(0.0, uTime * 0.008, 0.0), 3);
        float temp = 0.5 + (superg - 0.5) * 0.10;
        if (mesoW > 0.01) {
          float meso = fbm3(sp * 115.0 + vec3(uTime * 0.012, -uTime * 0.008, 0.0), 3);
          temp += (meso - 0.5) * 0.16 * mesoW;
        }
        if (midGranW > 0.01) {
          float mg = cellGranule(sp, ${(granuleFreq() * 0.42).toFixed(3)});
          temp = mix(temp, 0.30 + 0.64 * mg, 0.42 * midGranW);
        }
        if (cellW > 0.01) {
          float gran = cellGranule(sp, ${granuleFreq().toFixed(3)});
          temp = mix(temp, 0.25 + 0.70 * gran, 0.62 * cellW);
          if (fineW > 0.01) {
            float fine = fbm3(sp * ${(granuleFreq() * 1.8).toFixed(3)} - vec3(0.0, uTime * 0.02, 0.0), 2);
            temp += (fine - 0.5) * 0.14 * fineW;
          }
        }
        return clamp(temp, 0.0, 1.0);
      }

      void main() {
        vec3 sp = normalize(vPos);                  // 单位球面采样方向
        float lat = asin(clamp(sp.y, -1.0, 1.0));   // 日面纬度（弧度）
        float s2 = sin(lat); s2 = s2 * s2;          // sin²φ
        // Snodgrass & Ulrich 1990 恒星较差自转 ω(φ)=A+B·sin²φ+C·sin⁴φ（度/天）
        float omega = ${DIFF_ROTATION.A} + ${DIFF_ROTATION.B} * s2 + ${DIFF_ROTATION.C} * s2 * s2;
        float rate = (${CARRINGTON_DEG_PER_DAY} - omega) * 0.0174532925;
        vec3 spA = rotY(sp, rate * uDrift.x);
        vec3 spB = rotY(sp, rate * uDrift.y);

        // 解析视线夹角 μ = cosθ，用于精确临边昏暗与米粒 Nyquist 屏幕尺度门控
        vec3 D = normalize(vView);
        vec3 perp = vCenter - D * dot(D, vCenter);
        float mu = sqrt(max(0.0, 1.0 - dot(perp, perp) / (vRadius * vRadius)));
        float distR = length(vCenter) / max(vRadius, 1e-9);

        // 分级淡入米粒尺度（避免整日面或中等缩放出现亚像素麻点混叠）
        float limbFade = smoothstep(0.04, 0.28, mu);
        float mesoW = smoothstep(42.0, 12.0, distR);
        float midGranW = smoothstep(14.0, 4.2, distR) * limbFade;
        float cellW = smoothstep(5.5, 1.8, distR) * limbFade;
        float fineW = smoothstep(2.8, 1.3, distR) * limbFade;

        float tA = uDrift.z > 0.001 ? samplePhotosphere(spA, mesoW, midGranW, cellW, fineW) : 0.5;
        float tB = uDrift.w > 0.001 ? samplePhotosphere(spB, mesoW, midGranW, cellW, fineW) : 0.5;
        float kVar = inversesqrt(max(uDrift.z * uDrift.z + uDrift.w * uDrift.w, 1e-6));
        float temp = clamp(((uDrift.z * tA + uDrift.w * tB) - 0.5) * kVar + 0.5, 0.0, 1.0);
        vec3 act = sunActivity(sp);

        // 5772 K G2V 连续谱光球色阶：中心炽白微暖，暗纹/边缘呈真实琥珀金
        vec3 cool = vec3(0.99, 0.84, 0.58);
        vec3 mid  = vec3(1.00, 0.95, 0.85);
        vec3 hot  = vec3(1.00, 0.99, 0.96);
        vec3 photosphere = mix(cool, mid, smoothstep(0.15, 0.55, temp));
        photosphere = mix(photosphere, hot, smoothstep(0.55, 0.92, temp));

        // 活动区黑子（本影极暗、半影暖褐纤维）与临边光斑（越近边缘越亮）
        float umbra = act.x;
        float penumbra = act.y;
        float facula = act.z;
        photosphere = mix(photosphere, vec3(0.48, 0.28, 0.11), penumbra * 0.82);
        photosphere = mix(photosphere, vec3(0.05, 0.02, 0.006), umbra);

        // 分波段 Cox (2000) 临边昏暗：550 nm（G 通道）严格 0.30+0.93μ−0.23μ²，边缘自然偏琥珀
        vec3 limbRGB = vec3(
          ${LIMB_DARKENING_RGB.r.a0} + ${LIMB_DARKENING_RGB.r.a1} * mu + ${LIMB_DARKENING_RGB.r.a2} * mu * mu,
          ${LIMB_DARKENING.a0} + ${LIMB_DARKENING.a1} * mu + ${LIMB_DARKENING.a2} * mu * mu,
          ${LIMB_DARKENING_RGB.b.a0} + ${LIMB_DARKENING_RGB.b.a1} * mu + ${LIMB_DARKENING_RGB.b.a2} * mu * mu
        );
        vec3 outc = photosphere * limbRGB;

        // 临边光斑在斜视下露出深层炙热磁管壁：仅临近边缘显亮，中心几乎无块状亮斑
        float facBoost = facula * 0.32 * smoothstep(0.58, 0.06, mu);
        outc += vec3(1.0, 0.95, 0.84) * facBoost;
        outc = outc / (vec3(0.86) + 0.14 * outc);

        // 远景眩光渐强时，圆盘缩至约 20px 以下再平滑过渡为 5772 K 白光光球；
        // 中景可分辨圆盘保持完整临边昏暗与黑子立体感，不再提前糊成纯白纸片
        if (uGlareWeight > 0.0) {
          outc = mix(outc, vec3(1.0, 0.97, 0.92), smoothstep(0.28, 0.90, uGlareWeight));
        }

        gl_FragColor = vec4(outc, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
  const m = new THREE.Mesh(geo, mat);
  sunGroup.add(m);
  return m;
}

// 光晕：面向相机的面片，加性混合。
// 面片原本不测深度（画在日面之上），代价是太阳被行星挡住时它会透过行星发亮。
// 现在改走深度测试：把面片沿视线整体拉近 1.05 R☉，透视投影下屏幕位置与大小
// 不变，深度落在日面最近点之前——既照旧画在日面之上，又被更近的天体正确遮住。
// 光晕是日冕的真实延伸，被遮住的部分不该透出来，也不该因为日面被掩而整体变暗。
function buildCorona(radius, opacity, color, sunUniforms) {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uSunNorm: { value: SUN_CFG.radius / radius },
      uTime: sunUniforms.uTime,
      uProx: sunUniforms.uProx,
      uGlareWeight: sunUniforms.uGlareWeight,
    },
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vView;
      varying vec3 vCenter;
      varying float vRadius;
      ${LOGDEPTH_PARS_VERT}
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        // 透视下近处日面边缘张角 arcsin(R/d) 大于正交投影：把面片按球心距离的切线比例放大，
        // 同时保持视图深度在球心处，确保任意近距都不在盘面内部叠出亮圈。
        vCenter = modelViewMatrix[3].xyz;
        vRadius = length(modelViewMatrix[0].xyz) * ${SUN_CFG.radius.toFixed(8)};
        float depth = max(-mv.z, 1e-9);
        mv.xyz *= max(depth - ${(SUN_CFG.radius * 1.05).toFixed(8)}, depth * 0.5) / depth;
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uSunNorm;
      uniform float uTime;
      uniform float uProx;
      uniform float uGlareWeight;
      varying vec2 vUv;
      varying vec3 vView;
      varying vec3 vCenter;
      varying float vRadius;
      ${LOGDEPTH_PARS_FRAG}
      void main() {
        // 用真实透视视线与日心垂距算日面相对半径 rRatio（rRatio == 1.0 精确贴合太阳切线边缘）
        vec3 D = normalize(vView);
        vec3 perp = vCenter - D * dot(D, vCenter);
        float rRatio = length(perp) / max(vRadius, 1e-9);
        if (rRatio < 0.992) discard;

        vec2 p = vUv - 0.5;
        float d = length(p) * 2.0;
        float limbMask = smoothstep(0.992, 1.015, rRatio);
        float maxRatio = 1.0 / max(uSunNorm, 1e-4);
        float rOut = clamp((rRatio - 1.0) / max(maxRatio - 1.0, 1e-4), 0.0, 1.0);
        // 近距放大视角时面片外沿按屏幕比例同步收缩，结合 d < 1 确保方形边界平滑消隐
        float edgeFade = smoothstep(1.0, 0.85, d);
        float ang = atan(p.y, p.x);
        float streamer = 0.78 + 0.22 * (
          0.60 * cos(ang * 2.0 + 0.65 + 0.06 * sin(uTime * 0.15)) +
          0.40 * sin(ang * 5.0 - 1.10 - 0.04 * cos(uTime * 0.11))
        );
        // 日缘薄色球过渡 + 外层 K 冕柔和衰减
        float innerRim = exp(-max(rRatio - 1.0, 0.0) * 24.0) * 0.30;
        float outerGlow = pow(max(0.0, 1.0 - rOut), 2.8) * streamer;
        float a = limbMask * edgeFade * (outerGlow + innerRim * (1.0 - smoothstep(0.0, 0.4, rOut)));
        a *= 0.94 + 0.06 * sin(uTime * 0.45);
        a *= mix(1.0, 0.45, uProx);
        vec3 cCol = mix(uColor, vec3(1.0, 0.78, 0.52), innerRim * 0.65);
        if (uGlareWeight > 0.0) {
          // 远景与遮挡时褪去滤光片色调并保持克制低亮度，防止全食附近突然跳出割裂日晕
          cCol = mix(cCol, vec3(0.92, 0.96, 1.0), smoothstep(0.0, 0.5, uGlareWeight));
          a *= mix(1.0, 0.10, uGlareWeight);
        }
        gl_FragColor = vec4(cCol, a * uOpacity);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = -1;
  return m;
}

/* ============================================================
   3. 轨道线
   ============================================================ */
// 折线弦高 ≈ r·θ²/8：256 段时海王星偏差约 0.023 单位（半径的 14 倍），
// 贴近观察会明显脱离行星实际位置；8192 段降到半径的 ~1%，肉眼不可见
const ORBIT_SEG = 8192;

// 就地重写顶点，不新建几何/材质：跳到别的历元时只更新数据。
// 轨道线统一绘制当前历元的质心参考椭圆。地球的 JPL 要素本来就是地月质心，
// 月球造成的周期性偏移只作用于地球本体，不让轨道线追随本体而破坏闭合。
function fillOrbitPoints(cfg, days, attr) {
  const arr = attr.array;
  const v = new THREE.Vector3();
  const T = days / 36525;
  for (let i = 0; i < ORBIT_SEG; i++) {
    orbitalPointAtE(cfg, (i / ORBIT_SEG) * TAU, v, T);
    arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
  }
  attr.needsUpdate = true;
}

export function makeOrbitLine(cfg, days) {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(new Float32Array(ORBIT_SEG * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  fillOrbitPoints(cfg, days, attr);
  geo.computeBoundingSphere();
  const mat = new THREE.LineBasicMaterial({
    color: 0x4a5a80, transparent: true, opacity: 0.34,
    depthWrite: false,
  });
  // LineLoop 只增加末点到首点的绘制连接，不改变任何轨迹采样坐标。
  return new THREE.LineLoop(geo, mat);
}

// 贴近观察时替换上面的固定折线：顶点每帧重写（自适应细分 + 相机相对坐标）。
// 缓冲容量按 planAdaptive 的顶点数上限定；实际画多少由 drawRange 决定。
const ORBIT_NEAR_CAP = 16384;
// 自适应折线在屏幕上的目标段长（像素）。段长越小越圆滑，顶点也越多。
const ORBIT_TARGET_PX = 2.5;

function makeNearOrbitLine() {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(new Float32Array(ORBIT_NEAR_CAP * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  geo.setDrawRange(0, 0);
  const mat = new THREE.LineBasicMaterial({
    color: 0x4a5a80, transparent: true, opacity: 0.34,
    depthWrite: false,
  });
  const line = new THREE.Line(geo, mat);
  // 顶点相对相机且每帧重写，包围球没有意义；轨道线本来也几乎总是可见
  line.frustumCulled = false;
  line.visible = false;
  return line;
}

/* ============================================================
   4. 土星环
   ============================================================ */
function buildRing(cfg) {
  const ring = cfg.ring;
  const inner = kmToUnit(ring.innerKm);
  const outer = kmToUnit(ring.outerKm);

  const rg = new THREE.RingGeometry(inner, outer, 256, 8);

  // RingGeometry 的 uv.x 是横向 0..1，正好当环带剖面用；
  // 但要让它沿径向走，所以把 uv 换成按半径归一化的值
  const pos = rg.attributes.position;
  const uv = rg.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    const t = (r - inner) / (outer - inner);
    uv.setXY(i, Math.min(1, Math.max(0, t)), 0.5);
  }
  uv.needsUpdate = true;
  rg.rotateX(-Math.PI / 2);

  // 材质：单次散射光度学 + 土星本影（ring-shading.js）；
  // τ(r) 实测剖面与反照率/色度剖面在 ring-texture.js
  return new THREE.Mesh(rg, makeRingMaterial(cfg));
}

/* ============================================================
   5. 卫星
   ============================================================ */
function buildSatellite(cfg, anisotropy) {
  // 月球贴近聚焦时要看清真实陨石坑：24×18 的轮廓剪影明显是多边形，
  // 96×64 把弦高降到半径的 0.1% 以下
  const geoR = cfg.shape ? kmToUnit(cfg.shape.equatorialKm) : cfg.radius;
  const geo = new THREE.SphereGeometry(geoR, 96, 64);
  const mat = cfg.material === "standard"
    ? new THREE.MeshStandardMaterial({ color: cfg.colorA, roughness: 1.0, metalness: 0 })
    : makePlanetMaterial(cfg);
  const mesh = new THREE.Mesh(geo, mat);
  applyShape(mesh, cfg);
  if (cfg.mapUrl) attachBodyMap(mat, cfg.mapUrl, { anisotropy });
  mesh.userData = cfg;
  return mesh;
}

// 扁球压扁：scale.y = 极半径/赤道半径（数据来自 bodies.js shape / pck00011）。
// 自定义 shader 的世界法线 = R·S⁻¹·n，需要在 mat3(modelMatrix) 前预乘 S⁻²
// （见 shaders.js uNScale）；标准材质由 three 的 normalMatrix 自动处理。
// cfg.radius 仍是平均半径：聚焦取景、缩放下限、信息卡口径全部不变。
function applyShape(mesh, cfg) {
  if (!cfg.shape) return;
  const s = cfg.shape.polarKm / cfg.shape.equatorialKm;
  mesh.scale.y = s;
  const u = mesh.material.uniforms;
  if (u && u.uNScale) u.uNScale.value.set(1, 1 / (s * s), 1);
}

/* ============================================================
   组装整个场景
   ============================================================ */
export function createSpace(scene, renderer) {
  const stars = buildStars(renderer);
  scene.add(stars.points);

  // uDrift：两路漂移时间（天）+ 交叉淡化权重，由 main.js 按模拟时间与倍速写入
  const sunUniforms = {
    uTime: { value: 0 }, uProx: { value: 0 },
    uDrift: { value: new THREE.Vector4(0, 0, 1, 0) },
    uGlareWeight: { value: 0 },
  };
  const sunGroup = new THREE.Group();
  const sunMesh = buildSun(sunUniforms, sunGroup);
  // 太阳与行星同构：参与点选、聚焦与信息卡
  sunMesh.userData = SUN_CFG;
  const sunRecord = {
    cfg: SUN_CFG, mesh: sunMesh,
    pose: makePose(), spinRad: 0,
  };

  // 光晕：真实日面按比例半径，全景下是个点。
  // 但太阳的眩光范围远大于日面本体，放大光晕不违反「天体比例真实」。
  // 参数在太阳模块里，构建器只负责生成面片。
  const coronas = SUN_CFG.corona.radii.map((mult, i) => {
    const c = buildCorona(
      SUN_CFG.radius * mult,
      SUN_CFG.corona.opacities[i],
      SUN_CFG.corona.colors[i],
      sunUniforms,
    );
    sunGroup.add(c);
    return c;
  });
  // 远景眩光：屏幕空间定尺寸的加性面片，近景权重为 0（见 sun-glare.js）
  const sunGlare = makeSunGlare();
  sunGroup.add(sunGlare);
  scene.add(sunGroup);

  // 保留体光源与极弱环境光以兼容 material === "standard" 的回退/测试路径
  // （当前主场景八大行星与月球均走自定义行星着色器，不读取场景灯）
  const sunLight = new THREE.PointLight(0xfff0d0, 120, 0, 2);
  sunLight.position.set(0, 0, 0);
  scene.add(sunLight);
  scene.add(new THREE.AmbientLight(0x38456a, 1.15));

  // 太阳的屏幕空间指示点：真实半径在全景下不足 0.1px，属于 UI 层
  const sunDot = makeMinDot(SUN_CFG);
  sunDot.material.size = 12;
  sunGroup.add(sunDot);

  const planets = [];
  const clickable = [];
  clickable.push(sunMesh, sunDot);

  // 位图各向异性过滤上限（斜视行星表面时贴图保持清晰）
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  for (const cfg of PLANETS) {
    const group = new THREE.Group();

    // 扁球体几何用赤道半径，再由 scale.y 压到极半径；
    // 平均半径 cfg.radius 只服务于取景/缩放/信息卡，不参与几何
    const geoR = cfg.shape ? kmToUnit(cfg.shape.equatorialKm) : cfg.radius;
    const geo = new THREE.SphereGeometry(geoR, 56, 40);
    const mat = makePlanetMaterial(cfg);
    const mesh = new THREE.Mesh(geo, mat);
    applyShape(mesh, cfg);
    if (cfg.mapUrl) attachBodyMap(mat, cfg.mapUrl, { anisotropy: maxAniso });
    mesh.userData = cfg;
    group.add(mesh);

    // 土星环：几何/缝隙数据在 bodies.js 的 cfg.ring，τ(r) 剖面在 ring-profile.js
    let ring = null;
    if (cfg.ring) {
      ring = buildRing(cfg);
      group.add(ring);
    }

    // 卫星：目前只有地球的月球；位置/姿态由 body-system 每帧更新
    const satellites = [];
    for (const satCfg of cfg.satellites || []) {
      const satMesh = buildSatellite(satCfg, maxAniso);
      group.add(satMesh);

      const satDot = makeMinDot(satCfg);
      satMesh.add(satDot);
      clickable.push(satMesh, satDot);

      satellites.push({
        cfg: satCfg, mesh: satMesh, dot: satDot,
        pose: makePose(), spinRad: 0,
      });
    }

    scene.add(group);
    const orbitLine = makeOrbitLine(cfg, qT);
    scene.add(orbitLine);
    // 贴近观察时接替 orbitLine 的自适应折线，以及它用的查找表
    const orbitNear = makeNearOrbitLine();
    scene.add(orbitNear);
    const orbitTable = buildOrbitTable(cfg, qT / 36525);

    // 「最小可见光点」：天体本体严格按真实比例，全景下地球不足 0.001px，
    // 物理上不可见。这里叠一个屏幕尺寸恒定的指示光点，属于 UI 层，
    // 不参与比例计算，所以不破坏「真实比例」的前提。
    const dot = makeMinDot(cfg);
    group.add(dot);

    planets.push({
      cfg, group, mesh, dot, ring, satellites, orbitLine, orbitNear, orbitTable,
      pose: makePose(), spinRad: 0,
    });
    clickable.push(mesh, dot);
  }

  // 可聚焦对象：八颗行星 + 太阳 + 地球的月球
  const focusables = planets.map(p => ({ cfg: p.cfg, group: p.group }));
  focusables.push({ cfg: SUN_CFG, group: sunGroup });
  for (const p of planets) {
    for (const sat of p.satellites) {
      focusables.push({ cfg: sat.cfg, group: sat.mesh });
    }
  }

  const allSatellites = planets.flatMap(p => p.satellites);
  const moonRecord = allSatellites.find(s => s.cfg.name === "月球") || null;

  // 跳到别的历元时重采轨道线：JPL 要素带每世纪长期项，1850 年的椭圆
  // 相对 2026 年已转了半度多，不重画的话行星会明显脱离自己的轨道。
  let orbitEpoch = qT;
  function rebuildOrbits(days) {
    if (Math.abs(days - orbitEpoch) < 30) return;
    orbitEpoch = days;
    for (const p of planets) {
      const attr = p.orbitLine.geometry.getAttribute("position");
      fillOrbitPoints(p.cfg, days, attr);
      p.orbitLine.geometry.computeBoundingSphere();
      p.orbitTable = buildOrbitTable(p.cfg, days / 36525);
    }
  }

  // 每帧在相机就位之后调用：哪条轨道离相机近到固定折线会露出折角，
  // 就把它换成自适应细分 + 相机相对坐标的折线，其余轨道沿用远景折线。
  const orbitIdx = new Float64Array(ORBIT_NEAR_CAP);
  function updateOrbits(camera, viewportH) {
    const fPx = (viewportH / 2) / Math.tan(camera.fov * Math.PI / 360);
    const kappa = ORBIT_TARGET_PX / fPx;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    for (const p of planets) {
      const tbl = p.orbitTable;
      const near = coarseThreshold(tbl, fPx, ORBIT_TARGET_PX);
      if (nearestOnOrbit(tbl, cx, cy, cz).dist < near) {
        const count = planAdaptive(tbl, cx, cy, cz, kappa, orbitIdx);
        const attr = p.orbitNear.geometry.getAttribute("position");
        fillCameraRelative(tbl, orbitIdx, count, cx, cy, cz, attr.array);
        attr.needsUpdate = true;
        p.orbitNear.geometry.setDrawRange(0, count);
        // 顶点已是「世界坐标 − 相机位置」，对象放在相机处让
        // modelViewMatrix 的平移分量恒为 0，只剩旋转，避免 float32 相消
        p.orbitNear.position.copy(camera.position);
        p.orbitNear.visible = true;
        p.orbitLine.visible = false;
      } else if (p.orbitNear.visible) {
        p.orbitNear.visible = false;
        p.orbitLine.visible = true;
      }
    }
  }

  return {
    stars, sunUniforms, sunGroup, sunMesh, sunRecord, coronas, sunDot,
    sunGlare,
    planets, focusables, clickable, rebuildOrbits, updateOrbits,
    moonMesh: moonRecord ? moonRecord.mesh : null,
    moonDot: moonRecord ? moonRecord.dot : null,
  };
}
