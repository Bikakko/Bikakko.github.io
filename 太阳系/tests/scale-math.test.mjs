/* ============================================================
   尺度与物理量派生（scale-math.js）

   核心断言：派生量与 JPL SSD「Planetary Physical Parameters」的
   BulkDensity / EquatorialGravity / SiderealRotationPeriod 三列
   逐位吻合——这验证「不另存一份权威值、直接由 bodies.js 派生」
   的做法成立，少一套数据就少一处可能自相矛盾的地方。

   地球是唯一例外：JPL 表的 Earth 5.97217 / 9.80 是地球本体，
   程序取地月系合计（EMB），差 1.23%（见 bodies.js massKg 注释）。
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PLANETS, MOON_CFG, SUN_CFG, EARTH_CFG } from "../assets/solar/bodies.js";
import {
  meanDiameterKm, equatorialCircumferenceKm, flattening,
  surfaceAreaKm2, volumeKm3,
  bulkDensityGcm3, equatorialGravity, escapeVelocityKms,
  rotationPeriodDays, isRetrogradeSpin,
  fmtKm, fmtLength, fmtRatio, fmtRotation, spinDirectionLine,
  diameterLine, equatorLine, flatteningLine,
  areaLine, volumeLine, densityLine, gravityLine,
} from "../assets/solar/scale-math.js";

const ALL = [...PLANETS, MOON_CFG, SUN_CFG];
const byName = (n) => ALL.find((b) => b.name === n);

// JPL SSD Planetary Physical Parameters 原文
const JPL = {
  水星: { rho: 5.4289, g: 3.70, rot: 58.6462 },
  金星: { rho: 5.243, g: 8.87, rot: -243.018 },
  地球: { rho: 5.5134, g: 9.80, rot: 0.99726968 },
  火星: { rho: 3.9340, g: 3.71, rot: 1.02595676 },
  木星: { rho: 1.3262, g: 24.79, rot: 0.41354 },
  土星: { rho: 0.6871, g: 10.44, rot: 0.44401 },
  天王星: { rho: 1.270, g: 8.87, rot: -0.71833 },
  海王星: { rho: 1.638, g: 11.15, rot: 0.67125 },
};
const pct = (a, b) => (a / b - 1) * 100;

/* ---------- 尺度 ---------- */

test("直径与周长：球体用 radiusKm，扁球体周长用赤道半径", () => {
  // 地球平均直径 2×6371.0084（radiusKm 取事实表平均半径）
  assert.equal(meanDiameterKm(EARTH_CFG), 2 * EARTH_CFG.radiusKm);
  // 赤道周长用赤道半径 6378.1366 → 40075 km
  const circ = equatorialCircumferenceKm(EARTH_CFG);
  assert.ok(Math.abs(circ - 40075.017) < 0.01, `地球赤道周长 ${circ} 应约 40075 km`);
  // 球体（无 shape）退化为 radiusKm
  assert.equal(equatorialCircumferenceKm(SUN_CFG), 2 * Math.PI * SUN_CFG.radiusKm);
  assert.equal(equatorialCircumferenceKm(MOON_CFG), 2 * Math.PI * MOON_CFG.radiusKm);
});

test("扁率 = (a−b)/a，无 shape 的天体为 0", () => {
  assert.ok(Math.abs(flattening(EARTH_CFG) - 0.003353) < 1e-6, "地球扁率约 0.335%");
  assert.ok(Math.abs(flattening(byName("土星")) - 0.09796) < 1e-5, "土星扁率约 9.8%，太阳系最扁");
  assert.ok(Math.abs(flattening(byName("木星")) - 0.06487) < 1e-5, "木星扁率约 6.5%");
  for (const b of [SUN_CFG, MOON_CFG, byName("金星")]) {
    assert.equal(flattening(b), 0, `${b.name} 在 pck 中为球体，扁率应为 0`);
  }
});

test("表面积与体积：扁球体公式正确，球体退化", () => {
  // 地球：扁球体面积应略小于同体积球
  const sphere = 4 * Math.PI * EARTH_CFG.radiusKm ** 2;
  const oblate = surfaceAreaKm2(EARTH_CFG);
  assert.ok(oblate > 0 && oblate < sphere * 1.001, "扁球体表面积应与等体积球相近");
  // 体积：a²b 与 a³ 的关系
  const a = EARTH_CFG.shape.equatorialKm, b = EARTH_CFG.shape.polarKm;
  assert.equal(volumeKm3(EARTH_CFG), (4 / 3) * Math.PI * a ** 2 * b);
  // 球体退化为 4/3πr³
  assert.equal(volumeKm3(SUN_CFG), (4 / 3) * Math.PI * SUN_CFG.radiusKm ** 3);
});

