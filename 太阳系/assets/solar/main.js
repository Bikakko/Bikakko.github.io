/* ============================================================
   太阳系 · Solar · 入口
   - 行星表面：程序化着色器为底，真实位图异步加载后覆盖（textures.js）
   - 轨道相机：自实现，远景限制在黄道面上方
   - 触屏：touch-action + 手写 touch 事件
   - 光速可视化：波前球面默认跟随 simTime，标尺可独立预览（?light=1 / L 键）
   ============================================================ */
import * as THREE from "three";
import { Q, qStatic, qFocus, kmToUnit } from "./config.js";
import { SUN_CFG, MOON_CFG } from "./bodies.js";
import { createSpace } from "./space.js";
import { updatePlanets, updateSun } from "./body-system.js";
import { updateRingShading } from "./ring-shading.js";
import { updateEarthMoonEclipses } from "./eclipse-shading.js";
import { updateMinDot } from "./dots.js";
import { updateSunGlare } from "./sun-glare.js";
import { sunVisibility } from "./sun-glare-math.js";
import { createHud } from "./hud.js";
import { createCameraRig } from "./camera.js";
import { createLabels } from "./labels.js";
import { createLightView } from "./light-view.js";
import { createBarycenterView } from "./barycenter-view.js";
import { createLightHud } from "./light-hud.js";
import { createTimePanel } from "./time-panel.js";
import { driftCycleDays, driftPhases } from "./solar-physics.js";
import { BUILD_DATE } from "./version.js";

// 构建标记：刷新后可在控制台确认运行的是哪一版。
// 版本号只在 version.js 维护，这里不再单独写死日期。
const BUILD = `${BUILD_DATE} · real-time`;
console.info("[solar] build " + BUILD);
window.__solarBuild = BUILD;
const verEl = document.querySelector(".hud .ver");
if (verEl) verEl.textContent = "v" + BUILD_DATE;
if (qStatic) document.documentElement.classList.add("static");

const canvas = document.getElementById("c");
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, powerPreference: "high-performance",
    // 近平面最小 1e-6、远平面 6000（比值 ~6e9）：常规深度会让远景天体
    // 全部量化到 1.0 而被裁掉。自定义 ShaderMaterial 已注入对数深度片段。
    logarithmicDepthBuffer: true,
  });
} catch (err) {
  // WebGL 不可用（硬件加速被禁/驱动缺失等）时给出明确提示，
  // 而不是让页面永远卡在 GENERATING；随后抛出终止模块初始化。
  const ld = document.getElementById("loader");
  ld.textContent = "无法初始化 WebGL：请确认浏览器已启用硬件加速，或更换浏览器";
  ld.style.letterSpacing = "0.1em";
  console.error("[solar] WebGL 初始化失败", err);
  throw err;
}
// 注意：ACES tone mapping 与 sRGB 输出只作用于内建材质（月球）；
// 行星/太阳/星空/光晕/土星环都是自定义 ShaderMaterial，直接输出原始颜色——
// 这是既有取色刻意绕过色彩管线的结果，改动需整体重新调色。
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.55;

// 上下文丢失时阻止默认行为，让 three 在 restored 时自动重建
canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());

const scene = new THREE.Scene();
// 场景跨度到 ~303 单位（海王星轨道），远平面放到 6000。
// 近平面每帧随相机距离动态计算（见 camera.js updateCamera）：真实比例下地球
// 半径只有 0.0004 单位，固定 0.5 的近平面会把聚焦后的行星整颗裁掉。
const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.5, 6000);

const space = createSpace(scene, renderer);
// 光速视觉层必须在 renderer.compile 之前加入场景，着色器才会预编译
const lightView = createLightView(scene, camera);
const {
  stars, sunUniforms, sunMesh, sunRecord, coronas, sunDot, sunGlare,
  planets, moonMesh, moonDot,
} = space;

// 全景按钮回到远景：rig 在下面创建，回调在此刻之后才会被点击触发
let rig;
let lightHud;
const hud = createHud({
  onHome: () => rig.resetView(),
  // 跳到别的历元时重采轨道线，要素与行星位置保持同一历元；同步重置光球发射基准
  onEpoch: (days) => {
    space.rebuildOrbits(days);
    if (lightHud) lightHud.syncEpoch(days);
  },
});
rig = createCameraRig({ canvas, camera, space, hud });
const labels = createLabels({ space, rig, camera });
const baryView = createBarycenterView(scene, camera);

// 两个抽屉互不干涉，可同时打开 / 关闭（?time=1 与 ?light=1 也可同给）
lightHud = createLightHud({ hud, lightView, getFocusTarget: rig.getFocusTarget });
const timePanel = createTimePanel({ hud });
// ?light=1 启动时在 createLabels 之后才展开抽屉，补测一次底边占位
labels.measureHandles();

// 调试探针按需加载，正常访问不下载解析
if (Q.get("debug") === "1") {
  import("./debug.js").then((m) => m.installDebug({ space, rig, hud, camera, lightHud, timePanel }));
}

