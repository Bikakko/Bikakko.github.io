/* ============================================================
   历元换算的精度门禁

   容差不是拍脑袋定的：先对着可核对的公开值实测，再取实测误差的
   若干倍。每条都附实测值，改动模型后若精度退化会立刻暴露。

   观测地日照读数（昼夜 / 日出日落 / 季节 / 月相）随位置面板一起下线，
   对应的 earth-state.js 已删除，相关门禁不再属于本文件。
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  utcMsToTTDays, ttDaysToUtcMs, deltaTSeconds, ttDaysToJD,
  civilToUtcMs, civilParts, parseLocalInput, toLocalInput, formatOffset,
  accuracyNote,
} from "../assets/solar/ephemeris-time.js";
import { makePose, applyPose } from "../assets/solar/pose.js";
import { EARTH_CFG } from "../assets/solar/bodies.js";
import { DEG } from "../assets/solar/config.js";

const close = (a, b, tol) => Math.abs(a - b) <= tol;

/* ---------- 历元换算 ---------- */
test("ΔT：闰秒表给出精确值，历史段落在已知值附近", () => {
  // 1972 年起由 IERS 闰秒表决定：ΔT = 32.184 + (TAI − UTC)
  assert.equal(deltaTSeconds(Date.UTC(2000, 0, 1)), 64.184);   // TAI−UTC = 32
  assert.equal(deltaTSeconds(Date.UTC(2017, 0, 1)), 69.184);   // 37，此后未再跳秒
  assert.equal(deltaTSeconds(Date.UTC(2026, 10, 11)), 69.184);
  assert.equal(deltaTSeconds(Date.UTC(2016, 11, 31)), 68.184); // 跳秒前一天仍是 36
  // Espenak–Meeus 历史拟合（实测 −2.786 / 29.071 / 7.62）
  assert.ok(close(deltaTSeconds(Date.UTC(1900, 0, 1)), -2.79, 0.05));
  assert.ok(close(deltaTSeconds(Date.UTC(1950, 0, 1)), 29.07, 0.05));
  assert.ok(close(deltaTSeconds(Date.UTC(1860, 0, 1)), 7.62, 0.05));
});

test("UTC ↔ TT 天数往返误差 < 1ms，J2000 与儒略日锚点正确", () => {
  for (const ms of [Date.UTC(2000, 0, 1, 12), Date.UTC(1900, 5, 15, 3, 20, 11),
    Date.UTC(2026, 10, 11, 6, 32, 7), Date.UTC(2049, 11, 31, 23, 59, 59)]) {
    assert.ok(Math.abs(ttDaysToUtcMs(utcMsToTTDays(ms)) - ms) < 1, `${new Date(ms).toISOString()}`);
  }
  // J2000.0 = JD 2451545.0 TT。同一瞬间的 UTC 钟表读数是 11:58:55.816，
  // 差的就是 ΔT = 64.184 s；把 UTC 正午当成 J2000 会整体偏 64 秒。
  assert.equal(ttDaysToJD(0), 2451545.0);
  assert.ok(close(ttDaysToUtcMs(0), Date.UTC(2000, 0, 1, 12) - 64184, 1));
  assert.ok(close(utcMsToTTDays(Date.UTC(2000, 0, 1, 12)), 64.184 / 86400, 1e-12));
});

test("时区：固定偏移与系统本地都能往返，datetime 控件字符串可解析", () => {
  const ms = Date.UTC(2026, 10, 11, 6, 32, 7);
  for (const zone of [0, 480, -300, 345, 660, null]) {
    const back = civilToUtcMs(civilParts(ms, zone), zone);
    assert.ok(Math.abs(back - ms) < 1000, `zone=${zone} 往返差 ${back - ms}ms`);
    const parsed = parseLocalInput(toLocalInput(ms, zone));
    assert.ok(parsed, `zone=${zone} 控件字符串应可解析`);
    assert.ok(Math.abs(civilToUtcMs(parsed, zone) - ms) < 60000);
  }
  assert.equal(formatOffset(0), "UTC");
  assert.equal(formatOffset(480), "UTC+8");
  assert.equal(formatOffset(-300), "UTC−5");
  assert.equal(formatOffset(345), "UTC+5:45");
  assert.equal(parseLocalInput("2026-13-01T00:00"), null);
  assert.equal(parseLocalInput("2026-11-11T25:00"), null);
  assert.equal(parseLocalInput("垃圾"), null);
});

test("非法日期被拒绝：2 月 31 日、非闰年 2 月 29 日；闰年规则含整百年", () => {
  assert.equal(parseLocalInput("2026-02-31T00:00"), null);
  assert.equal(parseLocalInput("2026-04-31T00:00"), null);
  assert.equal(parseLocalInput("2026-02-29T00:00"), null);   // 2026 非闰年
  assert.ok(parseLocalInput("2024-02-29T00:00"));
  assert.ok(parseLocalInput("2000-02-29T00:00"));            // 400 整除是闰年
  assert.ok(parseLocalInput("0000-02-29T00:00"));            // 公元 0 年是闰年
  assert.equal(parseLocalInput("0100-02-29T00:00"), null);   // 100 整除非 400 不是
});

test("公元 0–99 年不被 Date 静默映射到 1900+（固定偏移与系统时区两分支）", () => {
  const parts = parseLocalInput("0050-06-15T12:00");
  assert.ok(parts);
  assert.equal(new Date(civilToUtcMs(parts, 0)).getUTCFullYear(), 50);
  assert.equal(new Date(civilToUtcMs(parts, 480)).getUTCFullYear(), 50);
  // 系统时区分支用本地 getter 核对，测试与运行机器时区无关
  assert.equal(new Date(civilToUtcMs(parts, null)).getFullYear(), 50);
});

test("适用区间提示：1800–2050 内区分精确/拟合，之外明确降级", () => {
  assert.equal(accuracyNote(Date.UTC(2026, 0, 1)).level, "exact");
  assert.equal(accuracyNote(Date.UTC(1900, 0, 1)).level, "approx");
  assert.equal(accuracyNote(Date.UTC(1799, 0, 1)).level, "out");
  assert.equal(accuracyNote(Date.UTC(2051, 0, 1)).level, "out");
});

/* ---------- 渲染姿态 ---------- */
test("本初子午线落在 IAU 交点系：W=0 时局部 +X 指向 RA α₀+90°", () => {
  const rec = { cfg: EARTH_CFG, mesh: new THREE.Object3D(), pose: makePose() };
  applyPose(rec, 0);
  // 去掉自转后 +X 就是交点向量；地球 α₀=0 → 赤道 (0,1,0)
  const node = new THREE.Vector3(1, 0, 0).applyQuaternion(rec.pose.qPole);
  // 黄道 (0, cosε, −sinε) → world (0, −sinε, −cosε)
  const eps = 23.4392911 * DEG;
  const expected = new THREE.Vector3(0, -Math.sin(eps), -Math.cos(eps));
  assert.ok(node.distanceTo(expected) < 1e-9, `交点方向 ${node.toArray()}`);
});
