/* ============================================================
   太阳系 · Solar · 着色器片段
   通用噪声（GLSL）、行星表面材质、对数深度片段
   ============================================================ */
import * as THREE from "three";
import { WHITE_TEX } from "./textures.js";
import { kmToUnit } from "./config.js";
import { getRingTextures } from "./ring-texture.js";
import { SUN_CFG, EARTH_CFG, MOON_CFG } from "./bodies.js";
import { makeEclipseUniforms, ECLIPSE_GLSL } from "./eclipse-shading.js";

/* ------------------------------------------------------------
   对数深度：与 three.js 内建材质使用同一编码。
   renderer 开启 logarithmicDepthBuffer 后，近平面最小到 1e-6、
   远平面 6000（比值 ~6e9），常规深度下远景天体全部被量化到 1.0
   而被裁掉。自定义 ShaderMaterial 必须自己写 gl_FragDepth；
   logDepthBufFC 由 three.js 自动注入（= 2 / log2(far + 1)）。
   ------------------------------------------------------------ */
export const LOGDEPTH_PARS_VERT = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  varying float vLogDepth;
#endif
`;
export const LOGDEPTH_VERT = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  vLogDepth = 1.0 + gl_Position.w;
#endif
`;
export const LOGDEPTH_PARS_FRAG = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  uniform float logDepthBufFC;
  varying float vLogDepth;
#endif
`;
export const LOGDEPTH_FRAG = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth = log2(vLogDepth) * logDepthBufFC * 0.5;
#endif
`;

export const NOISE_GLSL = /* glsl */ `
  // 3D 值噪声
  float hash31(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
          mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
          mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }
  float fbm3(vec3 p, int oct) {
    float s = 0.0, a = 0.5, n = 0.0;
    for (int i = 0; i < 6; i++) {
      if (i >= oct) break;
      s += noise3(p) * a;
      n += a;
      p *= 2.03;
      a *= 0.5;
    }
    return s / n;
  }
`;

