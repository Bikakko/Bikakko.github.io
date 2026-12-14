import test from "node:test";
import assert from "node:assert/strict";
import { AU_UNIT } from "../assets/solar/config.js";
import { SUN_CFG } from "../assets/solar/bodies.js";
import { dotPixels } from "../assets/solar/dot-math.js";
import {
  glareWeight, glareScale, glareFlux, glareSurfaceFlux, glareQuadPx,
  circleOverlapArea, sunVisibility, projectOccluders, computeSolarExposure,
  GLARE_FULL_PX, GLARE_NONE_PX, GLARE_SCALE_MIN, GLARE_SCALE_MAX, GLARE_FLUX_MAX,
} from "../assets/solar/sun-glare-math.js";
import { makeSunGlare } from "../assets/solar/sun-glare.js";

const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const smooth = (t) => t * t * (3 - 2 * t);

test("眩光权重：日面 ≤ 6px 全开、≥ 48px 全灭、中点 0.5", () => {
  assert.equal(glareWeight(0), 1);
  assert.equal(glareWeight(GLARE_FULL_PX), 1);
  assert.equal(glareWeight(GLARE_FULL_PX - 0.01), 1);
  assert.equal(glareWeight(GLARE_NONE_PX), 0);
  assert.equal(glareWeight(GLARE_NONE_PX + 0.01), 0);
  assert.equal(glareWeight(1e9), 0);

  const mid = (GLARE_FULL_PX + GLARE_NONE_PX) / 2;
  assert.ok(close(glareWeight(mid), 0.5));
  // smoothstep：1/4 处 0.84375，3/4 处 0.15625
  const q = (GLARE_NONE_PX - GLARE_FULL_PX) / 4;
  assert.ok(close(glareWeight(GLARE_FULL_PX + q), 1 - smooth(0.25)));
  assert.ok(close(glareWeight(GLARE_FULL_PX + 3 * q), 1 - smooth(0.75)));
});

test("眩光权重随日面变大单调下降", () => {
  let prev = 1;
  for (let px = 0; px <= 60; px += 0.5) {
    const w = glareWeight(px);
    assert.ok(w <= prev + 1e-12, `px=${px} 处权重回升`);
    assert.ok(w >= 0 && w <= 1);
    prev = w;
  }
});

test("非有限输入（NaN / Infinity）一律按不可见处理，不把 NaN 写进 uniform", () => {
  for (const v of [NaN, Infinity, -Infinity]) {
    assert.equal(glareWeight(v), 0);
  }
});

test("聚焦太阳的近景（日面半径 ≈ 屏高 1/10）眩光权重为 0", () => {
  // camera-focus.js 的取景距离：r / (0.2·tan(fov/2))，1080p、fov 48°
  const fov = 48, viewH = 1080;
  const dist = SUN_CFG.radius / (0.2 * Math.tan(fov * Math.PI / 360));
  const discPx = dotPixels(SUN_CFG.radius * 2, dist, fov, viewH) / 2;
  assert.ok(Math.abs(discPx - 108) < 1e-6);
  assert.equal(glareWeight(discPx), 0);
  // 再近（贴到 1.05 R☉）同样为 0
  assert.equal(glareWeight(dotPixels(SUN_CFG.radius * 2, SUN_CFG.radius * 1.05, fov, viewH) / 2), 0);
});

test("距离尺度：1 AU 为 1，随距离按幂律缓慢收缩并夹在上下限内", () => {
  assert.ok(close(glareScale(AU_UNIT), 1));
  assert.ok(close(glareScale(AU_UNIT * 30), Math.pow(30, -0.15)));
  // 从海王星看仍是「极亮」：线性尺寸不小于全景下限
  const neptune = glareScale(AU_UNIT * 30);
  assert.ok(neptune > 0.55 && neptune < 0.65);
  assert.ok(glareScale(AU_UNIT * 0.39) > 1.1);

  let prev = Infinity;
  for (const au of [0.05, 0.39, 1, 5.2, 30, 92, 119]) {
    const s = glareScale(AU_UNIT * au);
    assert.ok(s <= prev + 1e-12, `${au} AU 处尺度回升`);
    assert.ok(s >= GLARE_SCALE_MIN && s <= GLARE_SCALE_MAX);
    prev = s;
  }
  assert.equal(glareScale(1e-9), GLARE_SCALE_MAX);
  assert.equal(glareScale(1e12), GLARE_SCALE_MIN);
});

