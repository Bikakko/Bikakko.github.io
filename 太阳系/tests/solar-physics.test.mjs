import test from "node:test";
import assert from "node:assert/strict";
import {
  SOLAR_RADIUS_KM, LIMB_DARKENING, LIMB_DARKENING_RGB, limbDarkening, limbColor,
  GRANULE_KM, SUPERGRANULE_KM, granuleFreq, supergranuleFreq,
  DIFF_ROTATION, CARRINGTON_DEG_PER_DAY,
  diffRotationDegPerDay, diffDriftDegPerDay,
  DRIFT_CYCLE_DAYS, DRIFT_CHURN_MAX_PER_SEC, driftCycleDays, driftPhases,
} from "../assets/solar/solar-physics.js";
import { SUN_CFG } from "../assets/solar/bodies.js";

const close = (a, b, tol) => Math.abs(a - b) <= tol;

test("临边昏暗：Cox (2000) Allen's AQ 550 nm 二阶多项式，中心 1 边缘 0.30", () => {
  const { a0, a1, a2 } = LIMB_DARKENING;
  assert.ok(close(a0 + a1 + a2, 1.0, 1e-12), "系数和应为 1（中心归一）");
  assert.ok(close(limbDarkening(1), 1.0, 1e-12), "日面中心 I/I(1)=1");
  assert.ok(close(limbDarkening(0), 0.30, 1e-12), "边缘 I/I(1)=0.30");
  // [0,1] 上单调递增（中心比边缘亮）
  let prev = limbDarkening(0);
  for (let i = 1; i <= 20; i++) {
    const cur = limbDarkening(i / 20);
    assert.ok(cur >= prev - 1e-12, `μ=${i / 20} 处应单调不减`);
    prev = cur;
  }
  // 越界 μ 钳制到 [0,1]
  assert.ok(close(limbDarkening(-1), limbDarkening(0), 1e-12));
  assert.ok(close(limbDarkening(2), limbDarkening(1), 1e-12));
});

test("米粒组织尺度标定到真实 km：米粒 1000 / 超米粒 30000", () => {
  assert.equal(GRANULE_KM, 1000);
  assert.equal(SUPERGRANULE_KM, 30000);
  assert.equal(SOLAR_RADIUS_KM, 695700);
  // 单位球面噪声频率 = R☉ / 尺度km
  assert.ok(close(granuleFreq(), 695.7, 1e-9));
  assert.ok(close(supergranuleFreq(), 23.19, 1e-9));
  assert.ok(granuleFreq() > supergranuleFreq() * 20, "米粒频率远高于超米粒");
});

test("较差自转：Snodgrass & Ulrich 1990 赤道 24.47d / 极区 34.2d", () => {
  assert.equal(DIFF_ROTATION.A, 14.713);
  assert.equal(DIFF_ROTATION.B, -2.396);
  assert.equal(DIFF_ROTATION.C, -1.787);
  const eq = diffRotationDegPerDay(0);
  const pole = diffRotationDegPerDay(90);
  assert.ok(close(eq, 14.713, 1e-9), "赤道恒星自转率");
  assert.ok(close(pole, 10.530, 1e-9), "极区恒星自转率");
  assert.ok(close(360 / eq, 24.47, 0.01), "赤道周期 ~24.47 天");
  assert.ok(close(360 / pole, 34.19, 0.05), "极区周期 ~34.2 天");
  // 纬度越高转得越慢（单调递减）
  assert.ok(diffRotationDegPerDay(30) < eq);
  assert.ok(diffRotationDegPerDay(60) < diffRotationDegPerDay(30));
  assert.ok(diffRotationDegPerDay(60) > pole);
  // 南北半球对称
  assert.ok(close(diffRotationDegPerDay(-45), diffRotationDegPerDay(45), 1e-12));
});

test("差速漂移与刚体平均合成出真实局部自转；与 bodies.js 单一数据源", () => {
  // 刚体平均率必须与 SUN_CFG.spin 一致（Carrington 恒星平均）
  assert.ok(close(CARRINGTON_DEG_PER_DAY, SUN_CFG.spin.wRateDegPerDay, 1e-9));
  assert.equal(SOLAR_RADIUS_KM, SUN_CFG.radiusKm);
  // shader 世界系自转 = 刚体平均 − 漂移 = 局部真实率
  for (const lat of [0, 26, 45, 60, 90]) {
    const drift = diffDriftDegPerDay(lat);
    assert.ok(close(CARRINGTON_DEG_PER_DAY - drift, diffRotationDegPerDay(lat), 1e-9),
      `纬度 ${lat} 合成自转率`);
  }
  // 赤道比平均快（漂移负），极区比平均慢（漂移正）
  assert.ok(diffDriftDegPerDay(0) < 0);
  assert.ok(diffDriftDegPerDay(90) > 0);
  assert.ok(close(diffDriftDegPerDay(0), -0.5286, 1e-3));
  assert.ok(close(diffDriftDegPerDay(90), 3.6544, 1e-3));
});

