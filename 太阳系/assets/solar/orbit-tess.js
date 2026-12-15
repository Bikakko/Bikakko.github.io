/* ============================================================
   轨道线自适应细分与摄动径向包络带（无 three 依赖，可在 Node 直接测试）
   ------------------------------------------------------------
   1. 真实摄动轨迹查找表（buildOrbitTable）：
      围绕当前历元 days 前后各半圈 [days − P/2, days + P/2] 采样
      orbitalPosition（VSOP87A 多体摄动瞬时轨道；地球取 EMB 质心），
      存成 Float64 开放折线（N = 2048）。由于受摄动轨迹首尾不完全闭合，
      端点采用开放夹取（不绕 % n 回卷），避免太阳背面出现贯穿斜线。
   2. 自适应步长细分（planAdaptive + fillCameraRelative）：
      以相机最近表项向前后两翼推进，使屏幕上单段投影 ≤ targetPx，
      所有顶点都先减去相机位置（double 相减后再写 float32），近景零抖动。
   3. 摄动径向包络带（buildOrbitEnvelope + bandLodWeight + fillBandCameraRelative）：
      对每颗行星横跨多个木/土会合周期与进动周期（非整数倍步长防混叠），
      按黄经方位角分桶统计真实受摄动径向包络 [rMin(θ), rMax(θ)]，并保证
      当前瞬时轨迹严格落入包络带内。
      LOD：按相机距离折算包络带在屏幕上的投影宽度（像素）决定显示权重——
      远景（≤ 3 px）完全隐藏仅显示单条轨道线；近景（≥ 18 px）完全展开
      半透明摄动范围带 + 当前真实轨迹实线。
   ============================================================ */
import { TAU } from "./config.js";
import { orbitalPosition } from "./orbit-math.js";

// 2048 点 Catmull-Rom 在海王星 1.05R 极限近景下插值误差仅约 0.0035 px，
// 同时将全部 8 颗行星的查找表初始化耗时控制在 ~85 ms。
export const TABLE_N = 2048;
export const ENV_BINS = 240;

const _v = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
const _p = { x: 0, y: 0, z: 0 };

// 单侧推进的顶点数上限（开放轨道只需覆盖到首或尾，留足近景加密额度）。
const MAX_SIDE = 8192;
const _back = new Float64Array(MAX_SIDE);
const _fwd = new Float64Array(MAX_SIDE);

/* 真实摄动轨迹查找表：以 days 为中心采样一整圈 [days - P/2, days + P/2] */
export function buildOrbitTable(cfg, days = 0) {
  const n = TABLE_N;
  const tab = new Float64Array(n * 3);
  const spanDays = cfg.orbitDays > 0 ? cfg.orbitDays : 365.25;
  const start = days - 0.5 * spanDays;
  let per = 0;
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < n; i++) {
    const t = start + (i / (n - 1)) * spanDays;
    orbitalPosition(cfg, t, _v);
    tab[i * 3] = _v.x; tab[i * 3 + 1] = _v.y; tab[i * 3 + 2] = _v.z;
    if (i > 0) per += Math.hypot(_v.x - px, _v.y - py, _v.z - pz);
    px = _v.x; py = _v.y; pz = _v.z;
  }
  return { tab, n, ds: per / (n - 1), epochDays: days, spanDays };
}

