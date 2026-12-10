/* ============================================================
   调试探针回归（?debug=1）
   axis() / subsolarLat() 必须从 pose.qPole 取极轴。
   旧实现对 mesh.matrixWorld 做 setFromRotationMatrix，而扁球体的
   matrixWorld 含 scale.y 压扁（非均匀缩放），提取出的四元数是错的：
   土星（扁率 9.8%）上实测偏差 1.35°，会把姿态审计带偏。
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { SATURN_CFG } from "../assets/solar/bodies.js";
import { installDebug } from "../assets/solar/debug.js";

function setup() {
  globalThis.window = globalThis.window || {};
  const group = new THREE.Group();
  group.position.set(30, -4, -80);
  const pose = { qPole: new THREE.Quaternion(), qSpin: new THREE.Quaternion() };
  pose.qPole.setFromEuler(new THREE.Euler(0.3, 1.1, -0.7));
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  // 扁球压扁：与 space.js 的 applyShape 一致
  mesh.scale.y = SATURN_CFG.shape.polarKm / SATURN_CFG.shape.equatorialKm;
  mesh.quaternion.copy(pose.qPole);

  const planets = [{ cfg: SATURN_CFG, group, mesh, pose, spinRad: 0 }];
  installDebug({
    space: { planets },
    rig: { orbit: { target: new THREE.Vector3(), dist: 1, theta: 0, phi: 1 } },
    hud: {}, camera: new THREE.PerspectiveCamera(), lightHud: null, timePanel: null,
  });
  return { dbg: globalThis.window.__dbg, pose, group, mesh };
}

test("axis() 取 pose.qPole，不受扁球 scale.y 影响", () => {
  const { dbg, pose, mesh } = setup();
  const want = new THREE.Vector3(0, 1, 0).applyQuaternion(pose.qPole).normalize();
  const got = dbg.axis("土星");
  assert.ok(Math.abs(got.x - want.x) < 1e-4, `x: ${got.x} vs ${want.x}`);
  assert.ok(Math.abs(got.y - want.y) < 1e-4, `y: ${got.y} vs ${want.y}`);
  assert.ok(Math.abs(got.z - want.z) < 1e-4, `z: ${got.z} vs ${want.z}`);

  // 旧算法在同一网格上会给出明显不同的结果——确认这个回归测试真的能抓住它
  mesh.updateWorldMatrix(true, false);
  const bad = new THREE.Quaternion().setFromRotationMatrix(mesh.matrixWorld);
  const badUp = new THREE.Vector3(0, 1, 0).applyQuaternion(bad).normalize();
  assert.ok(badUp.angleTo(want) > 0.005, "旧算法应当有可测的偏差");
});

test("subsolarLat() 用同一条极轴，结果等于行星心直射纬度", () => {
  const { dbg, pose, group } = setup();
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(pose.qPole).normalize();
  const toSun = group.position.clone().negate().normalize();
  const want = Math.asin(Math.max(-1, Math.min(1, axis.dot(toSun)))) * 180 / Math.PI;
  const got = dbg.subsolarLat("土星");
  assert.ok(Math.abs(got - want) < 0.01, `${got} vs ${want}`);
});

test("未知天体名返回 null，不抛异常", () => {
  const { dbg } = setup();
  assert.equal(dbg.axis("不存在"), null);
  assert.equal(dbg.subsolarLat("不存在"), null);
});
