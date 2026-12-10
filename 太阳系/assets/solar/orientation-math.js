/* ============================================================
   自转/极轴数学（无 three 依赖，可在 Node 直接测试）
   - IAU 极轴：赤道 J2000 的 RA/Dec（含每世纪线性项 + 可选周期项）
   - 自转角 W：W0 + Ẇ·d + Ẅ·d² + Σ Aᵢ·sin(Mᵢ0 + Ṁᵢ·d)
   - 世界坐标约定：黄道 (x, y, z) → (x, z, -y)

   周期项（pck00011 的 NUT_PREC_RA/DEC/PM）目前只有水星、月球、火星与海王星有：
   水星是 3:2 共振的物理天平动，月球是光学天平动（幅度达 3.9°），
   火星的 RA/DEC/PM 三组全非零 —— 其中幅度最大的三项（0.42°/1.59°/0.58°）
   角度速率只有 0.5°/世纪，在 1800–2050 内几乎是常数偏置而不是摆动。
   海王星更极端：线性速率为 0，RA/DEC/PM 各 1 项且共用同一个角度
   （N = 357.85 + 52.316·T），漏掉就是 0.51° 的恒定极轴偏置。
   pck 原文规定 RA 与 W 用 sin、DEC 用 cos。

   pck 的三组系数各自按下标配 BODY*_NUT_PREC_ANGLES[i]，长度可以不同
   （火星 RA 15 项 / DEC 20 项 / PM 26 项），所以这里提供两条通道：
     pole.periodicDeg   —— RA/DEC 共用同一个角度（两组等长时用，月球）
     pole.periodicRaDeg / pole.periodicDecDeg —— 各自配角度（不等长时用，火星）
   ============================================================ */
import { DEG } from "./config.js";
import { eclipticOfDateToJ2000 } from "./ecliptic-precession.js";

// J2000 黄赤交角（IAU 2006/1980 常用值）
const ECLIPTIC_OBLIQUITY_DEG = 23.4392911;

export function equatorialToEcliptic(raDeg, decDeg) {
  const ra = raDeg * DEG, dec = decDeg * DEG;
  const x = Math.cos(dec) * Math.cos(ra);
  const y = Math.cos(dec) * Math.sin(ra);
  const z = Math.sin(dec);
  const ce = Math.cos(ECLIPTIC_OBLIQUITY_DEG * DEG);
  const se = Math.sin(ECLIPTIC_OBLIQUITY_DEG * DEG);
  return {
    x,
    y: y * ce + z * se,
    z: -y * se + z * ce,
  };
}

export function eclipticToWorld(v) {
  return { x: v.x, y: v.z, z: -v.y };
}

// 轨道面法线（黄道坐标）：M = Rz(Ω)·Rx(i)，法线 = M·(0,0,1)
export function orbitNormalEcliptic(incDeg, nodeDeg) {
  const i = incDeg * DEG, O = nodeDeg * DEG;
  return {
    x: Math.sin(i) * Math.sin(O),
    y: -Math.sin(i) * Math.cos(O),
    z: Math.cos(i),
  };
}

export function angularSeparationDeg(a, b) {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z;
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  const c = Math.max(-1, Math.min(1, dot / (la * lb)));
  return Math.acos(c) / DEG;
}

/* 周期项角度（弧度）。pck 的 ANGLES 是 (度, 度/世纪, 度/世纪²) 三元组，
   这里统一换算成 phaseDeg / rateDegPerDay / rate2DegPerDay2。
   没有二次项时按角度周期对 days 取模 —— sin/cos 以 360° 为周期，取模在数学上
   与用完整 days 精确等价，同时避免极大 simTime 乘速率后丢精度；
   有二次项时取模会破坏相位连续性，必须用完整 days。 */
function periodicAngleRad(t, days) {
  const rate2 = t.rate2DegPerDay2 || 0;
  if (rate2) return (t.phaseDeg + t.rateDegPerDay * days + rate2 * days * days) * DEG;
  const rate = t.rateDegPerDay;
  if (!Number.isFinite(rate) || rate === 0) return t.phaseDeg * DEG;
  const p = 360 / Math.abs(rate);
  let td = days % p;
  if (td < 0) td += p;
  return (t.phaseDeg + rate * td) * DEG;
}

