/* ============================================================
   天体质量（massKg）与信息卡文案

   权威来源（数值逐位核对，见 bodies.js massKg 上方注释）：
   - 八大行星：JPL SSD「Planetary Physical Parameters」Mass 列（×10^24 kg）
   - 太阳：IAU 2015 决议 B3 的 GM☉=1.32712440018e20 m³/s² 配 CODATA 2018 G
   - 月球：JPL SSD「Planetary Satellite Physical Parameters」GM（DE440）

   这里既锁数值本身，也锁它与物理计算所用 sunMassRatio / massRatio 的
   自洽性——两套口径若哪天被改出分歧，质心解算与面板显示会各说各话。
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import { PLANETS, MOON_CFG, SUN_CFG, EARTH_CFG, EARTH_MASS_KG } from "../assets/solar/bodies.js";
import { formatMass, massRatioLine } from "../assets/solar/hud.js";

// JPL SSD Planetary Physical Parameters 的 Mass 列，原文数值（×10^24 kg）。
// 地球例外：JPL 表的 Earth 5.97217 是不含月球的本体，程序用 EMB 合计。
const JPL_MASS_E24 = {
  "水星": 0.330103,
  "金星": 4.86731,
  "火星": 0.641691,
  "木星": 1898.125,
  "土星": 568.317,
  "天王星": 86.8099,
  "海王星": 102.4092,
};

const ALL = [...PLANETS, MOON_CFG, SUN_CFG];
const byName = (n) => ALL.find((b) => b.name === n);

test("10 个天体全部有 massKg，且为正的有限数", () => {
  for (const b of ALL) {
    assert.ok(Number.isFinite(b.massKg), `${b.name} massKg 应为有限数`);
    assert.ok(b.massKg > 0, `${b.name} massKg 应为正`);
  }
});

test("八大行星 massKg 与 JPL SSD 物理参数表逐位一致", () => {
  for (const [name, e24] of Object.entries(JPL_MASS_E24)) {
    const b = byName(name);
    assert.ok(b, `应存在天体 ${name}`);
    // 字面量 0.330103e24 与 0.330103 * 1e24 在 IEEE754 下差 1 ulp，
    // 故按相对误差比较（1e-15 远小于任何物理不确定度）
    const rel = Math.abs(b.massKg / (e24 * 1e24) - 1);
    assert.ok(rel < 1e-15, `${name} 应为 ${e24}e24 kg，实测 ${b.massKg}（相对差 ${rel}）`);
  }
});

test("太阳质量 = IAU 2015 GM☉ 配 CODATA 2018 G，且与 Horizons 对象页一致", () => {
  const G = 6.67430e-11;                      // CODATA 2018
  const GM_SUN = 132712440041.93938;          // km³/s²
  const expectKg = GM_SUN * 1e9 / G;
  assert.equal(SUN_CFG.massKg, expectKg);
  // Horizons 对象页写「Mass, 10^24 kg = ~1988410」，本值应落在其舍入范围内
  assert.ok(Math.abs(SUN_CFG.massKg / 1e24 - 1988410) < 1,
    `太阳质量 ${SUN_CFG.massKg / 1e24} 应约 1988410 ×10^24 kg`);
});

test("月球质量 = JPL sats phys_par GM（DE440）配同一 G", () => {
  const G = 6.67430e-11;
  const GM_MOON = 4902.800;                   // km³/s²，±0.001
  assert.equal(MOON_CFG.massKg, GM_MOON * 1e9 / G);
});

test("地球 massKg 是地月系合计（EMB），与 JPL 表的地球本体差 1.23%", () => {
  const earthBody = 5.97217e24;               // JPL phys_par Earth（不含月球）
  const diff = EARTH_CFG.massKg / earthBody - 1;
  // EMB / 地球本体 = 1 + M☾/M⊕ ≈ 1.0123
  assert.ok(Math.abs(diff - 0.0123) < 1e-4, `EMB 相对地球本体应约 +1.23%，实测 ${diff}`);
  // 且 EMB ≈ 地球本体 + 月球（质量差应在舍入内）
  const sum = earthBody + MOON_CFG.massKg;
  assert.ok(Math.abs(EARTH_CFG.massKg - sum) / EARTH_CFG.massKg < 1e-4,
    `EMB 应约等于地球本体 + 月球：${EARTH_CFG.massKg} vs ${sum}`);
});

test("EARTH_MASS_KG 基准即地球段 massKg", () => {
  assert.equal(EARTH_MASS_KG, EARTH_CFG.massKg);
});

test("massKg 与物理计算用的 sunMassRatio 自洽（同一口径）", () => {
  // 两者都源自 JPL GM 比值，差异只来自 G 的版本与 GM☉ 取值，应远小于 0.1%
  const G = 6.67430e-11;
  const GM_SUN = 132712440041.93938;
  for (const b of PLANETS) {
    const fromRatio = b.sunMassRatio * GM_SUN * 1e9 / G;
    const rel = fromRatio / b.massKg - 1;
    assert.ok(Math.abs(rel) < 1e-3,
      `${b.name} sunMassRatio 反算 ${fromRatio} 与 massKg ${b.massKg} 应自洽，实测差 ${rel}`);
  }
});

test("月球 massRatio（相对地月系）与 massKg 同口径", () => {
  // massRatio = M☾/(M⊕+M☾)；用 EMB 合计表示即 M☾/M_EMB
  const expect = MOON_CFG.massKg / EARTH_MASS_KG;
  const rel = MOON_CFG.massRatio / expect - 1;
  assert.ok(Math.abs(rel) < 1e-5, `massRatio 应等于 M☾/M_EMB，实测差 ${rel}`);
});

/* ---------- 信息卡文案（一行一个量：kg 与相对地球倍数分两行） ---------- */