test("距离尺度的异常输入退回上限，不产生 NaN", () => {
  for (const v of [0, -1, NaN, Infinity]) {
    const s = glareScale(v);
    assert.ok(Number.isFinite(s));
    assert.equal(s, GLARE_SCALE_MAX);
  }
});

test("光通量：1 AU 为 1，按 1/d² 衰减并封顶", () => {
  assert.ok(close(glareFlux(AU_UNIT), 1));
  assert.ok(close(glareFlux(AU_UNIT * 30), 1 / 900));
  assert.ok(close(glareFlux(AU_UNIT * 0.39), 1 / (0.39 * 0.39)));

  let prev = Infinity;
  for (const au of [0.05, 0.39, 1, 5.2, 30, 92, 119]) {
    const f = glareFlux(AU_UNIT * au);
    assert.ok(f <= prev + 1e-15, `${au} AU 处光通量回升`);
    assert.ok(f > 0 && f <= GLARE_FLUX_MAX);
    prev = f;
  }
  // 贴近太阳：封顶，不随距离无限增长
  assert.equal(glareFlux(AU_UNIT * 0.01), GLARE_FLUX_MAX);
  assert.equal(glareFlux(1e-9), GLARE_FLUX_MAX);
  // 异常输入退回上限；极远处趋于 0 但仍为正
  for (const v of [0, -1, NaN, Infinity]) assert.equal(glareFlux(v), GLARE_FLUX_MAX);
  assert.ok(glareFlux(1e12) > 0 && glareFlux(1e12) < 1e-20);
  // 外太阳系不再人工抬高 0.48 次幂：木星处严格 1/5.2²，海王星处严格 1/30²
  assert.ok(close(glareFlux(AU_UNIT * 5.2), 1 / (5.2 * 5.2)));
});

test("面亮度饱和因子：1 AU 为 1，贴近饱和至 2，异常输入安全归零", () => {
  assert.ok(close(glareSurfaceFlux(1), 1));
  assert.ok(glareSurfaceFlux(400) > 1.99 && glareSurfaceFlux(400) < 2);
  assert.ok(close(glareSurfaceFlux(0.001), 0.002, 1e-5));
  for (const v of [0, -1, NaN, Infinity]) assert.equal(glareSurfaceFlux(v), 0);
});

test("面片半边长为正，随尺度与日面半径增大", () => {
  const a = glareQuadPx(0.5, 0.2);
  const b = glareQuadPx(1, 0.2);
  const c = glareQuadPx(1, 30);
  assert.ok(a > 0 && b > a && c > b);
  assert.ok(Number.isFinite(glareQuadPx(1.4, 48)));
});

/* ---------- 遮挡 ---------- */
const SUN = { x: 0, y: 0, z: 0 };
const SUN_R = SUN_CFG.radius;
// 相机在 +z 方向 1 AU 处，太阳在 -z 方向
const CAM = { x: 0, y: 0, z: AU_UNIT };
// 把天体放到「离太阳方向 θ 弧度、距相机 d」的位置（太阳方向为 -z）
const bodyAt = (theta, d, radius) => ({
  pos: { x: d * Math.sin(theta), y: 0, z: CAM.z - d * Math.cos(theta) },
  radius,
});

test("没有遮挡体、或遮挡体在太阳之后/远离视线：完全可见", () => {
  assert.equal(sunVisibility(CAM, SUN, SUN_R, []), 1);
  // 天体比太阳远
  assert.equal(sunVisibility(CAM, SUN, SUN_R, [{ pos: { x: 0, y: 0, z: -50 }, radius: 5 }]), 1);
  // 天体在视线一侧 60°
  assert.equal(sunVisibility(CAM, SUN, SUN_R, [bodyAt(Math.PI / 3, 5, 1)]), 1);
  // 天体在相机背后
  assert.equal(sunVisibility(CAM, SUN, SUN_R, [{ pos: { x: 0, y: 0, z: 50 }, radius: 5 }]), 1);
});

test("天体在日心正前方：完全被掩", () => {
  assert.equal(sunVisibility(CAM, SUN, SUN_R, [bodyAt(0, 5, 1)]), 0);
});

