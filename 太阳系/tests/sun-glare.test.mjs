import test from "node:test";
import assert from "node:assert/strict";
import { AU_UNIT } from "../assets/solar/config.js";
import { SUN_CFG } from "../assets/solar/bodies.js";
import { dotPixels } from "../assets/solar/dot-math.js";
import {
  glareWeight, glareScale, glareFlux, glareQuadPx, sunVisibility,
  GLARE_FULL_PX, GLARE_NONE_PX, GLARE_SCALE_MIN, GLARE_SCALE_MAX, GLARE_FLUX_MAX,
} from "../assets/solar/sun-glare-math.js";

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
  assert.ok(close(at(aB), 0.5));
  assert.ok(close(at(aB - aS), 0));
  // 过渡带内单调
  let prev = -1;
  for (let i = 0; i <= 10; i++) {
    const v = at(aB - aS + (2 * aS * i) / 10);
    assert.ok(v >= prev - 1e-12);
    prev = v;
  }
});

test("点状日面：过渡带按 softRad 展开，日心压在天体边缘时恰好一半", () => {
  const d = 5, r = 1;
  const aB = Math.asin(r / d);
  const soft = 0.01;
  const at = (theta) => sunVisibility(CAM, SUN, 1e-9, [bodyAt(theta, d, r)], soft);
  assert.ok(close(at(aB), 0.5));
  assert.ok(close(at(aB + soft / 2), 1));
  assert.ok(close(at(aB - soft / 2), 0));
  // softRad 小于日面直径时不收紧过渡带
  const aS = Math.asin(SUN_R / AU_UNIT);
  const wide = sunVisibility(CAM, SUN, SUN_R, [bodyAt(aB, d, r)], 1e-6);
  assert.ok(close(wide, 0.5));
  // 不给 softRad 的点状日面是硬边
  assert.equal(sunVisibility(CAM, SUN, 1e-9, [bodyAt(aB + 1e-6, d, r)]), 1);
  assert.equal(sunVisibility(CAM, SUN, 1e-9, [bodyAt(aB - 1e-6, d, r)]), 0);
});

test("多个遮挡体取乘积：任一个完全遮住即不可见", () => {
  const far = bodyAt(Math.PI / 3, 5, 1);          // 不挡
  const half = bodyAt(Math.asin(1 / 5), 5, 1);    // 日心正好在天体边缘
  assert.ok(close(sunVisibility(CAM, SUN, 1e-9, [far, half], 0.01), 0.5));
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
