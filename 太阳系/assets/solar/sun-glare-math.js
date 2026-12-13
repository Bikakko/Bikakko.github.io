/* ============================================================
   太阳系 · Solar · 太阳远景眩光的屏幕计算（纯函数，无 three 依赖）
   - glareWeight：按日面在屏幕上的像素半径决定眩光开多大（近景必须为 0）
   - glareScale：按距离给眩光一个缓慢收缩的尺度（1 AU 处为 1；里程碑外观）
   - glareFlux：按距离给眩光一个 1/d² 的幅度（1 AU 处为 1；写实外观）
   - sunVisibility：日面被前景天体遮挡后还剩多少可见（解析球体，不做射线求交）
   ============================================================ */
import { AU_UNIT } from "./config.js";

/* ---------- 远近权重 ----------
   以「日面半径在屏幕上的像素数」为准而不是距离：眩光本身是按像素画的，
   同样一段距离在不同视口高度下日面大小不同，像素口径才与观感一致。
   聚焦太阳时取景距离约 11 R☉，日面半径 ≈ 屏高的 1/10（1080p 下约 108px），
   远大于 NONE_PX，所以近景外观一个字都不变。 */
export const GLARE_FULL_PX = 6;    // ≤ 6px：眩光全开（日面已缩成一个光点）
export const GLARE_NONE_PX = 48;   // ≥ 48px：眩光完全消失（日面是可分辨的圆盘）

export function glareWeight(discPx) {
  // 非有限值（相机在日心、NaN）一律按不可见处理，绝不把 NaN 写进 uniform
  if (!Number.isFinite(discPx)) return 0;
  const t = (discPx - GLARE_FULL_PX) / (GLARE_NONE_PX - GLARE_FULL_PX);
  const c = Math.min(1, Math.max(0, t));
  return 1 - c * c * (3 - 2 * c);
}

/* ---------- 距离尺度 ----------
   真实相机里，眩光半径不随距离线性缩小：点源的光通量按 1/d² 衰减，而
   幂律翼的 PSF 在阈值处的半径只按 d^(−2/k) 收缩（k≈3 → d^(−2/3)）。
   屏幕显示还要保证「从海王星看也是极亮的恒星」，所以压缩得更狠：
   取 d^(−0.15)，1 AU → 1，水星 0.39 AU → 1.15，海王星 30 AU → 0.60，
   全景 92 AU → 0.51。 */
export const GLARE_SCALE_EXP = 0.15;
export const GLARE_SCALE_MIN = 0.5;
export const GLARE_SCALE_MAX = 1.4;

export function glareScale(distUnits) {
  if (!Number.isFinite(distUnits) || distUnits <= 0) return GLARE_SCALE_MAX;
  const s = Math.pow(AU_UNIT / distUnits, GLARE_SCALE_EXP);
  return Math.min(GLARE_SCALE_MAX, Math.max(GLARE_SCALE_MIN, s));
}

/* ---------- 光通量（写实外观用） ----------
   固定曝光的线性传感器上，点源的像 = 光通量 × PSF。太阳的光通量按 1/d² 衰减，
   PSF 的形状不随距离变；于是过曝区半径按 F^(1/2β) = d^(-1/β) 收缩（β=1.7 →
   d^-0.59），外晕亮度直接按 1/d² 变暗。贴近太阳时光通量无上限，封顶在
   GLARE_FLUX_MAX（对应的距离处眩光权重已经接近 0）。 */
export const GLARE_FLUX_MAX = 400;

export function glareFlux(distUnits) {
  if (!Number.isFinite(distUnits) || distUnits <= 0) return GLARE_FLUX_MAX;
  return Math.min(GLARE_FLUX_MAX, (AU_UNIT / distUnits) ** 2);
}

/* ---------- 面片尺寸 ----------
   半边长（CSS 像素）：外晕按尺度画，日面可分辨时再按日面半径放大，
   让晕圈始终罩得住日面。 */
export const GLARE_QUAD_PX = 200;
export const GLARE_QUAD_DISC = 3;

export function glareQuadPx(scale, discPx) {
  return GLARE_QUAD_PX * scale + GLARE_QUAD_DISC * discPx;
}

/* ---------- 遮挡 ----------
   bodies：[{ pos: {x,y,z}, radius }]，世界坐标。
   对每个在太阳之前的天体，取「日心方向」与「天体心方向」的角距 sep、
   天体角半径 aB、日面角半径 aS：
     sep ≥ aB + aS → 完全可见；sep ≤ aB − aS → 完全被掩；中间按日面直径线性过渡。
   softRad 是过渡带角宽的下限：日面远到不足几个像素时（2·aS 极小），
   仍按 softRad 淡出，避免太阳一滑到天体边缘后面眩光就在一帧内消失。 */
export function sunVisibility(cam, sun, sunRadius, bodies, softRad = 0) {
  const sx = sun.x - cam.x, sy = sun.y - cam.y, sz = sun.z - cam.z;
  const ds = Math.hypot(sx, sy, sz);
  if (!(ds > 0)) return 0;                       // 相机在日心
  const aS = Math.asin(Math.min(1, sunRadius / ds));
  // softRad 非有限或为负时按 0 处理，绝不让 NaN 顺着 uniform 进着色器
  const width = Math.max(2 * aS, Number.isFinite(softRad) && softRad > 0 ? softRad : 0);
  let vis = 1;
  for (const b of bodies) {
    const bx = b.pos.x - cam.x, by = b.pos.y - cam.y, bz = b.pos.z - cam.z;
    const db = Math.hypot(bx, by, bz);
    if (!(db > 0) || db >= ds) continue;         // 天体在太阳之后：不遮挡
    if (db <= b.radius) return 0;                // 相机在天体内部（正常操作到不了）
    // 角距用叉积/点积的 atan2 求，小角度下比 acos 稳
    const cx = sy * bz - sz * by;
    const cy = sz * bx - sx * bz;
    const cz = sx * by - sy * bx;
    const sep = Math.atan2(Math.hypot(cx, cy, cz), sx * bx + sy * by + sz * bz);
    const aB = Math.asin(Math.min(1, b.radius / db));
    if (width <= 0) {
      if (sep <= aB) return 0;
      continue;
    }
    const t = Math.min(1, Math.max(0, 0.5 + (sep - aB) / width));
    vis *= t * t * (3 - 2 * t);
  }
  return vis;
}