test("日面可分辨时：过渡带正好是日面直径，边缘相切时全亮/全灭", () => {
  const d = 5, r = 1;
  const aB = Math.asin(r / d);
  const aS = Math.asin(SUN_R / AU_UNIT);
  assert.ok(aS > 0.004);   // 1 AU 处日面角半径约 0.0047 rad，确实可分辨
  const at = (theta) => sunVisibility(CAM, SUN, SUN_R, [bodyAt(theta, d, r)]);
  assert.ok(close(at(aB + aS), 1));
  // 真实双圆相交：行星边缘向日面外凸，日心压在边缘时露出略超一半（> 0.5 且 < 0.52）
  assert.ok(at(aB) > 0.5 && at(aB) < 0.52);
  assert.ok(close(at(aB - aS), 0));
  // 过渡带内单调
  let prev = -1;
  for (let i = 0; i <= 10; i++) {
    const v = at(aB - aS + (2 * aS * i) / 10);
    assert.ok(v >= prev - 1e-12);
    prev = v;
  }
});

test("小天体凌日（aB < aS）：按真实面积扣减，不再误压暗超过一半", () => {
  const d = 5;
  const aS = Math.asin(SUN_R / AU_UNIT);
  // 取半径为日面角半径 1/10 的小行星（面积仅占日面 1%）
  const rSmall = d * Math.sin(aS * 0.1);
  const visCenter = sunVisibility(CAM, SUN, SUN_R, [bodyAt(0, d, rSmall)]);
  assert.ok(close(visCenter, 0.99, 1e-3), `凌日中央应剩 ~99% 光通量，实得 ${visCenter}`);
  // 半径为日面一半的环食（面积占 25%，应剩 75%）
  const rHalf = d * Math.sin(aS * 0.5);
  const visAnnular = sunVisibility(CAM, SUN, SUN_R, [bodyAt(0, d, rHalf)]);
  assert.ok(close(visAnnular, 0.75, 1e-3), `环食应剩 ~75%，实得 ${visAnnular}`);
});

test("点状日面：过渡带按 softRad 展开，日心压在天体边缘时约为一半", () => {
  const d = 5, r = 1;
  const aB = Math.asin(r / d);
  const soft = 0.01;
  const at = (theta) => sunVisibility(CAM, SUN, 1e-9, [bodyAt(theta, d, r)], soft);
  assert.ok(at(aB) > 0.5 && at(aB) < 0.52);
  assert.ok(close(at(aB + soft / 2), 1));
  assert.ok(close(at(aB - soft / 2), 0));
  // softRad 小于日面直径时不收紧过渡带
  const wide = sunVisibility(CAM, SUN, SUN_R, [bodyAt(aB, d, r)], 1e-6);
  assert.ok(wide > 0.5 && wide < 0.52);
  // 不给 softRad 的点状日面是硬边
  assert.equal(sunVisibility(CAM, SUN, 1e-9, [bodyAt(aB + 1e-6, d, r)]), 1);
  assert.equal(sunVisibility(CAM, SUN, 1e-9, [bodyAt(aB - 1e-6, d, r)]), 0);
});

test("多个遮挡体取乘积：任一个完全遮住即不可见", () => {
  const far = bodyAt(Math.PI / 3, 5, 1);          // 不挡
  const half = bodyAt(Math.asin(1 / 5), 5, 1);    // 日心正好在天体边缘
  const v = sunVisibility(CAM, SUN, 1e-9, [far, half], 0.01);
  assert.ok(v > 0.5 && v < 0.52);
  const full = bodyAt(0, 5, 1);
  assert.equal(sunVisibility(CAM, SUN, SUN_R, [far, half, full]), 0);
});

test("退化输入不产生 NaN：相机在日心、相机在天体内部", () => {
  assert.equal(sunVisibility(SUN, SUN, SUN_R, []), 0);
  assert.equal(sunVisibility({ x: 0, y: 0, z: 0 }, SUN, SUN_R, [bodyAt(0, 5, 1)]), 0);
  // 相机在天体内部（正常操作到不了，但不能让 NaN 进 uniform）
  const v = sunVisibility(CAM, SUN, SUN_R, [{ pos: { x: 0, y: 0, z: CAM.z - 0.5 }, radius: 1 }]);
  assert.equal(v, 0);
  // softRad 为 NaN / 负数时按 0 处理
  for (const soft of [NaN, -1, Infinity]) {
    const aB = Math.asin(1 / 5);
    assert.equal(sunVisibility(CAM, SUN, 1e-9, [bodyAt(aB + 1e-6, 5, 1)], soft), 1);
    assert.equal(sunVisibility(CAM, SUN, 1e-9, [bodyAt(aB - 1e-6, 5, 1)], soft), 0);
  }
});

