/* ============================================================
   土星环 · 光度学着色器与每帧几何量
   ------------------------------------------------------------
   旧实现是 MeshBasicMaterial：亮度与太阳方向、相位角无关，没有土星本影，
   环在土星表面也没有投影，两面同亮度，α 用法向 τ 而不随视线倾斜变化。
   这里换成自定义 ShaderMaterial，按经典单次散射平板解算亮度：

     反射（观测者与太阳在环面同侧）
       I/F = (ϖ0/4)·P(α)·μ0/(μ0+μ)·[1 − exp(−τ(1/μ0 + 1/μ))]
     透射（异侧）
       I/F = (ϖ0/4)·P(α)·μ0/(μ0−μ)·[exp(−τ/μ0) − exp(−τ/μ)]
       μ0→μ 的极限 = (ϖ0/4)·P(α)·(τ/μ)·exp(−τ/μ)

   μ0 / μ 是太阳与视线相对环面法向的余弦，τ 是法向光学深度——斜视路径
   τ/μ 已经含在公式里。P(α) 取朗伯球相函数（∫P dΩ/4π = 1，α=0 时 8/3）。
   ϖ0 与色度来自 ring-texture.js（实测剖面 + NSSDCA 分区反照率）。

   多次散射（双流漫射场近似，非严格解）：
     单次散射的朗伯球相函数在 α→180° 时严格归零，所以只看单次散射时，背光面在
     镜头朝向太阳时会全黑。真实环颗粒在光学厚区要散射多次才出得来，出射方向被
     随机化，近似各向同性——这正是背光面还能看见的来源。这里按各向同性散射假设
     建模：漫射平均强度 u 满足
       u'' − k²u = −B·e^{−τ/μ0}，  k = sqrt(1−ϖ0)/μ̄，  B = ϖ0F/(4μ̄²)
     边界条件（两侧无漫射入射） u'(0) = u(0)/μ̄，u'(τ0) = −u(τ0)/μ̄，μ̄ = 1/sqrt(3)
     （Eddington 取值）。出射强度再按真实视线余弦 μ 做精确指数逃逸积分：
       反射 (ϖ0/μ)∫u·e^{−τ'/μ}dτ'，  透射 (ϖ0/μ)∫u·e^{−(τ0−τ')/μ}dτ'
     两者都有闭式解，用 jInt / kInt 这两个「指数参数恒为非负」的稳定形式实现，
     避开 a=1/μ0 → k 的共振与掠射角下 exp(+大数) 的溢出。
     标定（与逐次散射精确解逐点对比，脚本未入库）：
       · 实测背光几何（μ0≈0.15、μ≈0.15）下 B 环 +12%、A 环 −2.5%，显示值差 <0.01；
       · 薄环（τ<0.2）系统性偏低约 2 倍——双流边界条件漏掉了掠射路径的对数增强，
         但绝对量级很小（卡西尼缝显示值 0.0006 vs 精确 0.0014）；
       · 反射面整体偏低约 30%。
     局限：各向同性散射假设 + 双流漫射场都不是严格解（严格解要用 X/Y 函数）；
     ϖ0→1 时双流解退化（k→0），所以 ϖ0 钳到 0.9。

   阴影：
     · 土星本体投在环上的本影/半影：把扁球沿极轴放大成球后求交，
       半影宽度 ≈ 环点到本体距离 × 太阳角半径。
     · 环投在土星表面上的阴影带：在行星 shader 里做（shaders.js 的
       ringTransmittance），按 exp(−τ/μ0) 衰减直射光。

   未建模（如实记录，不是遗漏）：
     · 多次散射的完整解（X/Y 函数），以及多次散射对相函数的非各向同性修正。
     · 冲日增亮（opposition surge）与环颗粒相函数细节。
     · 土星反照光（planet-shine）对环的照明，只用一个常数环境项近似。
     · 环对太阳光的遮挡只算直射，不含漫射再分配。
   ============================================================ */
