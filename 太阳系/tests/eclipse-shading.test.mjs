import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { SUN_CFG, MOON_CFG, PLANETS } from "../assets/solar/bodies.js";
import { kmToUnit } from "../assets/solar/config.js";
import { utcMsToTTDays } from "../assets/solar/ephemeris-time.js";
import { barycenterCorrectedPosition, orbitalPosition } from "../assets/solar/orbit-math.js";
import { poleAt, eclipticToWorld } from "../assets/solar/orientation-math.js";
import {
  EARTH_SHADOW_ENLARGE,
  ECLIPSE_GLSL,
  makeEclipseUniforms,
  evalEarthMoonEclipse,
  updateEarthMoonEclipses,
} from "../assets/solar/eclipse-shading.js";
import { makePlanetMaterial } from "../assets/solar/shaders.js";

const EARTH_CFG = PLANETS.find((p) => p.name === "地球");
const MARS_CFG = PLANETS.find((p) => p.name === "火星");
const VENUS_CFG = PLANETS.find((p) => p.name === "金星");

function v3(x, y, z) {
  return new THREE.Vector3(x, y, z);
}

function earthAndMoonAt(utcMs) {
  const tt = utcMsToTTDays(utcMs);
  const earthPos = barycenterCorrectedPosition(EARTH_CFG, tt, v3(0, 0, 0));
  const moonRelEarth = orbitalPosition(MOON_CFG, tt, v3(0, 0, 0));
  const moonPos = earthPos.clone().add(moonRelEarth);
  const poleW = eclipticToWorld(poleAt(EARTH_CFG, tt));
  const earthPole = v3(poleW.x, poleW.y, poleW.z).normalize();
  return { tt, earthPos, moonRelEarth, moonPos, earthPole };
}

test("uniform 开关：仅地球与月球启用日月食阴影，其它天体关闭", () => {
  const earthU = makeEclipseUniforms(EARTH_CFG, SUN_CFG.radius, EARTH_CFG, MOON_CFG);
  const moonU = makeEclipseUniforms(MOON_CFG, SUN_CFG.radius, EARTH_CFG, MOON_CFG);
  const marsU = makeEclipseUniforms(MARS_CFG, SUN_CFG.radius, EARTH_CFG, MOON_CFG);
  const venusU = makeEclipseUniforms(VENUS_CFG, SUN_CFG.radius, EARTH_CFG, MOON_CFG);

  assert.equal(earthU.uEclEnabled.value, 1);
  assert.equal(earthU.uEclRadii.value.w, 0);
  assert.equal(moonU.uEclEnabled.value, 1);
  assert.equal(moonU.uEclRadii.value.w, 1);
  assert.equal(marsU.uEclEnabled.value, 0);
  assert.equal(venusU.uEclEnabled.value, 0);
});

