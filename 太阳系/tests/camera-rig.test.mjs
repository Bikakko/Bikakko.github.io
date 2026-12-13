import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createCameraRig } from "../assets/solar/camera.js";
import { maxPhiForDistance, MAX_PHI } from "../assets/solar/camera-math.js";
import { PLANETS } from "../assets/solar/bodies.js";
import { orbitalPosition } from "../assets/solar/orbit-math.js";

/* 相机手势/缓动/聚焦过渡的无浏览器回归：
   只 stub 事件注册与视口尺寸，数学与状态机跑真实代码。
   浏览器冒烟曾受 in-app 面板隐藏（rAF 停摆）限制，这里逐帧驱动补全验证。 */

let nowMs = 1000;
Object.defineProperty(globalThis, "performance", {
  value: { now: () => nowMs }, configurable: true,
});
globalThis.innerWidth = 1000;
globalThis.innerHeight = 1000;

function makeRig(aspect = 1) {
  const win = {}, cvs = {}, doc = {};
  const on = bag => (t, fn) => { (bag[t] ||= []).push(fn); };
  globalThis.addEventListener = on(win);
  globalThis.document = {
    addEventListener: on(doc),
    documentElement: { classList: { add() {}, remove() {} } },
  };
  const canvas = {
    addEventListener: on(cvs),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  };
  const camera = new THREE.PerspectiveCamera(48, aspect, 0.5, 6000);
  const planets = PLANETS.map(cfg => {
    const group = new THREE.Object3D();
    orbitalPosition(cfg, 0, group.position);
    return { cfg, group };
  });
  const space = {
    planets,
    focusables: planets.map(p => ({ cfg: p.cfg, group: p.group })),
    clickable: [],
    moonMesh: null,
    sunGroup: new THREE.Object3D(),
  };
  const hud = { hideInfo() {}, showInfo() {} };
  const rig = createCameraRig({ canvas, camera, space, hud });
  const fire = (bag, t, e) => (bag[t] || []).forEach(fn => fn(e));
  const step = (n, dt = 1 / 60) => {
    for (let i = 0; i < n; i++) { nowMs += dt * 1000; rig.updateCamera(dt); }
  };
  const wheel = (dy, x = 500, y = 500) => rig.handleWheel({
    preventDefault() {}, deltaY: dy, deltaMode: 0, clientX: x, clientY: y,
  });
  const key = (code, type, guarded) => {
    const e = {
      code, ctrlKey: false, metaKey: false, altKey: false,
      target: { closest: () => (guarded ? {} : null) },
      preventDefault() { this.pd = true; },
    };
    fire(win, type, e);
    return e;
  };
  return { rig, orbit: rig.orbit, camera, planets, win, cvs, step, wheel, key };
}

const close = (a, b, tol) => Math.abs(a - b) <= tol;

test("滚轮推拉：tDist 立即生效，dist 对数缓动单调收敛", () => {
  const { rig, orbit, step, wheel } = makeRig();
  const d0 = orbit.dist;
  wheel(-100);
  assert.ok(orbit.tDist < d0, "滚轮应设定更近的目标距离");
  let prev = orbit.dist;
  for (let i = 0; i < 240; i++) {
    step(1);
    assert.ok(orbit.dist <= prev + 1e-12, "拉近过程不应回跳");
    prev = orbit.dist;
  }
  assert.ok(close(orbit.dist, orbit.tDist, orbit.tDist * 0.02));
  assert.ok(rig.getZoomAnchorName() !== undefined);
});

test("聚焦过渡：0.5s 到站取景距离，到站后目标严格跟随天体", () => {
  const { rig, orbit, planets, step } = makeRig();
  const earth = planets.find(p => p.cfg.name === "地球");
  rig.focusOn(earth.cfg, earth.group);
  assert.equal(rig.getFocusTarget().cfg.name, "地球");
  step(31);   // 0.5s + 1 帧
  const halfFov = 48 * Math.PI / 360;
  const framed = Math.max(earth.cfg.radius / (0.2 * Math.tan(halfFov)), earth.cfg.radius * 2.2);
  assert.ok(close(orbit.dist, framed, framed * 1e-6), `dist=${orbit.dist} framed=${framed}`);
  step(2);
  assert.ok(orbit.target.distanceTo(earth.group.position) < 1e-12);
});