// ?focus=天体 直接聚焦（含太阳/月球），用于截图与分享。
// 先按当前 simTime 计算位置，避免首帧前聚焦到默认位置
if (qFocus) {
  const simT0 = hud.getSimTime();
  updatePlanets(planets, simT0);
  updateSun(sunRecord, simT0);
  const f = space.focusables.find((x) => x.cfg.name === qFocus);
  if (f) rig.focusSnap(f.cfg, f.group);
}

// 最小可见光点的三套样式：行星 / 太阳 / 月球，公式统一在 dots.js
const PLANET_DOT_STYLE = { maxOpacity: 0.55, sizeMax: 11, sizeMin: 5, sizeSlope: 0.6 };
const SUN_DOT_STYLE    = { maxOpacity: 0.62, sizeMax: 13, sizeMin: 7, sizeSlope: 0.5 };
const MOON_DOT_STYLE   = { maxOpacity: 0.50, sizeMax: 9,  sizeMin: 4, sizeSlope: 0.5 };
const ORIGIN = new THREE.Vector3(0, 0, 0);

const tmpV = new THREE.Vector3();
const tmpPole = new THREE.Vector3();
// 太阳眩光的遮挡体：八颗行星（带扁率与实时极轴）+ 月球（球体）
const earthRecord = planets.find(p => p.cfg.name === "地球") || null;
const moonRecord = earthRecord ? (earthRecord.satellites.find(s => s.cfg.name === "月球") || null) : null;
const occluders = planets.map((p) => {
  const shape = p.cfg.shape;
  return {
    pos: p.group.position,
    radius: p.cfg.radius,
    eqRadius: shape ? kmToUnit(shape.equatorialKm) : p.cfg.radius,
    polarRatio: shape ? shape.polarKm / shape.equatorialKm : 1,
    qPole: p.pose.qPole,
    pole: { x: 0, y: 1, z: 0 },
  };
});
if (moonMesh) occluders.push({ pos: tmpV, radius: MOON_CFG.radius, eqRadius: MOON_CFG.radius, polarRatio: 1 });
let prevMs = performance.now();

