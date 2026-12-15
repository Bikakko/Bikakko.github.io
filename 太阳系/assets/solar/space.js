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
import {
  TABLE_N, buildOrbitTable, nearestOnOrbit, coarseThreshold, planAdaptive,
  fillCameraRelative, buildOrbitEnvelope, estimatedBandWidth, bandLodWeight,
  fillBandCameraRelative,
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
              vec3 diff = seed - p;
              float d = dot(diff, diff);
              if (d < d1) { d2 = d1; d1 = d; }
              else if (d < d2) { d2 = d; }
            }
          }
        }
        return smoothstep(0.04, 0.36, sqrt(d2) - sqrt(d1));
      }

      // 太阳活动区（黑子本影/半影与临边光斑）：集中于南北纬 7°–32° 活动带。
      //
      // 黑子用「成核 + 径向结构」而不是连续磁通场取阈值（后者等值线破碎，像墨迹刮痕）。
      //
      // 撒核：经度分 18 格（每格 20°），每格在南北半球各一个核，纬度由哈希在活动带内
      // 连续取值。不用「3D 网格 + normalize」撒核——那样核所在的格子与它落在球面上的
      // 位置不是一一对应（深处的格子 normalize 后会跳到别处），邻域搜索可能漏掉本该
      // 画出的核，形状会被邻域立方体切成直边残块。经度格 + 哈希纬度严格一一对应：
      // 核在第 lc±2 格时经度差 ≥ 0.454 rad，球面距离 ≥ 0.41 > REACH，3 格搜索足够。
      //
      // 单个黑子 → (本影遮罩, 半影暗化量)。
      //
      // 形态参照 SDO/HMI 白光连续谱 2026-12-13 实测径向亮度剖面（归一化到本影半径 rU）：
      //   r < 0.70 rU  亮度 ≈ 0.01   本影：实心纯黑
      //   r = 0.93 rU  亮度 ≈ 0.24   本影边缘（过渡带较宽，HMI 分辨率约 1 角秒）
      //   r = 1.16 rU  亮度 ≈ 0.53   半影内缘
      //   r = 1.40 rU  亮度 ≈ 0.67
      //   r = 1.86 rU  亮度 ≈ 0.76
      //   r = 2.33 rU  亮度 ≈ 0.82
      //   r = 3.02 rU  亮度 ≈ 0.88
      //   r = 3.72 rU  亮度 ≈ 0.94   已基本并入光球
      // 拟合：暗化量 = 0.381·exp(−(t−1)/1.795)，t = 归一化半径，到 3.8 rU 归零。
      // 参数由 tools/spot-profile.mjs 逐点核对：最大偏差 0.028（残差平方和 0.0029）。
      // 注意实测口径里 t=1 是「亮度降到光球 25%」的等效本影半径，不是几何边缘，
      // 所以本影过渡带（0.69–1.45 rU）比「几何边缘」宽得多。
      //
      // 早期版本把半影画成「一圈均匀的暗褐色大环」（mix 到 0.44/0.24/0.09 且强度 0.82，
      // 外缘为本影的 2.0–2.8 倍），观感上像贴上去的褐色圆环，是「一看就是程序画的」的主因。
      // 真实半影只是略暗、向外平滑渐亮，色相与光球一致——所以这里只输出「暗化量」，
      // 由调用方去乘光球颜色，而不是替换成另一种颜色。
      //
      // q    相对核的切平面坐标（rad）
      // c    黑子中心       rU  本影半径（rad）
      // ang  椭圆取向       asp 椭圆扁率（1–1.5）
      // seed 轮廓与纤维的相位
      vec2 sunSpot(vec2 q, vec2 c, float rU, float ang, float asp, float seed, float fibW) {
        vec2 d = q - c;
        // 各向异性：真实本影多是 1 : 1–1.5 的椭圆
        float cs = cos(ang), sn = sin(ang);
        vec2 e = vec2(cs * d.x + sn * d.y, (-sn * d.x + cs * d.y) * asp);
        float dl = length(e);
        if (dl > rU * 5.2) return vec2(0.0);

        // 轮廓起伏：两层，频率都与本影半径成反比（固定频率在黑子缩放后会让轮廓
        // 退化成正圆或碎成毛边锯齿）。
        //   低频（0.40/rU，周期 ≈ 2.5 rU）幅度 ±14%：整体的椭圆/花生形偏折
        //   中频（1.30/rU，周期 ≈ 0.8 rU）幅度 ±9% ：本影边缘的凸起与凹陷
        // SDO/HMI 照片里本影轮廓相当不规则（长条形、带半岛状凸起），
        // 只用一层低频起伏出来是规整椭圆，一眼就假。
        float wob = fbm3(vec3(e * (0.40 / rU), seed), 2) - 0.5;
        float wob2 = fbm3(vec3(e * (1.30 / rU), seed + 7.3), 2) - 0.5;
        float t = dl * (1.0 + 0.28 * wob + 0.18 * wob2) / rU;

        // 本影：远/中景保持 SDO/HMI ~1 角秒实测平滑过渡 (0.694–1.449 rU)；
        // 特写拉近（fibW -> 1）时动态收窄边缘至 0.88–1.12 rU，使本影与锐利米粒协调一致。
        float um0 = mix(0.694, 0.88, fibW);
        float um1 = mix(1.449, 1.12, fibW);
        float um = 1.0 - smoothstep(um0, um1, t);
        // 半影：按实测剖面指数衰减，3.8 rU 处归零
        float pd = 0.381 * exp(-max(t - 1.0, 0.0) / 1.795) * (1.0 - smoothstep(2.783, 5.115, t));
        // 小黑子半影更弱：半径 < 0.002 rad（直径 2800 km）已接近气孔，没有半影
        pd *= smoothstep(0.0020, 0.0045, rU);
        // 径向纤维：仅在推近可见半影像素时（fibW > 0.01）才采样，远中景零额外噪声开销；
        // 方位角映射到圆上避开 ±π 接缝，调制幅度柔和自然（0.74–1.22）
        if (fibW > 0.01) {
          float phi = atan(e.y, e.x);
          float fib = fbm3(
            vec3(cos(phi), sin(phi), 0.0) * 22.0 + vec3(seed * 23.0, t * 1.2, seed * 11.0), 2);
          pd *= mix(1.0, 0.74 + 0.48 * smoothstep(0.22, 0.78, fib), fibW);
        }
        return vec2(um, min(pd * (1.0 - um), 0.48));
      }

      // 每个核是一个**黑子群**，结构参照 SDO/HMI 白光连续谱照片：
      //   前导大黑子（带半影）+ 伴生小黑子 + 大量无半影的气孔成簇/成链散布在两者之间与周围。
      // 早期版本是「前导 + 3~12 个尾随黑子沿直线排开」，像糖葫芦，与照片明显不符。
      // 群型由哈希决定（NOAA 分类的简化）：单极型只有 1 个小黑子 + 少量气孔。
      //
      // 尺度标定（tools/spot-stats.mjs 复算后与 NOAA SRS 2026-12 实测对齐）：
      //   前导本影半径 0.0035–0.0080 rad（直径 0.49–1.11 万 km），半影外缘约 2.6 rU；
      //   可见半球黑子面积合计落在 360–530 msh（太阳半球百万分之一）区间。
      //   早期版本本影上限 0.024 rad（直径 3.3 万 km），单群面积就接近 AR12192（2014 年，
      //   24 年来最大黑子群，~2700 msh），全球 7 个群里 4 个超过 1200 msh——面积超标 6–10 倍。
      //
      // 群的外延严格小于 REACH（气孔散布范围 ≤ 5 rU ≪ REACH），所以 REACH 剔除
      // 永远切不到半个黑子——早期版本正是这里切出了月牙形残块。
      vec3 sunActivity(vec3 sp, float fibW, float mu) {
        // 核纬度 ≤ 0.46 rad、群外延 ≤ 0.08 rad，高纬区不可能有黑子或光斑，直接跳过
        if (abs(sp.y) > 0.62) return vec3(0.0);
        float belt = smoothstep(0.08, 0.20, abs(sp.y)) * smoothstep(0.56, 0.34, abs(sp.y));

        // ---- 临边光斑：仅在 mu < 0.58（临边斜视区间）可见，日面中心与特写可直接跳过 5 次 fbm3 ----
        float facula = 0.0;
        if (mu < 0.58) {
          vec3 warp = vec3(
            fbm3(sp * vec3(6.5, 11.0, 6.5) + vec3(1.3, 4.2, -2.7), 3) - 0.5,
            fbm3(sp * vec3(6.5, 11.0, 6.5) + vec3(-3.1, 1.8, 5.2), 3) - 0.5,
            fbm3(sp * vec3(6.5, 11.0, 6.5) + vec3(4.7, -2.6, 0.9), 3) - 0.5
          );
          vec3 sw = sp + vec3(0.14, 0.09, 0.14) * warp;
          float ar = fbm3(sw * vec3(4.2, 9.5, 4.2) + vec3(2.1, -1.7, 3.4), 3) * 0.68
                   + fbm3(sw * vec3(9.0, 16.0, 9.0) + vec3(-4.3, 2.8, -1.1), 2) * 0.32;
          float envFac = smoothstep(0.54, 0.72, ar) * belt;
          if (envFac > 0.001) {
            float fFine = fbm3(sw * 72.0 + vec3(-2.4, 5.6, -4.1), 3);
            facula = envFac * smoothstep(0.50, 0.75, fFine);
          }
        }

        // ---- 黑子：经度 3 格 × 南北半球 = 6 个候选核 ----
        const float NLON = 18.0;
        const float DLON = 6.2831853 / NLON;    // 0.349 rad（20°）
        const float REACH = 0.08;               // 群外延 ≤ 0.049 rad < 0.08，足够覆盖全部伴生与气孔
        float lc = floor(atan(sp.z, sp.x) / DLON);
        float umbra = 0.0, penumbra = 0.0;
        for (int k = -1; k <= 1; k++) {
          for (int s = 0; s < 2; s++) {
            float cw = mod(lc + float(k), NLON);
            vec3 id = vec3(cw, float(s) * 19.0, 0.0);
            vec3 h = hash33(id + vec3(37.0, 71.0, 13.0));    // 位置 + 大小
            vec3 hb = hash33(id + vec3(53.0, 23.0, 7.0));    // 群型 + 轴倾角 + 半影比
            vec3 hc = hash33(id + vec3(11.0, 5.0, 29.0));    // 椭圆取向 + 扁率

            float nlon = (lc + float(k) + 0.30 + 0.40 * h.x) * DLON;
            float nlat = (s == 0 ? 1.0 : -1.0) * mix(0.087, 0.46, h.y * h.y);
            vec3 nc = vec3(cos(nlat) * cos(nlon), sin(nlat), cos(nlat) * sin(nlon));
            vec3 rel = sp - nc;
            if (dot(rel, rel) > REACH * REACH) continue;

            // 核的激活：包络场不含时间，黑子群随自转刚性移动
            if (fbm3(nc * vec3(2.6, 4.4, 2.6) + vec3(2.1, -1.7, 3.4), 3) < 0.52) continue;

            // 精确群半径包围裁剪：排除外围 ~95% 纯米粒区域，避免空跑 25 颗黑子/气孔循环
            float cls = hb.x;
            float rU = mix(0.0030, 0.0065, h.z) * (cls < 0.16 ? 0.60 : 1.0);
            float spotReach = 7.2 * rU + 0.0022;
            if (dot(rel, rel) > spotReach * spotReach) continue;

            // 核的切平面局部坐标：tx = 纬向（东西），ty = 经向（南北）
            vec3 up = abs(nc.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 tx = normalize(cross(up, nc));
            vec3 ty = cross(nc, tx);
            vec2 q = vec2(dot(rel, tx), dot(rel, ty));

            // 群型决定规模：A/B 单极、C/D 双极、E/F 复杂
            float nSat = cls < 0.16 ? 0.0
                       : (cls < 0.70 ? floor(mix(2.0, 4.99, hb.z)) : floor(mix(4.0, 7.99, fract(hb.z * 7.3))));
            float nPore = cls < 0.16 ? floor(mix(2.0, 5.99, fract(hb.z * 3.1)))
                       : (cls < 0.70 ? floor(mix(6.0, 11.99, fract(hb.z * 5.7)))
                                     : floor(mix(10.0, 17.99, fract(hb.z * 9.1))));

            float um = 0.0, pen = 0.0;
            vec2 sp0 = sunSpot(q, vec2(0.0), rU, hc.x * 6.2831853, 1.0 + 0.5 * hc.y, h.z * 37.0, fibW);
            um = sp0.x; pen = sp0.y;

            // 伴生小黑子：贴着前导分布（遵循黑尔定律与乔伊定律：南北半球保持同一前导方向，
            // 仅纬度倾角镜像——前导略靠赤道、尾随略偏向极区）
            float joyTilt = (s == 0 ? 1.0 : -1.0) * (0.14 + 0.24 * hb.y) + (hc.z - 0.5) * 0.30;
            vec2 axis = normalize(vec2(1.0, joyTilt));
            vec2 perp = vec2(-axis.y, axis.x);
            for (int i = 0; i < 8; i++) {
              float fi = float(i);
              if (fi >= nSat) break;
              vec3 hs = hash33(vec3(h.xy * 97.0 + fi * 3.7, h.z * 17.0 + fi * 5.3));
              float sa = (hs.x - 0.5) * 2.6;                    // 相对群轴 ±1.3 rad
              float sd = rU * mix(1.6, 4.2, fract(hs.y * 3.3 + fi * 0.37));
              vec2 ctr = (axis * cos(sa) + perp * sin(sa)) * sd;
              float sr = max(rU * mix(0.22, 0.55, hs.z), 0.0011);
              vec2 st = sunSpot(q, ctr, sr, hs.x * 6.2831853, 1.0 + 0.4 * hs.y, hs.z * 19.0 + fi, fibW);
              um = max(um, st.x);
              pen = max(pen, st.y);
            }

            // 气孔簇：无半影的小黑点，成簇散布在黑子周围（半径 1.2–5 rU），
            // 部分沿磁通量管拱形排成短弧——照片里活动区的「碎屑」主要就是这些。
            // 形状是略不规则的小椭圆（真实气孔不是完美圆形），边缘略虚。
            float bend = (fract(hb.y * 9.7) - 0.5) * 1.6;
            for (int i = 0; i < 18; i++) {
              float fi = float(i);
              if (fi >= nPore) break;
              vec3 hs = hash33(vec3(h.yx * 61.0 + fi * 7.1, h.z * 29.0 + fi * 2.3));
              float pr = rU * mix(1.2, 5.0, hs.x * hs.x);
              float pa = hs.y * 6.2831853 + bend * (pr / rU - 1.2);
              vec2 ctr = vec2(cos(pa), sin(pa)) * pr;
              // 气孔半径 0.0005–0.0012 rad（直径 700–1700 km），无半影
              float pr2 = mix(0.0005, 0.0012, hs.z);
              vec2 d = q - ctr;
              if (dot(d, d) > pr2 * pr2 * 2.6) continue;
              float pca = hs.x * 6.2831853, pcs = cos(pca), psn = sin(pca);
              vec2 pe = vec2(pcs * d.x + psn * d.y, (-psn * d.x + pcs * d.y) * (1.0 + 0.5 * hs.y));
              float pdl = length(pe) * (1.0 + 0.25 * (fbm3(vec3(pe * (0.8 / pr2), hs.z * 31.0), 2) - 0.5));
              float pUm = 1.0 - smoothstep(pr2 * mix(0.60, 0.84, fibW), pr2 * mix(1.35, 1.12, fibW), pdl);
              um = max(um, pUm * 0.85);
            }

            umbra = max(umbra, um);
            penumbra = max(penumbra, pen);
          }
        }

        return vec3(umbra, penumbra, facula * (1.0 - umbra) * (1.0 - penumbra * 0.6));
      }

      // 采样单路漂移帧的光球温度扰动 [0, 1]（严格保持球面单位长度，时间仅驱动高频对流微脉动）
      // 尺度自大到小：超米粒（3 万 km）→ 磁网络斑驳（~1.2 万 km）→ 中尺度（~6000 km）
      // → 米粒（1000 km）→ 亚米粒细纹。前两级在任何缩放下都存在，是肉眼看得到的
      // "日面不是一张白纸"的来源，但对比度很低（合计约 ±3%）。
      float samplePhotosphere(vec3 sp, float mesoW, float midGranW) {
        float superg = fbm3(sp * ${supergranuleFreq().toFixed(3)} + vec3(0.0, uTime * 0.008, 0.0), 3);
        float temp = 0.5 + (superg - 0.5) * 0.10;
        // 磁网络斑驳：超米粒胞元边界上的亮网络，尺度 ~1.2 万 km（超米粒的 0.4 倍）
        float net = fbm3(sp * ${(supergranuleFreq() * 2.5).toFixed(3)} - vec3(0.0, uTime * 0.006, 0.0), 3);
        temp += (net - 0.5) * 0.085;
        if (mesoW > 0.01) {
          float meso = fbm3(sp * 115.0 + vec3(uTime * 0.012, -uTime * 0.008, 0.0), 3);
          temp += (meso - 0.5) * 0.16 * mesoW;
        }
        if (midGranW > 0.01) {
          float mg = cellGranule(sp, ${(granuleFreq() * 0.42).toFixed(3)});
          temp = mix(temp, 0.30 + 0.64 * mg, 0.42 * midGranW);
        }
        return clamp(temp, 0.0, 1.0);
      }

      void main() {
        // 远景进入纯过曝白光阶段后表面细节已几乎完全隐去，直接输出并跳过所有噪声与黑子循环
        if (uGlareWeight >= 0.86) {
          gl_FragColor = vec4(1.0, 0.97, 0.92, 1.0);
          ${LOGDEPTH_FRAG}
          return;
        }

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

        // 分级淡入米粒尺度（cellW 接管近景后逐步淡出中尺度 Voronoi，避免同时跑双层 27 邻域网格）
        float limbFade = smoothstep(0.04, 0.28, mu);
        float mesoW = smoothstep(42.0, 12.0, distR);
        float midGranW = smoothstep(14.0, 4.8, distR) * (1.0 - smoothstep(3.8, 1.9, distR)) * limbFade;
        float cellW = smoothstep(5.5, 1.8, distR) * limbFade;
        float fineW = smoothstep(2.8, 1.3, distR) * limbFade;

        float tA = uDrift.z > 0.02 ? samplePhotosphere(spA, mesoW, midGranW) : 0.5;
        float tB = uDrift.w > 0.02 ? samplePhotosphere(spB, mesoW, midGranW) : 0.5;
        float kVar = inversesqrt(max(uDrift.z * uDrift.z + uDrift.w * uDrift.w, 1e-6));
        float temp = clamp(((uDrift.z * tA + uDrift.w * tB) - 0.5) * kVar + 0.5, 0.0, 1.0);

        // 千公里级真实米粒寿命仅 8–20 分钟，不做跨天差速双路混合，特写时单路求解并保留锐利胞界
        if (cellW > 0.01) {
          float gran = cellGranule(sp, ${granuleFreq().toFixed(3)});
          temp = mix(temp, 0.25 + 0.70 * gran, 0.62 * cellW);
          if (fineW > 0.01) {
            float fine = fbm3(sp * ${(granuleFreq() * 1.8).toFixed(3)} - vec3(0.0, uTime * 0.02, 0.0), 2);
            temp += (fine - 0.5) * 0.14 * fineW;
          }
        }
        // 半影纤维只在推近到半影有足够屏幕像素时才淡入（distR < 9 时半影外缘才超过 ~15 px）
        float fibW = smoothstep(9.0, 4.0, distR);
        vec3 act = sunActivity(sp, fibW, mu);

        // 5772 K G2V 光球色阶：白光滤光片（Baader/太阳观察镜）下目视的暖金黄，
        // 中心亮胞偏亮黄、暗纹与临边偏琥珀。原先的 (1.00, 0.99, 0.96) 出来是发灰的
        // 米白卡纸色，饱和度偏低——真实的目视太阳要暖得多。
        vec3 cool = vec3(0.97, 0.74, 0.40);
        vec3 mid  = vec3(1.00, 0.89, 0.64);
        vec3 hot  = vec3(1.00, 0.95, 0.78);
        vec3 photosphere = mix(cool, mid, smoothstep(0.15, 0.55, temp));
        photosphere = mix(photosphere, hot, smoothstep(0.55, 0.92, temp));

        // 活动区黑子与临边光斑。
        // 半影按 SDO/HMI 实测剖面压暗光球本身（act.y 是「暗化量」，1.4 rU 处约 0.33），
        // 不再替换成另一种颜色——真实半影与光球同色，只是略暗。
        // 早期版本是 mix 到 vec3(0.44, 0.24, 0.09) 且强度 0.82，出来是一圈褐色大环，
        // 是「一看就是程序画的」的主因。蓝通道压得略多，使暗部略微偏暖（真实半影偏橙）。
        float umbra = act.x;
        float penumbra = act.y;
        float facula = act.z;
        photosphere *= vec3(1.0) - penumbra * vec3(0.92, 1.00, 1.14);
        // 本影：实心近黑（真实本影亮度 < 光球的 5%）
        photosphere = mix(photosphere, vec3(0.035, 0.014, 0.005), umbra);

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
        // 日缘以外外圈与方形四角先做零成本剔除，再计算 atan/sin/cos/pow/exp
        vec2 p = vUv - 0.5;
        float dSq = dot(p, p) * 4.0;
        if (dSq >= 1.0) discard;
        // 用真实透视视线与日心垂距算日面相对半径 rRatio（rRatio == 1.0 精确贴合太阳切线边缘）
        vec3 D = normalize(vView);
        vec3 perp = vCenter - D * dot(D, vCenter);
        float rRatio = length(perp) / max(vRadius, 1e-9);
        if (rRatio < 0.992) discard;

        float maxRatio = 1.0 / max(uSunNorm, 1e-4);
        float rOut = clamp((rRatio - 1.0) / max(maxRatio - 1.0, 1e-4), 0.0, 1.0);
        if (rOut >= 1.0) discard;
        float d = sqrt(dSq);
        float limbMask = smoothstep(0.992, 1.015, rRatio);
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
// 远景轨迹段数与 lookup 表一致（2048 点），按当前历元前后各半圈采样 VSOP87A 真实摄动轨迹
const ORBIT_SEG = TABLE_N;
const srgbVec = (hex) => new THREE.Vector3(
  ((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255,
);
const ORBIT_FAR_COLOR = srgbVec(0x6682b5);
const ORBIT_NEAR_COLOR = srgbVec(0xa8c8ee);
const _orbitColorTmp = new THREE.Vector3();

// 就地重写顶点，不新建几何/材质：直接复用 buildOrbitTable 结果，避免重复计算 VSOP87A。
function fillOrbitPoints(cfg, days, attr, tbl = null) {
  const src = tbl || buildOrbitTable(cfg, days);
  const tab = src.tab;
  const arr = attr.array;
  for (let i = 0; i < ORBIT_SEG; i++) {
    const j = i * 3;
    arr[j] = tab[j]; arr[j + 1] = tab[j + 1]; arr[j + 2] = tab[j + 2];
  }
  attr.needsUpdate = true;
}

function makeOrbitLineMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: ORBIT_FAR_COLOR.clone() },
      uOpacity: { value: 0.36 },
      uPlanetPhase: { value: 0.5 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_PARS_VERT}
      attribute float aPhase;
      varying float vPhase;
      void main() {
        vPhase = aPhase;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_PARS_FRAG}
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uPlanetPhase;
      varying float vPhase;
      void main() {
        ${LOGDEPTH_FRAG}
        // 开放轨迹两翼在背日端（days ± P/2）柔和淡出，避免非周期微小缺口或重叠接缝显眼
        float seamFade = smoothstep(0.0, 0.012, vPhase) * smoothstep(1.0, 0.988, vPhase);
        float rel = fract(vPhase - uPlanetPhase + 0.5) - 0.5;
        float ahead = smoothstep(-0.08, 0.04, rel);
        float nearP = exp(-abs(rel) * 3.8);
        float phaseGain = mix(0.72, 1.06, ahead) + nearP * 0.24;
        float alpha = clamp(uOpacity * seamFade * phaseGain, 0.0, 0.92);
        if (alpha <= 0.001) discard;
        vec3 col = uColor * (0.94 + 0.14 * nearP);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}

export function makeOrbitLine(cfg, days, tbl = null) {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(new Float32Array(ORBIT_SEG * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  const phases = new Float32Array(ORBIT_SEG);
  for (let i = 0; i < ORBIT_SEG; i++) phases[i] = i / (ORBIT_SEG - 1);
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  fillOrbitPoints(cfg, days, attr, tbl);
  geo.computeBoundingSphere();
  // 受摄动真实轨迹两端不闭合，改用开放 THREE.Line 避免太阳背面出现贯穿连接线
  const line = new THREE.Line(geo, makeOrbitLineMaterial());
  line.renderOrder = 1;
  return line;
}

// 贴近观察时替换上面的固定折线：顶点每帧重写（自适应细分 + 相机相对坐标）。
// 缓冲容量按 planAdaptive 的顶点数上限定；实际画多少由 drawRange 决定。
const ORBIT_NEAR_CAP = 16384;
// 自适应折线在屏幕上的目标段长（像素）。段长越小越圆滑，顶点也越多。
const ORBIT_TARGET_PX = 2.5;
// 包络带功能暂时隐藏：代码完整保留，后续调整后再打开。
// 关闭时不创建带面几何，也不计算包络数据，只开放新的轨道计算与轨迹线。
const ORBIT_BAND_ENABLED = false;

export function orbitVisibleForFocus(orbitCfg, focusCfg) {
  return !focusCfg || orbitCfg === focusCfg;
}

function makeNearOrbitLine() {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(new Float32Array(ORBIT_NEAR_CAP * 3), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  const phaseAttr = new THREE.BufferAttribute(new Float32Array(ORBIT_NEAR_CAP), 1);
  phaseAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aPhase", phaseAttr);
  geo.setDrawRange(0, 0);
  const line = new THREE.Line(geo, makeOrbitLineMaterial());
  // 顶点相对相机且每帧重写，包围球没有意义；轨道线本来也几乎总是可见
  line.frustumCulled = false;
  line.visible = false;
  line.renderOrder = 1;
  return line;
}

// 摄动径向包络面：近景随 LOD 淡入，表达该行星在多周期摄动下的真实径向摆动范围带。
// 使用与自适应细分同步的双侧带顶点（ORBIT_NEAR_CAP * 2 <= 32768 < 65536），
// 通过静态 Uint16 索引组成标准三角形带网格，兼顾任意缩放零抖动与跨平台 WebGL 兼容。
function makeOrbitBandMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLod: { value: 0 },
      uColor: { value: srgbVec(0x5276bd) },
      uEdgeColor: { value: srgbVec(0x9dc0ff) },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_PARS_VERT}
      attribute vec3 aBandUv;
      varying vec3 vBandUv;
      void main() {
        vBandUv = aBandUv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_PARS_FRAG}
      uniform float uLod;
      uniform vec3 uColor;
      uniform vec3 uEdgeColor;
      varying vec3 vBandUv;
      void main() {
        ${LOGDEPTH_FRAG}
        float u = vBandUv.x;
        float lineU = vBandUv.y;
        float arcU = vBandUv.z;
        float seamFade = smoothstep(0.0, 0.008, arcU) * smoothstep(1.0, 0.992, arcU);
        float edgeSoft = smoothstep(0.0, 0.035, u) * smoothstep(1.0, 0.965, u);
        float fw = max(fwidth(u), 1e-5);
        float bandPx = 1.0 / fw;
        // 极限特写下带面远宽于视口，柔和收暗底色保持深空黑度，只留沿轨迹的轻量光晕
        float closeFade = smoothstep(2200.0, 480.0, bandPx);
        float rimFw = max(fw, 0.0025);
        float rimIn = smoothstep(rimFw * 2.2, 0.0, u);
        float rimOut = smoothstep(rimFw * 2.2, 0.0, 1.0 - u);
        float rim = clamp(rimIn + rimOut, 0.0, 1.0);
        float glowSigma = clamp(24.0 * fw, 0.001, 0.14);
        float lineGlow = exp(-pow((u - lineU) / glowSigma, 2.0)) * 0.065 * edgeSoft;
        float bodyAlpha = mix(0.012, 0.085, closeFade) * edgeSoft;
        float alpha = clamp((bodyAlpha + lineGlow + rim * 0.22) * uLod * seamFade, 0.0, 0.45);
        if (alpha <= 0.001) discard;
        vec3 col = mix(uColor, uEdgeColor, clamp(rim * 0.75 + lineGlow * 3.2, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function makeOrbitBand() {
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(new Float32Array(ORBIT_NEAR_CAP * 2 * 3), 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const uvAttr = new THREE.BufferAttribute(new Float32Array(ORBIT_NEAR_CAP * 2 * 3), 3);
  uvAttr.setUsage(THREE.DynamicDrawUsage);
  const idxCount = (ORBIT_NEAR_CAP - 1) * 6;
  const indices = new Uint16Array(idxCount);
  for (let i = 0; i < ORBIT_NEAR_CAP - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    const o = i * 6;
    indices[o] = a; indices[o + 1] = b; indices[o + 2] = c;
    indices[o + 3] = b; indices[o + 4] = d; indices[o + 5] = c;
  }
  geo.setAttribute("position", posAttr);
  geo.setAttribute("aBandUv", uvAttr);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.setDrawRange(0, 0);

  const mesh = new THREE.Mesh(geo, makeOrbitBandMaterial());
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 0;
  return mesh;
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
    const orbitTable = buildOrbitTable(cfg, qT);
    const orbitLine = makeOrbitLine(cfg, qT, orbitTable);
    scene.add(orbitLine);
    // 贴近观察时接替 orbitLine 的自适应折线，以及随 LOD 淡入的摄动径向包络带
    const orbitNear = makeNearOrbitLine();
    scene.add(orbitNear);
    const orbitBand = ORBIT_BAND_ENABLED ? makeOrbitBand() : null;
    if (orbitBand) scene.add(orbitBand);

    // 「最小可见光点」：天体本体严格按真实比例，全景下地球不足 0.001px，
    // 物理上不可见。这里叠一个屏幕尺寸恒定的指示光点，属于 UI 层，
    // 不参与比例计算，所以不破坏「真实比例」的前提。
    const dot = makeMinDot(cfg);
    group.add(dot);

    planets.push({
      cfg, group, mesh, dot, ring, satellites,
      orbitLine, orbitNear, orbitBand, orbitTable, orbitEpoch: qT, orbitEnvelope: null,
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

  // 时间跳变或行星跑出采样窗中心较远时按需重采（单星覆盖 [days - P/2, days + P/2]，
  // 故只需在偏移超过 0.25 周期时才重构；包络带跨百年尺度，仅跨半世纪以上才清缓存）。
  function rebuildOrbits(days) {
    for (const p of planets) {
      const rebuildThresh = Math.max(2, p.cfg.orbitDays * 0.25);
      if (Math.abs(days - p.orbitEpoch) >= rebuildThresh) {
        p.orbitEpoch = days;
        p.orbitTable = buildOrbitTable(p.cfg, days);
        const attr = p.orbitLine.geometry.getAttribute("position");
        fillOrbitPoints(p.cfg, days, attr, p.orbitTable);
        p.orbitLine.geometry.computeBoundingSphere();
      }
      if (p.orbitEnvelope && Math.abs(days - p.orbitEnvelope.epochDays) > 18262.5) {
        p.orbitEnvelope = null;
      }
    }
  }

  // 每帧在相机就位之后调用：
  // 1. 哪条轨道离相机近到固定折线会露出折角，就切换至自适应细分 + 相机相对折线；
  // 2. 依据包络带在屏幕上的投影宽度做 LOD：远景（≤ 3 px）完全隐藏面只显示单线，
  //    近景（≥ 18 px）按需延迟构建摄动径向包络面并淡出实线-带面组合。
  const orbitIdx = new Float64Array(ORBIT_NEAR_CAP);
  function updateOrbits(camera, viewportH, focusCfg = null, simTime = null) {
    const fPx = (viewportH / 2) / Math.tan(camera.fov * Math.PI / 360);
    const kappa = ORBIT_TARGET_PX / fPx;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    for (const p of planets) {
      if (!orbitVisibleForFocus(p.cfg, focusCfg)) {
        p.orbitNear.visible = false;
        p.orbitLine.visible = false;
        if (p.orbitBand) p.orbitBand.visible = false;
        continue;
      }
      const tbl = p.orbitTable;
      const nearDist = nearestOnOrbit(tbl, cx, cy, cz).dist;
      const near = coarseThreshold(tbl, fPx, ORBIT_TARGET_PX);
      const useNearLine = nearDist < near;

      let lod = 0;
      if (ORBIT_BAND_ENABLED) {
        // LOD：未构建包络表前先按行星尺度估计宽度，快接近 3 px 阈值前延迟构表一次
        const estW = estimatedBandWidth(p.cfg, p.orbitEnvelope);
        if (!p.orbitEnvelope && (estW * fPx) / Math.max(nearDist, 1e-6) > 1.5) {
          p.orbitEnvelope = buildOrbitEnvelope(p.cfg, p.orbitEpoch, tbl);
        }
        const planetDist = Math.hypot(
          p.group.position.x - cx, p.group.position.y - cy, p.group.position.z - cz,
        );
        lod = p.orbitEnvelope
          ? bandLodWeight(p.orbitEnvelope.meanWidth, nearDist, fPx, planetDist, p.cfg.radius)
          : 0;
      }

      // 实线在近景面展开时温和提亮，清晰锚定当前瞬时轨迹，并同步行星当前历元相位
      const lineOpacity = 0.36 + 0.30 * lod;
      _orbitColorTmp.copy(ORBIT_FAR_COLOR).lerp(ORBIT_NEAR_COLOR, lod);
      const planetPhase = simTime !== null && Number.isFinite(simTime)
        ? Math.max(0, Math.min(1, (simTime - p.orbitEpoch) / tbl.spanDays + 0.5))
        : 0.5;
      p.orbitLine.material.uniforms.uOpacity.value = lineOpacity;
      p.orbitLine.material.uniforms.uColor.value.copy(_orbitColorTmp);
      p.orbitLine.material.uniforms.uPlanetPhase.value = planetPhase;
      p.orbitNear.material.uniforms.uOpacity.value = lineOpacity;
      p.orbitNear.material.uniforms.uColor.value.copy(_orbitColorTmp);
      p.orbitNear.material.uniforms.uPlanetPhase.value = planetPhase;

      const needAdaptive = useNearLine || lod > 0.005;
      let count = 0;
      if (needAdaptive) {
        count = planAdaptive(tbl, cx, cy, cz, kappa, orbitIdx);
      }

      if (useNearLine) {
        const nearGeo = p.orbitNear.geometry;
        const attr = nearGeo.getAttribute("position");
        const phaseAttr = nearGeo.getAttribute("aPhase");
        fillCameraRelative(tbl, orbitIdx, count, cx, cy, cz, attr.array, phaseAttr.array);
        attr.needsUpdate = true;
        phaseAttr.needsUpdate = true;
        nearGeo.setDrawRange(0, count);
        // 顶点已是「世界坐标 − 相机位置」，对象放在相机处让
        // modelViewMatrix 的平移分量恒为 0，只剩旋转，避免 float32 相消
        p.orbitNear.position.copy(camera.position);
        p.orbitNear.visible = true;
        p.orbitLine.visible = false;
      } else {
        p.orbitNear.visible = false;
        p.orbitLine.visible = true;
      }

      if (ORBIT_BAND_ENABLED && lod > 0.005 && p.orbitEnvelope && p.orbitBand && count > 1) {
        const bGeo = p.orbitBand.geometry;
        const posAttr = bGeo.getAttribute("position");
        const uvAttr = bGeo.getAttribute("aBandUv");
        fillBandCameraRelative(
          tbl, p.orbitEnvelope, orbitIdx, count, cx, cy, cz, posAttr.array, uvAttr.array,
        );
        posAttr.needsUpdate = true;
        uvAttr.needsUpdate = true;
        bGeo.setDrawRange(0, (count - 1) * 6);
        p.orbitBand.position.copy(camera.position);
        p.orbitBand.material.uniforms.uLod.value = lod;
        p.orbitBand.visible = true;
      } else if (p.orbitBand) {
        p.orbitBand.visible = false;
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