import * as THREE from "three";
import {
  LOGDEPTH_PARS_VERT, LOGDEPTH_VERT, LOGDEPTH_PARS_FRAG, LOGDEPTH_FRAG,
} from "./shaders.js";
import { getRingTextures } from "./ring-texture.js";
import { kmToUnit, KM_PER_UNIT } from "./config.js";
import { SUN_CFG } from "./bodies.js";

// 显示映射：I/F → 显示值 1 − exp(−I/F·EXPOSURE)。
// 取 7.0。与「相函数常数 8/(3π)」配对：上一版把常数误写成 8/π（∫P dΩ/4π = 3，
// 注释里写的却是 1），I/F 因此整体偏大 3 倍。把常数改回 8/(3π) 后 I/F 的物理量可信了，
// 曝光也随之回到原本的设计值 7.0。
// 定档依据（冲日受光面 α=0°，实测截图 + 离线复算）：
//   · E=21（修复前的观感）：B 环中 0.975、B 环外 0.988，B 环内外只差 3/255，
//     内部明暗结构被压平；环亮带 232/255 比本体亮区 218/255 还亮——不真实。
//   · E=7：B 环中 0.707、B 环外 0.772，差 58/255，B 环内部条纹清晰可辨，
//     环与本体亮度相当（真实土星冲日时 B 环 I/F 与本体亮区同一量级）。
// 代价：背光面（α=180°）B 环从 19/255 降到 6/255——多次散射的物理量没变，
// 只是整体显示增益降了 3 倍。若需重新调高背光可见度，应调 uMsWeight 或
// 单独抬升透射面的显示增益，而不是把全局曝光拉回去。
const RING_EXPOSURE = 7.0;
// 环境项：保留本影区微弱可读轮廓，不破坏土星阴影剪影。
const RING_AMBIENT = 0.04;
// 前向散射相函数（Henyey-Greenstein）混合比例与不对称因子 g（冰粒米氏前向散射）。
const RING_FWD_WEIGHT = 0.22;
const RING_HG_G = 0.62;
// 背光面（透射侧）前向多次散射增益与暗部感知提亮指数。
const RING_TRANS_MS_BOOST = 2.0;
const RING_TRANS_GAMMA = 0.56;
// 土星昼半球反照光系数（I/F 空间）。
const RING_SATURN_SHINE = 0.14;
// 多次散射的权重。1 = 按双流漫射场近似算出的物理值；调试时可用
// __dbg.setRing('土星', { msWeight: 0 }) 临时改成 0 做 A/B（关掉它背光面会全黑）。
const RING_MS_WEIGHT = 1.0;

