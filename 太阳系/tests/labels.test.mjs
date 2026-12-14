/* ============================================================
   行星标签可见性回归：
   - 未聚焦（全景）：除月球与地球重叠外常驻可见
   - 聚焦某个天体时：隐藏其余天体标签
   - 悬停泛光点 / 球面（或显出的标签本身）：显示对应天体标签
   - 聚焦地球时始终显示月球标签；聚焦月球时始终显示地球标签
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createLabels } from "../assets/solar/labels.js";
import { PLANETS, MOON_CFG, SUN_CFG } from "../assets/solar/bodies.js";

function makeStubEl() {
  const classes = new Set();
  const listeners = new Map();
  return {
    className: "",
    innerHTML: "",
    title: "",
    tabIndex: -1,
    style: {},
    kids: [],
    listeners,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    setAttribute() {},
    appendChild(c) { this.kids.push(c); return c; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit(type, ev = {}) {
      for (const fn of listeners.get(type) || []) fn(ev);
    },
  };
}

function setupLabels() {
  const winListeners = new Map();
  const docListeners = new Map();
  const labelsEl = makeStubEl();

  globalThis.innerWidth = 1000;
  globalThis.innerHeight = 1000;
  globalThis.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  globalThis.document = {
    createElement: () => makeStubEl(),
    getElementById: (id) => (id === "labels" ? labelsEl : null),
    querySelector: () => null,
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  const emitWin = (type, ev = {}) => {
    for (const fn of winListeners.get(type) || []) fn(ev);
  };
  const emitDoc = (type, ev = {}) => {
    for (const fn of docListeners.get(type) || []) fn(ev);
  };

  const sunGroup = new THREE.Group();
  sunGroup.position.set(0, 0, -20);
  const planetEntries = PLANETS.map((cfg, i) => {
    const group = new THREE.Group();
    // 默认摆到相机前方不同水平位置，避免彼此遮挡；地球与月球另外单独放置
    group.position.set((i - 3.5) * 4, 0, -30);
    return { cfg, group };
  });
  const moonMesh = new THREE.Group();
  moonMesh.position.set(-2, 0, -30);

  const camera = new THREE.PerspectiveCamera(48, 1, 0.001, 6000);
  camera.position.set(0, 0, 0);
  camera.lookAt(0, 0, -1);
  camera.updateMatrixWorld();

  let focusTarget = null;
  const rig = {
    handleWheel() {},
    focusOn(cfg, group) { focusTarget = { cfg, group }; },
    getFocusTarget: () => focusTarget,
  };

  const labels = createLabels({
    space: { planets: planetEntries, moonMesh, sunGroup },
    rig,
    camera,
  });

  const labelByName = new Map();
  for (let i = 0; i < PLANETS.length; i++) {
    labelByName.set(PLANETS[i].name, labelsEl.kids[i]);
  }
  labelByName.set("月球", labelsEl.kids[PLANETS.length]);
  labelByName.set("太阳", labelsEl.kids[PLANETS.length + 1]);

  const isShown = (name) => labelByName.get(name).classList.contains("on");
  const setFocus = (name) => {
    if (!name) { focusTarget = null; return; }
    if (name === "太阳") focusTarget = { cfg: SUN_CFG, group: sunGroup };
    else if (name === "月球") focusTarget = { cfg: MOON_CFG, group: moonMesh };
    else {
      const p = planetEntries.find((x) => x.cfg.name === name);
      focusTarget = { cfg: p.cfg, group: p.group };
    }
  };
  const screenPosOf = (group) => {
    const v = group.getWorldPosition(new THREE.Vector3()).project(camera);
    return { x: (v.x * 0.5 + 0.5) * 1000, y: (-v.y * 0.5 + 0.5) * 1000 };
  };

  return {
    labels, planetEntries, moonMesh, sunGroup, camera,
    labelByName, isShown, setFocus, screenPosOf, emitWin, emitDoc,
  };
}

test("未聚焦（全景）：各行星与太阳常驻，月球与地球拉开时显示、重叠时隐藏", () => {
  const s = setupLabels();
  const earth = s.planetEntries.find((p) => p.cfg.name === "地球");
  // 月球放在远离地球的位置（屏距 > 24px）
  s.moonMesh.position.set(earth.group.position.x + 6, 0, -30);
  s.labels.updateLabels();
  for (const name of ["水星", "金星", "地球", "火星", "木星", "土星", "天王星", "海王星", "月球", "太阳"]) {
    assert.ok(s.isShown(name), `未聚焦时 ${name} 应可见`);
  }
  // 月球紧贴地球（屏距 < 24px）：月球避让隐藏
  s.moonMesh.position.copy(earth.group.position);
  s.labels.updateLabels();
  assert.ok(s.isShown("地球"));
  assert.ok(!s.isShown("月球"), "未聚焦且月球紧贴地球时应隐藏");
});

test("聚焦普通行星（火星）：仅保留自身，悬停泛光点或显出标签时才显示其他天体", () => {
  const s = setupLabels();
  s.setFocus("火星");
  s.labels.updateLabels();

  assert.ok(s.isShown("火星"), "聚焦天体自身必须显示");
  for (const name of ["水星", "金星", "地球", "月球", "木星", "土星", "天王星", "海王星", "太阳"]) {
    assert.ok(!s.isShown(name), `聚焦火星时 ${name} 应隐藏`);
  }

  // 鼠标悬停到木星泛光点附近（<12px）→ 仅显示木星标签
  const jup = s.planetEntries.find((p) => p.cfg.name === "木星");
  const jPos = s.screenPosOf(jup.group);
  s.emitWin("pointermove", { pointerType: "mouse", buttons: 0, clientX: jPos.x + 5, clientY: jPos.y - 4 });
  s.labels.updateLabels();
  assert.ok(s.isShown("火星"));
  assert.ok(s.isShown("木星"), "悬停木星泛光点应显示木星标签");
  assert.ok(!s.isShown("太阳"), "未悬停的太阳保持隐藏");

  // 移到已显出的木星标签自身上（即使光标离开圆点 >12px）→ 保持显示，方便点击
  s.labelByName.get("木星").emit("pointerenter");
  s.emitWin("pointermove", { pointerType: "mouse", buttons: 0, clientX: jPos.x, clientY: jPos.y + 30 });
  s.labels.updateLabels();
  assert.ok(s.isShown("木星"), "鼠标停在刚显出的标签本身时应维持可见");
  s.labelByName.get("木星").emit("pointerleave");

  // 悬停到太阳泛光点 → 切为显示太阳，木星恢复隐藏
  const sPos = s.screenPosOf(s.sunGroup);
  s.emitWin("pointermove", { pointerType: "mouse", buttons: 0, clientX: sPos.x + 10, clientY: sPos.y });
  s.labels.updateLabels();
  assert.ok(s.isShown("太阳"), "悬停太阳泛光点应显示太阳标签");
  assert.ok(!s.isShown("木星"), "离开木星后其标签恢复隐藏");

  // 按住左键拖动旋转视角期间清空悬停 → 不闪烁其他标签
  s.emitWin("pointermove", { pointerType: "mouse", buttons: 1, clientX: sPos.x, clientY: sPos.y });
  s.labels.updateLabels();
  assert.ok(!s.isShown("太阳"), "拖动期间应清空悬停并隐藏");
});

test("地月联动特例：聚焦地球始终显示月球标签；聚焦月球始终显示地球标签", () => {
  const s = setupLabels();
  const earth = s.planetEntries.find((p) => p.cfg.name === "地球");

  // 1) 聚焦地球：即便月球就在地球正背后/紧贴（<24px）或离开屏幕甚至在相机背后，仍始终显示月球标签
  s.setFocus("地球");
  s.moonMesh.position.copy(earth.group.position);
  s.labels.updateLabels();
  assert.ok(s.isShown("地球"));
  assert.ok(s.isShown("月球"), "聚焦地球且月球紧贴重叠时仍必须显示月球标签");
  assert.ok(!s.isShown("火星"), "聚焦地球时无关行星应隐藏");

  s.moonMesh.position.set(0, 0, 20); // 相机背后离屏
  s.labels.updateLabels();
  assert.ok(s.isShown("月球"), "聚焦地球且月球离屏在相机背后时，仍须显示并钉到边缘");

  // 2) 聚焦月球：即便地球离屏在相机背后，仍始终显示地球标签
  s.moonMesh.position.set(0, 0, -5);
  earth.group.position.set(0, 0, 50); // 地球在相机背后
  s.setFocus("月球");
  s.labels.updateLabels();
  assert.ok(s.isShown("月球"));
  assert.ok(s.isShown("地球"), "聚焦月球且地球在相机背后时，仍必须显示地球标签");
  assert.ok(!s.isShown("木星"), "聚焦月球时无关行星应隐藏");
});

test("聚焦近景时，被聚焦天体不抢占前方凌日天体的悬停标签（背后被遮挡天体仍隐藏）", () => {
  const s = setupLabels();
  // 聚焦太阳近景（rPx 约 100+ px），将水星置于太阳前方凌日、火星置于太阳背后被遮挡
  s.sunGroup.position.set(0, 0, -0.45);
  s.setFocus("太阳");
  const mercury = s.planetEntries.find((p) => p.cfg.name === "水星");
  const mars = s.planetEntries.find((p) => p.cfg.name === "火星");
  mercury.group.position.set(0.002, 0, -0.25);
  mars.group.position.set(0.01, 0, -2.0);
  s.labels.updateLabels();

  const sunPos = s.screenPosOf(s.sunGroup);
  const mercPos = s.screenPosOf(mercury.group);
  // 构造「既在太阳圆盘中心附近、又在水星 12px 命中圈内但距太阳中心更近」的悬停点：
  // mercPos 相对 sunPos 偏移 ~9px，光标停在 sunPos + 3px（距太阳 3px，距水星 ~6px ≤ 12px）
  const hoverX = sunPos.x + (mercPos.x - sunPos.x) * 0.35;
  const hoverY = sunPos.y + (mercPos.y - sunPos.y) * 0.35;
  s.emitWin("pointermove", { pointerType: "mouse", buttons: 0, clientX: hoverX, clientY: hoverY });
  s.labels.updateLabels();

  assert.ok(s.isShown("太阳"), "被聚焦天体自身保持可见");
  assert.ok(s.isShown("水星"), "前景凌日水星的悬停不应被背后被聚焦太阳抢占");
  assert.ok(!s.isShown("火星"), "位于太阳背后且落在日面内的火星仍应被遮挡隐藏");
});

test("点击抽屉开关（含 stopPropagation）或按 L 键后，下一帧立即按新矩形避让，不再滞后一拍", () => {
  globalThis.innerWidth = 1000;
  globalThis.innerHeight = 800;
  globalThis.getComputedStyle = () => ({ display: "block" });

  const labelsEl = makeStubEl();
  const docCapture = {};
  let tipMeasureCalls = 0;
  let lightMeasureCalls = 0;
  let lightOpen = false;

  const tipEl = {
    getBoundingClientRect: () => {
      tipMeasureCalls++;
      return { left: 900, right: 980, top: 750, width: 80, height: 30 };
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
    getElementById: (id) => (id === "labels" ? labelsEl : null),
    createElement: () => makeStubEl(),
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

  // 把地球放到屏幕左下角 (190, 720)，落入 .light-panel 展开后的遮挡范围
  const earthCfg = PLANETS[2];
  const earthGroup = new THREE.Group();
  const ndc = new THREE.Vector3((190 / 500) - 1, -(720 / 400) + 1, 0.9);
  earthGroup.position.copy(ndc).unproject(camera);

  const labels = createLabels({
    space: { planets: [{ cfg: earthCfg, group: earthGroup }], moonMesh: null, sunGroup: new THREE.Group() },
    rig: { handleWheel() {}, focusOn() {} },
    camera,
  });
  const earthEl = labelsEl.kids[0];
  const parseY = (t) => Number(/translate\([^,]+,\s*([-\d.]+)px\)/.exec(t || "")[1]);

  labels.updateLabels();
  const yClosed = parseY(earthEl.style.transform);
  assert.ok(yClosed > 600, `收起时标签应在下方，实得 y=${yClosed}`);

  // 1) 模拟点击光速把手：先触发 document capture click，再由按钮把 lightOpen 设为 true
  for (const fn of docCapture.click || []) fn({});
  lightOpen = true;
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
  assert.ok(parseY(earthEl.style.transform) > 600, "按 L 键关闭后下一帧应立刻回落");
  assert.ok(tipMeasureCalls > 0);
});
