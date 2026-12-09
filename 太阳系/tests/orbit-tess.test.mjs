import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOrbitTable, sampleOrbit, nearestOnOrbit, coarseThreshold,
  planAdaptive, fillCameraRelative, TABLE_N,
} from "../assets/solar/orbit-tess.js";
import { orbitalPointAtE } from "../assets/solar/orbit-math.js";
import { PLANETS } from "../assets/solar/bodies.js";

const TAU = Math.PI * 2;
const out = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } });

const W = 1600, H = 900, FOV = 48;
const F_PX = (H / 2) / Math.tan(FOV * Math.PI / 360);
const TARGET_PX = 2.5;
const KAPPA = TARGET_PX / F_PX;
const CAP = 16384;

// 相机三轴（视图矩阵的行），顶点按相机相对坐标投影
function viewAxes(eye, target) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = -zz, xy = 0, xz = zx;                    // up(0,1,0) × z
  l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  return { x: [xx, xy, xz], y: [zy * xz - zz * xy, zz * xx - zx * xz, zx * xy - zy * xx], z: [zx, zy, zz] };
}

function project(ax, p) {
  const mx = ax.x[0] * p[0] + ax.x[1] * p[1] + ax.x[2] * p[2];
  const my = ax.y[0] * p[0] + ax.y[1] * p[1] + ax.y[2] * p[2];
  const mz = ax.z[0] * p[0] + ax.z[1] * p[1] + ax.z[2] * p[2];
  const w = -mz;
  return w > 1e-9 ? [F_PX * mx / w + W / 2, H / 2 - F_PX * my / w] : null;
}

// 2D 线段裁到屏幕矩形后的屏幕内长度（Liang–Barsky）
function clippedLength(a, b) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const edge = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (!edge(-dx, a[0]) || !edge(dx, W - a[0]) || !edge(-dy, a[1]) || !edge(dy, H - a[1])) return 0;
  return Math.hypot(dx, dy) * (t1 - t0);
}

function maxScreenSegment(ax, pos, count) {
  let max = 0;
  let prev = project(ax, [pos[0], pos[1], pos[2]]);
  for (let k = 1; k < count; k++) {
    const cur = project(ax, [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]]);
    if (prev && cur) max = Math.max(max, clippedLength(prev, cur));
    prev = cur;
  }
  return max;
}

// 相机：贴着轨道（沿切线后退 2.2 倍天体半径、仰角 15°），顺着轨道方向看过去
function cameraAlongOrbit(tbl, cfg) {
  const p0 = [tbl.tab[0], tbl.tab[1], tbl.tab[2]];
  const p1 = [tbl.tab[3], tbl.tab[4], tbl.tab[5]];
  let tx = p1[0] - p0[0], ty = p1[1] - p0[1], tz = p1[2] - p0[2];
  const l = Math.hypot(tx, ty, tz); tx /= l; ty /= l; tz /= l;
  const dist = cfg.radius * 2.2, elev = 15 * Math.PI / 180;
  const eye = [
    p0[0] - tx * dist * Math.cos(elev),
    p0[1] - ty * dist * Math.cos(elev) + dist * Math.sin(elev),
    p0[2] - tz * dist * Math.cos(elev),
  ];
  return { eye, axes: viewAxes(eye, p0) };
}

test("查找表在整数索引处与轨道要素解析解一致", () => {
  const cfg = PLANETS.find(p => p.name === "地球");
  const T = 0.2694;
  const tbl = buildOrbitTable(cfg, T);
  assert.equal(tbl.n, TABLE_N);
  assert.ok(tbl.ds > 0 && Number.isFinite(tbl.ds));
  const v = out(), ref = out();
  for (const i of [0, 1, 777, 4096, TABLE_N - 1]) {
    sampleOrbit(tbl, i, v);
    orbitalPointAtE(cfg, (i / TABLE_N) * TAU, ref, T);
    assert.ok(Math.abs(v.x - ref.x) < 1e-12, `索引 ${i} x`);
    assert.ok(Math.abs(v.y - ref.y) < 1e-12, `索引 ${i} y`);
    assert.ok(Math.abs(v.z - ref.z) < 1e-12, `索引 ${i} z`);
  }
});