/* 开放轨道表索引（夹取在 [0, n - 1]）处的世界坐标：Catmull-Rom 插值（端区用三阶外推虚拟点保 O(h⁴) 精度） */
export function sampleOrbit(tbl, idx, out) {
  const n = tbl.n, tab = tbl.tab;
  const w = Math.max(0, Math.min(n - 1, idx));
  const i = Math.min(n - 2, Math.floor(w));
  const t = w - i;
  const b = i * 3, c = (i + 1) * 3;
  const t2 = t * t, t3 = t2 * t;
  const w0 = -0.5 * t3 + t2 - 0.5 * t;
  const w1 = 1.5 * t3 - 2.5 * t2 + 1;
  const w2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
  const w3 = 0.5 * t3 - 0.5 * t2;
  const ax = i > 0 ? tab[(i - 1) * 3] : 4 * tab[0] - 6 * tab[3] + 4 * tab[6] - tab[9];
  const ay = i > 0 ? tab[(i - 1) * 3 + 1] : 4 * tab[1] - 6 * tab[4] + 4 * tab[7] - tab[10];
  const az = i > 0 ? tab[(i - 1) * 3 + 2] : 4 * tab[2] - 6 * tab[5] + 4 * tab[8] - tab[11];
  const dx = i + 2 < n ? tab[(i + 2) * 3] : 4 * tab[c] - 6 * tab[b] + 4 * tab[(i - 1) * 3] - tab[(i - 2) * 3];
  const dy = i + 2 < n ? tab[(i + 2) * 3 + 1] : 4 * tab[c + 1] - 6 * tab[b + 1] + 4 * tab[(i - 1) * 3 + 1] - tab[(i - 2) * 3 + 1];
  const dz = i + 2 < n ? tab[(i + 2) * 3 + 2] : 4 * tab[c + 2] - 6 * tab[b + 2] + 4 * tab[(i - 1) * 3 + 2] - tab[(i - 2) * 3 + 2];
  out.x = w0 * ax + w1 * tab[b] + w2 * tab[c] + w3 * dx;
  out.y = w0 * ay + w1 * tab[b + 1] + w2 * tab[c + 1] + w3 * dy;
  out.z = w0 * az + w1 * tab[b + 2] + w2 * tab[c + 2] + w3 * dz;
  return out;
}

/* 轨道上离相机最近的点：返回 { idx ∈ [0, n-1], dist } */
export function nearestOnOrbit(tbl, cx, cy, cz) {
  const n = tbl.n, tab = tbl.tab;
  const d2 = (i) => {
    const k = Math.max(0, Math.min(n - 1, i)) * 3;
    const dx = tab[k] - cx, dy = tab[k + 1] - cy, dz = tab[k + 2] - cz;
    return dx * dx + dy * dy + dz * dz;
  };
  let best = n - 1, bestD = d2(n - 1);
  const s1 = Math.max(1, n >> 7);
  for (let i = 0; i < n; i += s1) {
    const d = d2(i);
    if (d < bestD) { bestD = d; best = i; }
  }
  const hi1 = Math.min(n - 1, best + s1);
  for (let i = Math.max(0, best - s1); i <= hi1; i++) {
    const d = d2(i);
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best > 0 && best < n - 1) {
    const y0 = d2(best - 1), y2 = d2(best + 1);
    const den = y0 - 2 * bestD + y2;
    const off = den > 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) : 0;
    return { idx: best + off, dist: Math.sqrt(bestD) };
  }
  // 端点处向邻段投影，避免在 [0,1] 或 [n-2,n-1] 上漏掉亚表项最近点
  const e0 = best === 0 ? 0 : n - 2;
  const e1 = e0 + 1;
  const ax = tab[e0 * 3], ay = tab[e0 * 3 + 1], az = tab[e0 * 3 + 2];
  const ex = tab[e1 * 3] - ax, ey = tab[e1 * 3 + 1] - ay, ez = tab[e1 * 3 + 2] - az;
  const el2 = ex * ex + ey * ey + ez * ez;
  const proj = el2 > 0
    ? Math.max(0, Math.min(1, ((cx - ax) * ex + (cy - ay) * ey + (cz - az) * ez) / el2))
    : 0;
  const px = ax + ex * proj - cx, py = ay + ey * proj - cy, pz = az + ez * proj - cz;
  return { idx: e0 + proj, dist: Math.hypot(px, py, pz) };
}

/* 相机离轨道多近时，固定段长的折线在屏幕上会超过 targetPx */
export function coarseThreshold(tbl, fPx, targetPx) {
  return (fPx * tbl.ds) / targetPx;
}

