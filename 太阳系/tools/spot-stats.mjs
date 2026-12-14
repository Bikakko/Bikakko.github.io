// 复算 sunActivity 的群结构，估算可见半球的群数、黑子数与面积，并与 NOAA SRS 实测对比。
// 逻辑与 space.js 的 GLSL 保持一致（hash31/noise3/fbm3/hash33 移植自 shaders.js 与 space.js）。
//
// 用途：改 shader 里的黑子参数（尺寸、伴生数、气孔数、激活阈值、纬度带）后跑一遍，
// 确认面积/尺寸/数量仍落在实测区间。`node tools/spot-stats.mjs`
import { fract, fbm3, hash33, smoothstep, mix, SPOT_PARAMS } from "./spot-sim.mjs";

const {
  NLON, DLON, RSUN_KM: RSUN, ENV_THRESHOLD,
  RU_MIN, RU_MAX, PORE_MIN, UMBRA_T0, UMBRA_T1,
} = SPOT_PARAMS;
// 半影面积口径：NOAA 面积含本影+半影，这里按暗化量降到 5% 处（约 2.4 rU）作为半影外缘

const groups = [];
for (let cw = 0; cw < NLON; cw++) {
  for (let s = 0; s < 2; s++) {
    const h = hash33(cw + 37, s * 19 + 71, 13);
    const hb = hash33(cw + 53, s * 19 + 23, 7);
    const nlon = (cw + 0.30 + 0.40 * h[0]) * DLON;
    const nlat = (s === 0 ? 1 : -1) * mix(0.087, 0.46, h[1] * h[1]);
    const nc = [Math.cos(nlat) * Math.cos(nlon), Math.sin(nlat), Math.cos(nlat) * Math.sin(nlon)];
    const env = fbm3(nc[0] * 2.6 + 2.1, nc[1] * 4.4 - 1.7, nc[2] * 2.6 + 3.4, 3);
    if (env < ENV_THRESHOLD) continue;
    const cls = hb[0];
    const nSat = cls < 0.16 ? 0 : (cls < 0.70 ? Math.floor(mix(2, 4.99, hb[2])) : Math.floor(mix(4, 7.99, fract(hb[2] * 7.3))));
    const nPore = cls < 0.16 ? Math.floor(mix(2, 5.99, fract(hb[2] * 3.1)))
      : (cls < 0.70 ? Math.floor(mix(6, 11.99, fract(hb[2] * 5.7))) : Math.floor(mix(10, 17.99, fract(hb[2] * 9.1))));
    const rU = mix(RU_MIN, RU_MAX, h[2]) * (cls < 0.16 ? 0.60 : 1.0);
    // 伴生黑子
    const sats = [];
    for (let i = 0; i < nSat; i++) {
      const hs = hash33(h[0] * 97 + i * 3.7, h[1] * 97, h[2] * 17 + i * 5.3);
      const sr = Math.max(rU * mix(0.22, 0.55, hs[2]), PORE_MIN);
      sats.push({ rU: sr });
    }
    groups.push({ lon: nlon * 180 / Math.PI, lat: nlat * 180 / Math.PI, cls, nSat, nPore, rU, sats, env });
  }
}

const km = (rad) => (rad * RSUN / 10000).toFixed(2);
const typeOf = (g) => (g.cls < 0.16 ? "A/B" : g.cls < 0.70 ? "C/D" : "E/F");

console.log(`全球群数：${groups.length}（可见半球平均 ${(groups.length / 2).toFixed(1)}）`);
let totalSpots = 0, totalPores = 0;
for (const g of groups) {
  const n = 1 + g.nSat;
  totalSpots += n; totalPores += g.nPore;
  console.log(`  经${g.lon.toFixed(0).padStart(3)}° 纬${g.lat.toFixed(0).padStart(4)}°  ${typeOf(g)}  黑子${String(n).padStart(2)}个  气孔${String(g.nPore).padStart(2)}个  前导本影直径 ${km(2 * g.rU)}万km  伴生直径 [${g.sats.map((t) => km(2 * t.rU)).join(", ")}]`);
}
const visG = groups.length / 2, visS = totalSpots / 2;
console.log(`\n全球黑子总数：${totalSpots}，可见半球平均 ${visS.toFixed(1)}（另有气孔可见半球 ${(totalPores / 2).toFixed(0)} 个，不计入黑子数）`);
console.log(`按 R = 10g + s 估算（可见半球）：g=${visG.toFixed(1)}, s=${visS.toFixed(1)} → R ≈ ${(10 * visG + visS).toFixed(0)}`);

