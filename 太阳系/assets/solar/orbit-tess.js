/* ============================================================
   轨道线自适应细分（无 three 依赖，可在 Node 直接测试）
   ------------------------------------------------------------
   固定 8192 段的轨道折线在远景足够，但相机贴近轨道、顺着轨道方向看时，
   相邻顶点的世界间距远大于「相机到轨道」的距离：海王星一段折线长 0.232
   单位，而聚焦时相机离轨道只有 0.0186 单位，一段折线在屏幕上横跨上千
   像素，轨道于是被画成几段直线在顶点处硬折，而不是一段圆弧。

   这里解决两件事：
   1. 查找表：每条轨道按偏近点角均匀采 8192 点存成 Float64，之后取点只做
      Catmull-Rom 插值，不再逐点解开普勒方程（每帧重采样也负担得起）。
   2. 自适应步长：从离相机最近的点出发向两侧推进，步长取「屏幕投影长度不
      超过 targetPx」对应的世界长度，并封顶在远场步长（一个表项）。
      一小段长 L 的折线在屏幕上的长度 ≈ f·L·perp/d²（perp 为相机到该点切线
      的垂距，d 为相机到该点的距离），于是近处自动加密、远处自动回到 8192
      段的密度，顶点数只比远景多出一千来个。
   顶点一律写成「相对相机」的世界坐标：轨道线的模型矩阵是单位阵，
   modelViewMatrix 的平移分量等于 −R·相机位置（10² 量级），与同样量级的
   顶点坐标在 float32 里相消，贴近观察时误差会放大成整像素抖动；把折线
   对象的 position 设成相机位置后平移分量恒为 0，只剩旋转。
   ============================================================ */
import { TAU } from "./config.js";
import { orbitalPointAtE } from "./orbit-math.js";

// 查找表采样数。与远景折线段数一致，远场步长就是「一个表项」。
export const TABLE_N = 8192;

const _v = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
const _p = { x: 0, y: 0, z: 0 };

// 单侧推进的顶点数上限。远场每步一个表项，半圈最多 half 步；剩下的额度
// 留给近处的加密段，超出后强制回到远场步长，循环必然终止且折线始终闭合。
const MAX_SIDE = 8192;
const _back = new Float64Array(MAX_SIDE);
const _fwd = new Float64Array(MAX_SIDE);

/* 轨道查找表：n 个采样点（偏近点角均匀）+ 平均每表项对应的弧长 ds */
export function buildOrbitTable(cfg, T) {
  const n = TABLE_N;
  const tab = new Float64Array(n * 3);
  let per = 0;
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < n; i++) {
    orbitalPointAtE(cfg, (i / n) * TAU, _v, T);
    tab[i * 3] = _v.x; tab[i * 3 + 1] = _v.y; tab[i * 3 + 2] = _v.z;
    if (i > 0) per += Math.hypot(_v.x - px, _v.y - py, _v.z - pz);
    px = _v.x; py = _v.y; pz = _v.z;
  }
  per += Math.hypot(tab[0] - px, tab[1] - py, tab[2] - pz);
  return { tab, n, ds: per / n };
}

/* 表索引（可为小数、任意正负）处的世界坐标：Catmull-Rom 插值。
   圆轨道上误差 ≈ R·h³/8，h = 2π/8192 时远小于任何可见尺度。 */
export function sampleOrbit(tbl, idx, out) {
  const n = tbl.n, tab = tbl.tab;
  const w = ((idx % n) + n) % n;
  const i = Math.floor(w);
  const t = w - i;
  const a = ((i + n - 1) % n) * 3, b = i * 3;
  const c = ((i + 1) % n) * 3, d = ((i + 2) % n) * 3;
  const t2 = t * t, t3 = t2 * t;
  const w0 = -0.5 * t3 + t2 - 0.5 * t;
  const w1 = 1.5 * t3 - 2.5 * t2 + 1;
  const w2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
  const w3 = 0.5 * t3 - 0.5 * t2;
  out.x = w0 * tab[a] + w1 * tab[b] + w2 * tab[c] + w3 * tab[d];
  out.y = w0 * tab[a + 1] + w1 * tab[b + 1] + w2 * tab[c + 1] + w3 * tab[d + 1];
  out.z = w0 * tab[a + 2] + w1 * tab[b + 2] + w2 * tab[c + 2] + w3 * tab[d + 2];
  return out;
}