test("插值在表项之间仍然贴合真实弧线（远小于一个像素）", () => {
  const cfg = PLANETS.find(p => p.name === "海王星");
  const T = 0.2694;
  const tbl = buildOrbitTable(cfg, T);
  const v = out(), ref = out();
  let worst = 0;
  for (let k = 0; k < 400; k++) {
    const idx = k * 19.37 + 0.5;      // 落在两个表项之间
    sampleOrbit(tbl, idx, v);
    orbitalPointAtE(cfg, (idx / TABLE_N) * TAU, ref, T);
    worst = Math.max(worst, Math.hypot(v.x - ref.x, v.y - ref.y, v.z - ref.z));
  }
  // 相机最近能到海王星表面 1.05 倍半径（≈1.7e-3 单位），偏差须远小于一个像素
  const px = (worst / (cfg.radius * 1.05)) * F_PX;
  assert.ok(px < 0.05, `最大偏差 ${worst.toExponential(2)} 单位 ≈ ${px.toFixed(4)} px`);
});

test("nearestOnOrbit 找到的确实是轨道上离相机最近的点", () => {
  const cfg = PLANETS.find(p => p.name === "木星");
  const tbl = buildOrbitTable(cfg, 0);
  const v = out();
  for (const i of [0, 1234, 6000]) {
    sampleOrbit(tbl, i, v);
    const cam = [v.x + 0.01, v.y + 0.02, v.z - 0.015];
    const near = nearestOnOrbit(tbl, cam[0], cam[1], cam[2]);
    const d = Math.hypot(v.x - cam[0], v.y - cam[1], v.z - cam[2]);
    assert.ok(near.dist <= d + 1e-9, `索引 ${i}：${near.dist} 应 ≤ ${d}`);
    assert.ok(Math.abs(near.dist - d) < 1e-3, `索引 ${i}：最近距离应贴合 ${d}`);
  }
});

test("coarseThreshold 随视口放大而变大（视口越高，同样段长在屏幕上越短）", () => {
  const tbl = buildOrbitTable(PLANETS[0], 0);
  assert.ok(coarseThreshold(tbl, 2000, 2.5) > coarseThreshold(tbl, 1000, 2.5));
  assert.ok(Math.abs(coarseThreshold(tbl, 1000, 2.5) - 400 * tbl.ds) < 1e-12);
});

test("自适应折线首尾闭合，且比固定 8192 段平滑得多", () => {
  for (const cfg of PLANETS) {
    const tbl = buildOrbitTable(cfg, 0.2694);
    const { eye, axes } = cameraAlongOrbit(tbl, cfg);
    assert.ok(
      nearestOnOrbit(tbl, eye[0], eye[1], eye[2]).dist < coarseThreshold(tbl, F_PX, TARGET_PX),
      `${cfg.name}：这个机位应当触发重采样`,
    );

    const idxList = new Float64Array(CAP);
    const count = planAdaptive(tbl, eye[0], eye[1], eye[2], KAPPA, idxList);
    assert.ok(count > TABLE_N && count <= CAP, `${cfg.name} 顶点数 ${count}`);

    const pos = new Float32Array(CAP * 3);
    fillCameraRelative(tbl, idxList, count, eye[0], eye[1], eye[2], pos);
    // 首尾顶点是同一个轨道点，折线闭合
    const gap = Math.hypot(
      pos[0] - pos[(count - 1) * 3],
      pos[1] - pos[(count - 1) * 3 + 1],
      pos[2] - pos[(count - 1) * 3 + 2],
    );
    assert.ok(gap < 1e-6, `${cfg.name} 首尾闭合差 ${gap}`);

    // 对照：固定 8192 段在同样机位下的屏幕段长
    const base = new Float32Array((TABLE_N + 1) * 3);
    for (let i = 0; i <= TABLE_N; i++) {
      const j = (i % TABLE_N) * 3;
      base[i * 3] = tbl.tab[j] - eye[0];
      base[i * 3 + 1] = tbl.tab[j + 1] - eye[1];
      base[i * 3 + 2] = tbl.tab[j + 2] - eye[2];
    }
    const coarse = maxScreenSegment(axes, base, TABLE_N + 1);
    const fine = maxScreenSegment(axes, pos, count);
    assert.ok(fine < TARGET_PX * 1.5, `${cfg.name} 自适应段长 ${fine.toFixed(2)} px`);
    assert.ok(coarse > 100, `${cfg.name} 固定折线段长 ${coarse.toFixed(1)} px 应明显暴露折角`);
    assert.ok(fine < coarse / 30, `${cfg.name}：${fine.toFixed(2)} px 应远小于 ${coarse.toFixed(1)} px`);
  }
});