test("漂移相位：两路错开半个周期，权重和恒为 1，漂移时间有界", () => {
  assert.equal(DRIFT_CYCLE_DAYS, 1);
  for (const t of [0, 0.37, 12.9, 9840.5, 365250, -777.7]) {
    const d = driftPhases(t, DRIFT_CYCLE_DAYS);
    assert.ok(close(d.w0 + d.w1, 1, 1e-12), `t=${t} 权重和应为 1`);
    assert.ok(d.w0 >= 0 && d.w1 >= 0, `t=${t} 权重非负`);
    assert.ok(Math.abs(d.t0) <= DRIFT_CYCLE_DAYS / 2 + 1e-12, `t=${t} 漂移时间 A 有界`);
    assert.ok(Math.abs(d.t1) <= DRIFT_CYCLE_DAYS / 2 + 1e-12, `t=${t} 漂移时间 B 有界`);
  }
  // 两路相位恒差半个周期
  assert.ok(close(Math.abs(driftPhases(3.21, 4).t0 - driftPhases(3.21, 4).t1), 2, 1e-12));
  // 重置落在零权重上，图案跳变不可见
  assert.ok(close(driftPhases(0, 1).w0, 0, 1e-12), "相位归零时 A 路权重为 0");
  assert.ok(close(driftPhases(0.5, 1).w1, 0, 1e-12), "B 路归零时权重为 0");
  // 纯函数：同一输入结果恒定，静态截图可复现
  assert.deepEqual(driftPhases(9840.5, 1), driftPhases(9840.5, 1));
});

test("图案按寿命翻新：可见剪切 < 1%，原实现在 2026 年放大到 700 倍以上", () => {
  // ω'(φ) = cosφ·(2B·sinφ + 4C·sin³φ)，单位 °/天/弧度
  const slope = (latDeg) => {
    const p = (latDeg * Math.PI) / 180;
    const s = Math.sin(p);
    return Math.abs(Math.cos(p) * (2 * DIFF_ROTATION.B * s + 4 * DIFF_ROTATION.C * s * s * s));
  };
  let maxSlope = 0;
  for (let lat = 0; lat <= 90; lat += 0.5) maxSlope = Math.max(maxSlope, slope(lat));
  assert.ok(close(maxSlope, 4.51, 0.02), `ω' 最大值应在纬度 ~56° 处约 4.51，实测 ${maxSlope}`);

  // 加权后的可见剪切 = |ω'|·T/8（弧度/弧度，无量纲）
  const visibleShear = (T) => ((maxSlope * Math.PI) / 180) * (T / 8);
  assert.ok(visibleShear(DRIFT_CYCLE_DAYS) < 0.01, "1 天寿命下可见剪切 < 1%");
  // 原实现把绝对模拟时间直接乘进漂移，t=9840 天（2026 年）时
  assert.ok(((maxSlope * Math.PI) / 180) * 9840 > 700, "原实现 2026 年剪切 > 700 rad/rad");
  // 漂移角本身也有界：|drift| ≤ 极区漂移率 × T/2
  const maxDriftDeg = diffDriftDegPerDay(90) * (DRIFT_CYCLE_DAYS / 2);
  assert.ok(maxDriftDeg < 2, `漂移角上界 ${maxDriftDeg}°（原实现 2026 年极区为 36000°）`);
});

test("倍速播放时放大图案寿命，翻新速率封顶 2 次/秒", () => {
  assert.equal(DRIFT_CHURN_MAX_PER_SEC, 2);
  // 1:1 实时到 1 天/秒：寿命就是 1 天
  for (const r of [1, 60, 600, 3600, 21600, 86400]) {
    assert.equal(driftCycleDays(r), DRIFT_CYCLE_DAYS, `倍速 ${r} 寿命仍为 1 天`);
  }
  assert.ok(close(driftCycleDays(604800), 3.5, 1e-12), "7 天/秒 → 寿命 3.5 天");
  assert.ok(close(driftCycleDays(2592000), 15, 1e-12), "30 天/秒 → 寿命 15 天");
  for (const r of [1, 3600, 86400, 604800, 2592000]) {
    const churn = r / 86400 / driftCycleDays(r);
    assert.ok(churn <= DRIFT_CHURN_MAX_PER_SEC + 1e-12, `倍速 ${r} 翻新 ${churn} 次/秒`);
  }
  // 最高倍速下可见剪切仍 < 16%
  const maxSlope = 4.51;
  const shear = ((maxSlope * Math.PI) / 180) * (driftCycleDays(2592000) / 8);
  assert.ok(shear < 0.16, `最高倍速可见剪切 ${shear}`);
});

test("分波段临边昏暗：550nm 与 LIMB_DARKENING 一致，R/G/B 均单调且边缘呈红移暖色", () => {
  for (const ch of ["r", "g", "b"]) {
    const c = LIMB_DARKENING_RGB[ch];
    assert.ok(close(c.a0 + c.a1 + c.a2, 1.0, 1e-12), `${ch} 系数和应为 1`);
  }
  assert.deepEqual(LIMB_DARKENING_RGB.g, LIMB_DARKENING);
  const center = limbColor(1);
  assert.ok(close(center.r, 1, 1e-12) && close(center.g, 1, 1e-12) && close(center.b, 1, 1e-12));
  const edge = limbColor(0);
  assert.ok(edge.r > edge.g && edge.g > edge.b && edge.b > 0, `边缘应 R>G>B>0，实际 ${JSON.stringify(edge)}`);
  assert.ok(close(edge.g, 0.30, 1e-12));
  let prev = limbColor(0);
  for (let i = 1; i <= 20; i++) {
    const cur = limbColor(i / 20);
    assert.ok(cur.r >= prev.r - 1e-12 && cur.g >= prev.g - 1e-12 && cur.b >= prev.b - 1e-12);
    prev = cur;
  }
});