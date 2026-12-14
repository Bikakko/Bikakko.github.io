// 参数扫描：找同时满足 NOAA SRS 实测约束的 (激活阈值, 本影范围, 伴生黑子数) 组合。
// 约束来自 2026-12 NOAA SRS：可见半球 3–5 群、17–44 颗黑子、面积 360–530 msh，
// 最大群约 300 msh；黑子本影直径下限约 1500 km。
//
// 用法：`node tools/spot-param-scan.mjs`
// 调 shader 里的黑子参数前先跑这个，找到达标组合再改 space.js，
// 然后用 tools/spot-stats.mjs 复核。
import { fract, fbm3, hash33, smoothstep, mix, SPOT_PARAMS } from "./spot-sim.mjs";

const { NLON, DLON, RSUN_KM: RSUN, PORE_MIN: PORE } = SPOT_PARAMS;
const UMBRA_T = (SPOT_PARAMS.UMBRA_T0 + SPOT_PARAMS.UMBRA_T1) / 2;   // 本影等效半径系数（过渡带中点）

function run({ th, ruMin, ruMax, cdLo, cdHi, efLo, efHi, aCut, penK }) {
  const groups = [];
  for (let cw = 0; cw < NLON; cw++) for (let s = 0; s < 2; s++) {
    const h = hash33(cw + 37, s * 19 + 71, 13), hb = hash33(cw + 53, s * 19 + 23, 7);
    const nlon = (cw + 0.30 + 0.40 * h[0]) * DLON, nlat = (s === 0 ? 1 : -1) * mix(0.087, 0.46, h[1] * h[1]);
    const nc = [Math.cos(nlat) * Math.cos(nlon), Math.sin(nlat), Math.cos(nlat) * Math.sin(nlon)];
    if (fbm3(nc[0] * 2.6 + 2.1, nc[1] * 4.4 - 1.7, nc[2] * 2.6 + 3.4, 3) < th) continue;
    const cls = hb[0];
    const nSat = cls < aCut ? 0
      : (cls < 0.70 ? Math.floor(mix(cdLo, cdHi + 0.99, hb[2])) : Math.floor(mix(efLo, efHi + 0.99, fract(hb[2] * 7.3))));
    const rU = mix(ruMin, ruMax, h[2]) * (cls < aCut ? 0.60 : 1.0);
    const spots = [rU];
    for (let i = 0; i < nSat; i++) {
      const hs = hash33(h[0] * 97 + i * 3.7, h[1] * 97, h[2] * 17 + i * 5.3);
      spots.push(Math.max(rU * mix(0.22, 0.55, hs[2]), PORE));
    }
    let a = 0;
    for (const r of spots) {
      const um = Math.PI * (r * UMBRA_T) ** 2;
      a += um + (Math.PI * (r * penK) ** 2 - um) * smoothstep(0.0020, 0.0045, r);
    }
    groups.push({ n: spots.length, msh: a / (2 * Math.PI) * 1e6, pen: 2 * rU * penK * RSUN / 10000, um: 2 * rU * RSUN / 10000, cls });
  }
  if (!groups.length) return null;
  const total = groups.reduce((s, g) => s + g.msh, 0);
  const spots = groups.reduce((s, g) => s + g.n, 0);
  const ums = groups.map((g) => g.um).sort((a, b) => a - b);
  return {
    群: groups.length / 2, 黑子: spots / 2, 面积: total / 2, 最大群: Math.max(...groups.map((g) => g.msh)),
    最大半影: Math.max(...groups.map((g) => g.pen)), 本影中位: ums[Math.floor(ums.length / 2)],
    A: groups.filter((g) => g.cls < aCut).length,
    C: groups.filter((g) => g.cls >= aCut && g.cls < 0.70).length,
    E: groups.filter((g) => g.cls >= 0.70).length,
  };
}

const out = [];
for (const th of [0.505, 0.51, 0.515, 0.52, 0.525, 0.53, 0.54, 0.55])
  for (const ruMax of [0.0065, 0.0072, 0.0080])
    for (const ruMin of [0.0030, 0.0035])
      for (const aCut of [0.16, 0.22])
        for (const [cdLo, cdHi, efLo, efHi] of [[1, 3, 3, 6], [2, 4, 4, 7], [1, 4, 3, 8]])
          for (const penK of [2.4, 2.8]) {
            const r = run({ th, ruMin, ruMax, cdLo, cdHi, efLo, efHi, aCut, penK });
            if (!r) continue;
            const ok = r.群 >= 3 && r.群 <= 5 && r.黑子 >= 17 && r.黑子 <= 44
              && r.面积 >= 360 && r.面积 <= 530 && r.最大群 >= 150 && r.最大群 <= 400
              && r.最大半影 <= 5.5 && r.本影中位 >= 0.5 && r.本影中位 <= 1.5
              && r.E >= 1 && r.C >= 1;
            out.push({ th, ruMin, ruMax, aCut, cd: `${cdLo}-${cdHi}`, ef: `${efLo}-${efHi}`, penK, ...r, ok });
          }

const row = (r) => ({
  阈值: r.th, ruMin: r.ruMin, ruMax: r.ruMax, A型比: r.aCut, CD伴生: r.cd, EF伴生: r.ef, 半影外缘: r.penK,
  群: r.群.toFixed(1), 黑子: r.黑子.toFixed(1), 面积: r.面积.toFixed(0), 最大群: r.最大群.toFixed(0),
  最大半影: r.最大半影.toFixed(2), 本影中位: r.本影中位.toFixed(2), "A/C/E": `${r.A}/${r.C}/${r.E}`,
});
const good = out.filter((r) => r.ok);
console.log(`共扫描 ${out.length} 组，全部达标 ${good.length} 组\n`);
if (good.length) {
  console.log("达标组合（按最大群面积升序，前 18）：");
  console.table(good.sort((a, b) => a.最大群 - b.最大群).slice(0, 18).map(row));
} else {
  console.log("无达标组合。面积最接近 445 msh 的前 14 组：");
  console.table(out.sort((a, b) => Math.abs(a.面积 - 445) - Math.abs(b.面积 - 445)).slice(0, 14).map(row));
}
