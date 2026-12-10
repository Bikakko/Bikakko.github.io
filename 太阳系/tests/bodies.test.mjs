import test from "node:test";
import assert from "node:assert/strict";
import { PLANETS, SUN_CFG, MOON_CFG, SATURN_CFG, ringGap } from "../assets/solar/bodies.js";
import { axisObliquityDeg, equatorialToEcliptic, angularSeparationDeg, poleAt,
  spinAngleRad } from "../assets/solar/orientation-math.js";
import { orbitalPosition } from "../assets/solar/orbit-math.js";

const KM_PER_AU = 149597870.7;
const DEG = Math.PI / 180;
const AU_UNIT = 10.06;

// 权威数据快照（JPL SSD Table 1 J2000 / NSSDCA Fact Sheet / IAU 2015 PCK）
const EXPECTED = {
  "水星": {
    // IAU 2015 / JPL SSD 物理参数表平均半径（旧 2009 IAU 报告口径为 2439.7）
    radiusKm: 2439.4, aAU: 0.38709927, e: 0.20563593,
    incDeg: 7.00497902, nodeDeg: 48.33076593,
    varpiDeg: 77.45779628, meanLonDeg: 252.25032350, orbitDays: 87.969,
    obliquity: 0.034, rotationHours: 1407.6, retrograde: false,
  },
  "金星": {
    radiusKm: 6051.8, aAU: 0.72333566, e: 0.00677672,
    incDeg: 3.39467605, nodeDeg: 76.67984255,
    varpiDeg: 131.60246718, meanLonDeg: 181.97909950, orbitDays: 224.701,
    obliquity: 177.362, rotationHours: 5832.5, retrograde: true,
  },
  "地球": {
    radiusKm: 6371.0, aAU: 1.00000261, e: 0.01671123,
    incDeg: -0.00001531, nodeDeg: 0.0,
    varpiDeg: 102.93768193, meanLonDeg: 100.46457166, orbitDays: 365.256,
    obliquity: 23.439, rotationHours: 23.9345, retrograde: false,
  },
  "火星": {
    radiusKm: 3389.5, aAU: 1.52371034, e: 0.09339410,
    incDeg: 1.84969142, nodeDeg: 49.55953891,
    varpiDeg: 336.05637041, meanLonDeg: 355.44656795, orbitDays: 686.98,
    // pck00011 BODY499 完整模型（线性项 + NUT_PREC_RA/DEC 周期项）；
    // 只用线性项会得到 23.916°，与 NSSDCA 事实表的 25.19° 不符
    obliquity: 25.1916, rotationHours: 24.6230, retrograde: false,
  },
  "木星": {
    radiusKm: 69911, aAU: 5.20288700, e: 0.04838624,
    incDeg: 1.30439695, nodeDeg: 100.47390909,
    varpiDeg: 14.72847983, meanLonDeg: 34.39644051, orbitDays: 4332.59,
    obliquity: 3.120, rotationHours: 9.9249, retrograde: false,
  },
  "土星": {
    radiusKm: 58232, aAU: 9.53667594, e: 0.05386179,
    incDeg: 2.48599187, nodeDeg: 113.66242448,
    varpiDeg: 92.59887831, meanLonDeg: 49.95424423, orbitDays: 10759.2,
    obliquity: 26.730, rotationHours: 10.6562, retrograde: false,
  },
  "天王星": {
    radiusKm: 25362, aAU: 19.18916464, e: 0.04725744,
    incDeg: 0.77263783, nodeDeg: 74.01692503,
    varpiDeg: 170.95427630, meanLonDeg: 313.23810451, orbitDays: 30685.4,
    obliquity: 97.770, rotationHours: 17.2400, retrograde: true,
  },
  "海王星": {
    radiusKm: 24622, aAU: 30.06992276, e: 0.00859048,
    incDeg: 1.77004347, nodeDeg: 131.78422574,
    varpiDeg: 44.96476227, meanLonDeg: 304.87997031, orbitDays: 60189.0,
    // IAU 2015 PCK 更新了 W 速率（旧值 536.3128492 对应 16.11 h）。
    // 倾角取 pck00011 BODY899 **完整模型**（线性项 + NUT_PREC_RA/DEC 周期项）的 J2000 值；
    // 只用线性项会得到 27.848°，与 NSSDCA 事实表的 28.32° 不符（同一类错误见火星）
    obliquity: 28.3181, rotationHours: 15.9663, retrograde: false,
  },
};