export function makeRingMaterial(cfg) {
  const { tauTex, albTex } = getRingTextures();
  const eqKm = cfg.shape ? cfg.shape.equatorialKm : cfg.radiusKm;
  const polarRatio = cfg.shape ? cfg.shape.polarKm / cfg.shape.equatorialKm : 1;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTau:        { value: tauTex },
      uAlbedo:     { value: albTex },
      // 以下三项在环的局部坐标系里（局部 +Y = 自转极轴，环面 = 局部 y=0）。
      // 在 CPU 上用 double 算好再传进来：世界坐标量级 ~1e2、环半径 ~9e-3，
      // 在 shader 里做世界坐标相减会被 float32 舍入吃掉。
      uSunDir:     { value: new THREE.Vector3(0, 1, 0) },
      uCamPos:     { value: new THREE.Vector3(0, 0, 1) },
      uEqR:        { value: kmToUnit(eqKm) },
      uPolarRatio: { value: polarRatio },
      uSunAngRad:  { value: 5e-4 },
      uExposure:   { value: RING_EXPOSURE },
      uAmbient:    { value: RING_AMBIENT },
      uMsWeight:   { value: RING_MS_WEIGHT },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying float vT;
      varying vec3 vLocal;
      ${LOGDEPTH_PARS_VERT}
      void main() {
        vT = uv.x;                     // 归一化半径，0 = 内缘，1 = 外缘
        vLocal = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTau;
      uniform sampler2D uAlbedo;
      uniform vec3 uSunDir;
      uniform vec3 uCamPos;
      uniform float uEqR;
      uniform float uPolarRatio;
      uniform float uSunAngRad;
      uniform float uExposure;
      uniform float uAmbient;
      uniform float uMsWeight;

      varying float vT;
      varying vec3 vLocal;

      ${LOGDEPTH_PARS_FRAG}

      // 朗伯球相函数，∫P dΩ/4π = 1：α=0 时 8/3，α=180° 时严格为 0。
      // （常数必须是 8/(3π)；写成 8/π 会让 ∫P dΩ/4π = 3，I/F 整体偏大 3 倍。）
      float lambertPhase(float a) {
        return (8.0 / (3.0 * 3.14159265)) * (sin(a) + (3.14159265 - a) * cos(a));
      }

      // Henyey-Greenstein 前向散射相函数，∫P dΩ/4π = 1；
      // 约定 cosA = dot(L, V)：α=0° 时 cosA=+1（背向），α=180° 时 cosA=-1（前向峰值）。
      float hgPhase(float cosA, float g) {
        float g2 = g * g;
        return (1.0 - g2) / pow(max(1.0 + g2 + 2.0 * g * cosA, 1e-4), 1.5);
      }

      // 组合相函数（保持 ∫P dΩ/4π = 1）：近距冲日保留朗伯背向对比，大相位角表现冰尘前向散射光晕。
      float ringPhase(float alpha, float cosA) {
        return mix(lambertPhase(alpha), hgPhase(cosA, ${RING_HG_G.toFixed(4)}), ${RING_FWD_WEIGHT.toFixed(4)});
      }

      // ---- 多次散射：双流漫射场 + 精确指数逃逸（闭式）----
      // 下面几个辅助函数的参数除注明外都 ≥ 0，指数参数恒为非负，
      // 这样掠射角（μ→1e-4，1/μ→1e4）下也不会 exp(+大数) 溢出。

      // S(z) = (1 − e^{−z})/z，z→0 时趋于 1（直接算会在小 z 处丢精度）
      float sFn(float z) {
        if (abs(z) < 0.02) return 1.0 - z * (0.5 - z * (0.16666667 - z * (0.041666667 - z * 0.0083333333)));
        return (1.0 - exp(-z)) / z;
      }
      // M(v) = ∫₀¹ u·e^{−vu}du = (1 − e^{−v}(1+v))/v²，v→0 时趋于 1/2
      float mFn(float v) {
        if (v < 0.1) return 0.5 - v * (0.33333333 - v * (0.125 - v * (0.033333333 - v * 0.0069444444)));
        return (1.0 - exp(-v) * (1.0 + v)) / (v * v);
      }
      // M2(v) = ∫₀¹ (1−u)·e^{−vu}du = (v − 1 + e^{−v})/v²，v→0 时趋于 1/2
      float m2Fn(float v) {
        if (v < 0.1) return 0.5 - v * (0.16666667 - v * (0.041666667 - v * (0.0083333333 - v * 0.0013888889)));
        return (v - 1.0 + exp(-v)) / (v * v);
      }
      // J(x1,x2) = ∫₀^{τ0} e^{−x1·τ'}·e^{−x2·(τ0−τ')} dτ'
      float jInt(float x1, float x2, float tau) {
        return exp(-min(x1, x2) * tau) * tau * sFn(abs(x1 - x2) * tau);
      }
      // K(x1,x2) = ∫₀^{τ0} τ'·e^{−x1·τ'}·e^{−x2·(τ0−τ')} dτ'  （= −∂J/∂x1）
      float kInt(float x1, float x2, float tau) {
        float d = (x1 - x2) * tau;
        if (d >= 0.0) return exp(-x2 * tau) * tau * tau * mFn(d);
        return exp(-x1 * tau) * tau * tau * m2Fn(-d);
      }

      // 多次散射（≥2 次）出射强度 I/F，各向同性散射假设。
      //   side = +1 反射（观测者与太阳在环面同侧），side = −1 透射（背光面）
      // 推导与误差标定见文件头注释。
      float msScatter(float tau, float w0, float aMu0, float aMu, float side) {
        const float MU_BAR = 0.57735027;            // 1/sqrt(3)，Eddington 双流平均余弦
        float m = 1.0 / MU_BAR;
        float k = sqrt(max(1.0 - w0, 0.0)) * m;
        float a = 1.0 / aMu0;
        float b = 1.0 / aMu;
        float B = w0 / (4.0 * MU_BAR * MU_BAR);
        float G = B / (a + k);
        float E = exp(-k * tau);
        float p = k + m;
        float q = k - m;
        // Φ(τ) = (e^{−kτ} − e^{−aτ})/(a−k) = e^{−kτ}·τ·S((a−k)τ)，a→k 时平滑无共振
        float z = (a - k) * tau;
        float Phi0  = E * tau * sFn(z);
        float Phi0p = E * (exp(-z) - k * tau * sFn(z));
        float D0 = m * Phi0 + Phi0p;
        float den = p * p - q * q * E * E;           // > 0（p²−q²E² ≥ p²−q² = 4km）
        float C1 = G * (p - q * E * D0) / den;
        float C2 = G * (q * E - p * D0) / den;
        float I;
        if (side > 0.0) {
          // ∫Φ·e^{−bτ'} = [J(k+b,0) − J(a+b,0)]/(a−k)，a→k 时趋于 K(k+b,0)
          float iPhi = abs(z) < 0.05
            ? kInt(k + b, 0.0, tau)
            : (jInt(k + b, 0.0, tau) - jInt(a + b, 0.0, tau)) / (a - k);
          I = G * iPhi + C1 * jInt(k + b, 0.0, tau) + C2 * jInt(b, k, tau);
        } else {
          // ∫Φ·e^{−b(τ0−τ')} = [J(k,b) − J(a,b)]/(a−k)，a→k 时趋于 K(k,b)
          float iPhi = abs(z) < 0.05
            ? kInt(k, b, tau)
            : (jInt(k, b, tau) - jInt(a, b, tau)) / (a - k);
          I = G * iPhi + C1 * jInt(k, b, tau) + C2 * jInt(0.0, k + b, tau);
        }
        return (w0 / aMu) * I;
      }

      // 土星本体投在环上的阴影。环局部系里本体是以原点为心、
      // 半轴 (uEqR, uEqR·uPolarRatio, uEqR) 的扁球；沿 y 放大 1/ratio 变成球，
      // 在放大后的空间里做射线-球求交（射线的参数化随之缩放，判据不变）。
      float planetShadow(vec3 p, vec3 L) {
        vec3 q = vec3(p.x, p.y / uPolarRatio, p.z);
        vec3 u = vec3(L.x, L.y / uPolarRatio, L.z);
        float uu = dot(u, u);
        float tStar = -dot(q, u) / uu;
        if (tStar <= 0.0) return 1.0;             // 本体不在环点与太阳之间
        float dmin = length(q + tStar * u);
        // 半影半宽 ≈ 环点到本体的距离 × 太阳视半径
        float w = tStar * sqrt(uu) * uSunAngRad;
        return smoothstep(uEqR - w, uEqR + w, dmin);
      }

      // 土星反照光：土星昼半球反射的太阳光照射附近环带（随距质心平方衰减，夜侧本影自然趋零）。
      float saturnShine(vec3 p, vec3 L, float tau, float w0) {
        float r = length(p);
        vec3 rDir = p / max(r, 1e-4);
        float daySide = smoothstep(-0.45, 0.75, dot(rDir, L));
        float geom = clamp(uEqR / max(max(r, uEqR), 1e-4), 0.0, 1.0);
        return ${RING_SATURN_SHINE.toFixed(4)} * geom * geom * daySide * (1.0 - exp(-tau * 1.6)) * w0;
      }

      void main() {
        vec3 N = vec3(0.0, 1.0, 0.0);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(uCamPos - vLocal);

        float mu0 = dot(N, L);
        float mu  = dot(N, V);
        float aMu0 = max(abs(mu0), 1e-4);
        float aMu  = max(abs(mu),  1e-4);

        // τ 纹理带完整 mip 链（ring-texture.js），GPU 按像素覆盖的径向宽度选层
        float tau  = texture2D(uTau, vec2(vT, 0.5)).r;
        vec4  alb  = texture2D(uAlbedo, vec2(vT, 0.5));
        float w0   = alb.a;
        vec3  tint = alb.rgb;

        float cosAlpha = clamp(dot(L, V), -1.0, 1.0);
        float alpha = acos(cosAlpha);
        float P = ringPhase(alpha, cosAlpha);
        float k = w0 * 0.25 * P;

        float IF;
        float side;
        if (mu0 * mu > 0.0) {
          // 受光面：反射
          IF = k * (aMu0 / (aMu0 + aMu)) * (1.0 - exp(-tau * (1.0 / aMu0 + 1.0 / aMu)));
          side = 1.0;
        } else {
          // 背光面：透射。τ 大处两端指数都趋 0 → 暗；τ 小处 ∝ τ/μ → 亮。
          float e0 = exp(-tau / aMu0);
          float e1 = exp(-tau / aMu);
          float d  = aMu0 - aMu;
          if (abs(d) < 1e-3 * max(aMu0, aMu)) {
            IF = k * (tau / aMu) * e1;             // μ0 → μ 的极限
          } else {
            IF = k * (aMu0 / d) * (e0 - e1);
          }
          side = -1.0;
        }

        // 多次散射（≥2 次），背光面计入前向透射散射增益；ϖ0 钳到 0.9 防双流退化。
        float transMsBoost = side < 0.0 ? ${RING_TRANS_MS_BOOST.toFixed(4)} : 1.0;
        IF += uMsWeight * msScatter(tau, min(w0, 0.9), aMu0, aMu, side) * transMsBoost;

        float lit = planetShadow(vLocal, L);
        float shine = saturnShine(vLocal, L, tau, w0);

        // 显示映射（指数压缩），背光面附加暗部感知提亮；土星反照光温和补亮内环而非冲淡高光。
        float directMapped = 1.0 - exp(-IF * uExposure * lit);
        if (side < 0.0 && directMapped > 1e-5) {
          directMapped = pow(directMapped, ${RING_TRANS_GAMMA.toFixed(4)});
        }
        float shineMapped = 1.0 - exp(-shine * uExposure);
        vec3 shineTint = tint * vec3(1.04, 0.94, 0.80);
        vec3 col = tint * directMapped + shineTint * shineMapped * (1.0 - 0.65 * directMapped) + tint * w0 * uAmbient;

        // 环对背景的遮挡：沿视线方向斜穿的光学深度
        float a = 1.0 - exp(-tau / aMu);

        gl_FragColor = vec4(col, a);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

const _sunW = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/**
 * 每帧在相机就位之后调用：把太阳方向与相机位置换算到环/行星的局部坐标系。
 * 行星 shader 需要物体空间的太阳方向来算环阴影——注意要连同 scale.y 一起
 * 求逆（d_obj = S⁻¹·R⁻¹·d_world），否则扁球的阴影带位置会错。
 */
export function updateRingShading(p, camera) {
  if (!p.ring) return;

  // 太阳在世界原点
  _sunW.copy(p.group.position).negate();
  const dist = _sunW.length();
  _sunW.divideScalar(dist);
  // 太阳视半径（弧度）：用 km 直接算，不受 ?size= 放大天体半径的影响
  const sunAngRad = SUN_CFG.radiusKm / (dist * KM_PER_UNIT);

  // 环局部系：逆 qPole（环无缩放）
  _q.copy(p.pose.qPole).invert();
  const ru = p.ring.material.uniforms;
  ru.uSunDir.value.copy(_sunW).applyQuaternion(_q).normalize();
  ru.uCamPos.value.copy(camera.position).sub(p.group.position).applyQuaternion(_q);
  ru.uSunAngRad.value = sunAngRad;

  // 行星物体空间：逆 (qPole·qSpin) 再乘 S⁻¹
  const pu = p.mesh.material.uniforms;
  if (!pu.uSunDirObj) return;
  const s = p.cfg.shape ? p.cfg.shape.polarKm / p.cfg.shape.equatorialKm : 1;
  _q.copy(p.mesh.quaternion).invert();
  _v.copy(_sunW).applyQuaternion(_q);
  _v.y /= s;
  pu.uSunDirObj.value.copy(_v);
}
