/* ============================================================
   太阳系 · Solar · 太阳远景眩光的屏幕计算（纯函数，无 three 依赖）
   - glareWeight：按日面在屏幕上的像素半径决定眩光开多大（近景必须为 0）
   - glareScale：按距离给眩光一个缓慢收缩的尺度（1 AU 处为 1；里程碑外观）
   - glareFlux / glareSurfaceFlux：1 AU 处为 1 的光通量 / 面亮度（写实外观）
   - circleOverlapArea / sunVisibility：精确双圆相交面积遮挡（兼容掩食与凌日）
   - projectOccluders / computeSolarExposure：把遮挡体投影到屏幕并采样露出日面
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

/* ---------- 光通量与面亮度（写实外观用） ----------
   太阳总辐照度按 1/d² 衰减（1 AU 处为 1）；贴近太阳时无上限，封顶在
   GLARE_FLUX_MAX（对应的距离处眩光权重已经接近 0）。
   而对于「可分辨的日面边缘溢光」，物理上是光球恒定面亮度 × 孔径卷积，
   日面较大时边缘亮度不应随 1/d² 无限暴涨，故面亮度因子在 1 AU 处为 1、
   贴近时平滑饱和到 2（2 * F / (1 + F)），远离时退化为 ~2F。 */
export const GLARE_FLUX_MAX = 400;

export function glareFlux(distUnits) {
  if (!Number.isFinite(distUnits) || distUnits <= 0) return GLARE_FLUX_MAX;
  return Math.min(GLARE_FLUX_MAX, (AU_UNIT / distUnits) ** 2);
}

export function glareSurfaceFlux(flux) {
  if (!Number.isFinite(flux) || flux <= 0) return 0;
  return (2 * flux) / (1 + flux);
}

/* ---------- 面片尺寸 ----------
   半边长（CSS 像素）：外晕按尺度画，日面可分辨时再按日面半径放大，
   让晕圈始终罩得住日面。 */
export const GLARE_QUAD_PX = 250;
export const GLARE_QUAD_DISC = 3;

export function glareQuadPx(scale, discPx) {
  return GLARE_QUAD_PX * scale + GLARE_QUAD_DISC * discPx;
}

/* ---------- 双圆相交面积与精确日面可见度 ----------
   解决旧线性过渡在「小行星凌日（aB < aS）」时把整个太阳误压暗 >50% 的问题，
   同时完整覆盖掩食（aB ≥ aS）与次像素柔和边缘（softRad）。 */
export function circleOverlapArea(r1, r2, d) {
  if (!(r1 > 0) || !(r2 > 0) || !(d >= 0)) return 0;
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) {
    const rMin = Math.min(r1, r2);
    return Math.PI * rMin * rMin;
  }
  const clamp = (x) => Math.min(1, Math.max(-1, x));
  const a1 = Math.acos(clamp((d * d + r1 * r1 - r2 * r2) / (2 * d * r1)));
  const a2 = Math.acos(clamp((d * d + r2 * r2 - r1 * r1) / (2 * d * r2)));
  const term = Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  return r1 * r1 * a1 + r2 * r2 * a2 - 0.5 * Math.sqrt(term);
}

/* ---------- 遮挡（支持扁球行星） ----------
   bodies：[{ pos: {x,y,z}, radius, eqRadius?, polarRatio?, pole? }]，世界坐标。
   扁球体沿自转极轴 u 拉伸 1/s（s = 极/赤道）即还原为半径 eqRadius 的球体：
   赤道方向角半径取 eqRadius、极区取 s·eqRadius，中间纬度按精确椭球轮廓过渡。 */
