// 把 space.js 的太阳黑子着色逻辑复算成 PNG，用于不开浏览器时检查形态。
// 与 spot-profile.mjs（只看径向剖面）不同，这个脚本渲染整个活动区的俯视图，
// 可以直接和 SDO/HMI 照片并排比较形态。
//
// 用法：node tools/spot-render.mjs [输出.png] [视野半径倍数]
//   默认输出 spot-render.png，视野 = 前导本影半径的 9 倍
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fract, fbm3, hash33, smoothstep, mix, sunSpot } from "./spot-sim.mjs";

// ---- 一个 C/D 型活动区：与 space.js 的群结构一致 ----
const h = hash33(3 + 37, 1 * 19 + 71, 13);
const hb = hash33(3 + 53, 1 * 19 + 23, 7);
const hc = hash33(3 + 11, 1 * 19 + 5, 29);
const rU = mix(0.0030, 0.0065, h[2]);
const nSat = Math.floor(mix(2, 4.99, hb[2]));
const nPore = Math.floor(mix(6, 11.99, fract(hb[2] * 5.7)));

function activity(q, fibW) {
  let um = 0, pen = 0;
  const [u0, p0] = sunSpot(q, [0, 0], rU, hc[0] * 6.2831853, 1.0 + 0.5 * hc[1], h[2] * 37.0, fibW);
  um = u0; pen = p0;
  const joyTilt = -(0.14 + 0.24 * hb[1]) + (hc[2] - 0.5) * 0.30;
  const axisRaw = [1, joyTilt];
  const al = Math.hypot(...axisRaw);
  const axis = [axisRaw[0] / al, axisRaw[1] / al];
  const perp = [-axis[1], axis[0]];
  for (let i = 0; i < nSat; i++) {
    const hs = hash33(h[0] * 97 + i * 3.7, h[1] * 97, h[2] * 17 + i * 5.3);
    const sa = (hs[0] - 0.5) * 2.6;
    const sd = rU * mix(1.6, 4.2, fract(hs[1] * 3.3 + i * 0.37));
    const ctr = [(axis[0] * Math.cos(sa) + perp[0] * Math.sin(sa)) * sd,
                 (axis[1] * Math.cos(sa) + perp[1] * Math.sin(sa)) * sd];
    const sr = Math.max(rU * mix(0.22, 0.55, hs[2]), 0.0011);
    const [u, p] = sunSpot(q, ctr, sr, hs[0] * 6.2831853, 1.0 + 0.4 * hs[1], hs[2] * 19.0 + i, fibW);
    um = Math.max(um, u); pen = Math.max(pen, p);
  }
  const bend = (fract(hb[1] * 9.7) - 0.5) * 1.6;
  for (let i = 0; i < nPore; i++) {
    const hs = hash33(h[1] * 61 + i * 7.1, h[0] * 61, h[2] * 29 + i * 2.3);
    const pr = rU * mix(1.2, 5.0, hs[0] * hs[0]);
    const pa = hs[1] * 6.2831853 + bend * (pr / rU - 1.2);
    const ctr = [Math.cos(pa) * pr, Math.sin(pa) * pr];
    const pr2 = mix(0.0005, 0.0012, hs[2]);
    const ddx = q[0] - ctr[0], ddy = q[1] - ctr[1];
    if (ddx * ddx + ddy * ddy > pr2 * pr2 * 2.6) continue;
    const pca = hs[0] * 6.2831853, pcs = Math.cos(pca), psn = Math.sin(pca);
    const pex = pcs * ddx + psn * ddy;
    const pey = (-psn * ddx + pcs * ddy) * (1.0 + 0.5 * hs[1]);
    const pdl = Math.hypot(pex, pey) * (1.0 + 0.25 * (fbm3(pex * (0.8 / pr2), pey * (0.8 / pr2), hs[2] * 31.0, 2) - 0.5));
    um = Math.max(um, (1.0 - smoothstep(pr2 * mix(0.60, 0.84, fibW), pr2 * mix(1.35, 1.12, fibW), pdl)) * 0.85);
  }
  return [um, pen];
}

// ---- 渲染 ----
const outPath = process.argv[2] || "spot-render.png";
const span = rU * (Number(process.argv[3]) || 9);
const N = 720;
const buf = Buffer.alloc(N * N * 3);
const fibW = 1.0;   // 近景：纤维全开
const cool = [0.97, 0.74, 0.40], midc = [1.00, 0.89, 0.64], hot = [1.00, 0.95, 0.78];
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const q = [(i / N - 0.5) * 2 * span, (j / N - 0.5) * 2 * span];
    // 光球底色：只放超米粒 + 磁网络两级（与 shader 在中景时的观感一致）
    const superg = fbm3(q[0] * 23.19, q[1] * 23.19, 0.0, 3);
    const net = fbm3(q[0] * 57.98, q[1] * 57.98, 5.0, 3);
    let temp = 0.5 + (superg - 0.5) * 0.10 + (net - 0.5) * 0.085;
    temp = Math.min(1, Math.max(0, temp));
    const a = smoothstep(0.15, 0.55, temp), b = smoothstep(0.55, 0.92, temp);
    let col = [0, 1, 2].map((k) => mix(mix(cool[k], midc[k], a), hot[k], b));
    const [um, pen] = activity(q, fibW);
    col = col.map((v, k) => v * (1.0 - pen * [0.92, 1.00, 1.14][k]));
    const umbCol = [0.035, 0.014, 0.005];
    col = col.map((v, k) => mix(v, umbCol[k], um));
    const o = (j * N + i) * 3;
    for (let k = 0; k < 3; k++) buf[o + k] = Math.round(Math.min(1, Math.max(0, col[k])) * 255);
  }
}

// ---- 写 PNG（仅用 zlib，不依赖第三方库）----
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc((N * 3 + 1) * N);
for (let j = 0; j < N; j++) {
  raw[j * (N * 3 + 1)] = 0;
  buf.copy(raw, j * (N * 3 + 1) + 1, j * N * 3, (j + 1) * N * 3);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
writeFileSync(outPath, Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]));
console.log(`已渲染 ${outPath}`);
console.log(`  视野 ±${span.toFixed(4)} rad（= ${(span * 695700 / 10000).toFixed(1)} 万 km）`);
console.log(`  前导本影直径 ${(2 * rU * 695700 / 10000).toFixed(2)} 万 km，伴生 ${nSat} 个，气孔 ${nPore} 个`);