/* ---------- 物理量与 JPL 权威表对账 ---------- */

test("平均密度与 JPL BulkDensity 逐位吻合（地球因 EMB 口径差 1.23%）", () => {
  for (const b of PLANETS) {
    const j = JPL[b.name];
    const diff = pct(bulkDensityGcm3(b), j.rho);
    const tol = b === EARTH_CFG ? 1.25 : 0.1;
    assert.ok(Math.abs(diff) < tol,
      `${b.name} 密度 ${bulkDensityGcm3(b).toFixed(4)} vs JPL ${j.rho}，差 ${diff.toFixed(3)}%`);
  }
});

test("赤道表面重力与 JPL EquatorialGravity 逐位吻合（地球因 EMB 口径差 1.21%）", () => {
  for (const b of PLANETS) {
    const j = JPL[b.name];
    const diff = pct(equatorialGravity(b), j.g);
    const tol = b === EARTH_CFG ? 1.25 : 0.15;
    assert.ok(Math.abs(diff) < tol,
      `${b.name} 重力 ${equatorialGravity(b).toFixed(2)} vs JPL ${j.g}，差 ${diff.toFixed(3)}%`);
  }
});

test("自转周期与 JPL SiderealRotationPeriod 吻合（海王星因 pck/表版本差 0.89%）", () => {
  for (const b of PLANETS) {
    const j = JPL[b.name];
    const p = rotationPeriodDays(b);
    const diff = pct(p, Math.abs(j.rot));
    // 海王星 pck00011 用 2015 IAU 值（0.66526 d），JPL 表是更新的 0.67125 d
    const tol = b.name === "海王星" ? 1.0 : 0.01;
    assert.ok(Math.abs(diff) < tol,
      `${b.name} 自转 ${p.toFixed(5)} d vs JPL ${Math.abs(j.rot)} d，差 ${diff.toFixed(3)}%`);
  }
});

test("逆行自转由 wRate 符号判定，与 JPL 表的负号一致", () => {
  for (const b of PLANETS) {
    const j = JPL[b.name];
    assert.equal(isRetrogradeSpin(b), j.rot < 0,
      `${b.name} 逆行判定应与 JPL 表符号一致`);
  }
  // 金星与天王星逆行，其余顺行
  assert.ok(isRetrogradeSpin(byName("金星")));
  assert.ok(isRetrogradeSpin(byName("天王星")));
  assert.ok(!isRetrogradeSpin(EARTH_CFG));
});

test("逃逸速度与 JPL EscapeVelocity 吻合（气态巨行星差 ≤ 2%）", () => {
  // JPL 表的逃逸速度按「赤道半径 + 质量」算，本实现同口径；
  // 木星/土星差 1.1%/1.7%，源于 JPL 表用 DE441 GM☉、本实现用 massKg 换算。
  const J = { 水星: 4.25, 金星: 10.36, 地球: 11.19, 火星: 5.03,
    木星: 60.20, 土星: 36.09, 天王星: 21.38, 海王星: 23.56 };
  for (const b of PLANETS) {
    const diff = pct(escapeVelocityKms(b), J[b.name]);
    const tol = b === EARTH_CFG ? 0.6 : 2.0;
    assert.ok(Math.abs(diff) < tol,
      `${b.name} 逃逸速度 ${escapeVelocityKms(b).toFixed(2)} vs JPL ${J[b.name]}，差 ${diff.toFixed(3)}%`);
  }
  // 月球约 2.38 km/s
  assert.ok(Math.abs(escapeVelocityKms(MOON_CFG) - 2.3757) < 0.01);
});

/* ---------- 文案 ---------- */

test("fmtLength：< 1e6 km 用 km，≥ 1e6 km 用「万 km」", () => {
  assert.equal(fmtLength(12742), "12,742 km");
  assert.equal(fmtLength(1391400), "139.1 万 km");
});

test("fmtRatio 按量级选小数位", () => {
  assert.equal(fmtRatio(0.0562), "0.0562");
  assert.equal(fmtRatio(120.51), "120.51");
  assert.equal(fmtRatio(1302096.57), "1,302,097");
});