const close = (a, b, tol) => Math.abs(a - b) <= tol;
const out = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } });

test("八大行星的半径与 J2000 轨道要素与权威表一致", () => {
  for (const cfg of PLANETS) {
    const e = EXPECTED[cfg.name];
    assert.ok(e, `缺少 ${cfg.name} 的预期数据`);
    assert.equal(cfg.radiusKm, e.radiusKm, `${cfg.name} 半径`);
    assert.ok(close(cfg.aAU, e.aAU, 1e-8), `${cfg.name} 半长轴`);
    assert.ok(close(cfg.e, e.e, 1e-9), `${cfg.name} 偏心率`);
    assert.ok(close(cfg.incDeg, e.incDeg, 1e-6), `${cfg.name} 轨道倾角`);
    assert.ok(close(cfg.nodeDeg, e.nodeDeg, 1e-6), `${cfg.name} 升交点`);
    assert.ok(close(cfg.varpiDeg, e.varpiDeg, 1e-6), `${cfg.name} 近日点经度`);
    assert.ok(close(cfg.meanLonDeg, e.meanLonDeg, 1e-6), `${cfg.name} 平黄经`);
    assert.ok(close(cfg.orbitDays, e.orbitDays, 1e-3), `${cfg.name} 公转周期`);
    assert.ok(close(cfg.radius, cfg.radiusKm / (KM_PER_AU / AU_UNIT), 1e-12), `${cfg.name} 半径比例`);
    assert.ok(close(cfg.orbit, cfg.aAU * AU_UNIT, 1e-12), `${cfg.name} 轨道比例`);
  }
});

test("IAU 自转速率与方向：恒星周期、逆行标志", () => {
  const all = [...PLANETS, SUN_CFG, MOON_CFG];
  for (const cfg of all) {
    const hours = 360 / Math.abs(cfg.spin.wRateDegPerDay) * 24;
    if (cfg === SUN_CFG) {
      assert.ok(close(hours, 609.12, 0.01), "太阳自转周期");
      assert.ok(cfg.spin.wRateDegPerDay > 0, "太阳顺行");
    } else if (cfg === MOON_CFG) {
      assert.ok(close(hours, 655.72, 0.01), "月球自转周期");
      assert.ok(cfg.spin.wRateDegPerDay > 0, "月球顺行");
    } else {
      const e = EXPECTED[cfg.name];
      assert.ok(Math.abs(hours - e.rotationHours) / e.rotationHours < 0.002, `${cfg.name} 自转周期`);
      assert.equal(cfg.spin.wRateDegPerDay < 0, e.retrograde, `${cfg.name} 自转方向`);
    }
  }
});

test("水星 W 的 5 个周期项与 pck00011 BODY199_NUT_PREC_PM 逐位一致", () => {
  const merc = PLANETS.find(p => p.name === "水星");
  assert.equal(merc.spin.w0Deg, 329.5988);
  assert.equal(merc.spin.wRateDegPerDay, 6.1385108);
  assert.deepEqual(merc.spin.periodicDeg, [
    { ampDeg: 0.01067257, phaseDeg: 174.7910857, rateDegPerDay: 4.092335 },
    { ampDeg: -0.00112309, phaseDeg: 349.5821714, rateDegPerDay: 8.184670 },
    { ampDeg: -0.00011040, phaseDeg: 164.3732571, rateDegPerDay: 12.277005 },
    { ampDeg: -0.00002539, phaseDeg: 339.1643429, rateDegPerDay: 16.369340 },
    { ampDeg: -0.00000571, phaseDeg: 153.9554286, rateDegPerDay: 20.461675 },
  ]);
  // pck 中 BODY199_NUT_PREC_RA / _DEC 全为 0，极轴不应带周期项
  assert.equal(merc.pole.periodic, undefined);
});