/* 轨道上离相机最近的点：返回 { idx（表索引，可为小数）, dist } */
export function nearestOnOrbit(tbl, cx, cy, cz) {
  const n = tbl.n, tab = tbl.tab;
  const d2 = (i) => {
    const j = (((i % n) + n) % n) * 3;
    const dx = tab[j] - cx, dy = tab[j + 1] - cy, dz = tab[j + 2] - cz;
    return dx * dx + dy * dy + dz * dz;
  };
  // 粗扫 → 细扫 → 抛物线细化，逐级把分辨率压到亚表项
  let best = 0, bestD = Infinity;
  const s1 = n >> 8;
  for (let i = 0; i < n; i += s1) {
    const d = d2(i);
    if (d < bestD) { bestD = d; best = i; }
  }
  for (let i = best - s1; i <= best + s1; i++) {
    const d = d2(i);
    if (d < bestD) { bestD = d; best = i; }
  }
  const y0 = d2(best - 1), y2 = d2(best + 1);
  const den = y0 - 2 * bestD + y2;
  const off = den > 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) : 0;
  return { idx: best + off, dist: Math.sqrt(bestD) };
}

/* 相机离轨道多近时，固定 8192 段的折线在屏幕上会超过 targetPx：
   最近点处 perp = d，投影长度 = f·ds/d，故 d < f·ds/targetPx 时需要重采样。 */
export function coarseThreshold(tbl, fPx, targetPx) {
  return (fPx * tbl.ds) / targetPx;
}

/* 规划一条闭合折线：把表索引序列写进 outIdx，返回顶点数。
   kappa = targetPx / fPx；首尾两个顶点落在同一轨道点上，天然闭合。 */
export function planAdaptive(tbl, cx, cy, cz, kappa, outIdx) {
  const n = tbl.n, tab = tbl.tab, ds = tbl.ds;
  const half = n / 2;
  // 近处加密段的额度：半圈远场最多用掉 half 步，剩下的给细分
  const fineBudget = MAX_SIDE - half;
  const { idx: ic } = nearestOnOrbit(tbl, cx, cy, cz);

  const march = (dir, arr) => {
    const end = ic + dir * half;
    let i = ic, c = 0;
    arr[c++] = i;
    while (dir > 0 ? i < end : i > end) {
      const j = ((Math.floor(i) % n) + n) % n;
      const t = i - Math.floor(i);
      const b = j * 3, c2 = ((j + 1) % n) * 3, a = ((j + n - 1) % n) * 3;
      // 位置用线性插值即可（只用于估距离），切线取前后表项差分
      const px = tab[b] + (tab[c2] - tab[b]) * t;
      const py = tab[b + 1] + (tab[c2 + 1] - tab[b + 1]) * t;
      const pz = tab[b + 2] + (tab[c2 + 2] - tab[b + 2]) * t;
      let tx = tab[c2] - tab[a], ty = tab[c2 + 1] - tab[a + 1], tz = tab[c2 + 2] - tab[a + 2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      const vx = cx - px, vy = cy - py, vz = cz - pz;
      const d2 = vx * vx + vy * vy + vz * vz;
      const dot = vx * tx + vy * ty + vz * tz;
      const perp = Math.sqrt(Math.max(d2 - dot * dot, 1e-30));
      // 屏幕投影长度 f·L·perp/d² ≤ targetPx  ⇒  L ≤ kappa·d²/perp
      let step = (kappa * d2 / perp) / ds;
      if (step > 1) step = 1;            // 远场封顶在一个表项
      if (step < 1e-9) step = 1e-9;      // 相机正好压在轨道上时步长会退化为 0
      if (c >= fineBudget) step = 1;     // 加密额度用尽，剩余部分按远场步长走完
      i += dir * step;
      if (dir > 0 ? i > end : i < end) i = end;
      arr[c++] = i;
    }
    return c;
  };

  const nb = march(-1, _back);
  const nf = march(1, _fwd);
  let c = 0;
  for (let k = nb - 1; k >= 1; k--) outIdx[c++] = _back[k];
  for (let k = 0; k < nf; k++) outIdx[c++] = _fwd[k];
  return c;
}

/* 把规划好的顶点写进 float32 缓冲，坐标相对相机（double 下相减后再舍入） */
export function fillCameraRelative(tbl, idxList, count, cx, cy, cz, out) {
  for (let k = 0; k < count; k++) {
    sampleOrbit(tbl, idxList[k], _p);
    out[k * 3] = _p.x - cx;
    out[k * 3 + 1] = _p.y - cy;
    out[k * 3 + 2] = _p.z - cz;
  }
}
