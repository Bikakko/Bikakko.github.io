/* ============================================================
   月球星历回归：截断 ELP2000-82（Meeus 第 47 章）

   夹具来源：
   - Meeus《Astronomical Algorithms》例 47.a（1992-04-12.0 TD）
   - JPL Horizons DE441 月球地心向量（J2000 黄道，VEC_CORR=NONE），
     8 个历元，2000–2039
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import { moonMeanEclipticOfDate, moonGeocentricPosition } from "../assets/solar/moon-ephemeris.js";
import { AU_UNIT, KM_PER_AU } from "../assets/solar/config.js";

const DEG = Math.PI / 180;
const close = (a, b, tol) => Math.abs(a - b) <= tol;
const wrap180 = (d) => { const x = ((d + 180) % 360 + 360) % 360 - 180; return x; };
const out = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } });

// [距 J2000 的 TDB 天数, X, Y, Z]（AU，J2000 黄道）
const HORIZONS = [
  [-0.500000, -2.123360712346e-03, -1.616889164980e-03, 2.443605841840e-04],
  [1199.500000, -2.410343936884e-03, 4.653681599939e-05, 1.915462098888e-04],
  [3599.500000, -1.517362785722e-03, 1.950946001637e-03, -5.503355825330e-05],
  [5999.500000, 7.150563669312e-04, 2.309638734595e-03, -2.114016274863e-04],
  [8399.500000, 2.408433579341e-03, 8.978781910139e-04, -8.229068513731e-05],
  [10799.500000, 2.025018946406e-03, -1.630123769462e-03, 1.735086523723e-04],
  [13199.500000, -2.930641495435e-04, -2.671003109089e-03, 2.201656976457e-04],
  [14399.500000, -1.594609915122e-03, -1.792385347249e-03, 1.215612811209e-04],
];

test("Meeus 例 47.a：β 与 Δ 与原书一致，λ 只差一个章动量", () => {
  const m = moonMeanEclipticOfDate(2448724.5 - 2451545.0);
  assert.ok(close(m.latDeg, -3.229126, 1e-6), `β = ${m.latDeg}`);
  assert.ok(close(m.distKm, 368409.7, 0.05), `Δ = ${m.distKm} km`);

  // 原书的 λ = 133.167265° 是含章动的**视**黄经；本模块给的是几何平黄经，
  // 两者应只差 Δψ（主项 17.20″，实测约 16.5″）。
  const diff = wrap180(m.lonDeg - 133.167265) * 3600;
  assert.ok(Math.abs(diff) < 20, `几何黄经与原书视黄经相差 ${diff.toFixed(2)}″，应不超过章动量`);
  assert.ok(Math.abs(diff) > 10, `差值 ${diff.toFixed(2)}″ 不应接近 0（原书值含章动）`);
});

test("对 Horizons DE441：地心位置误差在截断 ELP 的文献精度内", () => {
  const v = out();
  for (const [days, X, Y, Z] of HORIZONS) {
    moonGeocentricPosition(days, v);
    // 世界坐标 (x, y, z) = 黄道 (x, z, -y)
    const dx = v.x / AU_UNIT - X;
    const dy = -v.z / AU_UNIT - Y;
    const dz = v.y / AU_UNIT - Z;
    const km = Math.hypot(dx, dy, dz) * KM_PER_AU;
    assert.ok(km < 30, `t=${days} 位置误差 ${km.toFixed(1)} km`);
  }
});

test("地月距离始终在真实近地点/远地点之间", () => {
  const v = out();
  let min = Infinity, max = -Infinity;
  for (let days = -36525; days <= 36525; days += 3) {
    moonGeocentricPosition(days, v);
    const km = Math.hypot(v.x, v.y, v.z) * KM_PER_AU / AU_UNIT;
    if (km < min) min = km;
    if (km > max) max = km;
  }
  assert.ok(min > 356000 && min < 357500, `近地点 ${min.toFixed(0)} km`);
  assert.ok(max > 405800 && max < 407000, `远地点 ${max.toFixed(0)} km`);
});

test("非有限时间退回原点，不把 NaN 传进渲染", () => {
  const v = out();
  for (const bad of [NaN, Infinity, -Infinity]) {
    moonGeocentricPosition(bad, v);
    assert.deepEqual([v.x, v.y, v.z], [0, 0, 0]);
  }
});
