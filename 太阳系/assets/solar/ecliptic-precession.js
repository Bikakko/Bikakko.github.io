/* ============================================================
   黄道岁差（无 three 依赖，可在 Node 直接测试）

   用途：把「平黄道 + 平分点 of date」的坐标换到 J2000 黄道。
   本项目所有行星轨道都走 JPL SSD Table 1 的 J2000 口径，而月球
   位置（截断 ELP，见 moon-ephemeris.js）与 IAU 的平黄经 L' 都是
   「分点 of date」口径 —— 两者混用会让月球位置差出整个岁差量
   （1800–2050 区间可达 2.8° ≈ 19,000 km）。

   模型：IAU 1976 岁差（Lieske 1979，Meeus《Astronomical Algorithms》
   21 章）。用 ζ / z / θ 三个角把平赤道 of-date 转回赤道 J2000，
   再用各自历元的平黄赤交角做黄赤互换。严格保留黄极本身的漂移，
   比「λ 减去通用岁差 p·T」的简化做法准一个量级
   （1800–2050 实测：简化 94″ / 严格 13″）。

   向量一律是黄道坐标 (x, y, z)，单位无关。
   ============================================================ */
import { DEG } from "./config.js";

const ARCSEC = DEG / 3600;

// IAU 1976 平黄赤交角：J2000 = 84381.448″，每世纪 46.8150″（Meeus 22.3）
const EPS_J2000 = 84381.448 * ARCSEC;

export function meanObliquityRad(T) {
  return (84381.448 - 46.8150 * T - 0.00059 * T * T + 0.001813 * T * T * T) * ARCSEC;
}

/* 平黄道 of-date → J2000 黄道。T 为距 J2000 的儒略世纪数。
   v 不被修改，返回新对象（调用方多为临时向量，避免共享可变状态）。 */
export function eclipticOfDateToJ2000(v, T) {
  // 1. 平黄道 of-date → 平赤道 of-date：绕 x 轴转 +ε(T)
  const eps = meanObliquityRad(T);
  const ce = Math.cos(eps), se = Math.sin(eps);
  const x1 = v.x;
  const y1 = v.y * ce - v.z * se;
  const z1 = v.y * se + v.z * ce;

  // 2. 平赤道 of-date → 赤道 J2000。
  //    P = Rz(-z)·Ry(θ)·Rz(-ζ) 把 J2000 转到 of-date，这里取它的逆：
  //    P⁻¹ = Rz(-ζ)·Ry(θ)·Rz(-z)（被动约定矩阵下 Ry 自逆、Rz 取负）。
  //    下面按主动旋转矩阵（右手，绕轴逆时针）逐个作用。
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) * ARCSEC;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) * ARCSEC;
  const theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) * ARCSEC;
  const cz = Math.cos(z), sz = Math.sin(z);
  const ct = Math.cos(theta), st = Math.sin(theta);
  const cZ = Math.cos(zeta), sZ = Math.sin(zeta);

  const u1 = cz * x1 + sz * y1;          // Rz(-z)
  const u2 = -sz * x1 + cz * y1;
  const u3 = z1;
  const w1 = ct * u1 + st * u3;          // Ry(θ)
  const w2 = u2;
  const w3 = -st * u1 + ct * u3;
  const q1 = cZ * w1 + sZ * w2;          // Rz(-ζ)
  const q2 = -sZ * w1 + cZ * w2;
  const q3 = w3;

  // 3. 赤道 J2000 → 黄道 J2000：绕 x 轴转 -ε(J2000)
  const c0 = Math.cos(EPS_J2000), s0 = Math.sin(EPS_J2000);
  return {
    x: q1,
    y: q2 * c0 + q3 * s0,
    z: -q2 * s0 + q3 * c0,
  };
}