test("屏幕遮挡体投影与露出采样：部分遮挡将质心推向露出月牙，钻石环无闪烁", () => {
  const right = { x: 1, y: 0, z: 0 };
  const up = { x: 0, y: 1, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const focalPx = (1080 / 2) / Math.tan(48 * Math.PI / 360);
  // 太阳之后的天体与远离范围的天体不进入列表
  const occs = projectOccluders(
    CAM, right, up, fwd, focalPx, SUN,
    [
      { pos: { x: 0, y: 0, z: -50 }, radius: 1 },
      { pos: { x: 5, y: 0, z: CAM.z - 5 }, radius: 0.05 },
      { pos: { x: -0.2, y: 0, z: CAM.z - 5 }, radius: 0.25 },
    ],
    200,
  );
  assert.equal(occs.length, 1);
  assert.ok(occs[0].ox < 0 && occs[0].rPx > 40);

  // 无遮挡：走快速路径，sampleCount = 0
  const buf = new Float32Array(21 * 4);
  const clear = computeSolarExposure(10, [], 1, buf, 21);
  assert.equal(clear.occluded, false);
  assert.equal(clear.sampleCount, 0);

  // 刚进检测圈（距边缘 > edgeSoft，vis=1）：exposedOcc === fullOcc，绝不产生任何亮度跳升
  const grazing = computeSolarExposure(10, [{ ox: -62.0, oy: 0, rPx: 50 }], 1, buf, 21);
  assert.equal(grazing.occluded, true);
  for (let i = 0; i < 20; i++) {
    assert.ok(close(buf[i * 4 + 2], buf[i * 4 + 3], 1e-6), `slot ${i} 不应产生多余增益`);
  }
  assert.equal(buf[20 * 4 + 2], 0);

  // 左侧大行星挡住大部分日面（仅右侧月牙露出）：质心应明显偏右（cx > 0）
  const partial = computeSolarExposure(10, [{ ox: -45, oy: 0, rPx: 50 }], 0.2, buf, 21);
  assert.equal(partial.occluded, true);
  assert.ok(partial.cx > 4, `质心应推向右侧月牙，实得 cx=${partial.cx}`);
  assert.equal(partial.sampleCount, 21);
  // 每个固定槽位露出占有量不超过满圆占有量
  for (let i = 0; i < 20; i++) {
    assert.ok(buf[i * 4 + 2] <= buf[i * 4 + 3] + 1e-7);
  }

  // 极窄钻石环（vis = 0.01）：平滑过渡到解析亮缘，质心紧贴日面右缘（~9..10px）
  const diamond = computeSolarExposure(10, [{ ox: -50, oy: 0, rPx: 59.6 }], 0.01, buf, 21);
  assert.equal(diamond.occluded, true);
  assert.ok(diamond.cx > 9 && diamond.cx <= 10.01);
  assert.equal(diamond.sampleCount, 21);
});

test("遮挡连续性：行星从完全露出扫到全食过程无跳变抖动", () => {
  const buf = new Float32Array(21 * 4);
  const discPx = 10;
  const rPx = 50;
  let prevCx = null;
  let prevSpread = null;
  // ox 从 -60（边缘刚接触）扫到 -40.2（仅剩 0.2px 钻石环）
  for (let ox = -60; ox <= -40.2; ox += 0.2) {
    const t = Math.min(1, Math.max(0, (-ox + discPx - rPx) / (2 * discPx)));
    const vis = t * t * (3 - 2 * t);
    if (vis <= 0) continue;
    const exp = computeSolarExposure(discPx, [{ ox, oy: 0, rPx }], vis, buf, 21);
    if (prevCx !== null) {
      assert.ok(Math.abs(exp.cx - prevCx) < 0.45, `ox=${ox.toFixed(1)} 处质心跳变: ${prevCx} -> ${exp.cx}`);
      assert.ok(Math.abs(exp.sampleSpreadPx - prevSpread) < 0.45, `ox=${ox.toFixed(1)} 处核宽跳变`);
    }
    prevCx = exp.cx;
    prevSpread = exp.sampleSpreadPx;
  }
});

test("严格居中的对称环食：露出质心必须精确落在日心（不因采样点不对称而偏心）", () => {
  const buf = new Float32Array(21 * 4);
  // 遮挡体正对日心（ox=oy=0），露出的是一整圈对称的环，质心无方向可言
  for (const [discPx, rPx] of [[10, 9.95], [10, 9.6], [10, 9.0], [3.75, 3.74], [1.2, 1.19], [0.6, 0.59]]) {
    const vis = 1 - circleOverlapArea(discPx, rPx, 0) / (Math.PI * discPx * discPx);
    const exp = computeSolarExposure(discPx, [{ ox: 0, oy: 0, rPx, ux: 0, uy: 1, sApp: 1 }], vis, buf, 21);
    assert.ok(
      Math.hypot(exp.cx, exp.cy) < 1e-9,
      `discPx=${discPx} rPx=${rPx} 居中时质心应精确为 0，实得 (${exp.cx}, ${exp.cy})`,
    );
  }
});

test("中心遮挡附近质心连续：不因 d 跨过极小阈值而发生方向翻转", () => {
  const buf = new Float32Array(21 * 4);
  // 旧实现在 d=1e-6 处把 nx 由 (1,0) 突变为 (-1,0)，质心单步跳变 6.02px
  for (const [discPx, rPx] of [[10, 9.95], [10, 9.6], [3.75, 3.74], [1.2, 1.19]]) {
    let prev = null;
    let maxJump = 0;
    for (let k = 0; k <= 400; k++) {
      const d = k <= 200 ? (k / 200) * 1e-6 : 1e-6 * Math.pow(1.5 / 1e-6, (k - 200) / 200);
      const vis = 1 - circleOverlapArea(discPx, rPx, d) / (Math.PI * discPx * discPx);
      if (!(vis > 0)) { prev = null; continue; }
      const exp = computeSolarExposure(discPx, [{ ox: -d, oy: 0, rPx, ux: 0, uy: 1, sApp: 1 }], vis, buf, 21);
      if (prev) maxJump = Math.max(maxJump, Math.hypot(exp.cx - prev.cx, exp.cy - prev.cy));
      prev = exp;
    }
    assert.ok(maxJump < 0.35, `discPx=${discPx} rPx=${rPx} 质心单步跳变 ${maxJump.toFixed(4)}px 过大`);
  }
});

test("极窄环：几何上只要还有日面露出，可见度就严格为正（不设硬阈值）", () => {
  // 旧实现的 glare.visible = ... && vis > 1e-5 会把 vis ∈ (0, 1e-5] 的极窄环食提前抹黑，
  // 而此时着色器算出的仍是过曝纯白太阳 —— 这就是「等效完全遮挡」。
  const soft = (3 * 2 * Math.tan(48 * Math.PI / 360)) / 720;
  const moonR = SUN_R * 0.0026;         // 与真实月球/太阳半径比同量级
  // 二分定位几何真全掩点（vis 归零）
  let lo = 1e-4, hi = 1;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const body = { pos: { x: 0, y: 0, z: CAM.z - mid }, radius: moonR, eqRadius: moonR, polarRatio: 1 };
    if (sunVisibility(CAM, SUN, SUN_R, [body], soft) > 0) hi = mid; else lo = mid;
  }
  const dEdge = (lo + hi) / 2;
  // 紧贴全掩点外侧：几何仍有露出，vis 必然 > 0 且远小于旧阈值 1e-5
  const body = { pos: { x: 0, y: 0, z: CAM.z - dEdge * 1.000001 }, radius: moonR, eqRadius: moonR, polarRatio: 1 };
  const vis = sunVisibility(CAM, SUN, SUN_R, [body], soft);
  assert.ok(vis > 0, "几何上仍有日面露出，可见度必须为正");
  assert.ok(vis < 1e-5, `此处应落在旧硬阈值以下（实得 ${vis.toExponential(3)}），用于证明阈值修复有效`);
});

