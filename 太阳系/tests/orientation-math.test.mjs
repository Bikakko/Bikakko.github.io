import test from "node:test";
import assert from "node:assert/strict";
import {
  spinAngleRad, poleAt, equatorialToEcliptic, eclipticToWorld,
  orbitNormalEcliptic, angularSeparationDeg, axisObliquityDeg,
} from "../assets/solar/orientation-math.js";
import { SUN_CFG, MOON_CFG, PLANETS } from "../assets/solar/bodies.js";

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const close = (a, b, tol) => Math.abs(a - b) <= tol;
const norm = v => Math.hypot(v.x, v.y, v.z);

test("自转角：速率为 0 / 非有限速率 / 非有限时间都退回 W0", () => {
  assert.ok(close(spinAngleRad({ w0Deg: 45, wRateDegPerDay: 0 }, 100), 45 * DEG, 1e-12));
  assert.ok(close(spinAngleRad({ w0Deg: 45, wRateDegPerDay: NaN }, 100), 45 * DEG, 1e-12));
  assert.ok(close(spinAngleRad({ w0Deg: 45, wRateDegPerDay: 10 }, Infinity), 45 * DEG, 1e-12));
  assert.ok(close(spinAngleRad({ wRateDegPerDay: 10 }, 0), 0, 1e-12));   // 缺省 W0 = 0
});

test("自转角：线性项按周期取模，负时间回绕到 [0, 2π)", () => {
  const spin = { w0Deg: 0, wRateDegPerDay: 360 };   // 周期 = 1 天
  assert.ok(close(spinAngleRad(spin, 1.5), Math.PI, 1e-12));
  assert.ok(close(spinAngleRad(spin, -0.25), 1.5 * Math.PI, 1e-12));
  assert.ok(close(spinAngleRad(spin, 0), 0, 1e-12));
});

test("自转角：二次项用完整 days，不被线性周期取模重置（回归）", () => {
  // 周期 = 1 天：days=100 时线性部分恰好整圈归零，
  // Ẅ·d² = 1e-4 × 100² = 1° 必须保留。旧实现若对整体取模会返回 0。
  const spin = { w0Deg: 0, wRateDegPerDay: 360, wRate2DegPerDay2: 1e-4 };
  assert.ok(close(spinAngleRad(spin, 100), 1 * DEG, 1e-12));
  assert.ok(close(spinAngleRad(spin, 200), 4 * DEG, 1e-12));
});

test("自转角：与完整公式 mod 360 等价，结果恒在 [0, 2π)", () => {
  for (const cfg of [SUN_CFG, MOON_CFG, ...PLANETS]) {
    for (const days of [0, 100, 365.25, 3652.5, -365.25]) {
      const s = cfg.spin;
      let full = (s.w0Deg || 0) + s.wRateDegPerDay * days
        + (s.wRate2DegPerDay2 || 0) * days * days;
      for (const t of s.periodicDeg || []) {
        full += t.ampDeg * Math.sin((t.phaseDeg + t.rateDegPerDay * days
          + (t.rate2DegPerDay2 || 0) * days * days) * DEG);
      }
      const expected = (((full % 360) + 360) % 360) * DEG;
      const got = spinAngleRad(s, days);
      assert.ok(close(got, expected, 1e-6), `${cfg.name} t=${days}: ${got} vs ${expected}`);
      assert.ok(got >= 0 && got < TAU, `${cfg.name} t=${days} 越界`);
    }
  }
});