test("formatMass 只输出 kg 科学计数法，不再拼相对倍数", () => {
  assert.equal(formatMass(SUN_CFG.massKg), "1.9884×10^30 kg");
  assert.equal(formatMass(byName("木星").massKg), "1.8981×10^27 kg");
  assert.equal(formatMass(MOON_CFG.massKg), "7.3458×10^22 kg");
  assert.equal(formatMass(EARTH_CFG.massKg), "6.0456×10^24 kg");
  // 行内不应出现相对倍数或「含月球」标注
  for (const b of ALL) {
    const t = formatMass(b.massKg);
    assert.ok(!t.includes("M⊕") && !t.includes("含月球"),
      `${b.name} 质量行应只有 kg：${t}`);
  }
});

test("massRatioLine 单独一行给相对地球倍数", () => {
  assert.equal(massRatioLine(SUN_CFG.massKg), "328,901 M⊕");
  assert.equal(massRatioLine(byName("木星").massKg), "313.97 M⊕");
  assert.equal(massRatioLine(MOON_CFG.massKg), "0.0122 M⊕");
});

test("massRatioLine 对地球只标「含月球」，不重复 1.0000", () => {
  assert.equal(massRatioLine(EARTH_CFG.massKg, { isEarth: true }), "1 M⊕（含月球）");
  // 地球本身不注明时就是 1 M⊕
  assert.equal(massRatioLine(EARTH_CFG.massKg), "1.00 M⊕");
});

test("massRatioLine 相对倍数与 massKg 比值一致", () => {
  for (const b of ALL) {
    if (b === EARTH_CFG) continue;
    const rel = b.massKg / EARTH_MASS_KG;
    const text = massRatioLine(b.massKg);
    const m = text.match(/^([\d,.]+) M⊕$/);
    assert.ok(m, `${b.name} 文案应形如「N M⊕」：${text}`);
    const shown = Number(m[1].replace(/,/g, ""));
    // 文案按量级取 0/2/4 位小数，允许的舍入误差随之变化
    const tol = rel >= 1000 ? 0.5 : rel >= 1 ? 0.005 : 0.00005;
    assert.ok(Math.abs(shown - rel) <= tol,
      `${b.name} 相对倍数显示 ${shown}，应为 ${rel}`);
  }
});

test("formatMass / massRatioLine 对非正与非有限值返回占位符", () => {
  for (const bad of [NaN, Infinity, -Infinity, 0, -1, undefined, null]) {
    assert.equal(formatMass(bad), "—", `formatMass(${bad}) 应返回占位符`);
    assert.equal(massRatioLine(bad), "—", `massRatioLine(${bad}) 应返回占位符`);
  }
});
