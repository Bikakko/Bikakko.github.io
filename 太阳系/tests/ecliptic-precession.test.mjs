/* ============================================================
   黄道岁差回归：平黄道 of-date → J2000 黄道（IAU 1976）
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import { eclipticOfDateToJ2000, meanObliquityRad } from "../assets/solar/ecliptic-precession.js";

const DEG = Math.PI / 180;
const close = (a, b, tol) => Math.abs(a - b) <= tol;
const norm = (v) => Math.hypot(v.x, v.y, v.z);

test("J2000 历元下是恒等变换", () => {
  const v = { x: 0.3, y: -0.7, z: 0.2 };
  const r = eclipticOfDateToJ2000(v, 0);
  assert.ok(close(r.x, v.x, 1e-14) && close(r.y, v.y, 1e-14) && close(r.z, v.z, 1e-14));
});

test("不改变向量长度（纯旋转）", () => {
  for (const T of [-2, -0.5, 0.26, 1, 3]) {
    const v = { x: 0.21, y: -0.53, z: 0.82 };
    assert.ok(close(norm(eclipticOfDateToJ2000(v, T)), norm(v), 1e-14), `T=${T}`);
  }
});

test("平黄赤交角：J2000 为 23.4392911°，按 IAU 1976 多项式随世纪变化", () => {
  // 84381.448″ = 23.439291111…°
  assert.ok(close(meanObliquityRad(0) / DEG, 23.439291111, 1e-9));
  // ε(T) = 84381.448″ − 46.8150″T − 0.00059″T² + 0.001813″T³
  const d = (meanObliquityRad(0) - meanObliquityRad(1)) * 3600 / DEG;
  assert.ok(close(d, 46.8150 + 0.00059 - 0.001813, 1e-6), `每世纪变化 ${d}″`);
});

test("of-date 黄经 0 → J2000 黄经约 −p·T（通用岁差 5029.0966″/世纪）", () => {
  for (const T of [-1, -0.4, 0.26, 0.5, 1]) {
    const r = eclipticOfDateToJ2000({ x: 1, y: 0, z: 0 }, T);
    const lon = Math.atan2(r.y, r.x) / DEG;
    const lat = Math.asin(r.z / norm(r)) / DEG;
    assert.ok(close(lon, -1.397096 * T, 0.002),
      `T=${T} 黄经 ${lon.toFixed(5)}°，期望约 ${(-1.397096 * T).toFixed(5)}°`);
    // 黄极自身的漂移让纬度不再严格为 0，但量级只有角秒级
    assert.ok(Math.abs(lat) < 0.01, `T=${T} 黄纬 ${lat}° 应接近 0`);
  }
});

test("方向正确：of-date 的分点在 J2000 黄道上应当西退（黄经减小）", () => {
  const r = eclipticOfDateToJ2000({ x: 1, y: 0, z: 0 }, 0.5);
  assert.ok(Math.atan2(r.y, r.x) < 0, "T>0 时分点西退，J2000 黄经应为负");
});
