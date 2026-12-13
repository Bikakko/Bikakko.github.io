/* ============================================================
   行星标签避让底边抽屉测试
   - 点击抽屉把手（含 stopPropagation）或按 L 键开关光速抽屉后，
     下一次 updateLabels() 必须立即采用新矩形，不再滞后一拍
   - 未再次触发开关/resize 时不重复调用 getBoundingClientRect
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createLabels } from "../assets/solar/labels.js";
import { PLANETS } from "../assets/solar/bodies.js";

function makeNode(tag = "div") {
  return {
    tagName: tag,
    className: "",
    innerHTML: "",
    title: "",
    tabIndex: 0,
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {},
    appendChild() {},
    addEventListener() {},
  };
}

test("点击抽屉开关（含 stopPropagation）或按 L 键后，下一帧立即按新矩形避让，不再滞后一拍", () => {
  globalThis.innerWidth = 1000;
  globalThis.innerHeight = 800;
  globalThis.getComputedStyle = () => ({ display: "block" });

  const created = [];
  const docCapture = {};
  let tipMeasureCalls = 0;
  let lightMeasureCalls = 0;
  let lightOpen = false;
  let tipOpen = false;

  const labelsRoot = makeNode("div");
  const tipEl = {
    getBoundingClientRect: () => {
      tipMeasureCalls++;
      return tipOpen
        ? { left: 640, right: 980, top: 520, width: 340, height: 260 }
        : { left: 900, right: 980, top: 750, width: 80, height: 30 };
    },
  };
  const lightEl = {
    getBoundingClientRect: () => {
      lightMeasureCalls++;
      return lightOpen
        ? { left: 22, right: 362, top: 500, width: 340, height: 280 }
        : { left: 22, right: 92, top: 750, width: 70, height: 30 };
    },
  };

  globalThis.document = {
    getElementById: (id) => (id === "labels" ? labelsRoot : null),
    createElement: (tag) => {
      const n = makeNode(tag);
      created.push(n);
      return n;
    },
    querySelector: (sel) => (sel === ".tip" ? tipEl : sel === ".light-panel" ? lightEl : null),
    addEventListener: (type, fn, capture) => {
      if (capture) (docCapture[type] ||= []).push(fn);
    },
  };
  globalThis.addEventListener = () => {};

  const camera = new THREE.PerspectiveCamera(48, 1000 / 800, 0.5, 6000);
  camera.position.set(0, 10, 40);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  // 把地球放到屏幕左下角 (190, 720)，恰好落入 .light-panel 展开后的遮挡范围
  const earthCfg = PLANETS[2];
  const earthGroup = new THREE.Object3D();
  const ndc = new THREE.Vector3((190 / 500) - 1, -(720 / 400) + 1, 0.9);
  earthGroup.position.copy(ndc).unproject(camera);

  const labels = createLabels({
    space: { planets: [{ cfg: earthCfg, group: earthGroup }], moonMesh: null, sunGroup: new THREE.Object3D() },
    rig: { handleWheel() {}, focusOn() {} },
    camera,
  });
  const earthEl = created[0];
  const parseY = (t) => Number(/translate\([^,]+,\s*([-\d.]+)px\)/.exec(t || "")[1]);

  labels.updateLabels();
  const yClosed = parseY(earthEl.style.transform);
  // 抽屉收起时顶部在 750，标签只需抬到 750 - 6 - 22 = 722
  assert.ok(yClosed > 600, `收起时标签应在下方，实得 y=${yClosed}`);

  // 1) 模拟点击光速把手：先触发 document capture click（旧实现此时就提前量了），
  //    再由按钮处理函数把 lightOpen 设为 true（且调用 stopPropagation）
  for (const fn of docCapture.click || []) fn({});
  lightOpen = true;

  // 紧接着的下一帧 updateLabels() 必须立即抬高到展开后的上沿（500 - 6 - 22 = 472）
  labels.updateLabels();
  assert.equal(parseY(earthEl.style.transform), 472,
    "点击展开后下一帧应立刻避让到 472，不应滞后一拍");

  // 稳态帧不再重复量 getBoundingClientRect
  const mAfterOpen = lightMeasureCalls;
  labels.updateLabels();
  labels.updateLabels();
  assert.equal(lightMeasureCalls, mAfterOpen, "抽屉未变化时不应每帧重测布局");

  // 2) 模拟按 L 键关闭光速面板：capture keydown 先于 window keydown 触发
  for (const fn of docCapture.keydown || []) fn({ code: "KeyL", key: "l" });
  lightOpen = false;
  labels.updateLabels();
  assert.ok(parseY(earthEl.style.transform) > 600,
    "按 L 键关闭后下一帧应立刻回落");
  assert.ok(tipMeasureCalls > 0);
});
