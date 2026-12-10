/* ============================================================
   太阳系 · Solar · 太阳系质心标记（纯展示）
   只在聚焦太阳时显示：一个恒定屏幕尺寸的冷色光点标出 SSB 相对
   日心的位置，加一条日心→质心细连线与「太阳系质心」标签。
   质心常落在日面以内，故 depthTest 关闭，标记不被太阳球面遮住。
   不进聚焦列表、不参与拾取，标签 pointer-events 关闭。
   ============================================================ */
import * as THREE from "three";
import { SUN_CFG } from "./bodies.js";
import { solarSystemBarycenter, barycenterOffsetSolarRadii } from "./orbit-math.js";
import { dotTexture } from "./dots.js";

const COLOR = 0x8fd8ff;

export function createBarycenterView(scene, camera) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const dotMat = new THREE.PointsMaterial({
    size: 9, sizeAttenuation: false, color: COLOR, map: dotTexture(),
    transparent: true, opacity: 0.9,
    depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const dotGeo = new THREE.BufferGeometry();
  dotGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0], 3));
  const dot = new THREE.Points(dotGeo, dotMat);
  dot.frustumCulled = false;
  dot.renderOrder = 6;
  group.add(dot);

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3));
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({
    color: COLOR, transparent: true, opacity: 0.45,
    depthTest: false, depthWrite: false,
  }));
  line.frustumCulled = false;
  line.renderOrder = 6;
  group.add(line);

  const el = document.createElement("div");
  el.className = "lbl bary";
  const nameSpan = document.createElement("span");
  nameSpan.textContent = "太阳系质心";
  const em = document.createElement("em");
  el.append(nameSpan, em);
  document.getElementById("labels").appendChild(el);

  const pos = new THREE.Vector3();
  const projV = new THREE.Vector3();
  let lastX = NaN, lastY = NaN, shown = false, lastEm = "";

  // 返回质心偏移（太阳半径倍数）；未聚焦太阳时返回 0 并隐藏全部元素
  function update(simTime, focusCfg) {
    const on = focusCfg === SUN_CFG;
    group.visible = on;
    if (!on) {
      if (shown) { el.classList.remove("on"); shown = false; }
      return 0;
    }
    solarSystemBarycenter(simTime, pos);
    dot.position.copy(pos);
    const arr = lineGeo.attributes.position.array;
    arr[3] = pos.x; arr[4] = pos.y; arr[5] = pos.z;
    lineGeo.attributes.position.needsUpdate = true;

    // 读数按真实日面半径（km）折算，不受 ?size= 放大天体半径影响
    const offsetR = barycenterOffsetSolarRadii(pos);
    const text = `${offsetR.toFixed(2)} R☉`;
    if (text !== lastEm) { lastEm = text; em.textContent = text; }

    camera.updateMatrixWorld();
    projV.copy(pos).applyMatrix4(camera.matrixWorldInverse);
    const inFront = projV.z < 0;
    projV.copy(pos).project(camera);
    const inView = inFront && projV.z < 1
      && Math.abs(projV.x) < 1 && Math.abs(projV.y) < 1;
    if (!inView) {
      if (shown) { el.classList.remove("on"); shown = false; }
      return offsetR;
    }
    const sx = (projV.x * 0.5 + 0.5) * innerWidth;
    const sy = (-projV.y * 0.5 + 0.5) * innerHeight + 12;
    if (!shown || Math.abs(sx - lastX) > 0.5 || Math.abs(sy - lastY) > 0.5) {
      el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, 0)`;
      lastX = sx; lastY = sy;
    }
    el.classList.add("on");
    shown = true;
    return offsetR;
  }

  return { update };
}