// ---- 面积：msh = 太阳半球百万分之一 ----
// 本影按过渡带中点作为等效半径；半影按暗化量降到 5% 处（约 2.8 rU）作为外缘。
const umbraArea = (rU) => Math.PI * (rU * (UMBRA_T0 + UMBRA_T1) / 2) ** 2;
const penArea = (rU) => Math.PI * (rU * 2.4) ** 2 - umbraArea(rU);
let total = 0;
const perGroup = [];
for (const g of groups) {
  let a = umbraArea(g.rU) + penArea(g.rU);
  for (const t of g.sats) a += umbraArea(t.rU) + penArea(t.rU) * smoothstep(0.0020, 0.0045, t.rU);
  const msh = a / (2 * Math.PI) * 1e6;
  total += msh;
  perGroup.push({ type: typeOf(g), msh, pen: 2 * g.rU * 2.4 * RSUN, um: 2 * g.rU * RSUN });
}
console.log("\n按群拆开的面积（本影 + 半影）：");
for (const p of perGroup.sort((a, b) => b.msh - a.msh)) {
  console.log(`  ${p.type}  ${p.msh.toFixed(0).padStart(5)} msh  半影外缘直径 ${(p.pen / 10000).toFixed(2)} 万km  本影直径 ${(p.um / 10000).toFixed(2)} 万km`);
}
console.log(`全球合计 ${total.toFixed(0)} msh → 可见半球约 ${(total / 2).toFixed(0)} msh`);

// ---- 与 NOAA SRS 2026-12 实测对比 ----
// 尺寸参照说明：真实白光照片里「典型半影直径 2.2–3.7 万 km」是对大黑子的统计，
// 而单个半影直径 3 万 km 的黑子就占 232 msh —— 可见半球 4–5 个这样的群就远超 530 msh。
// 面积与单颗尺寸在物理上互相约束，所以这里以面积为准，尺寸只做上界检查。
const REF = {
  可见半球群数: [3, 5],
  可见半球黑子数: [17, 44],
  可见半球面积msh: [360, 530],
  最大群面积msh: [150, 400],
  最大半影直径万km: [1.0, 5.5],
  本影中位直径万km: [0.5, 1.5],
};
const umDiams = groups.map((g) => 2 * g.rU * RSUN / 10000);
const maxPen = Math.max(...groups.map((g) => 2 * g.rU * 2.4 * RSUN / 10000));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const model = {
  可见半球群数: visG,
  可见半球黑子数: visS,
  可见半球面积msh: total / 2,
  最大群面积msh: perGroup[0].msh,
  最大半影直径万km: maxPen,
  本影中位直径万km: median(umDiams),
};
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(2));
console.log("\n与 NOAA SRS 2026-12 实测对比：");
let allOk = true;
for (const k of Object.keys(REF)) {
  const [lo, hi] = REF[k], m = model[k];
  const ok = m >= lo && m <= hi;
  if (!ok) allOk = false;
  console.log(`  ${ok ? "✓" : "✗"} ${k.padEnd(14)} 模型 ${fmt(m).padStart(7)}   实测 ${lo}–${hi}`);
}
const minSpot = Math.min(...groups.flatMap((g) => [g.rU, ...g.sats.map((t) => t.rU)]));
console.log(`  最小黑子本影直径 ${(2 * minSpot * RSUN).toFixed(0)} km（真实下限约 1500 km）`);
console.log(`\n纬度范围：${Math.min(...groups.map((g) => Math.abs(g.lat))).toFixed(1)}°–${Math.max(...groups.map((g) => Math.abs(g.lat))).toFixed(1)}°（实测 S02/N05/S10/S11）`);
console.log(allOk ? "\n全部指标落在实测区间内。" : "\n有指标超出实测区间，见上方 ✗ 项。");