test("火星周期项与 pck00011 BODY499_NUT_PREC_RA/DEC/PM 逐位一致", () => {
  const mars = PLANETS.find(p => p.name === "火星");
  // pck 中 RA 15 项 / DEC 20 项 / PM 26 项，各自按下标配 BODY4_NUT_PREC_ANGLES[i]，
  // 长度不等，所以走独立索引通道（periodicRaDeg / periodicDecDeg），不能用共用角度的 periodicDeg。
  assert.equal(mars.pole.periodicDeg, undefined);
  assert.equal(mars.pole.periodicRaDeg.length, 5);
  assert.equal(mars.pole.periodicDecDeg.length, 5);
  assert.equal(mars.spin.periodicDeg.length, 6);

  // 幅度最大的三项：角度速率只有 0.5042615°/世纪，1800–2050 内几乎是常数偏置
  const bigRa = mars.pole.periodicRaDeg.at(-1);
  const bigDec = mars.pole.periodicDecDeg.at(-1);
  const bigPm = mars.spin.periodicDeg.at(-1);
  assert.deepEqual(
    [bigRa.ampDeg, bigRa.phaseDeg, bigDec.ampDeg, bigDec.phaseDeg, bigPm.ampDeg, bigPm.phaseDeg],
    [0.419057, 79.398797, 1.591274, 166.325722, 0.584542, 95.391654]);
  for (const t of [bigRa, bigDec, bigPm]) {
    assert.ok(close(t.rateDegPerDay, 0.5042615 / 36525, 1e-15), `速率 ${t.rateDegPerDay}`);
  }

  // 周期项带来的偏置：极轴方向约 1.57°、W 约 0.58°（J2000）
  const bare = {
    ...mars,
    pole: { ...mars.pole, periodicRaDeg: undefined, periodicDecDeg: undefined },
    spin: { ...mars.spin, periodicDeg: undefined },
  };
  const dPole = angularSeparationDeg(poleAt(mars, 0), poleAt(bare, 0));
  assert.ok(dPole > 1.5 && dPole < 1.63, `极轴偏置 ${dPole}°`);
  let dW = spinAngleRad(mars.spin, 0) - spinAngleRad(bare.spin, 0);
  dW = Math.atan2(Math.sin(dW), Math.cos(dW)) / DEG;
  assert.ok(Math.abs(dW) > 0.55 && Math.abs(dW) < 0.61, `W 偏置 ${dW}°`);
});

test("海王星周期项与 pck00011 BODY899_NUT_PREC_RA/DEC/PM 逐位一致", () => {
  const nep = PLANETS.find(p => p.name === "海王星");
  // pck 中 RA/DEC/PM 各只有 1 项且共用 BODY8_NUT_PREC_ANGLES[0]，
  // 所以走共用角度的 periodicDeg（火星那种长度不等的情况才需要独立索引通道）。
  assert.equal(nep.pole.periodicRaDeg, undefined);
  assert.equal(nep.pole.periodicDecDeg, undefined);
  assert.equal(nep.pole.periodicDeg.length, 1);
  assert.equal(nep.spin.periodicDeg.length, 1);

  const RATE = 52.316 / 36525;
  assert.deepEqual(nep.pole.periodicDeg[0],
    { raAmpDeg: 0.70, decAmpDeg: -0.51, phaseDeg: 357.85, rateDegPerDay: RATE });
  assert.deepEqual(nep.spin.periodicDeg[0],
    { ampDeg: -0.48, phaseDeg: 357.85, rateDegPerDay: RATE });
  // pck 中 BODY899_POLE_RA/DEC 的线性速率是 0：海王星的极轴进动全在周期项里
  assert.equal(nep.pole.raRatePerCentury, 0);
  assert.equal(nep.pole.decRatePerCentury, 0);

  // 漏掉周期项的后果：极轴方向偏 0.51°（表面 220 km），转轴倾角掉到 27.848°
  const bare = {
    ...nep,
    pole: { ...nep.pole, periodicDeg: undefined },
    spin: { ...nep.spin, periodicDeg: undefined },
  };
  const dPole = angularSeparationDeg(poleAt(nep, 0), poleAt(bare, 0));
  assert.ok(dPole > 0.50 && dPole < 0.52, `极轴偏置 ${dPole}°`);
  assert.ok(close(axisObliquityDeg(nep, 0), 28.3181, 1e-3), "完整模型 J2000 倾角");
  assert.ok(close(axisObliquityDeg(bare, 0), 27.848, 1e-3), "只线性项的倾角");
  // 倾角随历元缓慢变化：N 速率只有 52.316°/世纪，2050 年升到 28.357°
  assert.ok(close(axisObliquityDeg(nep, 18262.5), 28.3568, 1e-3), "2050 年倾角");

  // W 偏置随历元变号：1800 年 +0.460°、2000 年 +0.018°、2050 年 −0.195°
  const dW = (days) => {
    let d = spinAngleRad(nep.spin, days) - spinAngleRad(bare.spin, days);
    return Math.atan2(Math.sin(d), Math.cos(d)) / DEG;
  };
  assert.ok(close(dW(-73050), 0.4596, 1e-3), `1800 年 W 偏置 ${dW(-73050)}`);
  assert.ok(close(dW(0), 0.0180, 1e-3), `2000 年 W 偏置 ${dW(0)}`);
  assert.ok(close(dW(18262.5), -0.1953, 1e-3), `2050 年 W 偏置 ${dW(18262.5)}`);
});