function animate() {
  requestAnimationFrame(animate);

  const nowMs = performance.now();
  const rawDt = Math.max((nowMs - prevMs) / 1000, 1e-4);
  prevMs = nowMs;
  // 切标签页回来会有巨大间隔：模拟时间按 0.25s 上限推进；FPS 用原始间隔
  const dt = Math.min(rawDt, 0.25);
  // 静态截图模式冻结着色器时间，保证同一 ?t= 每次出图一致
  const t = qStatic ? 0 : nowMs / 1000;
  if (Q.get("debug") === "1") window.__lastDt = dt;

  hud.advance(dt);
  const simTime = hud.getSimTime();
  // 连续播放也会跨历元：轨道线长期项重采样（30 天迟滞，未跨阈值时是空操作）
  space.rebuildOrbits(simTime);

  // 1) 先按 simTime 摆好天体位置/姿态。
  // 2) 再更新相机：下面所有「按相机距离/朝向」计算的效果都必须用本帧相机，
  //    否则快速推拉时光点淡入淡出与 uProx 会滞后整整一帧。
  updatePlanets(planets, simTime);
  updateSun(sunRecord, simTime);
  updateEarthMoonEclipses(earthRecord, moonRecord);
  rig.updateCamera(dt);
  const focus = rig.getFocusTarget();
  // 轨道线按本帧相机位置重采样：贴近轨道时换成自适应细分，避免折角；
  // 聚焦天体时隐藏其余天体轨道
  space.updateOrbits(camera, innerHeight, focus ? focus.cfg : null, simTime);
  // 环的光度学/阴影几何量必须在相机就位之后换算（要用本帧相机位置）
  for (const p of planets) updateRingShading(p, camera);

  // 太阳远景眩光：日面像素半径、距离尺度与遮挡可见度都要用本帧相机；
  // 先刷新月球父级矩阵并同步各扁球行星的世界空间极轴，防止位置/扁率朝向滞后
  if (moonMesh) {
    if (moonMesh.parent) moonMesh.parent.updateMatrixWorld();
    moonMesh.getWorldPosition(tmpV);
  }
  for (const occ of occluders) {
    if (occ.qPole) {
      tmpPole.set(0, 1, 0).applyQuaternion(occ.qPole).normalize();
      occ.pole.x = tmpPole.x;
      occ.pole.y = tmpPole.y;
      occ.pole.z = tmpPole.z;
    }
  }
  const glare = updateSunGlare(
    sunGlare, camera, innerWidth, innerHeight, ORIGIN, SUN_CFG.radius, occluders,
    renderer.getPixelRatio(), t);

  // 太阳被近景大行星完全遮挡时（含网格弦高余量），直接跳过 96×64 太阳球体与噪声片元绘制
  if (sunMesh) {
    sunMesh.visible = !(glare.inFront && glare.vis === 0
      && sunVisibility(camera.position, ORIGIN, SUN_CFG.radius * 1.004, occluders, 0) === 0);
  }

  // 3) 距离驱动的视觉层
  sunUniforms.uTime.value = t;
  sunUniforms.uGlareWeight.value = glare.weight;
  // 较差自转按模拟时间（天）推进，与刚体自转同一时间基准。绝对时间不进 shader：
  // 换成两路被限制在 ±T/2 内的漂移时间，图案按寿命翻新，剪切与 f32 量化都不累积。
  const drift = driftPhases(simTime, driftCycleDays(hud.getRate()));
  sunUniforms.uDrift.value.set(drift.t0, drift.t1, drift.w0, drift.w1);
  // 亮度随距离：0 = 远观，1 = 贴近（约 80 倍日面半径以内开始增强）
  sunUniforms.uProx.value = Math.min(1, Math.max(0, 1 - camera.position.length() / (SUN_CFG.radius * 80)));

  for (const p of planets) {
    // 最小可见光点：本体投影直径小于 6px 时才亮起，否则淡出
    if (p.dot) updateMinDot(p.dot, p.group.position, p.cfg.radius, camera, innerHeight, PLANET_DOT_STYLE);
    p.mesh.material.uniforms.uTime.value = t;
    for (const sat of p.satellites) {
      const u = sat.mesh.material.uniforms;
      if (u && u.uTime) u.uTime.value = t;
    }
  }

  // 太阳指示点：按投影尺寸淡入淡出，与行星光点同一规则
  updateMinDot(sunDot, ORIGIN, SUN_CFG.radius, camera, innerHeight, SUN_DOT_STYLE);
  // 眩光接管了「太阳在远景里可见」这件事，指示点随之淡出，免得叠两层光斑
  sunDot.material.opacity *= 1 - glare.weight;

  // 太阳系质心标记：仅聚焦太阳时显示（纯展示，不进聚焦列表）
  const baryR = baryView.update(simTime, focus ? focus.cfg : null);
  if (focus && focus.cfg === SUN_CFG) {
    hud.setBaryOffset(`${baryR.toFixed(2)} R☉ · ${baryR < 1 ? "日面内" : "日面外"}`);
  }

  // 月球指示点：球体仍是亚像素大小时显示
  if (moonMesh && moonDot) {
    // tmpV 已在上面取过本帧的月球世界位置
    updateMinDot(moonDot, tmpV, MOON_CFG.radius, camera, innerHeight, MOON_DOT_STYLE);
  }

  // 星空是贴相机的球壳：平移/拉远时不会「飞出」星壳
  stars.uniforms.uTime.value = t;

  // 4) 光晕/星壳跟着「本帧」相机走：必须在 updateCamera 之后，
  //    否则快速拖动时用的是上一帧姿态，日冕面片会歪斜、星壳横向游移
  //    特写时若太阳圆盘已撑满含平移在内的最远屏幕角点，日缘外日冕完全不可见，跳过四层透明过绘
  const halfDiagTan = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * Math.hypot(camera.aspect || 1, 1);
  const camDist = camera.position.length();
  tmpV.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const cosT = camDist > 1e-9 ? Math.min(1, Math.max(-1, -camera.position.dot(tmpV) / camDist)) : 1;
  const maxViewAng = Math.acos(cosT) + Math.atan(halfDiagTan);
  const coronaVis = maxViewAng >= Math.PI / 2 || camDist * Math.sin(maxViewAng) >= SUN_CFG.radius * 0.985;
  for (const c of coronas) {
    c.visible = coronaVis;
    if (coronaVis) c.quaternion.copy(camera.quaternion);
  }
  stars.points.position.copy(camera.position);

  // 5) 光速层：天体位置始终取本帧 simTime；光行时可含标尺的独立预览偏移
  lightHud.tick();
  timePanel.tick(dt);

  renderer.render(scene, camera);
  // 用本帧的相机矩阵投影标签，避免近距离聚焦时滞后一帧
  labels.updateLabels();

  hud.updateHud(rawDt);
}

/* ============================================================
   启动
   ============================================================ */
renderer.compile(scene, camera);
animate();

// 首帧已在上面的 animate() 里同步渲染完，遮罩立即淡出。
// 不挂 rAF：后台标签/隐藏面板里 rAF 停摆，刷新会永远卡在 GENERATING。
const ld = document.getElementById("loader");
if (qStatic) {
  ld.style.transition = "none";
  ld.style.display = "none";
} else {
  ld.classList.add("done");
}
document.getElementById("hud").classList.add("on");
document.getElementById("tip").classList.add("on");

// 右下角操作说明：默认折叠成一个小抽屉，点击把手切换展开 / 收起
const tipEl = document.getElementById("tip");
const tipToggle = document.getElementById("tipToggle");
tipToggle.addEventListener("click", (e) => {
  e.stopPropagation();
  const open = tipEl.classList.toggle("open");
  tipToggle.textContent = open ? "操作说明 ▾" : "操作说明 ▸";
  tipToggle.setAttribute("aria-expanded", String(open));
});

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  stars.uniforms.uPixel.value = renderer.getPixelRatio();

  // 视口变化交给相机处理（用户动过视角/正在聚焦时不强行回全景）
  rig.onResize();
});