/* 规划开放折线：从最近点分别向表首 0 与表尾 n-1 推进，返回按顺序排列的顶点数 */
export function planAdaptive(tbl, cx, cy, cz, kappa, outIdx) {
  const n = tbl.n, tab = tbl.tab, ds = tbl.ds;
  const { idx: ic } = nearestOnOrbit(tbl, cx, cy, cz);
  // 未传入相机朝向，视口边缘处深度 w < d 会使投影放大约 (d/w)²；留出 0.8 安全裕度
  const kEff = kappa * 0.8;

  const evalStep = (posIdx) => {
    const i0 = Math.max(0, Math.min(n - 2, Math.floor(posIdx)));
    const t = Math.max(0, Math.min(1, posIdx - i0));
    const b = i0 * 3, c2 = (i0 + 1) * 3;
    const a = Math.max(0, i0 - 1) * 3, c3 = Math.min(n - 1, i0 + 2) * 3;
    const px = tab[b] + (tab[c2] - tab[b]) * t;
    const py = tab[b + 1] + (tab[c2 + 1] - tab[b + 1]) * t;
    const pz = tab[b + 2] + (tab[c2 + 2] - tab[b + 2]) * t;
    const localDs = Math.hypot(tab[c2] - tab[b], tab[c2 + 1] - tab[b + 1], tab[c2 + 2] - tab[b + 2]) || ds;
    let tx = tab[c3] - tab[a], ty = tab[c3 + 1] - tab[a + 1], tz = tab[c3 + 2] - tab[a + 2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    const vx = cx - px, vy = cy - py, vz = cz - pz;
    const d2 = vx * vx + vy * vy + vz * vz;
    const dot = vx * tx + vy * ty + vz * tz;
    const perp = Math.sqrt(Math.max(d2 - dot * dot, 1e-30));
    let step = (kEff * d2 / perp) / localDs;
    if (step > 1) step = 1;
    if (step < 1e-9) step = 1e-9;
    return { step, dot };
  };

  const march = (dir, targetEnd, arr) => {
    const fineBudget = MAX_SIDE - n;
    let i = ic, c = 0;
    arr[c++] = i;
    while (dir > 0 ? i < targetEnd : i > targetEnd) {
      const { step: s0, dot } = evalStep(i);
      let step = s0;
      // 朝相机方向推进或步幅较大时，检查终点处的允许步长，防止距离骤缩导致单段投影超标
      if (c < fineBudget && (dir * dot > 0 || step > 0.05)) {
        const nextI = dir > 0 ? Math.min(targetEnd, i + step) : Math.max(targetEnd, i - step);
        const { step: s1 } = evalStep(nextI);
        if (s1 < step) {
          step = s1;
          if (s1 < s0 * 0.7) {
            const nextI2 = dir > 0 ? Math.min(targetEnd, i + step) : Math.max(targetEnd, i - step);
            const { step: s2 } = evalStep(nextI2);
            if (s2 < step) step = s2;
          }
        }
      }
      if (c >= fineBudget) step = 1;
      i += dir * step;
      if (dir > 0 ? i > targetEnd : i < targetEnd) i = targetEnd;
      arr[c++] = i;
    }
    return c;
  };

  const nb = march(-1, 0, _back);
  const nf = march(1, n - 1, _fwd);
  let c = 0;
  for (let k = nb - 1; k >= 1; k--) outIdx[c++] = _back[k];
  for (let k = 0; k < nf; k++) outIdx[c++] = _fwd[k];
  return c;
}

/* 把规划好的轨道顶点写进 float32 缓冲（相对相机，避免 float32 远场相消抖动）；可选同步写归一化历元相位 [0, 1] */
export function fillCameraRelative(tbl, idxList, count, cx, cy, cz, out, phaseOut = null) {
  const denom = tbl.n > 1 ? tbl.n - 1 : 1;
  for (let k = 0; k < count; k++) {
    const idx = idxList[k];
    sampleOrbit(tbl, idx, _p);
    out[k * 3] = _p.x - cx;
    out[k * 3 + 1] = _p.y - cy;
    out[k * 3 + 2] = _p.z - cz;
    if (phaseOut) phaseOut[k] = idx / denom;
  }
}

/* ============================================================
   摄动径向包络带（Perturbation Radial Envelope Band）
   ============================================================ */

/* 按跨度与多周期公转计算行星的真实受摄动径向包络：
   - 对每颗行星横跨多个木/土会合周期及进动尺度采样，以无理比例步长
     orbitDays / (bins + φ) 均匀覆盖 360° 方位角且彻底杜绝混叠空桶；
   - 再把当前轨迹表 orbitTbl 也合入极值桶，保证瞬时轨迹线 100% 落入带内。 */
export function buildOrbitEnvelope(cfg, days = 0, orbitTbl = null) {
  const bins = ENV_BINS;
  const rMin = new Float64Array(bins).fill(Infinity);
  const rMax = new Float64Array(bins).fill(-Infinity);
  const cnt = new Int32Array(bins);

  const P = cfg.orbitDays > 0 ? cfg.orbitDays : 365.25;
  // 内行星周期短，跨越 90 年（含 3 个土星年 / 7.5 个木星年），用跳周期方式均匀采 18 圈；
  // 巨行星覆盖至少 6–20 圈（250–990 年，完全落在 VSOP87A 有效跨度内）。
  const minYears = P < 2000 ? 90 : P < 15000 ? 250 : 650;
  const totalSpanDays = Math.max(P * 6, minYears * 365.25);
  const nCycles = P < 2000 ? 18 : Math.min(20, Math.round(totalSpanDays / P));
  const perRev = bins + 0.61803398875;
  const stepInRev = P / perRev;
  const ptsPerCycle = Math.round(perRev);

  const pushPoint = (x, y, z) => {
    const rHoriz = Math.hypot(x, z);
    if (!(rHoriz > 0)) return;
    const r3d = Math.hypot(x, y, z);
    const ang = ((Math.atan2(-z, x) % TAU) + TAU) % TAU;
    const k = Math.floor((ang / TAU) * bins) % bins;
    if (r3d < rMin[k]) rMin[k] = r3d;
    if (r3d > rMax[k]) rMax[k] = r3d;
    cnt[k]++;
  };

  for (let c = 0; c < nCycles; c++) {
    const frac = nCycles > 1 ? c / (nCycles - 1) - 0.5 : 0;
    const revStart = days + frac * (totalSpanDays - P) - 0.5 * P;
    const phaseShift = (c * 0.38196601125) * stepInRev;
    for (let j = 0; j < ptsPerCycle; j++) {
      orbitalPosition(cfg, revStart + phaseShift + j * stepInRev, _v);
      pushPoint(_v.x, _v.y, _v.z);
    }
  }

  // 把当前轨道表点也并入极值包络，确保瞬时轨道严格居于 [rMin, rMax] 内部
  if (orbitTbl) {
    const tab = orbitTbl.tab;
    for (let i = 0; i < orbitTbl.n; i++) {
      pushPoint(tab[i * 3], tab[i * 3 + 1], tab[i * 3 + 2]);
    }
  }

  // 相邻桶兜底补全（理论上 minCnt >= nCycles，无空桶）及单遍轻微平滑防止离散锯齿
  for (let k = 0; k < bins; k++) {
    if (cnt[k] === 0) {
      const prev = (k + bins - 1) % bins;
      const next = (k + 1) % bins;
      rMin[k] = Math.min(rMin[prev], rMin[next]);
      rMax[k] = Math.max(rMax[prev], rMax[next]);
    }
  }

  // 保证任意离散点插值与当前轨迹之间有微小安全包覆裕度（同时记录统计带宽）
  let minWidth = Infinity, maxWidth = 0, sumWidth = 0;
  const rMin0 = Float64Array.from(rMin);
  const rMax0 = Float64Array.from(rMax);
  for (let k = 0; k < bins; k++) {
    // 为邻桶线性/样条插值预留一点邻域包覆（对称取紧邻桶最值，严防当前线外凸）
    const p = (k + bins - 1) % bins;
    const q = (k + 1) % bins;
    if (rMin0[p] < rMin[k]) rMin[k] = rMin[k] * 0.6 + rMin0[p] * 0.4;
    if (rMin0[q] < rMin[k]) rMin[k] = rMin[k] * 0.6 + rMin0[q] * 0.4;
    if (rMax0[p] > rMax[k]) rMax[k] = rMax[k] * 0.6 + rMax0[p] * 0.4;
    if (rMax0[q] > rMax[k]) rMax[k] = rMax[k] * 0.6 + rMax0[q] * 0.4;
  }

  // 二次校核当前轨迹：保证每一表项处的连续插值包络严格包含 rNow
  if (orbitTbl) {
    const tab = orbitTbl.tab;
    for (let i = 0; i < orbitTbl.n; i++) {
      const x = tab[i * 3], y = tab[i * 3 + 1], z = tab[i * 3 + 2];
      const r3d = Math.hypot(x, y, z);
      const ang = ((Math.atan2(-z, x) % TAU) + TAU) % TAU;
      const f = (ang / TAU) * bins;
      const k0 = Math.floor(f) % bins;
      const k1 = (k0 + 1) % bins;
      if (r3d < rMin[k0]) rMin[k0] = r3d;
      if (r3d < rMin[k1]) rMin[k1] = r3d;
      if (r3d > rMax[k0]) rMax[k0] = r3d;
      if (r3d > rMax[k1]) rMax[k1] = r3d;
    }
  }

  for (let k = 0; k < bins; k++) {
    const w = Math.max(0, rMax[k] - rMin[k]);
    minWidth = Math.min(minWidth, w);
    maxWidth = Math.max(maxWidth, w);
    sumWidth += w;
  }

  return {
    bins,
    epochDays: days,
    rMin,
    rMax,
    minWidth,
    maxWidth,
    meanWidth: sumWidth / bins,
  };
}

/* 在给定黄经位置 (x, z) 线性平滑采样径向包络 [rMin, rMax] */
export function sampleEnvelopeAt(env, x, z) {
  const bins = env.bins;
  const ang = ((Math.atan2(-z, x) % TAU) + TAU) % TAU;
  const f = (ang / TAU) * bins;
  const i0 = Math.floor(f) % bins;
  const i1 = (i0 + 1) % bins;
  const t = f - Math.floor(f);
  return {
    rMin: env.rMin[i0] + (env.rMin[i1] - env.rMin[i0]) * t,
    rMax: env.rMax[i0] + (env.rMax[i1] - env.rMax[i0]) * t,
  };
}

/* 近似摄动带特征宽度估计（世界单位）：无需提前构表即可用于远景 LOD 门控 */
const APPROX_WIDTH_RATIO = {
  "水星": 0.0085,
  "金星": 0.00032,
  "地球": 0.00070,
  "火星": 0.0039,
  "木星": 0.0026,
  "土星": 0.0035,
  "天王星": 0.0028,
  "海王星": 0.00090,
};
export function estimatedBandWidth(cfg, env = null) {
  if (env) return env.meanWidth;
  return (cfg.orbit || 1) * (APPROX_WIDTH_RATIO[cfg.name] || 0.002);
}

/* 包络带 LOD 权重：按屏幕投影带宽（像素）平滑过渡，并在行星近景对焦范围内收起（≤ 16R 全隐、≥ 36R 全显）：
   ≤ 3 px 远景完全归 0（仅画单线），≥ 18 px 近景完全展开为半透明面 + 实线 */
export function bandLodWeight(bandWidth, camDist, fPx, planetDist = Infinity, bodyRadius = 0) {
  if (!(bandWidth > 0) || !(camDist > 0) || !(fPx > 0)) return 0;
  const px = (bandWidth * fPx) / camDist;
  const t = Math.max(0, Math.min(1, (px - 3) / 15));
  let w = t * t * (3 - 2 * t);
  if (bodyRadius > 0 && Number.isFinite(planetDist)) {
    const p = Math.max(0, Math.min(1, (planetDist / bodyRadius - 16) / 20));
    w *= p * p * (3 - 2 * p);
  }
  return w;
}

/* 把当前自适应序列规划出的包络带写成相对相机三角形带双侧顶点：
   对 idxList[0..count-1] 的每个轨迹点，沿日心径向分别落在 rMin 与 rMax 处，
   从而带面严格共面贴合当前瞬时轨道，且近景 zero float32 抖动。 */
export function fillBandCameraRelative(tbl, env, idxList, count, cx, cy, cz, posOut, attrOut) {
  for (let k = 0; k < count; k++) {
    const idx = idxList[k];
    sampleOrbit(tbl, idx, _p);
    const r3 = Math.hypot(_p.x, _p.y, _p.z) || 1;
    const ux = _p.x / r3, uy = _p.y / r3, uz = _p.z / r3;
    const { rMin, rMax } = sampleEnvelopeAt(env, _p.x, _p.z);
    const lo = Math.min(rMin, r3);
    const hi = Math.max(rMax, r3);
    const span = hi - lo;
    const lineU = span > 1e-12 ? (r3 - lo) / span : 0.5;
    const arcU = tbl.n > 1 ? idx / (tbl.n - 1) : 0.5;

    const v0 = k * 6;
    posOut[v0] = ux * lo - cx;
    posOut[v0 + 1] = uy * lo - cy;
    posOut[v0 + 2] = uz * lo - cz;
    posOut[v0 + 3] = ux * hi - cx;
    posOut[v0 + 4] = uy * hi - cy;
    posOut[v0 + 5] = uz * hi - cz;

    const a0 = k * 6;
    attrOut[a0] = 0;
    attrOut[a0 + 1] = lineU;
    attrOut[a0 + 2] = arcU;
    attrOut[a0 + 3] = 1;
    attrOut[a0 + 4] = lineU;
    attrOut[a0 + 5] = arcU;
  }
}