test("fmtRotation：只给周期，方向另起一行", () => {
  assert.equal(fmtRotation(EARTH_CFG), "23.93 小时");
  // 逆行天体不再在周期后带括注——方向由 spinDirectionLine 单独成行
  assert.equal(fmtRotation(byName("金星")), "243.02 天");
  assert.equal(fmtRotation(byName("天王星")), "17.24 小时");
  assert.equal(fmtRotation(SUN_CFG), "25.38 天");
  for (const b of ALL) {
    assert.ok(!fmtRotation(b).includes("逆行") && !fmtRotation(b).includes("顺行"),
      `${b.name} 周期行不应带方向括注：${fmtRotation(b)}`);
  }
});

test("spinDirectionLine：自西向东（顺行）/ 自东向西（逆行）", () => {
  assert.equal(spinDirectionLine(EARTH_CFG), "自西向东（顺行）");
  assert.equal(spinDirectionLine(SUN_CFG), "自西向东（顺行）");
  assert.equal(spinDirectionLine(MOON_CFG), "自西向东（顺行）");
  assert.equal(spinDirectionLine(byName("金星")), "自东向西（逆行）");
  assert.equal(spinDirectionLine(byName("天王星")), "自东向西（逆行）");
});

test("自转方向两种说法与 wRate 符号严格等价（与 JPL 表负号一致）", () => {
  for (const b of PLANETS) {
    const j = JPL[b.name];
    // JPL 表的 SiderealRotationPeriod 负号即逆行
    assert.equal(isRetrogradeSpin(b), j.rot < 0, `${b.name} 逆行判定应与 JPL 表符号一致`);
    // 「自东向西」⇔ 逆行；「自西向东」⇔ 顺行
    assert.equal(spinDirectionLine(b).startsWith("自东向西"), j.rot < 0,
      `${b.name} 方向文案应与逆行标志一致`);
    assert.equal(spinDirectionLine(b).includes("（逆行）"), j.rot < 0,
      `${b.name} 括注应与逆行标志一致`);
  }
  // 倾角 > 90° 即逆行：金星 177.36°、天王星 97.77°
  assert.ok(byName("金星").obliquityDeg > 90 && isRetrogradeSpin(byName("金星")));
  assert.ok(byName("天王星").obliquityDeg > 90 && isRetrogradeSpin(byName("天王星")));
  // 其余天体倾角 < 90° 且顺行
  for (const b of PLANETS) {
    if (b.name === "金星" || b.name === "天王星") continue;
    assert.ok(b.obliquityDeg < 90 && !isRetrogradeSpin(b),
      `${b.name} 倾角 ${b.obliquityDeg}° 应顺行`);
  }
});

/* ---------- 信息卡：一行一个量，口径不同不同行 ---------- */

test("平均直径与赤道周长各占一行，且口径写明在标签上", () => {
  // 平均直径用体积平均半径；赤道周长用赤道半径
  assert.equal(diameterLine(EARTH_CFG), "12,742 km");
  assert.equal(equatorLine(EARTH_CFG), "40,075 km");
  assert.equal(diameterLine(SUN_CFG), "139.1 万 km");
  assert.equal(equatorLine(SUN_CFG), "437.1 万 km");
  // 拆行后行内不再出现第二个量的字样，避免一行两义
  for (const b of ALL) {
    assert.ok(!diameterLine(b).includes("周长") && !diameterLine(b).includes("扁率"),
      `${b.name} 直径行不应混入周长/扁率`);
    assert.ok(!equatorLine(b).includes("直径") && !equatorLine(b).includes("扁率"),
      `${b.name} 赤道周长行不应混入直径/扁率`);
  }
});

test("扁率：扁球体给百分比，pck 球体标注「按球体建模」而非裸 0", () => {
  assert.equal(flatteningLine(EARTH_CFG), "0.34%");
  assert.equal(flatteningLine(byName("土星")), "9.80%");
  assert.equal(flatteningLine(byName("木星")), "6.49%");
  // 水星扁率 0.093% 仍如实给出，不做「< 0.1% 就不显示」的隐藏
  assert.equal(flatteningLine(byName("水星")), "0.09%");
  // 太阳/金星/月球在 pck 中三轴相等：无 shape，注明是建模口径
  for (const b of [SUN_CFG, MOON_CFG, byName("金星")]) {
    assert.equal(flatteningLine(b), "0（按球体建模）", `${b.name} 应注明球体建模`);
  }
});

test("密度与重力各占一行，不再拼成一行", () => {
  assert.equal(densityLine(EARTH_CFG), "5.581 g/cm³");
  assert.equal(gravityLine(EARTH_CFG), "9.92 m/s²");
  assert.equal(densityLine(SUN_CFG), "1.410 g/cm³");
  assert.equal(gravityLine(byName("木星")), "24.79 m/s²");
  for (const b of ALL) {
    assert.ok(!densityLine(b).includes("重力"), `${b.name} 密度行不应含重力`);
    assert.ok(!gravityLine(b).includes("密度"), `${b.name} 重力行不应含密度`);
  }
});