export function sunVisibility(cam, sun, sunRadius, bodies, softRad = 0) {
  const sx = sun.x - cam.x, sy = sun.y - cam.y, sz = sun.z - cam.z;
  const ds = Math.hypot(sx, sy, sz);
  if (!(ds > 0)) return 0;                       // 相机在日心
  const aS = Math.asin(Math.min(1, sunRadius / ds));
  const soft = Number.isFinite(softRad) && softRad > 0 ? softRad : 0;
  let vis = 1;
  for (const b of bodies) {
    const bx = b.pos.x - cam.x, by = b.pos.y - cam.y, bz = b.pos.z - cam.z;
    const db = Math.hypot(bx, by, bz);
    if (!(db > 0) || db >= ds) continue;         // 天体在太阳之后：不遮挡

    const s = b.polarRatio > 0 && b.polarRatio < 1 && b.pole ? b.polarRatio : 1;
    const eqR = b.eqRadius > 0 ? b.eqRadius : b.radius;

    let vsx = sx, vsy = sy, vsz = sz;
    let vbx = bx, vby = by, vbz = bz;
    let aSEff = aS;

    if (s < 1) {
      const ux = b.pole.x, uy = b.pole.y, uz = b.pole.z;
      const k = 1 / s - 1;
      const bDot = bx * ux + by * uy + bz * uz;
      vbx = bx + k * bDot * ux;
      vby = by + k * bDot * uy;
      vbz = bz + k * bDot * uz;
      const sDot = sx * ux + sy * uy + sz * uz;
      vsx = sx + k * sDot * ux;
      vsy = sy + k * sDot * uy;
      vsz = sz + k * sDot * uz;

      // 沿日心→天体边缘法向 m 估算日面圆盘在拉伸空间中的有效张角
      const sHatX = sx / ds, sHatY = sy / ds, sHatZ = sz / ds;
      const bHatX = bx / db, bHatY = by / db, bHatZ = bz / db;
      const bsDot = bHatX * sHatX + bHatY * sHatY + bHatZ * sHatZ;
      const mx = bHatX - bsDot * sHatX;
      const my = bHatY - bsDot * sHatY;
      const mz = bHatZ - bsDot * sHatZ;
      const mLen = Math.hypot(mx, my, mz);
      if (mLen > 1e-9) {
        const mu = (mx * ux + my * uy + mz * uz) / mLen;
        aSEff = aS * Math.sqrt(1 + (1 / (s * s) - 1) * mu * mu);
      }
    }

    const dbS = Math.hypot(vbx, vby, vbz);
    if (dbS <= eqR) return 0;                    // 相机在天体内部（正常操作到不了）

    const cx = vsy * vbz - vsz * vby;
    const cy = vsz * vbx - vsx * vbz;
    const cz = vsx * vby - vsy * vbx;
    const sep = Math.atan2(Math.hypot(cx, cy, cz), vsx * vbx + vsy * vby + vsz * vbz);
    const aB = Math.asin(Math.min(1, eqR / dbS));
    const rS = aB >= aSEff ? Math.min(aB, Math.max(aSEff, soft * 0.5)) : aSEff;
    if (rS <= 0) {
      if (sep <= aB) return 0;
      continue;
    }
    const occ = circleOverlapArea(rS, aB, sep) / (Math.PI * rS * rS);
    vis *= Math.max(0, Math.min(1, 1 - occ));
  }
  return vis;
}

/* ---------- 遮挡体投影到日面像素平面（含扁球投影椭圆） ----------
   输入相机正交基（right, up, forward，均为单位向量）与焦距像素 focalPx = (viewH/2)/tan(fov/2)。
   返回太阳之前且落入 maxDistPx 范围内的天体：[{ ox, oy, rPx, dist, ux, uy, sApp }]，
   坐标与 sun-glare 片元里的 vPx 一致（以日心为原点、+x 右、+y 上，CSS 像素）。 */