/* 极轴在给定时刻的赤经/赤纬（度）：线性岁差项 + IAU 周期项。 */
function poleAnglesAt(cfg, days) {
  const T = days / 36525;
  let ra = cfg.pole.raDeg + (cfg.pole.raRatePerCentury || 0) * T;
  let dec = cfg.pole.decDeg + (cfg.pole.decRatePerCentury || 0) * T;
  // RA/DEC 共用同一个角度（pck 中两组系数等长且同索引时）
  for (const t of cfg.pole.periodicDeg || []) {
    const th = periodicAngleRad(t, days);
    ra += t.raAmpDeg * Math.sin(th);    // pck：RA 用 sin
    dec += t.decAmpDeg * Math.cos(th);  // pck：DEC 用 cos
  }
  // RA/DEC 各自配角度（pck 中两组长度不同，各自对应 ANGLES[i]）
  for (const t of cfg.pole.periodicRaDeg || []) {
    ra += t.ampDeg * Math.sin(periodicAngleRad(t, days));
  }
  for (const t of cfg.pole.periodicDecDeg || []) {
    dec += t.ampDeg * Math.cos(periodicAngleRad(t, days));
  }
  return { ra, dec };
}

// 极轴在给定时刻的黄道坐标（含 IAU 周期项；太阳/行星在 pck 中周期项全为 0）
export function poleAt(cfg, days) {
  const { ra, dec } = poleAnglesAt(cfg, days);
  return equatorialToEcliptic(ra, dec);
}

/* IAU 交点向量：本体赤道在 ICRF 赤道上的升交点，RA = α₀ + 90°、Dec = 0。
   W 角就是从这个向量沿本体赤道向东量到本初子午线的。地球的 δ₀ ≈ 90°，
   k × p 退化成一个数值噪声方向，必须由 α₀ 直接构造而不能取叉积。 */
export function nodeAt(cfg, days) {
  const { ra } = poleAnglesAt(cfg, days);
  return equatorialToEcliptic(ra + 90, 0);
}

// 自转角 W = W0 + Ẇ·d + Ẅ·d² + Σ Aᵢ·sin(Mᵢ0 + Ṁᵢ·d)
// 线性项先按周期取模，避免极大 simTime 乘速率后溢出；二次项必须用完整 days——
// 若也取模，Ẅ·d² 每圈被重置，长历元下自转相位会持续漂移。
// 周期项（IAU NUT_PREC_PM，如水星物理天平动）按各自周期取模：sin 以 360° 为周期，
// 所以「days 按 Ṁᵢ 的周期取模」在数学上精确等价于用完整 days，既保留跨圈相位
// 连续性（5 个周期与自转周期不通约，绝不能套用线性项那个取模值），又不丢精度。
export function spinAngleRad(spin, days) {
  const rate = spin.wRateDegPerDay;
  const w0 = spin.w0Deg || 0;
  if (!Number.isFinite(rate) || rate === 0) return w0 * DEG;
  if (!Number.isFinite(days)) return w0 * DEG;
  const period = 360 / Math.abs(rate);
  let d = days % period;
  if (d < 0) d += period;
  let deg = w0 + rate * d + (spin.wRate2DegPerDay2 || 0) * days * days;
  if (spin.periodicDeg) {
    for (const t of spin.periodicDeg) {
      deg += t.ampDeg * Math.sin(periodicAngleRad(t, days));
    }
  }
  return (((deg % 360) + 360) % 360) * DEG;
}

// 自转轴（角速度方向）与轨道法线的夹角（瞬时值，含 IAU 周期项）。
// IAU 极轴的 W 速率为负时，角速度指向极轴反向；这样金星/天王星的逆行自动成立。
export function axisObliquityDeg(cfg, days = 0) {
  const T = days / 36525;
  const pole = poleAt(cfg, days);
  const sign = cfg.spin.wRateDegPerDay < 0 ? -1 : 1;
  const axis = { x: pole.x * sign, y: pole.y * sign, z: pole.z * sign };
  // 轨道法线同样按当前历元外推，与 orbit-math.elementsAt 保持一致
  const r = cfg.rates || {};
  const incDeg = cfg.incDeg + (r.incDegPerCentury || 0) * T;
  const nodeDeg = cfg.nodeDeg + (r.nodeDegPerCentury || 0) * T;
  let normal = orbitNormalEcliptic(incDeg, nodeDeg);
  // 月球的平均要素（Ω、ϖ）是「分点 of date」口径，而极轴是 J2000 口径：
  // 不先把轨道法线换到 J2000 黄道，夹角会带着岁差一起漂（每世纪约 1.4°）。
  if (cfg.frame === "of-date") normal = eclipticOfDateToJ2000(normal, T);
  return angularSeparationDeg(axis, normal);
}