test("表面积与体积各占一行，单位写「倍地球」", () => {
  assert.equal(areaLine(EARTH_CFG, EARTH_CFG), "1 倍地球");
  assert.equal(volumeLine(EARTH_CFG, EARTH_CFG), "1 倍地球");
  assert.equal(areaLine(SUN_CFG, EARTH_CFG), "11,924 倍地球");
  assert.equal(volumeLine(SUN_CFG, EARTH_CFG), "1,302,096 倍地球");
  assert.equal(areaLine(MOON_CFG, EARTH_CFG), "0.0744 倍地球");
  assert.equal(volumeLine(MOON_CFG, EARTH_CFG), "0.0203 倍地球");
  // 行内不再出现另一个量的名字
  for (const b of ALL) {
    assert.ok(!areaLine(b, EARTH_CFG).includes("体积"), `${b.name} 表面积行不应含体积`);
    assert.ok(!volumeLine(b, EARTH_CFG).includes("表面积"), `${b.name} 体积行不应含表面积`);
  }
});

test("10 个天体都能生成全部 9 行文案，无 undefined/NaN", () => {
  for (const b of ALL) {
    for (const [label, fn] of [
      ["平均直径", () => diameterLine(b)],
      ["赤道周长", () => equatorLine(b)],
      ["扁率", () => flatteningLine(b)],
      ["表面积", () => areaLine(b, EARTH_CFG)],
      ["体积", () => volumeLine(b, EARTH_CFG)],
      ["平均密度", () => densityLine(b)],
      ["赤道重力", () => gravityLine(b)],
      ["自转周期", () => fmtRotation(b)],
      ["自转方向", () => spinDirectionLine(b)],
    ]) {
      const t = fn();
      assert.ok(typeof t === "string" && t.length > 0, `${b.name} ${label} 应为非空字符串`);
      assert.ok(!/undefined|NaN|Infinity/.test(t), `${b.name} ${label} 文案含异常值：${t}`);
    }
  }
});

test("fmtKm 加千分位", () => {
  assert.equal(fmtKm(40075.017), "40,075");
  assert.equal(fmtKm(1391400), "1,391,400");
});

/* ---------- 信息卡行序（读 solar.html 锁结构，防止以后被改回） ---------- */

test("信息卡行序：运动学一组在前，尺度物理量一组在后，一行一个量", () => {
  const html = readFileSync(new URL("../solar.html", import.meta.url), "utf8");
  // infoWrap 是外层容器，info 是内层卡片；卡片内容止于质心偏移行之后
  const start = html.indexOf('<div class="info" id="info">');
  const end = html.indexOf('<div class="tip"', start);
  assert.ok(start > 0 && end > start, "应能定位信息卡片段");
  const card = html.slice(start, end);

  // 标签顺序即面板行序
  const labels = [...card.matchAll(/<span class="k">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(labels, [
    "类型", "半长轴", "偏心率",
    "公转周期", "自转周期", "自转方向", "卫星",
    "质量", "质量/地球",
    "平均直径", "赤道周长", "扁率", "表面积", "体积",
    "平均密度", "赤道重力",
    "轨道倾角", "质心偏移",
  ], "信息卡标签顺序应符合「运动学 → 质量 → 尺度 → 物理量」分组");

  // 自转周期与自转方向必须紧跟公转周期（用户要求：运动学信息聚在一起）
  const i = (n) => labels.indexOf(n);
  assert.equal(i("自转周期"), i("公转周期") + 1, "自转周期应紧接公转周期");
  assert.equal(i("自转方向"), i("自转周期") + 1, "自转方向应紧接自转周期");
  // 轨道倾角仍在末尾，不插到运动学组里
  assert.ok(i("轨道倾角") > i("赤道重力"), "轨道倾角保持在末组");

  // 一行一个量：每个 .k 后面只跟一个 .v
  for (const row of card.matchAll(/<div>(.*?)<\/div>/g)) {
    const k = (row[1].match(/class="k"/g) || []).length;
    const v = (row[1].match(/class="v"/g) || []).length;
    if (k === 0 && v === 0) continue;   // infoBaryRow 这类无标签行
    assert.equal(k, 1, `每行应只有一个标签：${row[1]}`);
    assert.equal(v, 1, `每行应只有一个值：${row[1]}`);
  }
});