test("水星平均半径取 IAU 2015 的 2439.4 km，落在 pck 三轴半径之间", () => {
  const merc = PLANETS.find(p => p.name === "水星");
  assert.equal(merc.radiusKm, 2439.4);
  assert.ok(merc.shape.polarKm <= merc.radiusKm && merc.radiusKm <= merc.shape.equatorialKm,
    `平均半径 ${merc.radiusKm} 应在 [${merc.shape.polarKm}, ${merc.shape.equatorialKm}] 内`);
});

test("IAU 极轴相对轨道面的倾角与资料一致", () => {
  for (const cfg of PLANETS) {
    const got = axisObliquityDeg(cfg);
    assert.ok(close(got, EXPECTED[cfg.name].obliquity, 0.01), `${cfg.name} 转轴倾角 ${got}`);
  }
  assert.ok(close(axisObliquityDeg(SUN_CFG), 7.252, 0.01), "太阳相对黄道倾角");
  // 月球极轴带光学天平动：真极轴绕黄极画一个半角约 1.54° 的锥（18.61 年一周），
  // Cassini 定律使它与轨道法线的夹角几乎恒定在 6.68° 附近。
  // IAU 极轴的**线性项**是进动锥的锥心而不是真实自转轴，不能拿来比倾角。
  const bare = { ...MOON_CFG, pole: { ...MOON_CFG.pole, periodicDeg: undefined } };
  const eclPole = equatorialToEcliptic(270, 90 - 23.4392911);
  assert.ok(close(angularSeparationDeg(poleAt(bare, 0), eclPole), 0.0216, 1e-3),
    "线性项极轴应几乎落在黄极上（进动锥锥心）");
  for (const days of [0, 900, 3652.5, 9131.25, 36525]) {
    const got = axisObliquityDeg(MOON_CFG, days);
    assert.ok(got > 6.5 && got < 6.9, `月球瞬时倾角 ${got}（t=${days}）应稳定在 6.68° 附近`);
  }
  assert.ok(close(MOON_CFG.obliquityDeg, 6.68, 1e-9));
  assert.equal(MOON_CFG.obliquityMaxDeg, 6.68);
});

test("所有行星与月球的公转方向均为顺行", () => {
  for (const cfg of [...PLANETS, MOON_CFG]) {
    const a = orbitalPosition(cfg, 0, out());
    const b = orbitalPosition(cfg, 5, out());
    const crossY = a.z * b.x - a.x * b.z;
    assert.ok(crossY > 0, `${cfg.name} 公转方向`);
  }
});

test("地球在 J2000 接近近日点", () => {
  const p = orbitalPosition(PLANETS.find(x => x.name === "地球"), 0, out());
  const rAU = Math.hypot(p.x, p.y, p.z) / AU_UNIT;
  assert.ok(close(rAU, 0.9833, 0.0002), `地球 J2000 日心距 ${rAU} AU`);
});

