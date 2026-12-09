import test from "node:test";
import assert from "node:assert/strict";
import {
  sunDirection, anglesToDir, dirToAngles, rotateBetween, nearAngle, coRotate,
} from "../assets/solar/camera-corotate.js";
import { MIN_PHI, MAX_PHI_UNDER } from "../assets/solar/camera-math.js";

const close = (a, b, tol) => Math.abs(a - b) <= tol;
const deg = r => r * 180 / Math.PI;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = v => Math.hypot(v.x, v.y, v.z);
const unit = v => { const n = norm(v); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b)))));

test("sunDirection：单位化；退化与非有限值返回 null", () => {
  const u = sunDirection({ x: 3, y: 0, z: 4 }, { x: 0, y: 0, z: 0 });
  assert.ok(close(norm(u), 1, 1e-12));
  assert.ok(close(u.x, 0.6, 1e-12) && close(u.z, 0.8, 1e-12));

  assert.equal(sunDirection({ x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 }), null, "聚焦太阳本身");
  assert.equal(sunDirection({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), null, "重合");
  assert.equal(sunDirection({ x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), null);
});

test("anglesToDir / dirToAngles 互逆，且与 camera.js 的球坐标约定一致", () => {
  for (const [theta, phi] of [[0, Math.PI / 2], [0.7, 0.94], [-2.2, 2.6], [3.0, 1.2]]) {
    const v = anglesToDir(theta, phi);
    assert.ok(close(norm(v), 1, 1e-12));
    const a = dirToAngles(v);
    assert.ok(close(a.theta, theta, 1e-12), `theta ${a.theta} != ${theta}`);
    assert.ok(close(a.phi, phi, 1e-12), `phi ${a.phi} != ${phi}`);
  }
  // phi=π/2、theta=0 时方向是 +Z，phi=0 时是 +Y（与 camera.js 一致）
  assert.ok(close(anglesToDir(0, Math.PI / 2).z, 1, 1e-12));
  assert.ok(close(anglesToDir(0, 0).y, 1, 1e-12));
});

test("rotateBetween：把 a 转到 b，长度与到 b 的夹角保持", () => {
  const a = unit({ x: 1, y: 0.2, z: -0.3 });
  const b = unit({ x: -0.4, y: 0.9, z: 0.5 });
  const moved = rotateBetween(a, b, a);
  assert.ok(close(angleBetween(moved, b), 0, 1e-12), "a 应被转到 b");

  const v = unit({ x: 0.3, y: -0.8, z: 0.5 });
  const r = rotateBetween(a, b, v);
  assert.ok(close(norm(r), 1, 1e-12), "长度不变");
  assert.ok(close(angleBetween(r, b), angleBetween(v, a), 1e-12), "到 b 的夹角应等于 v 到 a 的夹角");

  // 方向没变：原样返回
  const same = rotateBetween(a, a, v);
  assert.ok(close(norm(same), 1, 1e-12) && close(angleBetween(same, v), 0, 1e-12));
  // 正好反向：最小旋转无定义，保持不动而不是乱转
  const anti = { x: -a.x, y: -a.y, z: -a.z };
  const kept = rotateBetween(a, anti, v);
  assert.ok(close(angleBetween(kept, v), 0, 1e-12));
});

test("nearAngle：把角度归一到参考值 ±π 内", () => {
  assert.ok(close(nearAngle(3.2, -3.1), -3.083185307179586, 1e-12));
  assert.ok(close(nearAngle(-3.2, 3.1), 3.083185307179586, 1e-12));
  assert.ok(close(nearAngle(0.5, 0.4), 0.5, 1e-12));
});

/* 核心不变量：观察方向与「天体→太阳」方向的夹角（相位角）在整圈公转中不变，
   且整圈后回到原方向（轨道面内的最小旋转不累积扭转）。 */
test("coRotate：公转整圈相位角恒定，且不引入绕太阳方向的扭转", () => {
  const view = { theta: 0.7, phi: 0.94, tTheta: 0.7, tPhi: 0.94, panOffset: { x: 0, y: 0, z: 0 } };
  const state = { prevU: null, target: "venus" };
  const R = 7.2;
  const sun = { x: 0, y: 0, z: 0 };
  const bodyAt = t => ({ x: R * Math.cos(t), y: 0, z: R * Math.sin(t) });

  const startDir = anglesToDir(view.theta, view.phi);
  const phase0 = angleBetween(startDir, { x: -Math.cos(0), y: 0, z: -Math.sin(0) });

  assert.equal(coRotate(state, "venus", bodyAt(0), sun, view), false, "首帧只记录基准");
  const N = 720;
  let rotated = false;
  for (let i = 1; i <= N; i++) {
    const t = (i / N) * Math.PI * 2;
    if (coRotate(state, "venus", bodyAt(t), sun, view)) rotated = true;
    const d = anglesToDir(view.theta, view.phi);
    const phase = angleBetween(d, { x: -Math.cos(t), y: 0, z: -Math.sin(t) });
    assert.ok(close(deg(phase), deg(phase0), 1e-6), `第 ${i} 步相位角 ${deg(phase)} 偏离 ${deg(phase0)}`);
  }
  assert.ok(rotated, "公转过程中应发生旋转");

  const endDir = anglesToDir(view.theta, view.phi);
  assert.ok(close(deg(angleBetween(endDir, startDir)), 0, 1e-6), "整圈后应回到原方向");
  // 仰角不变：轨道面内的转动不改变观察方向相对轨道面的姿态
  assert.ok(close(view.phi, 0.94, 1e-9));
  assert.ok(close(view.tTheta, view.theta, 1e-9), "目标方位应与当前方位同帧转动");
});

test("coRotate：切换聚焦目标 / 退化方向时重置基准，不会跳变", () => {
  const view = { theta: 1.0, phi: 1.2, tTheta: 1.0, tPhi: 1.2, panOffset: { x: 0, y: 0, z: 0 } };
  const state = { prevU: null, target: null };
  const sun = { x: 0, y: 0, z: 0 };

  coRotate(state, "a", { x: 5, y: 0, z: 0 }, sun, view);
  // 换目标：首帧不旋转
  assert.equal(coRotate(state, "b", { x: 0, y: 0, z: 5 }, sun, view), false);
  assert.ok(close(view.theta, 1.0, 1e-12) && close(view.phi, 1.2, 1e-12));

  // 聚焦太阳本身：退化，持续返回 false 且不改动视角
  const before = { ...view };
  assert.equal(coRotate(state, "sun", sun, sun, view), false);
  assert.equal(state.prevU, null);
  assert.deepEqual(view, before);
});

test("coRotate：平移偏移随参考系一起转，行星不会在屏幕上绕圈", () => {
  const view = { theta: 0.3, phi: 1.1, tTheta: 0.3, tPhi: 1.1, panOffset: { x: 0.002, y: 0, z: 0 } };
  const state = { prevU: null, target: "earth" };
  const sun = { x: 0, y: 0, z: 0 };
  const bodyAt = t => ({ x: 10 * Math.cos(t), y: 0, z: 10 * Math.sin(t) });

  coRotate(state, "earth", bodyAt(0), sun, view);
  const pan0 = { ...view.panOffset };
  // 走 1/4 圈：偏移应绕 Y 轴转 90°
  for (let i = 1; i <= 90; i++) coRotate(state, "earth", bodyAt(i * (Math.PI / 2) / 90), sun, view);
  const pan1 = view.panOffset;
  assert.ok(close(norm(pan1), norm(pan0), 1e-12), "偏移长度不变");
  const cosAng = dot(unit(pan0), unit(pan1));
  assert.ok(close(cosAng, 0, 1e-6), `偏移应转过 90°，实际 cos=${cosAng}`);
});

test("coRotate：极角始终夹在合法范围内", () => {
  const view = { theta: 0, phi: 0.001, tTheta: 0, tPhi: 0.001, panOffset: { x: 0, y: 0, z: 0 } };
  const state = { prevU: null, target: "mercury" };
  const sun = { x: 0, y: 0, z: 0 };
  // 倾角 7° 的轨道：u 会把观察方向往极点方向带
  const bodyAt = t => ({ x: 4 * Math.cos(t), y: 4 * Math.sin(t) * Math.sin(0.122), z: 4 * Math.sin(t) });
  coRotate(state, "mercury", bodyAt(0), sun, view);
  for (let i = 1; i <= 360; i++) {
    coRotate(state, "mercury", bodyAt(i * Math.PI / 180), sun, view);
    assert.ok(view.phi >= MIN_PHI - 1e-12 && view.phi <= MAX_PHI_UNDER + 1e-12, `phi=${view.phi}`);
    assert.ok(view.tPhi >= MIN_PHI - 1e-12 && view.tPhi <= MAX_PHI_UNDER + 1e-12, `tPhi=${view.tPhi}`);
  }
});
