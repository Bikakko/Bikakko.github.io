/* ============================================================
   太阳表面物理：临边昏暗 / 米粒组织尺度 / 较差自转
   全部取自权威文献，作为 shader 与测试的单一数据源。
   ============================================================ */

// 太阳半径（km），与 bodies.js SUN_CFG.radiusKm 一致；用于把噪声频率
// 标定到真实 km 尺度（角尺度 = 物理尺度 / 半径）。
export const SOLAR_RADIUS_KM = 695700;

// 临边昏暗：Cox (2000) Allen's Astrophysical Quantities 第 4 版表 14.7，
// 可见光 550 nm 的二阶多项式 I(μ)/I(1) = a0 + a1·μ + a2·μ²，Σa = 1。
// （不是 Neckel & Labs 1994——那一组是 541.76 nm 的五阶多项式，系数完全不同。）
// μ = cos(视线与表面法线夹角)：日面中心 μ=1，边缘 μ=0。
// 边缘强度比 I(0)/I(1) = a0 = 0.30（边缘约为中心亮度的 30%）。
export const LIMB_DARKENING = { a0: 0.30, a1: 0.93, a2: -0.23 };

// 分波段临边昏暗（Cox 2000 表 14.7 趋势：蓝光在边缘衰减更陡、红光更缓），
// 绿波段严格保持与 LIMB_DARKENING（550 nm）完全一致，三通道和均为 1。
export const LIMB_DARKENING_RGB = {
  r: { a0: 0.41, a1: 0.80, a2: -0.21 },
  g: LIMB_DARKENING,
  b: { a0: 0.18, a1: 1.07, a2: -0.25 },
};

function evalLimb(coef, mu) {
  const m = Math.max(0, Math.min(1, mu));
  return coef.a0 + coef.a1 * m + coef.a2 * m * m;
}

export function limbDarkening(mu) {
  return evalLimb(LIMB_DARKENING, mu);
}

export function limbColor(mu) {
  return {
    r: evalLimb(LIMB_DARKENING_RGB.r, mu),
    g: evalLimb(LIMB_DARKENING_RGB.g, mu),
    b: evalLimb(LIMB_DARKENING_RGB.b, mu),
  };
}

// 米粒组织尺度（km）：米粒 ~1000 km（寿命 8–20 min），
// 超米粒 ~30000 km（寿命 ~24 h）。来源：OpenStax Astronomy 15.1 /
// Las Cumbres Observatory / 维基「米粒组织」。
export const GRANULE_KM = 1000;
export const SUPERGRANULE_KM = 30000;

// 把物理尺度换算成单位球面上的噪声频率（每弧度的特征数 ≈ 半径/尺度）。
// shader 对 normalize(vPos) 采样，频率 = SOLAR_RADIUS_KM / 尺度km。
export function granuleFreq() { return SOLAR_RADIUS_KM / GRANULE_KM; }
export function supergranuleFreq() { return SOLAR_RADIUS_KM / SUPERGRANULE_KM; }

// 较差自转：Snodgrass & Ulrich (1990, ApJ 351, 309) 光球恒星自转
// ω(φ) = A + B·sin²φ + C·sin⁴φ（度/天，φ 为日面纬度）。
// 赤道 φ=0：14.713°/天 → 24.47 天；极区 φ=90°：10.530°/天 → 34.2 天。
export const DIFF_ROTATION = { A: 14.713, B: -2.396, C: -1.787 };

// 刚体平均自转（Carrington 恒星平均，与 bodies.js SUN_CFG.spin 一致）。
// shader 在此刚体 frame 上叠加 (ω_mean − ω(φ))·t 的差速漂移，使表面
// 特征合成出真实的纬度依赖自转：赤道 14.713、极区 10.530°/天。
export const CARRINGTON_DEG_PER_DAY = 14.18440;

export function diffRotationDegPerDay(latDeg) {
  const s = Math.sin(latDeg * Math.PI / 180);
  const s2 = s * s;
  const { A, B, C } = DIFF_ROTATION;
  return A + B * s2 + C * s2 * s2;
}

// 相对刚体 frame 的差速漂移角速度（度/天）：正值表示该纬度比平均转得慢。
export function diffDriftDegPerDay(latDeg) {
  return CARRINGTON_DEG_PER_DAY - diffRotationDegPerDay(latDeg);
}

/* ------------------------------------------------------------
   差速漂移的图案寿命
   ------------------------------------------------------------
   漂移角 drift(φ,t) = (ω_mean − ω(φ))·t 随时间线性增长，而它对纬度的导数
   就是剪切：d(drift)/dφ = −ω'(φ)·t。t 一直累积下去，米粒（设计 1000 km）
   会被剪成亚像素的条纹——2026 年（t≈9840 天）剪切已放大 4 万倍。

   真实光球不是这样：表面图案不断新生与消亡（超米粒寿命 ~24 h，米粒 8–20 min），
   图案一旦翻新一轮，上一轮累积的剪切就随之消失。所以着色器不接收「绝对模拟时间」，
   而接收两路被限制在 ±T/2 内的漂移时间，相位错开半个周期、三角权重交叉淡化：

     p = frac(t / T)          t0 = (p − 0.5)·T      w0 = 1 − |2p − 1|
     q = frac(p + 0.5)        t1 = (q − 0.5)·T      w1 = 1 − |2q − 1|   （w0 + w1 ≡ 1）

   · 剪切上界 = |ω'(φ)|·T/2，与模拟时间无关。ω' 最大约 4.5°/天/弧度（纬度 ~56°），
     T=1 天时加权后的可见剪切 < 1%。
   · 权重在 t=±T/2 处归零，重置发生在零权重上，不会出现图案跳变。
   · 传入 shader 的量级始终很小（|drift| ≤ 3.65°/天 × T/2），GPU float32
     的量化台阶比原来小 3 个数量级以上。
   ------------------------------------------------------------ */

// 图案寿命（天）：取超米粒组织寿命 ~24 h。
export const DRIFT_CYCLE_DAYS = 1;

// 每秒最多翻新几次。倍速播放时模拟时间跑得比这快得多，若仍按 1 天寿命翻新，
// 整幅图案会每帧跳变（闪烁）。所以寿命随倍速放大，让翻新速率封顶在 2 次/秒；
// 代价是剪切随 T 线性变大（30 天/秒时约 15%），但那时日面已转成模糊条纹，看不出来。
export const DRIFT_CHURN_MAX_PER_SEC = 2;

// 由播放速率（模拟秒/秒）定出本次的图案寿命（天）。
export function driftCycleDays(rateSecPerSec) {
  const daysPerSec = Math.abs(rateSecPerSec) / 86400;
  return Math.max(DRIFT_CYCLE_DAYS, daysPerSec / DRIFT_CHURN_MAX_PER_SEC);
}

// 由模拟时间（天）与寿命算出两路漂移时间与权重。纯函数：同一 ?t= 与倍速下
// 结果恒定，静态截图可复现。
export function driftPhases(simDays, cycleDays) {
  const T = cycleDays;
  const p = (((simDays / T) % 1) + 1) % 1;
  const q = (p + 0.5) % 1;
  return {
    t0: (p - 0.5) * T,
    t1: (q - 0.5) * T,
    w0: 1 - Math.abs(2 * p - 1),
    w1: 1 - Math.abs(2 * q - 1),
  };
}
