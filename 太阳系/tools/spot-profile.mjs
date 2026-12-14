// 复算 sunSpot() 的径向亮度剖面，与 SDO/HMI 实测剖面逐点对比。
// 目的：着色器编译错误在浏览器里是黑屏，先在 Node 里把形态逻辑验证对。
// 用法：node tools/spot-profile.mjs
import { sunSpot } from "./spot-sim.mjs";

// SDO/HMIIC 2026-12-13 实测径向剖面（归一化到本影半径，亮度相对光球）
const MEASURED = [
  [0.0, 0.007], [0.5, 0.007], [0.7, 0.027], [0.93, 0.237], [1.16, 0.533],
  [1.40, 0.670], [1.63, 0.753], [1.86, 0.763], [2.09, 0.800], [2.33, 0.823],
  [2.56, 0.833], [2.79, 0.850], [3.02, 0.883], [3.26, 0.897], [3.49, 0.933], [3.72, 0.943],
];

const rU = 0.006;   // 取一个中等偏大的黑子
console.log("sunSpot() 径向剖面 vs SDO/HMIIC 实测（rU = 0.006 rad ≈ 4174 km）\n");
console.log("  归一化半径    模型亮度    实测亮度    差值");
let maxErr = 0;
for (const [t, meas] of MEASURED) {
  // 沿 72 个方向取中位数，与实测方法一致
  const vals = [];
  for (let k = 0; k < 72; k++) {
    const th = (k / 72) * Math.PI * 2;
    const [um, pd] = sunSpot([Math.cos(th) * t * rU, Math.sin(th) * t * rU], [0, 0], rU, 0.4, 1.2, 13.0, 0);
    // 合成：半影按暗化量压暗光球（蓝通道略多，取 G 通道代表值），本影 mix 到近黑
    const base = 1.0;
    let v = base * (1.0 - pd * 1.00);
    v = v * (1 - um) + 0.035 * um;
    vals.push(v);
  }
  vals.sort((a, b) => a - b);
  const model = vals[Math.floor(vals.length / 2)];
  const err = model - meas;
  maxErr = Math.max(maxErr, Math.abs(err));
  console.log(`  ${t.toFixed(2).padStart(6)}        ${model.toFixed(3)}      ${meas.toFixed(3)}     ${err >= 0 ? "+" : ""}${err.toFixed(3)}`);
}
console.log(`\n最大偏差 ${maxErr.toFixed(3)}（${maxErr < 0.08 ? "✓ 剖面贴合实测" : "✗ 偏差过大"}）`);

// 面积口径：本影 + 半影（暗化量 > 5% 的区域）占半球百万分之一
let aUm = 0, aPen = 0;
const N = 400, span = rU * 4;
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
  const x = (i / N - 0.5) * 2 * span, y = (j / N - 0.5) * 2 * span;
  const [um, pd] = sunSpot([x, y], [0, 0], rU, 0.4, 1.2, 13.0, 0);
  const cell = (2 * span / N) ** 2;
  aUm += um * cell;
  aPen += pd * cell;
}
const msh = (a) => (a / (2 * Math.PI) * 1e6).toFixed(1);
console.log(`\n单个 rU=0.006 的黑子：本影 ${msh(aUm)} msh，半影暗化量积分 ${msh(aPen)} msh`);
console.log(`本影等效半径 ${(Math.sqrt(aUm / Math.PI) * 695700).toFixed(0)} km（设定 ${(rU * 695700).toFixed(0)} km）`);
console.log(`本影直径 ${(2 * Math.sqrt(aUm / Math.PI) * 695700 / 10000).toFixed(2)} 万 km`);