test("自转角：周期项按各自周期取模，与完整 days 严格等价（回归）", () => {
  // 周期项绝不能套用线性项那个「按自转周期取模」的 days：5 个天平动周期
  // （87.97/43.98/29.32/21.99/17.59 d）与自转周期 58.646 d 不通约，
  // 套用会让相位每圈重置。这里用远大于自转周期的历元做等价性检验。
  const spin = {
    w0Deg: 329.5988, wRateDegPerDay: 6.1385108,
    periodicDeg: [
      { ampDeg: 0.01067257, phaseDeg: 174.7910857, rateDegPerDay: 4.092335 },
      { ampDeg: -0.00112309, phaseDeg: 349.5821714, rateDegPerDay: 8.184670 },
    ],
  };
  for (const days of [0.5, 58.646146, 3652.5, 36525, -3652.5, 1e6]) {
    let full = spin.w0Deg + spin.wRateDegPerDay * days;
    for (const t of spin.periodicDeg) {
      full += t.ampDeg * Math.sin((t.phaseDeg + t.rateDegPerDay * days) * DEG);
    }
    const expected = (((full % 360) + 360) % 360) * DEG;
    assert.ok(close(spinAngleRad(spin, days), expected, 1e-9), `t=${days}`);
  }
});

test("自转角：周期项确实生效，量级符合 IAU BODY199 天平动", () => {
  const merc = PLANETS.find(p => p.name === "水星");
  const linearOnly = { w0Deg: merc.spin.w0Deg, wRateDegPerDay: merc.spin.wRateDegPerDay };
  let maxDiff = 0;
  // 扫一个完整公转周期，周期项总和的峰值应达到主项 0.01067257° 的量级
  for (let d = 0; d <= 87.969; d += 0.05) {
    let diff = spinAngleRad(merc.spin, d) - spinAngleRad(linearOnly, d);
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));   // 折回 (-π, π]
    maxDiff = Math.max(maxDiff, Math.abs(diff) / DEG);
  }
  assert.ok(maxDiff > 0.008 && maxDiff < 0.013,
    `周期项峰值 ${maxDiff}° 应接近 0.01067257°`);

  // J2000 时刻：M1 = 174.7910857°，主项贡献 = 0.01067257·sin(174.7910857°)
  const at0 = spinAngleRad(merc.spin, 0) - spinAngleRad(linearOnly, 0);
  const want = 0.01067257 * Math.sin(174.7910857 * DEG)
    - 0.00112309 * Math.sin(349.5821714 * DEG)
    - 0.00011040 * Math.sin(164.3732571 * DEG)
    - 0.00002539 * Math.sin(339.1643429 * DEG)
    - 0.00000571 * Math.sin(153.9554286 * DEG);
  assert.ok(close(at0 / DEG, want, 1e-9), `J2000 周期项 ${at0 / DEG} vs ${want}`);
});

test("自转角：只有水星、月球、火星与海王星带 pck 周期项，其余天体为空", () => {
  for (const cfg of [SUN_CFG, MOON_CFG, ...PLANETS]) {
    const has = cfg.spin.periodicDeg !== undefined;
    assert.equal(has, ["水星", "月球", "火星", "海王星"].includes(cfg.name),
      `${cfg.name} W 周期项`);
    // 共用角度的极轴周期项只有月球与海王星有（两者 RA/DEC 都等长且同索引）
    assert.equal(cfg.pole.periodicDeg !== undefined, cfg.name === "月球" || cfg.name === "海王星",
      `${cfg.name} 共用角度极轴周期项`);
    // 独立索引通道只有火星有（pck 中 RA 15 项 / DEC 20 项，长度不等）
    const indep = cfg.pole.periodicRaDeg !== undefined || cfg.pole.periodicDecDeg !== undefined;
    assert.equal(indep, cfg.name === "火星", `${cfg.name} 独立索引极轴周期项`);
  }
});