export function projectOccluders(camPos, right, up, forward, focalPx, sunPos, bodies, maxDistPx) {
  if (!(focalPx > 0)) return [];
  const sx = sunPos.x - camPos.x, sy = sunPos.y - camPos.y, sz = sunPos.z - camPos.z;
  const ds = Math.hypot(sx, sy, sz);
  if (!(ds > 0)) return [];
  const sFwd = sx * forward.x + sy * forward.y + sz * forward.z;
  if (!(sFwd > 0)) return [];
  const sX = ((sx * right.x + sy * right.y + sz * right.z) / sFwd) * focalPx;
  const sY = ((sx * up.x + sy * up.y + sz * up.z) / sFwd) * focalPx;

  const out = [];
  for (const b of bodies) {
    const bx = b.pos.x - camPos.x, by = b.pos.y - camPos.y, bz = b.pos.z - camPos.z;
    const db = Math.hypot(bx, by, bz);
    if (!(db > 0) || db >= ds) continue;
    const eqR = b.eqRadius > 0 ? b.eqRadius : b.radius;
    if (db <= eqR) {
      out.push({ ox: 0, oy: 0, rPx: 1e6, dist: db, ux: 0, uy: 1, sApp: 1 });
      continue;
    }
    const bFwd = bx * forward.x + by * forward.y + bz * forward.z;
    if (!(bFwd > 0)) continue;
    const bX = ((bx * right.x + by * right.y + bz * right.z) / bFwd) * focalPx;
    const bY = ((bx * up.x + by * up.y + bz * up.z) / bFwd) * focalPx;
    const ox = bX - sX;
    const oy = bY - sY;
    const rPx = (eqR / Math.sqrt(db * db - eqR * eqR)) * focalPx;

    let ux = 0, uy = 1, sApp = 1;
    const s = b.polarRatio > 0 && b.polarRatio < 1 && b.pole ? b.polarRatio : 1;
    if (s < 1) {
      const dx = bx / db, dy = by / db, dz = bz / db;
      const uDotD = b.pole.x * dx + b.pole.y * dy + b.pole.z * dz;
      const px = b.pole.x - uDotD * dx;
      const py = b.pole.y - uDotD * dy;
      const pz = b.pole.z - uDotD * dz;
      const sinTilt = Math.min(1, Math.hypot(px, py, pz));
      sApp = Math.sqrt(Math.max(0.01, 1 - (1 - s * s) * sinTilt * sinTilt));
      if (sinTilt > 1e-4) {
        const rx = px * right.x + py * right.y + pz * right.z;
        const ry = px * up.x + py * up.y + pz * up.z;
        const rLen = Math.hypot(rx, ry);
        if (rLen > 1e-6) { ux = rx / rLen; uy = ry / rLen; }
      }
    }

    if (Math.hypot(ox, oy) - rPx <= maxDistPx) {
      out.push({ ox, oy, rPx, dist: db, ux, uy, sApp });
    }
  }
  out.sort((a, b) => a.dist - b.dist);
  return out;
}

/* ---------- 太阳露出区域的连续平滑采样与钻石环质心 ----------
   使用固定的 20 点 Vogel 圆盘 + 1 个解析钻石环补点（共 21 槽位）：
   - 采样点位置始终固定，通过 smoothstep 边缘软窗平滑淡出被遮挡的点，彻底消除
     离散采样增减造成的遮挡过程抖动；
   - 当露出比例较小时平滑过渡到主遮挡体对侧的解析钻石环位置，保证总权重恒等于 vis。 */
const FIB_COUNT = 20;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/* 10 个面积均匀分布的半径 × 2 个对跖点 = 20 点「对跖对」布局。
   Vogel 圆盘在 n=20 时既不关于原点对称、质心也不在原点（Σx/20≈0.0104、Σy/20≈0.0272），
   这会让「严格居中的对称环食」算出带方向偏置的质心（实测 0.104, 0.272 px @ discPx=10），
   把完整的一圈环错误拉成单侧偏心。改为对跖对后：任意关于原点对称的遮挡下
   加权质心残差精确为 0（实测 6/6 组全部 0.00e+0），重建质量还略优于 Vogel
   （ΣW/N 与真实 vis 更接近），最近邻均匀度 CV=0.069 仍远小于 1。
   点数与槽位编号不变，所有槽位语义、现有测试与着色器均不受影响。 */
