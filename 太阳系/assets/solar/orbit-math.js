/* ============================================================
   轨道数学（无 three 依赖，可在 Node 直接测试）
   - 行星：cfg.ephemeris 标记后改走截断 VSOP87A（planet-ephemeris.js，
     J2000 动力学黄道直角坐标含完整相互摄动；地球取 EMB 口径）。
     JPL SSD Table 1 要素与 rates 仍保留给参考轨道线（orbitalPointAtE）
     与派生统计（elementsAt）使用。
   - 月球：cfg.ephemeris 标记后改走截断 ELP2000-82（moon-ephemeris.js），
     平均要素仅保留给派生量（平均距离、倾角、质量比等）使用
   - 无速率的简化轨道：固定恒星周期
   - 输出为 three.js 的 Y-up 世界坐标：黄道 (x, y, z) → (x, z, -y)
   ============================================================ */
import { AU_UNIT, TAU, DEG, KM_PER_UNIT } from "./config.js";
import { PLANETS, SUN_CFG } from "./bodies.js";
import { moonGeocentricPosition } from "./moon-ephemeris.js";
import { planetHeliocentricPosition } from "./planet-ephemeris.js";

export function solveKepler(M, e) {
  const m = ((M % TAU) + TAU) % TAU;
  let E = m + e * Math.sin(m);
  for (let i = 0; i < 8; i++) {
    const d = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

// 当前历元的六个轨道要素；T 为距 J2000 的儒略世纪数。
// a/e 做保守夹取：?t= 是用户可控的边界值，极端历元下仍要让开普勒方程可解。
export function elementsAt(cfg, T) {
  const r = cfg.rates || {};
  return {
    aAU: Math.max(1e-9, cfg.aAU + (r.aPerCentury || 0) * T),
    e: Math.min(0.9, Math.max(0, cfg.e + (r.ePerCentury || 0) * T)),
    incDeg: cfg.incDeg + (r.incDegPerCentury || 0) * T,
    nodeDeg: cfg.nodeDeg + (r.nodeDegPerCentury || 0) * T,
    varpiDeg: cfg.varpiDeg + (r.varpiDegPerCentury || 0) * T,
    meanLonDeg: cfg.meanLonDeg + (r.meanLonDegPerCentury || 0) * T,
  };
}

// 由偏近点角和当前轨道要素算世界坐标
function orbitalPointFromAngles(aAU, e, incRad, nodeRad, varpiRad, E, out) {
  const cosE = Math.cos(E), sinE = Math.sin(E);
  // 轨道平面内：x 指向近日点，y 与之垂直
  const x = aAU * (cosE - e);
  const y = aAU * Math.sqrt(1 - e * e) * sinE;
  // 从升交点量起的轨道面角度 = 近日点幅角 + 真近点角
  const u = varpiRad - nodeRad + Math.atan2(y, x);
  const r = Math.hypot(x, y) * AU_UNIT;

  // 与 space.js 原矩阵路径逐项等价：先绕节点线倾 i，再绕黄极转 Ω
  const x0 = Math.cos(u) * r;
  const z0 = -Math.sin(u) * r;
  const sinI = Math.sin(incRad), cosI = Math.cos(incRad);
  const y1 = -z0 * sinI;
  const z1 = z0 * cosI;
  const sinO = Math.sin(nodeRad), cosO = Math.cos(nodeRad);

  return out.set(
    x0 * cosO + z1 * sinO,
    y1,
    -x0 * sinO + z1 * cosO,
  );
}

// 轨道线采样用：给定偏近点角与历元。
// 注意：这条路径永远是「平均开普勒椭圆」，不看 cfg.ephemeris —— 轨道线画的是
// 参考椭圆。月球若要画轨道线，不能用它（真实月球会偏离平均椭圆达 2.5°）。
export function orbitalPointAtE(cfg, E, out, T = 0) {
  const el = elementsAt(cfg, T);
  return orbitalPointFromAngles(
    el.aAU, el.e, el.incDeg * DEG, el.nodeDeg * DEG, el.varpiDeg * DEG, E, out,
  );
}

const _satV = {
  x: 0, y: 0, z: 0,
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
};

// 含卫星质心摆动的本体位置：bary(t) − Σ m_sat · r_sat(t)
// 供每帧定位与轨道线采样共用，两者因此始终一致。
export function barycenterCorrectedPosition(cfg, days, out) {
  orbitalPosition(cfg, days, out);
  for (const sat of cfg.satellites || []) {
    orbitalPosition(sat, days, _satV);
    const m = sat.massRatio || 0;
    out.set(out.x - _satV.x * m, out.y - _satV.y * m, out.z - _satV.z * m);
  }
  return out;
}

// 给定距 J2000 的天数，返回世界坐标
export function orbitalPosition(cfg, days, out) {
  if (!(cfg.orbitDays > 0) || !Number.isFinite(days)) return out.set(0, 0, 0);

  // 高精度行星星历（VSOP87A）与月球星历（ELP2000-82）：
  // 位置口径均仍是「相对母天体」（太阳系行星相对太阳；地球为 EMB，由
  // barycenterCorrectedPosition 扣回月球偏移），每帧定位与质心修正直接复用。
  if (cfg.ephemeris === "elp2000-truncated") return moonGeocentricPosition(days, out);
  if (cfg.ephemeris) return planetHeliocentricPosition(cfg.ephemeris, days, out);

  const T = days / 36525;
  const el = elementsAt(cfg, T);
  const bias = cfg.mAnomalyBias || 0;
  let M;
  if (cfg.rates && cfg.rates.meanLonDegPerCentury) {
    // JPL：M = L − ϖ。L̇ 已含平运动，故不再用固定恒星周期叠加相位
    M = (el.meanLonDeg - el.varpiDeg) * DEG + bias;
  } else {
    // 无长期项的简化轨道：J2000 平根数 + 恒星公转周期
    const phaseDays = ((days % cfg.orbitDays) + cfg.orbitDays) % cfg.orbitDays;
    M = (cfg.meanLonDeg - cfg.varpiDeg) * DEG
      + TAU * (phaseDays / cfg.orbitDays) + bias;
  }

  return orbitalPointFromAngles(
    el.aAU, el.e, el.incDeg * DEG, el.nodeDeg * DEG, el.varpiDeg * DEG,
    solveKepler(M, el.e), out,
  );
}

const _baryV = {
  x: 0, y: 0, z: 0,
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
};

// 太阳系质心相对日心的偏移（世界单位）：+Σ mᵢr / (M☉ + Σmᵢ)。
// 质心偏向质量集中的一侧（木星主导）；负号那是太阳相对质心的位置。
// 地球一项用 JPL 的地月质心位置配地月合计质量，等价于地球+月球分开求和；
// 其余行星的 sunMassRatio 用的是**系统 GM**（已含卫星质量），位置取行星中心——
// 相当于把卫星质量集中到行星中心，误差是 m_卫星·d_卫星/Σm。最大的是土卫六：
// (1.3452e23 / 1.9885e30) × 1.22187e6 km ≈ 0.08 km，远小于显示精度，忽略。
export function solarSystemBarycenter(days, out) {
  let mx = 0, my = 0, mz = 0, mSum = 0;
  for (const cfg of PLANETS) {
    const m = cfg.sunMassRatio || 0;
    orbitalPosition(cfg, days, _baryV);
    mx += m * _baryV.x; my += m * _baryV.y; mz += m * _baryV.z;
    mSum += m;
  }
  const k = 1 / (1 + mSum);
  return out.set(mx * k, my * k, mz * k);
}

// 把质心偏移（世界单位）折算成「太阳半径倍数」。
// 必须用 radiusKm 而非 SUN_CFG.radius：后者经 kmToUnit 乘了 RADIUS_SCALE（?size=），
// 而质心位置是轨道单位、不随 ?size= 缩放——两者相除会让读数缩小 size 倍，
// HUD 的「日面内/外」判定随之反过来（size=5 时 1.10 R☉ 被读成 0.22 R☉）。
// 入参用 solarSystemBarycenter 的返回值，避免为读数再重算一遍 8 行星轨道。
export function barycenterOffsetSolarRadii(pos) {
  return Math.hypot(pos.x, pos.y, pos.z) * KM_PER_UNIT / SUN_CFG.radiusKm;
}
