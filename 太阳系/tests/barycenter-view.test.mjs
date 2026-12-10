/* ============================================================
   质心展示层的无浏览器回归：最小 DOM stub + 真实 three 相机，
   手动调 update()（隐藏面板里 rAF 停摆，浏览器无法逐帧驱动）。
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createBarycenterView } from "../assets/solar/barycenter-view.js";
import { solarSystemBarycenter } from "../assets/solar/orbit-math.js";
import { SUN_CFG, PLANETS } from "../assets/solar/bodies.js";
import { KM_PER_UNIT } from "../assets/solar/config.js";

globalThis.innerWidth = 1080;
globalThis.innerHeight = 1080;

function el() {
  const classes = new Set();
  return {
    className: "", textContent: "", title: "", style: {}, kids: [],
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    append(...c) { this.kids.push(...c); },
    appendChild(c) { this.kids.push(c); return c; },
    addEventListener() {},
  };
}

function setup() {
  const labelsEl = el();
  const canvasStub = () => ({
    width: 0, height: 0,
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {}, fillStyle: "",
    }),
  });
  globalThis.document = {
    createElement: (tag) => (tag === "canvas" ? canvasStub() : el()),
    getElementById: (id) => (id === "labels" ? labelsEl : null),
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 1e-6, 6000);
  camera.position.set(0, 0.25, 0.5);
  camera.lookAt(0, 0, 0);
  const view = createBarycenterView(scene, camera);
  const group = scene.children.find(o => o.isGroup);
  return {
    view, camera, group, labelsEl,
    dot: group.children.find(o => o.isPoints),
    line: group.children.find(o => o.isLine),
    label: labelsEl.kids[0],
  };
}

test("聚焦太阳：光点/连线落在质心，标签点亮且定位到投影点下方", () => {
  const { view, camera, group, dot, line, label } = setup();
  const simTime = 9824;
  const r = view.update(simTime, SUN_CFG);
  const ssb = solarSystemBarycenter(simTime, new THREE.Vector3());
  assert.ok(group.visible);
  assert.ok(dot.position.distanceTo(ssb) < 1e-12);
  // 读数按真实日面半径折算（km），不能用 ssb.length()/SUN_CFG.radius
  // —— 后者含 RADIUS_SCALE（?size=），会让读数与 HUD 判定随 size 缩放
  assert.ok(Math.abs(r - ssb.length() * KM_PER_UNIT / SUN_CFG.radiusKm) < 1e-12);
  const arr = line.geometry.attributes.position.array;
  assert.deepEqual([arr[0], arr[1], arr[2]], [0, 0, 0], "连线起点是日心");
  // 顶点缓冲是 float32：0.05 量级的 eps 约 4e-9
  assert.ok(Math.hypot(arr[3] - ssb.x, arr[4] - ssb.y, arr[5] - ssb.z) < 1e-7);

  assert.ok(label.classList.contains("on"));
  assert.equal(label.kids[0].textContent, "太阳系质心");
  assert.ok(label.kids[1].textContent.includes("R☉"));
  // 独立投影：标签应在质心屏幕位置正下方 12px
  camera.updateMatrixWorld();
  const p = ssb.clone().project(camera);
  const sx = (p.x * 0.5 + 0.5) * 1080;
  const sy = (-p.y * 0.5 + 0.5) * 1080 + 12;
  const m = /translate\(([\d.]+)px, ([\d.]+)px\)/.exec(label.style.transform);
  assert.ok(m, `transform 应已写入：${label.style.transform}`);
  assert.ok(Math.abs(+m[1] - sx) < 0.1 && Math.abs(+m[2] - sy) < 0.1);
});

test("纯展示：标签不可交互，不进聚焦列表", () => {
  const { label } = setup();
  assert.ok(label.className.includes("bary"));
  assert.equal(label.kids.length, 2);
  // 无 role/tabIndex/点击回调：与 labels.js 的可聚焦标签不同
  assert.equal(label.tabIndex, undefined);
});

test("未聚焦太阳或聚焦行星时整体隐藏，返回 0", () => {
  const { view, group, label } = setup();
  view.update(9824, SUN_CFG);
  assert.ok(group.visible && label.classList.contains("on"));
  assert.equal(view.update(9824, PLANETS[2]), 0);
  assert.ok(!group.visible && !label.classList.contains("on"));
  view.update(9824, SUN_CFG);
  assert.equal(view.update(9824, null), 0);
  assert.ok(!group.visible && !label.classList.contains("on"));
});

test("质心在相机背后时只隐藏标签，光点/连线仍由裁剪处理", () => {
  const { view, camera, group, label } = setup();
  camera.position.set(0, 0, -0.5);
  camera.lookAt(0, 0, -1);   // 背向太阳
  const r = view.update(0, SUN_CFG);
  assert.ok(r > 0);
  assert.ok(group.visible);
  assert.ok(!label.classList.contains("on"));
});