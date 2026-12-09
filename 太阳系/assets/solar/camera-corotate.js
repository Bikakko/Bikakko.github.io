/* ============================================================
   聚焦共转（纯数学，无 three 依赖，可在 Node 直接测试）

   聚焦一颗天体时，镜头每帧跟着它平移，但朝向若锁在惯性系上，
   「天体→太阳」的方向就会相对镜头整圈扫过——高速播放时太阳、轨道线、
   其他行星在画面里绕着转，看起来像镜头跟着天体一起公转。

   这里把镜头的观察方向锁在「随天体公转一起转」的参考系里：
   每帧取天体相对太阳的单位方向 u，把上一帧的 u 到本帧 u 的**最小旋转**
   施加到观察方向上。天体公转方向始终落在轨道面内，最小旋转的轴恒为轨道
   法向，所以整圈累积不会引入绕 u 的扭转（无 holonomy），观察方向相对
   轨道面的姿态与相位角都保持不变。
   ============================================================ */
import { MIN_PHI, MAX_PHI_UNDER } from "./camera-math.js";

const TWO_PI = Math.PI * 2;

/** 天体相对太阳的单位方向；退化（聚焦太阳本身 / 坐标重合 / 非有限值）返回 null */
export function sunDirection(body, sun) {
  const x = body.x - sun.x;
  const y = body.y - sun.y;
  const z = body.z - sun.z;
  const n = Math.hypot(x, y, z);
  if (!Number.isFinite(n) || n < 1e-6) return null;
  return { x: x / n, y: y / n, z: z / n };
}

/** 轨道相机的方位角/极角 → 单位方向（与 camera.js 的球坐标约定一致） */
export function anglesToDir(theta, phi) {
  const sp = Math.sin(phi);
  return { x: sp * Math.sin(theta), y: Math.cos(phi), z: sp * Math.cos(theta) };
}

/** 单位方向 → 方位角/极角 */
export function dirToAngles(v) {
  const y = Math.max(-1, Math.min(1, v.y));
  return { theta: Math.atan2(v.x, v.z), phi: Math.acos(y) };
}

/** 把 v 绕「a → b 的最小旋转」转动（Rodrigues）。a、b 必须是单位向量 */
export function rotateBetween(a, b, v) {
  const cx = a.y * b.z - a.z * b.y;
  const cy = a.z * b.x - a.x * b.z;
  const cz = a.x * b.y - a.y * b.x;
  const s = Math.hypot(cx, cy, cz);
  // 方向没变（或正好反向，最小旋转无定义）：保持不动
  if (!(s > 1e-12)) return { x: v.x, y: v.y, z: v.z };
  const kx = cx / s, ky = cy / s, kz = cz / s;
  const c = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  const kxvx = ky * v.z - kz * v.y;
  const kxvy = kz * v.x - kx * v.z;
  const kxvz = kx * v.y - ky * v.x;
  const kv = kx * v.x + ky * v.y + kz * v.z;
  return {
    x: v.x * c + kxvx * s + kx * kv * (1 - c),
    y: v.y * c + kxvy * s + ky * kv * (1 - c),
    z: v.z * c + kxvz * s + kz * kv * (1 - c),
  };
}

/** 把角度 a 归一到 ref 附近（±π），避免缓动时绕远路转一整圈 */
export function nearAngle(a, ref) {
  let d = a - ref;
  while (d > Math.PI) d -= TWO_PI;
  while (d < -Math.PI) d += TWO_PI;
  return ref + d;
}

/**
 * 聚焦共转的每帧推进。直接改写 view：
 *   view = { theta, phi, tTheta, tPhi, panOffset:{x,y,z} }
 * state = { prevU: null | {x,y,z}, target: 任意 }（target 变化时自动重置 prevU）
 * 返回本帧是否发生了旋转。
 *
 * panOffset 属于同一个参考系：右键盘面后若不一起转，行星会在屏幕上慢慢绕圈。
 */
export function coRotate(state, target, body, sun, view) {
  if (state.target !== target) {
    state.target = target;
    state.prevU = null;
  }
  const u = sunDirection(body, sun);
  if (!u) { state.prevU = null; return false; }   // 聚焦太阳本身：没有公转可跟

  const prev = state.prevU;
  state.prevU = u;
  if (!prev) return false;                          // 聚焦后的第一帧：只记录基准

  const cur = rotateBetween(prev, u, anglesToDir(view.theta, view.phi));
  const tgt = rotateBetween(prev, u, anglesToDir(view.tTheta, view.tPhi));
  const a = dirToAngles(cur);
  const b = dirToAngles(tgt);

  view.theta = a.theta;
  view.phi = Math.min(MAX_PHI_UNDER, Math.max(MIN_PHI, a.phi));
  view.tTheta = nearAngle(b.theta, view.theta);
  view.tPhi = Math.min(MAX_PHI_UNDER, Math.max(MIN_PHI, b.phi));

  const p = rotateBetween(prev, u, view.panOffset);
  view.panOffset.x = p.x;
  view.panOffset.y = p.y;
  view.panOffset.z = p.z;
  return true;
}
