/* ============================================================
   土星环 · 径向反照率/色度剖面与共享纹理
   ------------------------------------------------------------
   环的「可见结构」由两样东西决定：
     1) 光学深度 τ(r)  —— 实测（Voyager 1 RSS，ring-profile.js）
     2) 颗粒反照率与色度 —— 本文件
   旧实现用任意正弦条带当反照率变化，与观测无关；这里改成有出处的径向剖面。

   反照率出处：NSSDCA Saturnian Rings Fact Sheet（NASA GSFC，2022-04-19 更新）
     C 环      74,658–91,975 km    τ 0.05–0.35    反照率 0.12–0.30
     B 环      91,975–117,507 km   τ 0.4–2.5      反照率 0.4–0.6
     卡西尼缝                     τ 0–0.1        反照率 0.2–0.4
     A 环      122,340–136,780 km  τ 0.4–1.0      反照率 0.4–0.6
   事实表按环区给区间，不给逐点剖面；这里在每个环区的两端各取区间上下限，
   区间内线性过渡，环区边界处阶跃（B/C 边界、Cassini 缝两侧本来就是陡变的）。
   卡西尼缝取区间中值 0.3。

   色度出处：Estrada & Cuzzi 1996（Icarus 122, 221）「Voyager Observations of
   the Color of Saturn's Rings」——
     · 「The overall color of the rings is an extremely pale tan」
     · 「the C ring and Cassini division are, in fact, less red or more
       neutral in color than the A and B rings」，且明确指出增强色图里
       C 环「发蓝」是假象（represent them falsely as bluish）。
   故：A/B 环用极淡棕褐，C 环与卡西尼缝过渡到中性灰，**不做偏蓝处理**。

   已知局限：这是分区标定，不是实测径向色度剖面。Estrada & Cuzzi 1996 的
   I/F 径向剖面是逐点数据，若要逐点还原需另取数据源。
   ============================================================ */
import * as THREE from "three";
import { RING_PROFILE } from "./ring-profile.js";
import { SATURN_CFG } from "./bodies.js";

const RING = SATURN_CFG.ring;

// 反照率控制点（半径 km → 反照率 / 「偏红程度」0..1）。
// 同一半径出现两次表示阶跃：环区边界。采样时取「最后一个 km ≤ r 的节点」。
const ALBEDO_NODES = [
  { km: RING.innerKm,        albedo: 0.12, redness: 0 },   // C 环内缘
  { km: RING.cOuterKm,       albedo: 0.30, redness: 0 },   // C 环外缘
  { km: RING.cOuterKm,       albedo: 0.40, redness: 1 },   // B 环内缘
  { km: RING.cassiniInnerKm, albedo: 0.60, redness: 1 },   // B 环外缘
  { km: RING.cassiniInnerKm, albedo: 0.30, redness: 0 },   // 卡西尼缝
  { km: RING.cassiniOuterKm, albedo: 0.30, redness: 0 },
  { km: RING.cassiniOuterKm, albedo: 0.40, redness: 1 },   // A 环内缘
  { km: RING.outerKm,        albedo: 0.60, redness: 1 },   // A 环外缘
];

// 显示空间（sRGB 0..1）色度。A/B 环的「极淡棕褐」与 C 环/卡西尼缝的中性灰。
export const RING_TINT_RED     = [1.00, 0.94, 0.82];
export const RING_TINT_NEUTRAL = [1.00, 1.00, 1.00];

/** 半径 km 处的反照率与偏红程度（供测试与纹理烘制共用）。 */
export function ringAlbedoAtKm(km) {
  let i = 0;
  for (let k = 0; k < ALBEDO_NODES.length; k++) {
    if (ALBEDO_NODES[k].km <= km) i = k;
  }
  if (i >= ALBEDO_NODES.length - 1) {
    const n = ALBEDO_NODES[ALBEDO_NODES.length - 1];
    return { albedo: n.albedo, redness: n.redness };
  }
  const a = ALBEDO_NODES[i];
  const b = ALBEDO_NODES[i + 1];
  if (b.km <= a.km) return { albedo: b.albedo, redness: b.redness };
  const f = Math.min(1, Math.max(0, (km - a.km) / (b.km - a.km)));
  return {
    albedo: a.albedo + (b.albedo - a.albedo) * f,
    redness: a.redness + (b.redness - a.redness) * f,
  };
}

/** 半径 km 处的显示空间色度（未归一化亮度，亮度由反照率单独驱动）。 */
export function ringTintAtKm(km) {
  const { redness } = ringAlbedoAtKm(km);
  return RING_TINT_NEUTRAL.map((n, i) => n + (RING_TINT_RED[i] - n) * redness);
}

let _tex = null;

/**
 * 环的两张一维纹理（惰性构建，全场景共用一份）：
 *   tauTex    R16F   —— 法向光学深度 τ(r)，半浮点保证 τ≈0.01 的缝隙也精确；
 *                        手工给出完整 mip 链（2048→1），让 GPU 按像素覆盖的
 *                        径向宽度自动选层——τ 剖面里全是真实的窄缝（C 环尤其
 *                        密），环被缩到几像素宽时不滤波会混叠成「砂纸」噪声。
 *                        不用 generateMipmaps：R16F 的 generateMipmap 需要
 *                        可渲染的内部格式，兼容性差；手工 mip 不依赖它。
 *   albedoTex RGBA8  —— rgb = 色度，a = 反照率（0..1 映射到 0..255）
 * 两者都按 RING_PROFILE 的径向网格烘制，与 τ 剖面逐 texel 对齐。
 */
export function getRingTextures() {
  if (_tex) return _tex;

  const n = RING_PROFILE.samples;
  const span = RING_PROFILE.outerKm - RING_PROFILE.innerKm;

  const albData = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const km = RING_PROFILE.innerKm + (i / (n - 1)) * span;
    const { albedo } = ringAlbedoAtKm(km);
    const tint = ringTintAtKm(km);
    albData[i * 4 + 0] = Math.round(tint[0] * 255);
    albData[i * 4 + 1] = Math.round(tint[1] * 255);
    albData[i * 4 + 2] = Math.round(tint[2] * 255);
    albData[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, albedo)) * 255);
  }

  // τ 的完整 mip 链：每层宽度减半，逐对取平均
  const mipmaps = [];
  let level = RING_PROFILE.tau.slice();
  while (true) {
    const w = level.length;
    mipmaps.push({
      data: Uint16Array.from(level, v => THREE.DataUtils.toHalfFloat(v)),
      width: w,
      height: 1,
    });
    if (w === 1) break;
    const next = new Array(w >> 1);
    for (let i = 0; i < next.length; i++) next[i] = 0.5 * (level[2 * i] + level[2 * i + 1]);
    level = next;
  }

  const tauTex = new THREE.DataTexture(
    mipmaps[0].data, n, 1, THREE.RedFormat, THREE.HalfFloatType,
  );
  tauTex.mipmaps = mipmaps;
  tauTex.generateMipmaps = false;
  tauTex.magFilter = THREE.LinearFilter;
  tauTex.minFilter = THREE.LinearMipmapLinearFilter;

  const albTex = new THREE.DataTexture(albData, n, 1, THREE.RGBAFormat);
  albTex.magFilter = THREE.LinearFilter;
  albTex.minFilter = THREE.LinearFilter;

  for (const t of [tauTex, albTex]) {
    t.needsUpdate = true;
    // 自定义 shader 绕过 three 色彩管线：色度按显示空间直存直取
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
  }

  _tex = { tauTex, albTex };
  return _tex;
}
