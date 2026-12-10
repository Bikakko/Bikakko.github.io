import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  solarSystemBarycenter, orbitalPosition, barycenterOffsetSolarRadii,
} from "../assets/solar/orbit-math.js";
import { PLANETS, SUN_CFG } from "../assets/solar/bodies.js";
import { KM_PER_UNIT } from "../assets/solar/config.js";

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
    const r = barycenterOffsetSolarRadii(solarSystemBarycenter(d, out()));
    assert.ok(r < 2.2, `d=${d} 偏移 ${r} R☉ 超出理论上限`);
  }
  const ssb = solarSystemBarycenter(0, out());
  const r0 = barycenterOffsetSolarRadii(ssb);
  // 独立手算：木 0.00473 AU@34° + 土 0.00257@50° + 天 0.00080@314°
  // + 海 0.00155@304° ≈ 0.0075 AU ≈ 1.6 R☉（J2000 质心在日面外）
  assert.ok(r0 > 1.0 && r0 < 2.0, `J2000 偏移 ${r0} R☉ 应约 1.6 个半径`);
  const jup = orbitalPosition(PLANETS.find(p => p.name === "木星"), 0, out());
  assert.ok(ssb.x * jup.x + ssb.y * jup.y + ssb.z * jup.z > 0,
    "质心应偏向质量集中的一侧：与木星同向");
});

test("读数按真实日面半径折算，不随 ?size= 缩放", () => {
  for (const d of [0, 3000, 9812, -20000]) {
    const p = solarSystemBarycenter(d, out());
    const km = len(p) * KM_PER_UNIT;
    // 物理口径：偏移 km ÷ 太阳半径 km
    assert.ok(Math.abs(barycenterOffsetSolarRadii(p) - km / SUN_CFG.radiusKm) < 1e-12,
      `d=${d} 读数应等于 km/radiusKm`);
  }
  // RADIUS_SCALE=1 时与旧写法等价，回归不掉精度
  const p = solarSystemBarycenter(9812, out());
  assert.ok(Math.abs(barycenterOffsetSolarRadii(p) - len(p) / SUN_CFG.radius) < 1e-12);
});

test("?size=25 下读数仍为物理值（旧写法会缩小 25 倍）", () => {
  // config.js 在模块顶层解析 ?size=，同进程改 location 无效（模块已缓存），
  // 故用子进程带 stub location 重新加载模块链来覆盖 RADIUS_SCALE > 1 的分支。
  const here = path.dirname(fileURLToPath(import.meta.url));
  const mod = (f) => JSON.stringify(pathToFileURL(path.join(here, "../assets/solar", f)).href);
  const child = `
globalThis.location = { search: "?size=25" };
const { RADIUS_SCALE } = await import(${mod("config.js")});
const { SUN_CFG } = await import(${mod("bodies.js")});
const { solarSystemBarycenter, barycenterOffsetSolarRadii } = await import(${mod("orbit-math.js")});
const v = { x:0, y:0, z:0, set(a,b,c){ this.x=a; this.y=b; this.z=c; return this; } };
const p = solarSystemBarycenter(9812, v);
console.log(JSON.stringify({
  scale: RADIUS_SCALE,
  radiusKm: SUN_CFG.radiusKm,
  fixed: barycenterOffsetSolarRadii(p),
  buggy: Math.hypot(p.x,p.y,p.z) / SUN_CFG.radius,
}));
`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", child],
    { encoding: "utf8", cwd: path.resolve(here, "../..") });
  assert.equal(r.status, 0, `子进程失败：${r.stderr}`);
  const o = JSON.parse(r.stdout.trim());

  assert.equal(o.scale, 25, "子进程应解析到 ?size=25");
  assert.equal(o.radiusKm, 695700, "radiusKm 不受 ?size= 影响");

  // 2026-11-11 附近：偏移 766,468 km = 1.1017 R☉
  const truth = 766468.3 / 695700;
  assert.ok(Math.abs(o.fixed - truth) < 1e-4,
    `修复后读数应约 ${truth.toFixed(4)} R☉，实际 ${o.fixed}`);
  assert.ok(o.fixed > 1, "质心此刻在日面外，读数必须 > 1 R☉");

  // 旧写法把读数缩小 25 倍，会让 HUD 的「日面内/外」判定反过来
  assert.ok(Math.abs(o.buggy - truth / 25) < 1e-4,
    `旧写法应缩小 25 倍（${(truth / 25).toFixed(4)}），实际 ${o.buggy}`);
  assert.ok(o.buggy < 1, "旧写法此时会误判为「日面内」");
});