test("聚焦后滚轮拉远超过 60 倍半径自动取消选中", () => {
  const { rig, orbit, planets, step, wheel } = makeRig();
  const earth = planets.find(p => p.cfg.name === "地球");
  rig.focusOn(earth.cfg, earth.group);
  step(31);
  for (let i = 0; i < 4; i++) wheel(300);
  assert.equal(rig.getFocusTarget(), null);
  step(60);
  assert.ok(orbit.dist > earth.cfg.radius * 60);
});

test("全景复位：清空聚焦/平移，距离回到视口自适应", () => {
  const { rig, orbit, planets, step, wheel } = makeRig();
  const earth = planets.find(p => p.cfg.name === "地球");
  rig.focusOn(earth.cfg, earth.group);
  step(31);
  wheel(300); wheel(300);
  rig.resetView();
  assert.equal(rig.getFocusTarget(), null);
  assert.deepEqual(orbit.panOffset.toArray(), [0, 0, 0]);
  step(300);
  assert.ok(close(orbit.dist, rig.fitDistance(), rig.fitDistance() * 0.02));
});

test("WASD：表单焦点不劫持；自由视角平移；聚焦态环绕；过渡中忽略", () => {
  const { rig, orbit, planets, step, key } = makeRig();
  const earth = planets.find(p => p.cfg.name === "地球");

  // 焦点在按钮上：按键被守卫吞掉（不 preventDefault），视角不动
  const guarded = key("KeyW", "keydown", true);
  assert.ok(!guarded.pd);
  step(10);
  assert.deepEqual(orbit.panOffset.toArray(), [0, 0, 0]);

  // 自由视角：平移偏移累积；keyup 后停止
  key("KeyW", "keydown", false);
  step(10);
  assert.ok(orbit.panOffset.length() > 0);
  key("KeyW", "keyup", false);
  const stopped = orbit.panOffset.clone();
  step(10);
  assert.ok(orbit.panOffset.equals(stopped));

  // 聚焦态：只环绕（改 tPhi），不平移
  rig.resetView(); step(300);
  rig.focusOn(earth.cfg, earth.group);
  step(31);
  const phi0 = orbit.tPhi;
  key("KeyW", "keydown", false);
  step(10);
  key("KeyW", "keyup", false);
  assert.deepEqual(orbit.panOffset.toArray(), [0, 0, 0]);
  assert.ok(orbit.tPhi !== phi0);

  // 聚焦过渡中：按键完全忽略
  rig.focusOn(earth.cfg, earth.group);
  const phi1 = orbit.tPhi;
  key("KeyW", "keydown", false);
  step(5);   // 仍在 0.5s 过渡内
  key("KeyW", "keyup", false);
  assert.equal(orbit.tPhi, phi1);
  assert.deepEqual(orbit.panOffset.toArray(), [0, 0, 0]);
});

test("仰角上限逐帧按本帧距离重夹：近景下方视角拉远后收回黄道面上方", () => {
  const { orbit, step } = makeRig();
  orbit.dist = orbit.tDist = 1;
  orbit.tPhi = 1.75;   // 近景允许的黄道面下方
  step(1);
  assert.ok(orbit.tPhi <= maxPhiForDistance(1) + 1e-12);
  assert.ok(orbit.tPhi > Math.PI / 2);

  orbit.tDist = 400;
  step(300);
  assert.ok(orbit.dist > 10);
  assert.ok(close(orbit.tPhi, MAX_PHI, 1e-9));
  assert.ok(orbit.tPhi < Math.PI / 2);
});

/* 面板/iframe 里页面可能在视口布局完成前就跑起来：innerWidth/innerHeight
   都是 0，aspect = 0/0 = NaN。全景距离由此变成 NaN 后，对数缓动
   log(max(NaN,1e-9)) 永远回不来，而 resize 只重算 tDist——相机就此永久
   停在 NaN，整个场景不渲染，光速面板的步长读数也会显示 NaN。 */
test("视口未布局（aspect=NaN）时全景距离仍有限，resize 后能缓动收敛", () => {
  const { rig, orbit, camera, step } = makeRig(NaN);
  assert.ok(Number.isFinite(rig.fitDistance()), `fitDistance=${rig.fitDistance()}`);
  assert.ok(Number.isFinite(orbit.dist), `初始 dist=${orbit.dist}`);
  assert.ok(Number.isFinite(orbit.tDist), `初始 tDist=${orbit.tDist}`);

  camera.aspect = 596 / 614;
  camera.updateProjectionMatrix();
  rig.onResize();
  const target = orbit.tDist;
  assert.ok(Number.isFinite(target));
  step(240);
  assert.ok(Number.isFinite(orbit.dist), `缓动后 dist=${orbit.dist}`);
  assert.ok(close(orbit.dist, target, target * 1e-6), `${orbit.dist} 未收敛到 ${target}`);
});