test("周期项角度：带二次项时用完整 days，不被取模重置（回归）", () => {
  // pck 的 ANGLES 是 (度, 度/世纪, 度/世纪²)；有二次项时按周期取模会破坏相位。
  // 用「线性部分恰好整圈」的历元验证二次项仍被计入。
  const spin = {
    w0Deg: 0, wRateDegPerDay: 360,
    periodicDeg: [
      { ampDeg: 2, phaseDeg: 0, rateDegPerDay: 360, rate2DegPerDay2: 1e-4 },
      { ampDeg: 2, phaseDeg: 0, rateDegPerDay: 360 },   // 无二次项，走取模路径
    ],
  };
  // days = 100：线性角度整 100 圈归零，二次项给出 1e-4·100² = 1°
  const got = spinAngleRad(spin, 100) / DEG;
  const want = (2 * Math.sin(1 * DEG) + 2 * Math.sin(0)) ;
  assert.ok(close(got, want, 1e-9), `${got} vs ${want}`);
  // days = 200：二次项 4°
  const got2 = spinAngleRad(spin, 200) / DEG;
  assert.ok(close(got2, 2 * Math.sin(4 * DEG), 1e-9), `${got2}`);
});

test("月球极轴与自转角补齐 pck00011 BODY301 周期项（光学天平动）", () => {
  // RA 用 sin、DEC 用 cos；主项幅度 −3.8787° / 1.5419° / 3.5610°
  assert.equal(MOON_CFG.pole.periodicDeg.length, 13);
  assert.equal(MOON_CFG.spin.periodicDeg.length, 13);

  const bare = {
    ...MOON_CFG,
    pole: { ...MOON_CFG.pole, periodicDeg: undefined },
    spin: { ...MOON_CFG.spin, periodicDeg: undefined },
  };
  const wrap = (d) => Math.atan2(Math.sin(d), Math.cos(d));
  let maxPole = 0, maxSpin = 0;
  // 扫一个交点退行周期（18.61 年）的一半，天平动幅度应达到主项量级
  for (let d = 0; d <= 3400; d += 5) {
    const a = poleAt(MOON_CFG, d), b = poleAt(bare, d);
    maxPole = Math.max(maxPole, angularSeparationDeg(a, b));
    maxSpin = Math.max(maxSpin, Math.abs(wrap(spinAngleRad(MOON_CFG.spin, d)
      - spinAngleRad(bare.spin, d))) / DEG);
  }
  assert.ok(maxPole > 1.2 && maxPole < 4.2, `极轴天平动峰值 ${maxPole}°`);
  assert.ok(maxSpin > 2.5 && maxSpin < 3.7, `W 天平动峰值 ${maxSpin}°`);

  // J2000 时刻：逐项手算验证 RA 用 sin、DEC 用 cos
  const T = 0;
  let ra = MOON_CFG.pole.raDeg, dec = MOON_CFG.pole.decDeg;
  for (const t of MOON_CFG.pole.periodicDeg) {
    const th = (t.phaseDeg + t.rateDegPerDay * T) * DEG;
    ra += t.raAmpDeg * Math.sin(th);
    dec += t.decAmpDeg * Math.cos(th);
  }
  const want = equatorialToEcliptic(ra, dec);
  const got = poleAt(MOON_CFG, 0);
  assert.ok(close(got.x, want.x, 1e-12) && close(got.y, want.y, 1e-12)
    && close(got.z, want.z, 1e-12), "J2000 极轴应等于逐项手算结果");
});

test("火星极轴走独立索引通道，J2000 极轴等于逐项手算结果", () => {
  const mars = PLANETS.find(p => p.name === "火星");
  let ra = mars.pole.raDeg, dec = mars.pole.decDeg;
  for (const t of mars.pole.periodicRaDeg) ra += t.ampDeg * Math.sin(t.phaseDeg * DEG);
  for (const t of mars.pole.periodicDecDeg) dec += t.ampDeg * Math.cos(t.phaseDeg * DEG);
  const want = equatorialToEcliptic(ra, dec);
  const got = poleAt(mars, 0);
  assert.ok(close(got.x, want.x, 1e-12) && close(got.y, want.y, 1e-12)
    && close(got.z, want.z, 1e-12), "J2000 极轴应等于逐项手算结果");

  // 独立通道与共用通道互不干扰：共用通道为空时结果不变
  const shared = {
    ...mars,
    pole: { ...mars.pole, periodicRaDeg: undefined, periodicDecDeg: undefined },
  };
  const a = poleAt(mars, 1234.5), b = poleAt(shared, 1234.5);
  assert.ok(angularSeparationDeg(a, b) > 1.4, "去掉周期项后极轴应明显偏移");
});