test("非食季满月与新月（偏离黄道约 5°）不产生食影", () => {
  const dSun = kmToUnit(149597870.7);
  const dMoon = kmToUnit(384400);
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const earthEqR = kmToUnit(EARTH_CFG.shape.equatorialKm);
  const earthPolarRatio = EARTH_CFG.shape.polarKm / EARTH_CFG.shape.equatorialKm;
  const moonR = kmToUnit(MOON_CFG.radiusKm);

  // 月球位于地日连线后方，但垂直偏离 ~5.14°（远离交点）
  const offY = dMoon * Math.sin((5.14 * Math.PI) / 180);
  const moonFromEarth = v3(dMoon, offY, 0);
  const lunar = evalEarthMoonEclipse({
    pRel: v3(0, 0, 0),
    sunVec: v3(-dSun - dMoon, -offY, 0),
    occVec: moonFromEarth.clone().negate(),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: earthEqR,
    occPolarRatio: earthPolarRatio,
    isMoon: true,
  });
  assert.equal(lunar.sunVis, 1);
  assert.equal(lunar.inUmbra, false);

  // 新月时刻月球偏离 5.14°，在地球日下点仍无日食
  const solar = evalEarthMoonEclipse({
    pRel: v3(-earthEqR, 0, 0),
    sunVec: v3(-dSun + earthEqR, 0, 0),
    occVec: v3(-dMoon + earthEqR, offY, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: moonR,
    occPolarRatio: 1,
    isMoon: false,
  });
  assert.equal(solar.sunVis, 1);
  assert.equal(solar.inUmbra, false);
});

test("月食：全食本影心、扁率极/赤道影缘差异与大气扩大系数生效", () => {
  const dSun = kmToUnit(149597870.7);
  const dMoon = kmToUnit(384400);
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const earthEqR = kmToUnit(EARTH_CFG.shape.equatorialKm);
  const earthPolarRatio = EARTH_CFG.shape.polarKm / EARTH_CFG.shape.equatorialKm;

  // 地心在 (-dMoon, 0, 0)，太阳在 (-dSun - dMoon, 0, 0)，月心在 (0, 0, 0)
  const core = evalEarthMoonEclipse({
    pRel: v3(0, 0, 0),
    sunVec: v3(-dSun - dMoon, 0, 0),
    occVec: v3(-dMoon, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: earthEqR,
    occPolarRatio: earthPolarRatio,
    isMoon: true,
  });
  assert.equal(core.sunVis, 0);
  assert.equal(core.inUmbra, true);
  assert.ok(core.umbralRatio < 1e-6);

  // 取本影边缘附近的一点：比较极向偏移 (+y) 与赤道向偏移 (+z)，极向被地球扁率压窄，因此 uR = th / rUmbra 更大（更靠近本影外缘）
  const umbraHalfKm = (EARTH_CFG.shape.equatorialKm * EARTH_SHADOW_ENLARGE)
    - ((SUN_CFG.radiusKm - EARTH_CFG.shape.equatorialKm) / 149597870.7) * 384400;
  const probeOffset = kmToUnit(umbraHalfKm - 80);

  const poleEdge = evalEarthMoonEclipse({
    pRel: v3(0, probeOffset, 0),
    sunVec: v3(-dSun - dMoon, 0, 0),
    occVec: v3(-dMoon, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: earthEqR,
    occPolarRatio: earthPolarRatio,
    isMoon: true,
  });
  const eqEdge = evalEarthMoonEclipse({
    pRel: v3(0, 0, probeOffset),
    sunVec: v3(-dSun - dMoon, 0, 0),
    occVec: v3(-dMoon, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: earthEqR,
    occPolarRatio: earthPolarRatio,
    isMoon: true,
  });
  assert.ok(eqEdge.umbralRatio < poleEdge.umbralRatio,
    `expected eq umbralRatio (${eqEdge.umbralRatio}) < pole (${poleEdge.umbralRatio})`);
});

test("日食：近地点形成全食本影，远地点形成环食伪本影", () => {
  const dSun = kmToUnit(149597870.7);
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const earthR = kmToUnit(EARTH_CFG.radiusKm);
  const moonR = kmToUnit(MOON_CFG.radiusKm);

  // 近地点 (~356,500 km)：日下点处 Moon 视半径 > Sun 视半径 -> 全食 sunVis === 0
  const dPerigee = kmToUnit(356500);
  const totalCore = evalEarthMoonEclipse({
    pRel: v3(-earthR, 0, 0),
    sunVec: v3(-dSun + earthR, 0, 0),
    occVec: v3(-dPerigee + earthR, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: moonR,
    occPolarRatio: 1,
    isMoon: false,
  });
  assert.equal(totalCore.inUmbra, true);
  assert.equal(totalCore.sunVis, 0);

  // 半影带宽过渡验证（距本影心 ~1200 km 仍在半影内，部分减光）
  const penumbraPt = evalEarthMoonEclipse({
    pRel: v3(-earthR, kmToUnit(1200), 0),
    sunVec: v3(-dSun + earthR, 0, 0),
    occVec: v3(-dPerigee + earthR, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: moonR,
    occPolarRatio: 1,
    isMoon: false,
  });
  assert.equal(penumbraPt.inUmbra, false);
  assert.ok(penumbraPt.sunVis > 0.1 && penumbraPt.sunVis < 0.9,
    `expected partial penumbra visibility, got ${penumbraPt.sunVis}`);

  // 远地点 (~406,700 km)：日下点处 Moon 视半径 < Sun 视半径 -> 环食伪本影（中间仍透出太阳环光，inUmbra=false）
  const dApogee = kmToUnit(406700);
  const annularCore = evalEarthMoonEclipse({
    pRel: v3(-earthR, 0, 0),
    sunVec: v3(-dSun + earthR, 0, 0),
    occVec: v3(-dApogee + earthR, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: moonR,
    occPolarRatio: 1,
    isMoon: false,
  });
  assert.equal(annularCore.inUmbra, false);
  assert.ok(annularCore.sunVis > 0.05 && annularCore.sunVis < 0.25,
    `expected annular ring brightness (0.05..0.25), got ${annularCore.sunVis}`);
});

test("真实 NASA 月全食历元验证：2026-03-03 与 2025-09-07 星历落入地球本影", () => {
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const earthEqR = kmToUnit(EARTH_CFG.shape.equatorialKm);
  const earthPolarRatio = EARTH_CFG.shape.polarKm / EARTH_CFG.shape.equatorialKm;
  const moonR = kmToUnit(MOON_CFG.radiusKm);

  for (const [label, utcMs] of [
    ["2026-03-03T11:33:37Z", Date.UTC(2026, 2, 3, 11, 33, 37)],
    ["2025-09-07T18:11:43Z", Date.UTC(2025, 8, 7, 18, 11, 43)],
  ]) {
    const { earthPos, moonPos, earthPole } = earthAndMoonAt(utcMs);
    const sunVec = moonPos.clone().negate();
    const occVec = earthPos.clone().sub(moonPos);

    const center = evalEarthMoonEclipse({
      pRel: v3(0, 0, 0),
      sunVec,
      occVec,
      occPole: earthPole,
      sunRadius: sunR,
      occEqRadius: earthEqR,
      occPolarRatio: earthPolarRatio,
      isMoon: true,
    });
    // 食甚时刻整轮月球应深处本影（或极近全食）
    const sunDir = sunVec.clone().normalize();
    const north = moonPos.clone().cross(sunDir).normalize();
    const limbN = evalEarthMoonEclipse({
      pRel: north.clone().multiplyScalar(moonR * 0.9),
      sunVec,
      occVec,
      occPole: earthPole,
      sunRadius: sunR,
      occEqRadius: earthEqR,
      occPolarRatio: earthPolarRatio,
      isMoon: true,
    });
    const limbS = evalEarthMoonEclipse({
      pRel: north.clone().multiplyScalar(-moonR * 0.9),
      sunVec,
      occVec,
      occPole: earthPole,
      sunRadius: sunR,
      occEqRadius: earthEqR,
      occPolarRatio: earthPolarRatio,
      isMoon: true,
    });

    assert.equal(center.inUmbra, true,
      `${label}: Moon center expected in Earth umbra, got sunVis=${center.sunVis}, th=${center.th}, aO=${center.aO}, aS=${center.aS}`);
    assert.ok(limbN.inUmbra || limbS.inUmbra, `${label}: expected lunar limbs in umbra`);
    // 校验 1 小时前偏食入食阶段出现半影/本影过渡
    const partial = earthAndMoonAt(utcMs - 75 * 60 * 1000);
    const partialMoon = evalEarthMoonEclipse({
      pRel: v3(0, 0, 0),
      sunVec: partial.moonPos.clone().negate(),
      occVec: partial.earthPos.clone().sub(partial.moonPos),
      occPole: partial.earthPole,
      sunRadius: sunR,
      occEqRadius: earthEqR,
      occPolarRatio: earthPolarRatio,
      isMoon: true,
    });
    assert.ok(partialMoon.sunVis > center.sunVis,
      `${label}: expected brighter Moon 75m before greatest eclipse`);
  }
});

test("真实 NASA 日全食历元验证：2026-08-12 与 2024-04-08 月球本影命中地球向阳面", () => {
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const moonR = kmToUnit(MOON_CFG.radiusKm);
  const earthEqR = kmToUnit(EARTH_CFG.shape.equatorialKm);
  const earthPolarR = kmToUnit(EARTH_CFG.shape.polarKm);

  for (const [label, utcMs] of [
    ["2026-08-12T17:47:06Z", Date.UTC(2026, 7, 12, 17, 47, 6)],
    ["2024-04-08T18:17:15Z", Date.UTC(2024, 3, 8, 18, 17, 15)],
  ]) {
    const { earthPos, moonPos, earthPole } = earthAndMoonAt(utcMs);
    const sunDirFromEarth = earthPos.clone().negate().normalize();
    const moonRelEarth = moonPos.clone().sub(earthPos);

    // 用射线「太阳中心 -> 月球中心」与地球球面的交点做高分辨率样本搜索全食带最小 sunVis
    const rayDir = moonRelEarth.clone().sub(earthPos.clone().negate()).normalize();
    // 射线起点在月心、方向从太阳穿过月心射向地球，与地球中心最近点附近的向阳面采样
    const tClosest = -moonRelEarth.dot(rayDir);
    const closestToEarth = moonRelEarth.clone().addScaledVector(rayDir, tClosest);
    const b = closestToEarth.length();
    assert.ok(b < earthEqR, `${label}: Moon shadow axis missed Earth disk (b=${b}, earthEqR=${earthEqR})`);

    // 计算直线在地球扁球面近似交点（先按球面取交点，再反投到扁椭球面上）
    const dz = Math.sqrt(Math.max(0, earthEqR * earthEqR - b * b));
    const hitSphere = closestToEarth.clone().addScaledVector(rayDir, -dz);
    // 确保落点在地球向阳面
    assert.ok(hitSphere.dot(sunDirFromEarth) > 0, `${label}: hit point not on sunlit side`);

    // 投影到真实扁椭球表面：p_ellipsoid 沿径向满足 (p_eq/Re)^2 + (p_p/Rp)^2 = 1
    const hPole = hitSphere.dot(earthPole);
    const hEq = hitSphere.clone().addScaledVector(earthPole, -hPole);
    const scale = 1 / Math.hypot(hEq.length() / earthEqR, hPole / earthPolarR);
    const hitSurface = hitSphere.clone().multiplyScalar(scale);

    const res = evalEarthMoonEclipse({
      pRel: hitSurface,
      sunVec: earthPos.clone().negate(),
      occVec: moonRelEarth,
      occPole: earthPole,
      sunRadius: sunR,
      occEqRadius: moonR,
      occPolarRatio: 1,
      isMoon: false,
    });
    assert.equal(res.inUmbra, true,
      `${label}: expected Earth surface hit in Moon umbra, got sunVis=${res.sunVis}, aO=${res.aO}, aS=${res.aS}, th=${res.th}`);
    assert.equal(res.sunVis, 0);
  }
});

test("回归：日食地球夜半球反日点与月食月球背光面不产生伪本影或额外环境光压暗", () => {
  const dSun = kmToUnit(149597870.7);
  const dPerigee = kmToUnit(356500);
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const moonR = kmToUnit(MOON_CFG.radiusKm);
  const earthEqR = kmToUnit(EARTH_CFG.shape.equatorialKm);
  const earthPolarRatio = EARTH_CFG.shape.polarKm / EARTH_CFG.shape.equatorialKm;

  // 新月日全食时，即使反日点 (+earthEqR, 0, 0) 几何连线上月球与太阳同向且 dO < dS，
  // 因地球自身阻挡视线，夜半球及反日点必须返回完全无食影 (sunVis === 1)
  const antipodal = evalEarthMoonEclipse({
    pRel: v3(earthEqR, 0, 0),
    sunVec: v3(-dSun, 0, 0),
    occVec: v3(-dPerigee, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: moonR,
    occPolarRatio: 1,
    isMoon: false,
    recPole: v3(0, 1, 0),
    recPolarRatio: earthPolarRatio,
  });
  assert.equal(antipodal.sunVis, 1);
  assert.equal(antipodal.inUmbra, false);

  // 月球背阳面采样（向太阳负方向偏 100% 半径）亦不进入食影判断
  const lunarBackside = evalEarthMoonEclipse({
    pRel: v3(moonR, 0, 0),
    sunVec: v3(-dSun - dPerigee, 0, 0),
    occVec: v3(-dPerigee, 0, 0),
    occPole: v3(0, 1, 0),
    sunRadius: sunR,
    occEqRadius: earthEqR,
    occPolarRatio: earthPolarRatio,
    isMoon: true,
  });
  assert.equal(lunarBackside.sunVis, 1);
  assert.equal(lunarBackside.inUmbra, false);

  // GLSL 片元着色器校验：包含背面地平裁切、日照权重 eclLitWeight 与背阳夜半球早退
  assert.match(ECLIPSE_GLSL, /dot\(nOut \/ lenN, toSun \/ dS\) <= -0\.24/);
  assert.match(ECLIPSE_GLSL, /uEclActive < 0\.5/);
  const mat = makePlanetMaterial(EARTH_CFG);
  assert.match(mat.fragmentShader, /float eclLitWeight = smoothstep\(0\.0, 0\.12, diff\);/);
  assert.match(mat.fragmentShader, /vec3 ambient = col \* ambTint \* ambientAmt;/);
  assert.match(mat.fragmentShader, /diff > 0\.0 \? evalEclipse\(vPosWRel\) : vec4\(1\.0, 0\.0, 0\.0, 0\.0\)/);
});

test("性能优化：非食季历元 uEclActive 自动关闭，真食季（2026-03-03 / 2026-08-12）自动开启", () => {
  const mkRec = (cfg, groupPos, meshPos = v3(0, 0, 0)) => {
    const group = new THREE.Group();
    group.position.copy(groupPos);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), makePlanetMaterial(cfg));
    mesh.position.copy(meshPos);
    group.add(mesh);
    return { cfg, group, mesh, pose: {} };
  };

  // 非食季（2026-12-14 弦月附近，地月日夹角远超 ~5.1°）
  const off = earthAndMoonAt(Date.UTC(2026, 11, 14, 12, 0, 0));
  const eOff = mkRec(EARTH_CFG, off.earthPos);
  const mOff = mkRec(MOON_CFG, v3(0, 0, 0), off.moonRelEarth);
  eOff.group.add(mOff.mesh);
  updateEarthMoonEclipses(eOff, mOff);
  assert.equal(eOff.mesh.material.uniforms.uEclActive.value, 0);
  assert.equal(mOff.mesh.material.uniforms.uEclActive.value, 0);

  // 真月食（2026-03-03T11:33:37Z）：月球 uEclActive === 1，地球 === 0
  const lun = earthAndMoonAt(Date.UTC(2026, 2, 3, 11, 33, 37));
  const eLun = mkRec(EARTH_CFG, lun.earthPos);
  const mLun = mkRec(MOON_CFG, v3(0, 0, 0), lun.moonRelEarth);
  eLun.group.add(mLun.mesh);
  updateEarthMoonEclipses(eLun, mLun);
  assert.equal(eLun.mesh.material.uniforms.uEclActive.value, 0);
  assert.equal(mLun.mesh.material.uniforms.uEclActive.value, 1);

  // 真日食（2026-08-12T17:47:06Z）：地球 uEclActive === 1，月球 === 0
  const sol = earthAndMoonAt(Date.UTC(2026, 7, 12, 17, 47, 6));
  const eSol = mkRec(EARTH_CFG, sol.earthPos);
  const mSol = mkRec(MOON_CFG, v3(0, 0, 0), sol.moonRelEarth);
  eSol.group.add(mSol.mesh);
  updateEarthMoonEclipses(eSol, mSol);
  assert.equal(eSol.mesh.material.uniforms.uEclActive.value, 1);
  assert.equal(mSol.mesh.material.uniforms.uEclActive.value, 0);
});

test("整年（2026 年逐 2 小时）扫描：任何真实食时刻 uEclActive 均必为 1 且非食季正确关闭", () => {
  const sunR = kmToUnit(SUN_CFG.radiusKm);
  const moonR = kmToUnit(MOON_CFG.radiusKm);
  const earthEqR = kmToUnit(EARTH_CFG.shape.equatorialKm);
  const earthPolarRatio = EARTH_CFG.shape.polarKm / EARTH_CFG.shape.equatorialKm;

  const group = new THREE.Group();
  const earthMesh = new THREE.Mesh(new THREE.BufferGeometry(), makePlanetMaterial(EARTH_CFG));
  const moonMesh = new THREE.Mesh(new THREE.BufferGeometry(), makePlanetMaterial(MOON_CFG));
  group.add(earthMesh, moonMesh);
  const eRec = { cfg: EARTH_CFG, group, mesh: earthMesh, pose: {} };
  const mRec = { cfg: MOON_CFG, group, mesh: moonMesh, pose: {} };

  const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);
  const stepMs = 2 * 3600 * 1000;
  const totalSteps = 365 * 12;
  let earthActiveSteps = 0;
  let moonActiveSteps = 0;

  for (let i = 0; i < totalSteps; i++) {
    const ms = t0 + i * stepMs;
    const { earthPos, moonRelEarth, moonPos, earthPole } = earthAndMoonAt(ms);
    group.position.copy(earthPos);
    moonMesh.position.copy(moonRelEarth);
    updateEarthMoonEclipses(eRec, mRec);

    const eActive = earthMesh.material.uniforms.uEclActive.value;
    const mActive = moonMesh.material.uniforms.uEclActive.value;
    earthActiveSteps += eActive;
    moonActiveSteps += mActive;

    // 检查太阳直射点附近的日食与月心/南北极向边缘的月食：只要存在哪怕轻微半影，开关必须开启
    const sunDirE = earthPos.clone().negate().normalize();
    const moonRel = moonPos.clone().sub(earthPos);
    const rayDir = moonRel.clone().sub(earthPos.clone().negate()).normalize();
    const bVec = moonRel.clone().addScaledVector(rayDir, -moonRel.dot(rayDir));
    if (bVec.length() < earthEqR * 0.999) {
      const dz = Math.sqrt(earthEqR * earthEqR - bVec.lengthSq());
      const hit = bVec.clone().addScaledVector(rayDir, -dz);
      if (hit.dot(sunDirE) > 0) {
        const res = evalEarthMoonEclipse({
          pRel: hit, sunVec: earthPos.clone().negate(), occVec: moonRel, occPole: earthPole,
          sunRadius: sunR, occEqRadius: moonR, occPolarRatio: 1, isMoon: false,
        });
        if (res.sunVis < 0.999) assert.equal(eActive, 1, `solar step ${i} missed by uEclActive`);
      }
    }

    const sunVecM = moonPos.clone().negate();
    const occVecM = earthPos.clone().sub(moonPos);
    const north = moonPos.clone().cross(sunVecM.clone().normalize()).normalize();
    for (const pRel of [v3(0, 0, 0), north.clone().multiplyScalar(moonR), north.clone().multiplyScalar(-moonR)]) {
      const res = evalEarthMoonEclipse({
        pRel, sunVec: sunVecM, occVec: occVecM, occPole: earthPole,
        sunRadius: sunR, occEqRadius: earthEqR, occPolarRatio: earthPolarRatio, isMoon: true,
      });
      if (res.sunVis < 0.999) assert.equal(mActive, 1, `lunar step ${i} missed by uEclActive`);
    }
  }

  // 全年应绝大多数时刻关闭（约 97%+ 跳过），同时真食季非零
  assert.ok(earthActiveSteps > 0 && earthActiveSteps < totalSteps * 0.05,
    `unexpected earthActiveSteps=${earthActiveSteps}/${totalSteps}`);
  assert.ok(moonActiveSteps > 0 && moonActiveSteps < totalSteps * 0.05,
    `unexpected moonActiveSteps=${moonActiveSteps}/${totalSteps}`);
});
