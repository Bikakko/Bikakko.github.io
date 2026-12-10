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

   阴影：
     · 土星本体投在环上的本影/半影：把扁球沿极轴放大成球后求交，
       半影宽度 ≈ 环点到本体距离 × 太阳角半径。
     · 环投在土星表面上的阴影带：在行星 shader 里做（shaders.js 的
       ringTransmittance），按 exp(−τ/μ0) 衰减直射光。

   未建模（如实记录，不是遗漏）：
     · 多次散射。τ>1 的 B 环在单次散射下已饱和，与 A 环的亮度比会小于真实；
       真实 B/A 亮度差主要来自多次散射。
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
// B 环在典型几何下 I/F ≈ 0.13–0.17，取 7.0 使其落在 ~0.6–0.7，
// 同时大张角（I/F≈0.3）时也只到 ~0.88，不会裁剪成纯白。
const RING_EXPOSURE = 7.0;
// 环境项：近似土星反照光，量级远小于直射，只为让本影里的环不至于死黑。
const RING_AMBIENT = 0.02;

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

      varying float vT;
      varying vec3 vLocal;

      ${LOGDEPTH_PARS_FRAG}

      // 朗伯球相函数，∫P dΩ/4π = 1
      float lambertPhase(float a) {
        return (8.0 / 3.14159265) * (sin(a) + (3.14159265 - a) * cos(a));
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

        float alpha = acos(clamp(dot(L, V), -1.0, 1.0));
        float k = w0 * 0.25 * lambertPhase(alpha);

        float IF;
        if (mu0 * mu > 0.0) {
          // 受光面：反射
          IF = k * (aMu0 / (aMu0 + aMu)) * (1.0 - exp(-tau * (1.0 / aMu0 + 1.0 / aMu)));
        } else {
          // 背光面：透射。τ 大处两端指数都趋 0 → 暗（真实 B 环背光面确实暗）；
          // τ 小处 ∝ τ/μ → 亮（C 环与卡西尼缝在背光面反而显眼）。
          float e0 = exp(-tau / aMu0);
          float e1 = exp(-tau / aMu);
          float d  = aMu0 - aMu;
          if (abs(d) < 1e-3 * max(aMu0, aMu)) {
            IF = k * (tau / aMu) * e1;             // μ0 → μ 的极限
          } else {
            IF = k * (aMu0 / d) * (e0 - e1);
          }
        }

        float lit = planetShadow(vLocal, L);

        // 显示映射（指数压缩），本影内只剩环境项
        vec3 col = tint * (1.0 - exp(-IF * uExposure * lit)) + tint * w0 * uAmbient;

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