test("极轴：所有天体在 J2000 与百年后都是单位向量", () => {
  for (const cfg of [SUN_CFG, MOON_CFG, ...PLANETS]) {
    for (const days of [0, 36525]) {
      const p = poleAt(cfg, days);
      assert.ok(close(norm(p), 1, 1e-12), `${cfg.name} t=${days}`);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
    }
  }
});

test("极轴：地球 J2000 北极 = 赤道 (0,0,1) 转过黄赤交角", () => {
  const earth = PLANETS.find(p => p.name === "地球");
  const p = poleAt(earth, 0);
  const eps = 23.4392911 * DEG;
  // 赤道北天极 (0,0,1) → 黄道 (0, sin ε, cos ε)
  assert.ok(close(p.x, 0, 1e-9));
  assert.ok(close(p.y, Math.sin(eps), 1e-9));
  assert.ok(close(p.z, Math.cos(eps), 1e-9));
});

test("极轴：每世纪线性项外推；无速率时恒定", () => {
  const cfg = { pole: { raDeg: 100, decDeg: 60, raRatePerCentury: 0.5, decRatePerCentury: -0.2 } };
  const p1 = poleAt(cfg, 36525);
  const direct = equatorialToEcliptic(100.5, 59.8);
  assert.ok(close(p1.x, direct.x, 1e-12));
  assert.ok(close(p1.y, direct.y, 1e-12));
  assert.ok(close(p1.z, direct.z, 1e-12));

  const fixed = { pole: { raDeg: 100, decDeg: 60 } };
  const a = poleAt(fixed, 0), b = poleAt(fixed, 73050);
  assert.ok(close(a.x, b.x, 1e-12) && close(a.y, b.y, 1e-12) && close(a.z, b.z, 1e-12));
});

test("黄道到世界坐标映射 (x,y,z) → (x,z,-y)", () => {
  assert.deepEqual(eclipticToWorld({ x: 1, y: 2, z: 3 }), { x: 1, y: 3, z: -2 });
});

test("轨道法线：零倾角指黄北，90° 倾角按交点取向", () => {
  const n0 = orbitNormalEcliptic(0, 123);
  assert.ok(close(n0.x, 0, 1e-12) && close(n0.y, 0, 1e-12) && close(n0.z, 1, 1e-12));
  const n90 = orbitNormalEcliptic(90, 0);
  assert.ok(close(n90.x, 0, 1e-12));
  assert.ok(close(n90.y, -1, 1e-12));
  assert.ok(close(n90.z, 0, 1e-9));
});

test("角距：平行/正交/反平行与缩放不变性", () => {
  const a = { x: 1, y: 0, z: 0 };
  assert.ok(close(angularSeparationDeg(a, { x: 2, y: 0, z: 0 }), 0, 1e-9));
  assert.ok(close(angularSeparationDeg(a, { x: 0, y: 3, z: 0 }), 90, 1e-9));
  assert.ok(close(angularSeparationDeg(a, { x: -1, y: 0, z: 0 }), 180, 1e-9));
});

test("转轴倾角：地球 ≈23.44°，金星逆行接近 180°，天王星侧躺 >90°", () => {
  const earth = PLANETS.find(p => p.name === "地球");
  const venus = PLANETS.find(p => p.name === "金星");
  const uranus = PLANETS.find(p => p.name === "天王星");
  assert.ok(close(axisObliquityDeg(earth), 23.4392911, 0.01));
  assert.ok(close(axisObliquityDeg(venus), venus.obliquityDeg, 0.5));
  assert.ok(close(axisObliquityDeg(uranus), uranus.obliquityDeg, 0.5));
});