test("月球平均轨道要素：恒星月、近点月、近远地点、地月质心", () => {
  const rates = MOON_CFG.rates;
  const sidereal = 360 / (rates.meanLonDegPerCentury / 36525);
  const anomalistic = 360 / ((rates.meanLonDegPerCentury - rates.varpiDegPerCentury) / 36525);
  assert.ok(close(sidereal, 27.321582, 1e-6), `恒星月 ${sidereal}`);
  assert.ok(close(anomalistic, 27.554550, 1e-6), `近点月 ${anomalistic}`);

  const aKm = MOON_CFG.aAU * KM_PER_AU;
  assert.ok(close(aKm, 384400, 1), `月球平均距离 ${aKm}`);
  assert.ok(close(aKm * (1 - MOON_CFG.e), 363300, 100), "近地点");
  assert.ok(close(aKm * (1 + MOON_CFG.e), 405500, 100), "远地点");
  assert.ok(close(aKm * MOON_CFG.massRatio, 4670.7, 2), "地月质心偏移");

  // 月球自转周期应与恒星月同步（潮汐锁定）
  const rotationDays = 360 / MOON_CFG.spin.wRateDegPerDay;
  assert.ok(close(rotationDays, sidereal, 0.001), "月球自转与恒星月同步");
});

test("土星环内外缘与卡西尼缝/恩克缝按真实半径放置", () => {
  const ring = SATURN_CFG.ring;
  assert.equal(ring.innerKm, 74658);
  assert.equal(ring.outerKm, 136780);
  assert.equal(ring.cassiniInnerKm, 117580);
  assert.equal(ring.cassiniOuterKm, 122170);
  assert.equal(ring.enckeKm, 133590);

  const t = (km) => (km - ring.innerKm) / (ring.outerKm - ring.innerKm);
  const cassiniMid = (ring.cassiniInnerKm + ring.cassiniOuterKm) / 2;
  assert.ok(ringGap(t(cassiniMid), ring) < 1e-9, "卡西尼缝中心应为空隙");
  assert.ok(ringGap(t(ring.enckeKm), ring) < 1e-9, "恩克缝中心应为空隙");
  assert.equal(ringGap(0.5, ring), 1, "环带中部应完整覆盖");
  assert.ok(ring.gap(t(cassiniMid)) < 1e-9, "ring.gap 与模块数据自洽");
});

test("卫星数是 2026-11 的权威快照", () => {
  const counts = Object.fromEntries(PLANETS.map(p => [p.name, p.moons]));
  assert.deepEqual(
    { 木星: counts["木星"], 土星: counts["土星"], 天王星: counts["天王星"], 海王星: counts["海王星"] },
    { 木星: 115, 土星: 293, 天王星: 29, 海王星: 16 },
  );
  for (const p of PLANETS) {
    if (p.moons > 0) assert.equal(p.moonsAsOf, "2026-11");
  }
});

test("八大行星带 JPL Table 1 每世纪速率，且与恒星周期自洽", () => {
  const KEYS = [
    "aPerCentury", "ePerCentury", "incDegPerCentury",
    "meanLonDegPerCentury", "varpiDegPerCentury", "nodeDegPerCentury",
  ];
  for (const cfg of PLANETS) {
    const r = cfg.rates;
    assert.ok(r, `${cfg.name} 缺少长期项`);
    for (const k of KEYS) assert.ok(Number.isFinite(r[k]), `${cfg.name}.${k}`);

    // L̇ 已含平运动：由它反推的恒星周期应与 Table 1 的 orbitDays 一致，
    // 这是速率数值与既有权威要素相互独立的交叉校验。
    const period = 360 / (r.meanLonDegPerCentury / 36525);
    assert.ok(Math.abs(period - cfg.orbitDays) / cfg.orbitDays < 0.002,
      `${cfg.name} L̇ 与周期不一致：${period} vs ${cfg.orbitDays}`);
  }
  // 权威快照：水星平黄经速率、地球近日点进动、海王星节点速率
  const get = (name) => PLANETS.find(p => p.name === name).rates;
  assert.equal(get("水星").meanLonDegPerCentury, 149472.67411175);
  assert.equal(get("地球").varpiDegPerCentury, 0.32327364);
  assert.equal(get("海王星").nodeDegPerCentury, -0.00508664);
  assert.equal(get("地球").nodeDegPerCentury, 0.0);
});