export function makePlanetMaterial(cfg) {
  // 云层叠层色按显示空间（sRGB 0..1）直传：自定义 shader 绕过 three 色彩管线，
  // 位图采样值即最终显示值，云层必须与位图在同一空间混合才不错色。
  // （uColorA/B/C 走 THREE.Color 会被转进线性工作空间，那是程序化分支的约定。）
  const deck = cfg.cloudDeck;
  const ring = cfg.ring;
  const atmo = cfg.atmo;
  const srgb = (hex) => new THREE.Vector3(
    ((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime:      { value: 0 },
      uColorA:    { value: new THREE.Color(cfg.colorA) },
      uColorB:    { value: new THREE.Color(cfg.colorB ?? cfg.colorA) },
      uColorC:    { value: new THREE.Color(cfg.colorC ?? cfg.colorA) },
      uFreq:      { value: cfg.noiseFreq ?? 2.0 },
      uBandAmp:   { value: cfg.bandAmp ?? 0 },
      uEarth:     { value: cfg.earthLike ? 1 : 0 },
      // 位图渐进增强：未加载时采样 1×1 白图、uHasMap=0 走程序化底色
      uMap:       { value: WHITE_TEX },
      uHasMap:    { value: 0 },
      // 云层叠层（cfg.cloudDeck）：位图当底、半透明云层罩在上面
      uDeck:      { value: deck ? 1 : 0 },
      uDeckColor: { value: deck ? srgb(deck.color) : new THREE.Vector3(1, 1, 1) },
      uDeckOpacity: { value: deck ? deck.opacity : 0 },
      uDeckFreq:  { value: deck ? deck.freq : 1 },
      uDeckBand:  { value: deck ? deck.bandAmp : 0 },
      uDeckDrift: { value: deck ? deck.drift : 0 },
      // 扁球缩放补偿：mesh.scale.y=s 时预乘 (1,1/s²,1)，见顶点着色器注释
      uNScale:    { value: new THREE.Vector3(1, 1, 1) },
      // 环投在本体上的阴影带（只有带环天体启用；见 ringTransmittance）
      uHasRing:   { value: ring ? 1 : 0 },
      uRingTau:   { value: ring ? getRingTextures().tauTex : WHITE_TEX },
      uRingInner: { value: ring ? kmToUnit(ring.innerKm) : 0 },
      uRingOuter: { value: ring ? kmToUnit(ring.outerKm) : 1 },
      // 物体空间的太阳方向（未归一化，已含 scale.y 求逆），每帧由
      // ring-shading.js 的 updateRingShading 写入
      uSunDirObj: { value: new THREE.Vector3(0, 1, 0) },
      // 几何球半径（物体空间）：扁球体取赤道半径，与 space.js 建几何的口径一致
      uBodyR:     { value: cfg.shape ? kmToUnit(cfg.shape.equatorialKm) : cfg.radius },
      // 背光大气边缘散射（凌日 / 日食 / 高相位角）
      uAtmoCol:   { value: atmo ? srgb(atmo.color) : new THREE.Vector3(0, 0, 0) },
      uAtmoWarm:  { value: atmo && atmo.warmColor ? srgb(atmo.warmColor) : (atmo ? srgb(atmo.color) : new THREE.Vector3(0, 0, 0)) },
      uAtmoRim:   { value: atmo ? atmo.rim : 0 },
      uAtmoPower: { value: atmo ? atmo.power : 5.0 },
      ...makeEclipseUniforms(cfg, SUN_CFG.radius, EARTH_CFG, MOON_CFG),
    },
    vertexShader: /* glsl */ `
      uniform vec3 uNScale;
      varying vec2 vUv;
      varying vec3 vPos;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vViewPos;
      varying vec3 vPosWRel;
      ${LOGDEPTH_PARS_VERT}
      void main() {
        vUv = uv;
        vPos = position;
        // 扁球缩放 mesh.scale.y=s 时，世界法线 = R·S⁻¹·n。
        // mat3(modelMatrix)=R·S，给 n 预乘 (1,1/s²,1) 即 R·S·S⁻²·n = R·S⁻¹·n；
        // 直接 mat3(modelMatrix)*normal 会把缩放当旋转，扁行星的光照明暗界会错位
        vNormalW = normalize(mat3(modelMatrix) * (normal * uNScale));
        // 相对本天体中心的世界偏移：只乘 mat3(modelMatrix) 避开 1 AU 平移相消，保住厘米级阴影精度
        vPosWRel = mat3(modelMatrix) * position;
        // 世界坐标只用来求「指向太阳」的方向（normalize 一个大向量，无相消）
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        // 投影必须走 modelViewMatrix：three 在 CPU 用 double 算好 V·M，平移分量
        // 已是相机相对小量。在 shader 里连乘 viewMatrix*modelMatrix 会让两个
        // 10 量级的平移在 float32 下相减，贴近行星时（相机距离 ~1e-4）舍入误差
        // 被放大成整像素抖动。
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mv.xyz;
        gl_Position = projectionMatrix * mv;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      uniform float uFreq;
      uniform float uBandAmp;
      uniform float uEarth;
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform float uDeck;
      uniform vec3 uDeckColor;
      uniform float uDeckOpacity;
      uniform float uDeckFreq;
      uniform float uDeckBand;
      uniform float uDeckDrift;
      uniform float uHasRing;
      uniform sampler2D uRingTau;
      uniform float uRingInner;
      uniform float uRingOuter;
      uniform float uBodyR;
      uniform vec3 uSunDirObj;
      uniform vec3 uAtmoCol;
      uniform vec3 uAtmoWarm;
      uniform float uAtmoRim;
      uniform float uAtmoPower;

      varying vec2 vUv;
      varying vec3 vPos;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vViewPos;
      varying vec3 vPosWRel;

      ${LOGDEPTH_PARS_FRAG}
      ${NOISE_GLSL}
      ${ECLIPSE_GLSL}

      // 环投在本体上的阴影：表面点朝太阳方向与环面（物体空间 y=0）求交，
      // 交点落在环的内外缘之间时按 exp(−τ/μ0) 衰减直射光。
      // 物体空间的 x/z 未被 scale.y 压缩，所以 length(h.xz) 就是到自转轴的真实距离。
      // τ 纹理带完整 mip 链（ring-texture.js），掠射时自动降到粗层，不会混叠。
      // 表面点用 normalize(vPos)*uBodyR 还原到球面上：vPos 是按三角面线性插值的，
      // 落在弦上而不是球面上，贴近明暗界时阴影带边缘会跟着球面分段出现锯齿。
      float ringTransmittance(vec3 p) {
        if (uHasRing < 0.5) return 1.0;
        float dy = uSunDirObj.y;
        float t = -p.y / (abs(dy) < 1e-6 ? 1e-6 : dy);
        vec3 h = p + t * uSunDirObj;
        float r = length(h.xz);
        float tau = texture2D(uRingTau, vec2((r - uRingInner) / (uRingOuter - uRingInner), 0.5)).r;
        float mu0 = abs(dy) / length(uSunDirObj);
        // t<=0：太阳与该点同侧，射线不穿过环面
        return (t > 0.0 && r >= uRingInner && r <= uRingOuter)
          ? exp(-tau / max(mu0, 1e-3)) : 1.0;
      }

      void main() {
        vec3 p = normalize(vPos);

        vec3 col;
        float n = 0.0;
        if (uHasMap > 0.5) {
          // 真实位图覆盖程序化底色。自定义 shader 绕过 three 色彩管线：
          // 位图按 sRGB 存储、原样采样（NoColorSpace）输出即显示正确，见 textures.js
          col = texture2D(uMap, vUv).rgb;
        } else {
          // 基础噪声（无位图时才计算，省下每像素 fbm 开销）
          n = fbm3(p * uFreq + 13.0, 5);

          float bands = n;
          if (uBandAmp > 0.0) {
            float lat = p.y;
            float bandN = fbm3(vec3(p.x * uFreq * 0.7, lat * uFreq * 2.6, p.z * uFreq * 0.7) + 3.0, 5);
            float bandWave = sin(lat * 22.0 + bandN * 5.5) * 0.5 + 0.5;
            bands = mix(n, bandWave, uBandAmp * 0.75);
          }

          col = mix(uColorB, uColorA, smoothstep(0.32, 0.68, bands));
          col = mix(col, uColorC, smoothstep(0.70, 0.92, bands) * 0.65);
        }

        // 地球：有位图时只保留动态云层（Blue Marble 本身无云）；
        // 无位图时回退到噪声海陆 + 极冠
        if (uEarth > 0.5) {
          if (uHasMap < 0.5) {
            float land = smoothstep(0.52, 0.56, n);
            vec3 ocean = mix(vec3(0.06, 0.22, 0.42), vec3(0.12, 0.36, 0.60), smoothstep(0.3, 0.55, n));
            vec3 ground = mix(vec3(0.24, 0.42, 0.20), vec3(0.52, 0.46, 0.28), smoothstep(0.55, 0.75, n));
            col = mix(ocean, ground, land);

            // 极地冰盖
            float ice = smoothstep(0.80, 0.94, abs(p.y));
            col = mix(col, vec3(0.94, 0.97, 1.0), ice);
          }

          // 云层
          float cloud = fbm3(p * 5.2 + vec3(uTime * 0.02, 0.0, 0.0), 5);
          float cmask = smoothstep(0.56, 0.72, cloud) * 0.55;
          col = mix(col, vec3(1.0), cmask);
        }

        // 云层叠层：位图当底、半透明云层罩在上面。只在位图就绪时生效——
        // 未加载时程序化底色本身就是云层外观，再叠一层会重复。
        // uDeckColor 按显示空间传入，与原样采样的位图同空间混合。
        if (uDeck > 0.5 && uHasMap > 0.5) {
          // 云顶相对地表超自转：绕自转轴（物体 +Y）随时间漂移
          float da = uTime * uDeckDrift;
          vec3 q = vec3(p.x * cos(da) - p.z * sin(da), p.y, p.x * sin(da) + p.z * cos(da));

          float lat = q.y;
          float absLat = abs(lat);
          // 柔和赤道超自转剪切：低纬流略快，把云雾轻柔铺成微弱大尺度丝状结构
          float chev = -0.32 * absLat;
          float cq = cos(chev);
          float sq = sin(chev);
          vec3 qChev = vec3(q.x * cq - q.z * sq, lat, q.x * sq + q.z * cq);

          float cn = fbm3(vec3(qChev.x * uDeckFreq * 0.55, qChev.y * uDeckFreq * 1.4, qChev.z * uDeckFreq * 0.55) + 7.0, 5);
          float wisp = fbm3(vec3(qChev.x * uDeckFreq * 0.9, qChev.y * uDeckFreq * 2.2, qChev.z * uDeckFreq * 0.9) + vec3(cn * 1.4, 3.0, 5.0), 4);
          // 真实可见光云顶对比极微弱，仅在纬向长流上保留极轻柔的雾层深浅，避免做出气态巨行星硬条纹
          float bandWave = sin(lat * 5.2 + wisp * 3.2) * 0.5 + 0.5;
          float dens = mix(mix(cn, wisp, 0.45), bandWave, uDeckBand);

          // 极区云帽更平滑明亮，赤道至高纬渐变成珠光奶油雾球
          float polarHood = smoothstep(0.48, 0.92, absLat);
          float cover = mix(smoothstep(0.18, 0.84, dens), 0.78, polarHood * 0.65);
          float alpha = clamp(uDeckOpacity * (0.98 + 0.02 * cover), 0.0, 0.995);
          vec3 cloudTint = mix(
            uDeckColor * vec3(0.955, 0.942, 0.916),
            uDeckColor * vec3(1.018, 1.015, 1.008),
            cover
          ) + vec3(0.024) * polarHood;
          col = mix(col, cloudTint, alpha);
        }

        // 光照：点光源在原点
        vec3 L = normalize(-vWorldPos);
        float rawNdl = dot(normalize(vNormalW), L);
        float atmo = clamp(uAtmoRim, 0.0, 1.0);

        // 晨昏线柔和过渡：
        // - 无大气天体（水星/月球）保持约 3° 日面半影+月壤漫反射微过渡，消除生硬黑线；
        // - 有大气天体随大气厚度（uAtmoRim）向背光面延展瑞利暮光缠绕，斜率 C¹ 连续平滑入夜。
        // 环的阴影带只衰减直射光，不动环境项
        float wrap = mix(0.06, 0.22, atmo);
        float u = clamp((rawNdl + wrap) / (1.0 + wrap), 0.0, 1.0);
        float softStart = smoothstep(0.0, mix(0.24, 0.36, atmo), u);
        float diff = softStart * pow(u, mix(0.76, 0.64, atmo));
        // 背阳夜半球（diff == 0）无直射光也不受环影与日月食影影响，直接跳过求交计算（遮挡时背阳占 85%~100%）
        float ringShadow = diff > 0.0 ? ringTransmittance(normalize(vPos) * uBodyR) : 1.0;
        vec4 ecl = diff > 0.0 ? evalEclipse(vPosWRel) : vec4(1.0, 0.0, 0.0, 0.0);
        // 线性太阳遮挡面积经 sRGB 1/2.2 转换，确保外半影渐暗真实、本影边界陡峭；
        // 月食本影内以地球大气瑞利折射铜红光接管照明（血月）
        float eclSunDisp = pow(ecl.x, 0.4545);
        float lightAmt = diff * ringShadow * eclSunDisp;
        vec3 bloodLight = ecl.yzw * diff;

        // 晨昏带大气前向散射暖色调：只在大气天体的暮光过渡带柔和晕染日落橙/金调
        float twBand = smoothstep(-wrap, 0.02, rawNdl) * (1.0 - smoothstep(0.02, 0.26, rawNdl));
        vec3 twTint = mix(vec3(1.0), mix(vec3(1.0), uAtmoWarm, 0.48), twBand * atmo * (0.4 + 0.6 * ringShadow));

        // 位图已是 display-referred sRGB（采样值即最终显示值），源图本身含接近
        // 255 的亮区，盘心总增益须 ≈1.0 才能原样复现、避免亮区裁剪；故取
        // lightGain+ambientAmt=1.0。程序化底色经 THREE.Color 转入线性工作空间，
        // 需要更高增益补偿。按 uHasMap 分支取增益与环境光。
        float lightGain = uHasMap > 0.5 ? 0.92 : 1.75;
        float ambientAmt = uHasMap > 0.5 ? 0.08 : 0.30;

        // 日食全食环境光仅在日照/晨昏区内柔和偏冷天穹散射（保持等亮度，绝不压低于夜半球底噪，
        // 避免明暗交界线附近出现“先变黑再变亮”的反转暗带）；月球背阳面亦保持自然 1.0 环境光
        float eclLitWeight = smoothstep(0.0, 0.12, diff);
        float umbraDeep = (1.0 - eclSunDisp) * eclLitWeight;
        vec3 ambTint = (uEclEnabled > 0.5 && uEclRadii.w < 0.5)
          ? mix(vec3(1.0), vec3(0.88, 0.98, 1.16), umbraDeep)
          : vec3(1.0);
        vec3 ambient = col * ambTint * ambientAmt;

        // 边缘光（大气散射感）
        // 视线在视空间求：cameraPosition 与 vWorldPos 同为 10 量级，相减得到的
        // ~1e-4 相机距离会被 float32 舍入误差淹没，边缘光随之闪烁。
        // mat3(viewMatrix) 是纯旋转，把世界法线转过去不损失精度。
        vec3 Nv = normalize(mat3(viewMatrix) * vNormalW);
        vec3 V = normalize(-vViewPos);
        float fres = pow(1.0 - max(dot(Nv, V), 0.0), 3.0);
        // 仅含大气的天体叠加自身大气色散射边缘光，无大气天体（水星/月球）不再强加伪蓝边
        vec3 rim = uAtmoCol * (0.36 * atmo * fres * lightAmt);

        // 背光大气边缘散射（凌日 / 日食 / 大相位角新月）：阳光掠过行星大气发生前向散射
        vec3 backlitRim = vec3(0.0);
        if (uAtmoRim > 0.0) {
          vec3 Lv = normalize(mat3(viewMatrix) * L);
          float backAlign = smoothstep(0.15, 0.94, dot(V, -Lv));
          if (backAlign > 0.0) {
            float grazing = smoothstep(-0.26, 0.12, rawNdl) * (1.0 - smoothstep(0.18, 0.72, rawNdl));
            float atmoFres = pow(1.0 - max(dot(Nv, V), 0.0), uAtmoPower);
            vec3 atmoCol = mix(uAtmoWarm, uAtmoCol, smoothstep(-0.16, 0.10, rawNdl));
            backlitRim = atmoCol * (uAtmoRim * backAlign * grazing * atmoFres);
          }
        }

        vec3 finalCol = col * (twTint * lightAmt + bloodLight) * lightGain + ambient + rim + backlitRim;

        gl_FragColor = vec4(finalCol, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