test("扁球行星遮挡：极区按极半径露出、赤道按赤道半径遮挡，且投影椭圆与倾角自洽", () => {
  const d = 5, eqR = 1, s = 0.85;
  const pole = { x: 0, y: 1, z: 0 };
  const right = { x: 1, y: 0, z: 0 };
  const up = { x: 0, y: 1, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const focalPx = (1080 / 2) / Math.tan(48 * Math.PI / 360);

  // 把扁球放到日心左侧（赤道方向隔着太阳）：相切角距应为 asin(eqR / d)
  const thetaEq = Math.asin(eqR / d);
  const eqBody = {
    pos: { x: d * Math.sin(thetaEq), y: 0, z: CAM.z - d * Math.cos(thetaEq) },
    radius: eqR * 0.95, eqRadius: eqR, polarRatio: s, pole,
  };
  const vEq = sunVisibility(CAM, SUN, SUN_R, [eqBody]);
  assert.ok(vEq > 0.48 && vEq < 0.54, `赤道边缘压住日心时应约露出一半，实得 ${vEq}`);

  // 把同一颗扁球放到日心下方（极轴方向隔着太阳，角距取极半径对应的 asin(s * eqR / d)）
  const thetaPol = Math.asin((s * eqR) / d);
  const polBody = {
    pos: { x: 0, y: d * Math.sin(thetaPol), z: CAM.z - d * Math.cos(thetaPol) },
    radius: eqR * 0.95, eqRadius: eqR, polarRatio: s, pole,
  };
  const vPol = sunVisibility(CAM, SUN, SUN_R, [polBody]);
  assert.ok(vPol > 0.48 && vPol < 0.56, `极区压扁处应按极半径约露出一半，实得 ${vPol}`);

  // 若在赤道角距（thetaEq）处改用极向偏移，太阳应该完全露出（vis ≈ 1）
  const polClear = {
    pos: { x: 0, y: d * Math.sin(thetaEq), z: CAM.z - d * Math.cos(thetaEq) },
    radius: eqR * 0.95, eqRadius: eqR, polarRatio: s, pole,
  };
  assert.equal(sunVisibility(CAM, SUN, SUN_R, [polClear]), 1);

  // 极轴正对相机（pole = fwd）时视轮廓应退化为圆（sApp ≈ 1）；垂直视线时 sApp ≈ s
  const sideProj = projectOccluders(CAM, right, up, fwd, focalPx, SUN, [polBody], 500);
  assert.ok(Math.abs(sideProj[0].sApp - s) < 0.03);
  const poleOnProj = projectOccluders(
    CAM, right, up, fwd, focalPx, SUN,
    [{ ...polBody, pole: { x: 0, y: 0, z: -1 } }], 500,
  );
  assert.ok(poleOnProj[0].sApp > 0.97, `极轴对向相机时表观扁率应接近圆，实得 ${poleOnProj[0].sApp}`);
});

test("性能回归：眩光着色器具备解耦顶点裁剪、早退返回、PSF/采样循环下界早退与无分支宏星芒门控", () => {
  const real = makeSunGlare("real");
  const milestone = makeSunGlare("milestone");
  assert.equal(real.children.length, 2);
  assert.equal(milestone.children.length, 2);

  // 解耦校验：两种外观各自的初始 uLayer0Px 均严格覆盖其 coreMinPx + coreSoftPx
  assert.ok(real.userData.uniforms.uLayer0Px.value >= 1.85);
  assert.ok(milestone.userData.uniforms.uLayer0Px.value >= 4.4);

  const layer0Mat = real.children[0].material;
  const layer1Mat = real.children[1].material;
  assert.match(layer0Mat.vertexShader, /quadPx = uLayer < 0\.5 \? uLayer0Px : uSizePx/);
  assert.match(layer1Mat.fragmentShader, /if \(rSq >= uSizePx \* uSizePx\) \{\s*gl_FragColor = vec4\(0\.0\);\s*return;/);
  assert.match(layer1Mat.fragmentShader, /if \(psfBound > 3e-5\)/);
  assert.match(layer1Mat.fragmentShader, /if \(psfExact \* outerUpper > 3e-5\)/);
  assert.match(layer1Mat.fragmentShader, /if \(spCombinedAmp > 1e-5 && rRelSq < uGlareSpike\.w\)/);
  assert.match(layer1Mat.fragmentShader, /if \(rRelSq < uShortReachSq\)/);
  // 帧级预计算常量已移入 uniform，Layer 1 主体不再每像素算 rot/cos(rot) 或 80% 分界 smoothstep
  const afterElse = layer1Mat.fragmentShader.split("if (uLayer < 0.5)")[1];
  const layer1Branch = afterElse.split("} else {")[1];
  assert.doesNotMatch(layer1Branch, /cos\(rot\)|smoothstep\(0\.18/);
  assert.doesNotMatch(layer1Branch, /gl_FragDepth/);
});
