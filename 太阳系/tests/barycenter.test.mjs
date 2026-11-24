import test from "node:test";
import assert from "node:assert/strict";
import { solarSystemBarycenter, orbitalPosition } from "../assets/solar/orbit-math.js";
import { PLANETS, SUN_CFG } from "../assets/solar/bodies.js";

const out = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } });
const len = (v) => Math.hypot(v.x, v.y, v.z);

test("质量比齐全且量级正确：巨行星主导，合计约 0.00136", () => {
  let sum = 0;
  for (const p of PLANETS) {
    assert.ok(p.sunMassRatio > 0, `${p.name} 缺 sunMassRatio`);
    sum += p.sunMassRatio;
  }
  assert.ok(sum > 0.0013 && sum < 0.0014, `Σm/M☉ = ${sum}`);
  const jupiter = PLANETS.find(p => p.name === "木星");
  assert.ok(jupiter.sunMassRatio > sum * 0.6, "木星应占行星总质量六成以上");
});

test("质心 = +Σmᵢrᵢ/(M☉+Σmᵢ)，与逐项独立求和一致", () => {
  for (const days of [0, 3000, 9824, -20000]) {
    let mx = 0, my = 0, mz = 0, mSum = 0;
    for (const cfg of PLANETS) {
      const p = orbitalPosition(cfg, days, out());
      mx += cfg.sunMassRatio * p.x;
      my += cfg.sunMassRatio * p.y;
      mz += cfg.sunMassRatio * p.z;
      mSum += cfg.sunMassRatio;
    }
    const got = solarSystemBarycenter(days, out());
    const k = 1 / (1 + mSum);
    assert.ok(Math.abs(got.x - mx * k) < 1e-12);
    assert.ok(Math.abs(got.y - my * k) < 1e-12);
    assert.ok(Math.abs(got.z - mz * k) < 1e-12);
  }
});

test("质心偏移始终在 2.2 个太阳半径内，J2000 实测 1.65 个半径且偏向木星", () => {
  for (let d = -36525; d <= 36525; d += 400) {
    const r = len(solarSystemBarycenter(d, out())) / SUN_CFG.radius;
    assert.ok(r < 2.2, `d=${d} 偏移 ${r} R☉ 超出理论上限`);
  }
  const ssb = solarSystemBarycenter(0, out());
  const r0 = len(ssb) / SUN_CFG.radius;
  // 独立手算：木 0.00473 AU@34° + 土 0.00257@50° + 天 0.00080@314°
  // + 海 0.00155@304° ≈ 0.0075 AU ≈ 1.6 R☉（J2000 质心在日面外）
  assert.ok(r0 > 1.0 && r0 < 2.0, `J2000 偏移 ${r0} R☉ 应约 1.6 个半径`);
  const jup = orbitalPosition(PLANETS.find(p => p.name === "木星"), 0, out());
  assert.ok(ssb.x * jup.x + ssb.y * jup.y + ssb.z * jup.z > 0,
    "质心应偏向质量集中的一侧：与木星同向");
});