const DISC_20 = (() => {
  const out = [];
  const M = FIB_COUNT / 2;
  for (let i = 0; i < M; i++) {
    const r = Math.sqrt((i + 0.5) / M);
    const a = i * GOLDEN_ANGLE;
    const x = r * Math.cos(a);
    const y = r * Math.sin(a);
    out.push({ x, y }, { x: -x, y: -y });
  }
  return out;
})();

const smoothstep01 = (t) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

export function computeSolarExposure(discPx, occList, vis, outSamples, maxSamples = 21) {
  const result = { occluded: false, vis, cx: 0, cy: 0, sampleCount: 0, sampleSpreadPx: 0 };
  if (!(vis > 0)) {
    result.occluded = occList.length > 0;
    return result;
  }

  // 找出碰触到日面（含平滑过渡带）的遮挡体
  const touchMargin = Math.max(1.5, discPx * 0.25);
  const active = [];
  for (const o of occList) {
    if (Math.hypot(o.ox, o.oy) < o.rPx + discPx + touchMargin) {
      active.push(o);
    }
  }
  if (active.length === 0) return result;
  result.occluded = true;

  // 日面已是次像素点源：直接落在单点，随主遮挡体推开到露出方向
  if (discPx < 0.75) {
    const dom = active[0];
    const d = Math.hypot(dom.ox, dom.oy);
    // 方向置信度：遮挡体几乎正对日心时露出方向无定义（应落在日心），
    // 随横向偏移相对日面半径平滑升起，避免 d 跨过阈值时方向瞬间翻转
    const dirW = d > 1e-9 ? smoothstep01(d / Math.max(discPx, 1e-6)) : 0;
    const nx = d > 1e-9 ? -dom.ox / d : 0;
    const ny = d > 1e-9 ? -dom.oy / d : 0;
    const cx = nx * discPx * 0.5 * dirW;
    const cy = ny * discPx * 0.5 * dirW;
    result.cx = cx;
    result.cy = cy;
    result.sampleCount = 1;
    result.sampleSpreadPx = 0;
    result.diaMix = 1 - smoothstep01(vis / 0.25);
    if (outSamples) {
      outSamples[0] = cx; outSamples[1] = cy; outSamples[2] = vis; outSamples[3] = 1;
    }
    return result;
  }

  // 20 个固定采样点：用 smoothstep 按距遮挡体边缘距离平滑加权，不增删点、不跳变
  const baseSpread = Math.sqrt((Math.PI * discPx * discPx) / FIB_COUNT);
  const edgeSoft = Math.max(0.75, baseSpread * 0.45);
  const weights = new Float64Array(FIB_COUNT);
  let sumW = 0;
  let wx = 0;
  let wy = 0;
  for (let i = 0; i < FIB_COUNT; i++) {
    const px = DISC_20[i].x * discPx;
    const py = DISC_20[i].y * discPx;
    let wk = 1;
    for (let j = 0; j < active.length; j++) {
      const o = active[j];
      const dx = px - o.ox, dy = py - o.oy;
      let dEdge;
      if (o.sApp > 0 && o.sApp < 1) {
        const proj = dx * o.ux + dy * o.uy;
        const k2 = 1 / o.sApp - 1;
        const sx = dx + k2 * proj * o.ux;
        const sy = dy + k2 * proj * o.uy;
        const sLen = Math.hypot(sx, sy);
        const nu = sLen > 1e-6 ? (sx * o.ux + sy * o.uy) / sLen : 0;
        const scaleJ = Math.sqrt(Math.max(0.01, 1 - (1 - o.sApp * o.sApp) * nu * nu));
        dEdge = (sLen - o.rPx) * scaleJ;
      } else {
        dEdge = Math.hypot(dx, dy) - o.rPx;
      }
      wk *= smoothstep01((dEdge + edgeSoft) / (2 * edgeSoft));
    }
    weights[i] = wk;
    sumW += wk;
    wx += wk * px;
    wy += wk * py;
  }

  const rawCx = sumW > 1e-6 ? wx / sumW : 0;
  const rawCy = sumW > 1e-6 ? wy / sumW : 0;

  // 解析钻石环位置（主遮挡体对侧露出日缘的中点），在 sumW 较小时平滑接管
  const dom = active[0];
  const d = Math.hypot(dom.ox, dom.oy);
  let domREff = dom.rPx;
  if (dom.sApp > 0 && dom.sApp < 1 && d > 1e-9) {
    const c = (-dom.ox * dom.ux - dom.oy * dom.uy) / d;
    // 椭圆沿 (nx, ny) 的支撑半径近似：rEq / sqrt(cos²/s² + sin²)
    domREff = dom.rPx / Math.sqrt(1 + (1 / (dom.sApp * dom.sApp) - 1) * c * c);
  }
  const tMin = Math.max(-discPx, Math.min(discPx, domREff - d));
  const rMid = 0.5 * (tMin + discPx);
  // 方向置信度：遮挡体正对日心时露出方向无定义（真实几何是一整圈对称的环，质心在日心）。
  // 以「露出环的像素宽度」为尺度让解析质心随横向偏移平滑升起——数值积分标定：
  // 极窄环（rPx=9.95）d=0.02/0.05 处与真实质心相差仅 -0.013/+0.003 px，
  // 且彻底消除旧实现在 d 跨过 1e-6 时 nx 由 (1,0) 突变为 (-1,0) 的方向翻转。
  const ringW = Math.max(discPx - tMin, 1e-6);
  const dirW = d > 1e-9 ? smoothstep01(d / ringW) : 0;
  const nx = d > 1e-9 ? -dom.ox / d : 0;
  const ny = d > 1e-9 ? -dom.oy / d : 0;
  const anaCx = nx * rMid * dirW;
  const anaCy = ny * rMid * dirW;

  const diaMix = Math.max(
    sumW > 1e-6 ? (1 - smoothstep01(sumW / 7.0)) : 1,
    1 - smoothstep01(vis / 0.20),
  );
  const nFixed = Math.min(FIB_COUNT, maxSamples - (maxSamples > FIB_COUNT ? 1 : 0));

  result.cx = rawCx * (1 - diaMix) + anaCx * diaMix;
  result.cy = rawCy * (1 - diaMix) + anaCy * diaMix;
  result.sampleSpreadPx = baseSpread * (1 - diaMix) + Math.max(0.5, (discPx - tMin) * 0.5) * diaMix;
  result.diaMix = diaMix;

  // 输出 4 分量 (x, y, exposedOcc, fullOcc)：
  // 当 vis==1（刚进入检测圈尚未遮挡）时，所有固定点 exposedOcc === fullOcc === 1/FIB_COUNT，
  // 从而着色器里的局部遮挡比 localVis 严格恒等于 1.0，绝不会出现亮度瞬间跳升！
  if (maxSamples > FIB_COUNT) {
    result.sampleCount = FIB_COUNT + 1;
    if (outSamples) {
      const invN = 1 / FIB_COUNT;
      for (let i = 0; i < FIB_COUNT; i++) {
        outSamples[i * 4] = DISC_20[i].x * discPx;
        outSamples[i * 4 + 1] = DISC_20[i].y * discPx;
        outSamples[i * 4 + 2] = (1 - diaMix) * weights[i] * invN;
        outSamples[i * 4 + 3] = invN;
      }
      outSamples[FIB_COUNT * 4] = anaCx;
      outSamples[FIB_COUNT * 4 + 1] = anaCy;
      outSamples[FIB_COUNT * 4 + 2] = diaMix * 0.35;
      outSamples[FIB_COUNT * 4 + 3] = 0;
    }
  } else {
    result.sampleCount = nFixed;
    if (outSamples) {
      const invN = 1 / nFixed;
      for (let i = 0; i < nFixed; i++) {
        outSamples[i * 4] = DISC_20[i].x * discPx;
        outSamples[i * 4 + 1] = DISC_20[i].y * discPx;
        outSamples[i * 4 + 2] = weights[i] * invN;
        outSamples[i * 4 + 3] = invN;
      }
    }
  }
  return result;
}