/* 聚焦共转：镜头跟到天体位置的同时，观察方向锁在随公转一起转的参考系里。
   相位角（相机-天体-太阳）必须恒定，否则高速播放时太阳和轨道线会绕着画面转。 */
test("聚焦共转：天体公转 1/4 圈，相位角恒定且观察方向确实跟着转", () => {
  const { rig, orbit, camera, planets, step } = makeRig();
  const venus = planets.find(p => p.cfg.name === "金星");
  rig.focusOn(venus.cfg, venus.group);
  step(31);

  const phase = () => {
    const off = camera.position.clone().sub(venus.group.position).normalize();
    const toSun = venus.group.position.clone().negate().normalize();   // 太阳在原点
    return off.angleTo(toSun) * 180 / Math.PI;
  };
  const off0 = camera.position.clone().sub(venus.group.position).normalize();
  const ph0 = phase();

  for (let i = 1; i <= 600; i++) {
    orbitalPosition(venus.cfg, 56 * i / 600, venus.group.position);   // 224.7 天一圈
    step(1);
  }

  const ph1 = phase();
  const off1 = camera.position.clone().sub(venus.group.position).normalize();
  assert.ok(close(ph1, ph0, 1e-3), `相位角 ${ph0} -> ${ph1}，应保持不变`);
  assert.ok(off0.angleTo(off1) * 180 / Math.PI > 30, "观察方向应随公转转动，否则共转没生效");
  assert.ok(close(orbit.tTheta, orbit.theta, 1e-9), "目标方位应与当前方位同帧转动");
});

test("未聚焦时天体公转不影响相机朝向", () => {
  const { rig, camera, planets, step } = makeRig();
  const venus = planets.find(p => p.cfg.name === "金星");
  step(5);
  const dir0 = new THREE.Vector3();
  camera.getWorldDirection(dir0);
  for (let i = 1; i <= 600; i++) {
    orbitalPosition(venus.cfg, 56 * i / 600, venus.group.position);
    step(1);
  }
  const dir1 = new THREE.Vector3();
  camera.getWorldDirection(dir1);
  assert.ok(close(dir0.angleTo(dir1) * 180 / Math.PI, 0, 1e-9), "自由视角不应被公转带动");
});

test("自由视角拖动旋转后清除滚轮粘性锚点，不再回跳到旧天体", () => {
  const { rig, orbit, camera, planets, cvs, step, wheel } = makeRig();
  const earth = planets.find(p => p.cfg.name === "地球");
  step(1);

  // 把地球投影到屏幕，朝地球所在像素滚轮缩放 → 锁定粘性锚点为「地球」
  camera.updateMatrixWorld();
  const proj = earth.group.position.clone().project(camera);
  const ex = (proj.x * 0.5 + 0.5) * innerWidth;
  const ey = (-proj.y * 0.5 + 0.5) * innerHeight;
  wheel(-100, ex, ey);
  assert.equal(rig.getZoomAnchorName(), "地球", "初始滚轮应锚定地球");

  // 左键拖动旋转把地球转开（超过 6px 拖动阈值）
  const fire = (t, e) => (cvs[t] || []).forEach(fn => fn(e));
  fire("pointerdown", { pointerType: "mouse", button: 0, pointerId: 1, clientX: ex, clientY: ey });
  fire("pointermove", { pointerType: "mouse", button: 0, pointerId: 1, clientX: ex + 300, clientY: ey });
  fire("pointerup", { pointerType: "mouse", button: 0, pointerId: 1, clientX: ex + 300, clientY: ey });

  assert.equal(rig.getZoomAnchorName(), null, "拖动旋转接管相机后应清空旧的滚轮锚点");

  // 在原屏幕坐标附近再次滚动（此时该位置已不再是地球）：不应继续粘住地球
  step(10);
  wheel(-100, ex, ey);
  assert.notEqual(rig.getZoomAnchorName(), "地球",
    "拖动后在原屏幕坐标滚动，不应再命中拖动前的粘性锚点地球");
  // 若旧锚点未清空，orbit.tDist 会被拉向地球，panOffset 也会向地球方向补偿
  assert.ok(orbit.target.distanceTo(earth.group.position) > 1,
    "空白处推拉不应把目标拉向旧锚点地球");
});
