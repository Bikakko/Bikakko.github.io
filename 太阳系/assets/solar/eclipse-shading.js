/* ============================================================
   太阳系 · Solar · 地月系统高精度日食 / 月食阴影
   - 严格使用太阳真实视角半径 α_S 与遮挡体视角半径 α_O 的双圆交面积计算
     半影（Penumbra）与本影 / 伪本影（Umbra / Antumbra），兼容日全食、
     日环食（近/远地点自然过渡）与偏食。
   - 地球作为遮挡体时，按 world-space 极轴做扁球拉伸（极半径比 0.996647）
     并计入 Danjon 平流层臭氧/气溶胶吸光对本影的实测扩边（~1.8%），同时
     在本影内叠加地球大气瑞利折射的铜红「血月」辉光与本影外缘臭氧青灰过渡带。
   - 顶点阶段只用 mat3(modelMatrix) 计算相对接收天体中心的偏移，彻底规避
     1 AU（~10.06 单位）尺度下 float32 坐标相消造成的阴影抖动与锯齿。
   ============================================================ */
import * as THREE from "three";
import { kmToUnit } from "./config.js";
import { circleOverlapArea } from "./sun-glare-math.js";

// Danjon / Meeus 地球平流层大气对月食本影的有效半径增厚系数（~1.8%，约 115 km）
export const EARTH_SHADOW_ENLARGE = 1.018;

export function makeEclipseUniforms(cfg, sunRadius, earthCfg, moonCfg) {
  const isEarth = cfg.name === "地球";
  const isMoon = cfg.name === "月球";
  const enabled = isEarth || isMoon ? 1 : 0;

  const recEqR = cfg.shape ? kmToUnit(cfg.shape.equatorialKm) : cfg.radius;
  const recPolarRatio = cfg.shape ? cfg.shape.polarKm / cfg.shape.equatorialKm : 1;

  let occEqR = 1;
  let occPolarRatio = 1;
  if (isEarth && moonCfg) {
    occEqR = moonCfg.radius;
    occPolarRatio = 1;
  } else if (isMoon && earthCfg) {
    occEqR = earthCfg.shape ? kmToUnit(earthCfg.shape.equatorialKm) : earthCfg.radius;
    occPolarRatio = earthCfg.shape ? earthCfg.shape.polarKm / earthCfg.shape.equatorialKm : 1;
  }

  return {
    uEclEnabled:  { value: enabled },
    uEclActive:   { value: enabled },
    uEclSunVec:   { value: new THREE.Vector3(10, 0, 0) },
    uEclOccVec:   { value: new THREE.Vector3(0, 0, 1) },
    uEclOccPole:  { value: new THREE.Vector3(0, 1, 0) },
    uEclRecPole:  { value: new THREE.Vector3(0, 1, 0) },
    uEclRadii:    { value: new THREE.Vector4(sunRadius, occEqR, occPolarRatio, isMoon ? 1 : 0) },
    uEclRecShape: { value: new THREE.Vector2(recEqR, recPolarRatio) },
  };
}

export const ECLIPSE_GLSL = /* glsl */ `
  uniform float uEclEnabled;
  uniform float uEclActive;
  uniform vec3  uEclSunVec;
  uniform vec3  uEclOccVec;
  uniform vec3  uEclOccPole;
  uniform vec3  uEclRecPole;
  uniform vec4  uEclRadii;     // (sunR, occEqR, occPolarRatio, recIsMoon)
  uniform vec2  uEclRecShape;  // (recEqR, recPolarRatio)

  // 返回 vec4(sunVis, bloodR, bloodG, bloodB)：
  // - sunVis ∈ [0,1]：从该表面点望向太阳未被遮挡的线性面积比例
  // - bloodRGB：月球进入地球本影时接收到的折射红光（显示空间增益前）
  vec4 evalEclipse(vec3 rawRel) {
    if (uEclEnabled < 0.5 || uEclActive < 0.5) return vec4(1.0, 0.0, 0.0, 0.0);

    // 将表面偏移精确投影到光滑（扁）球面上，消除低分段网格弦高锯齿
    vec3 uRec = uEclRecPole;
    float sRec = uEclRecShape.y;
    vec3 pRel = rawRel;
    if (sRec < 0.9999) {
      float kRec = 1.0 / sRec - 1.0;
      vec3 pSt = pRel + kRec * dot(pRel, uRec) * uRec;
      pSt = normalize(pSt) * uEclRecShape.x;
      pRel = pSt + (sRec - 1.0) * dot(pSt, uRec) * uRec;
    } else {
      pRel = normalize(pRel) * uEclRecShape.x;
    }

    vec3 toSun = uEclSunVec - pRel;
    vec3 toOcc = uEclOccVec - pRel;
    float dS = length(toSun);
    float dO = length(toOcc);
    if (dO <= 1e-9 || dO >= dS || dot(toOcc, toSun) <= 0.0) {
      return vec4(1.0, 0.0, 0.0, 0.0);
    }

    // 背面/深夜半球裁切：日照及晨昏缠绕区之外，地球/月球自身实体已完全挡住视线，
    // 防止新月日食在夜半球对跖点（反日点）产生伪本影斑
    vec3 nOut = pRel;
    if (sRec < 0.9999) {
      nOut += (1.0 / (sRec * sRec) - 1.0) * dot(nOut, uRec) * uRec;
    }
    float lenN = length(nOut);
    if (lenN > 1e-9 && dot(nOut / lenN, toSun / dS) <= -0.24) {
      return vec4(1.0, 0.0, 0.0, 0.0);
    }

    float sOcc = uEclRadii.z;
    vec3 sVec = toSun;
    vec3 oVec = toOcc;
    float isMoon = uEclRadii.w;
    float rOcc = uEclRadii.y * (isMoon > 0.5 ? ${EARTH_SHADOW_ENLARGE.toFixed(4)} : 1.0);
    if (sOcc < 0.9999) {
      float kOcc = 1.0 / sOcc - 1.0;
      sVec += kOcc * dot(sVec, uEclOccPole) * uEclOccPole;
      oVec += kOcc * dot(oVec, uEclOccPole) * uEclOccPole;
    }

    float dSs = length(sVec);
    float dOs = length(oVec);
    float aS = asin(clamp(uEclRadii.x / dSs, 0.0, 1.0));
    float aO = asin(clamp(rOcc / dOs, 0.0, 1.0));
    vec3 sDir = sVec / dSs;
    vec3 oDir = oVec / dOs;
    float th = atan(length(cross(sDir, oDir)), dot(sDir, oDir));

    float occArea = 0.0;
    if (th < aS + aO) {
      if (th <= abs(aS - aO)) {
        float rMin = min(aS, aO);
        occArea = 3.14159265 * rMin * rMin;
      } else {
        float c1 = clamp((th * th + aS * aS - aO * aO) / (2.0 * th * aS), -1.0, 1.0);
        float c2 = clamp((th * th + aO * aO - aS * aS) / (2.0 * th * aO), -1.0, 1.0);
        float tTerm = max(0.0, (-th + aS + aO) * (th + aS - aO) * (th - aS + aO) * (th + aS + aO));
        occArea = aS * aS * acos(c1) + aO * aO * acos(c2) - 0.5 * sqrt(tTerm);
      }
    }
    float sunVis = clamp(1.0 - occArea / max(3.14159265 * aS * aS, 1e-12), 0.0, 1.0);

    vec3 blood = vec3(0.0);
    if (isMoon > 0.5 && aO > aS) {
      // 地球本影内的折射红光（血月）：边缘明亮偏铜橘、核心深邃偏暗红，本影边界带微弱臭氧青灰环
      float rUmbra = max(aO - aS, 1e-6);
      float uR = th / rUmbra;
      if (uR < 1.20) {
        float coreFade = smoothstep(0.0, 0.95, uR);
        vec3 copper = mix(vec3(0.24, 0.042, 0.008), vec3(0.52, 0.150, 0.028), coreFade);
        float ozoneBand = exp(-pow((uR - 1.00) / 0.075, 2.0));
        copper += vec3(0.15, 0.25, 0.36) * ozoneBand * 0.32;
        float umbraMask = (1.0 - smoothstep(0.0, 0.25, sunVis)) * (1.0 - smoothstep(0.95, 1.18, uR));
        blood = copper * umbraMask;
      }
    }
    return vec4(sunVis, blood);
  }
`;

// 与 GLSL evalEclipse 同构的纯 JS 解算（供 Node 高精度天文历元单元测试校验）
export function evalEarthMoonEclipse({
  pRel, sunVec, occVec, occPole, sunRadius, occEqRadius, occPolarRatio = 1, isMoon = false,
  recPole = null, recPolarRatio = 1,
}) {
  const rx = pRel.x, ry = pRel.y, rz = pRel.z;
  const toSun = { x: sunVec.x - rx, y: sunVec.y - ry, z: sunVec.z - rz };
  const toOcc = { x: occVec.x - rx, y: occVec.y - ry, z: occVec.z - rz };
  const dS = Math.hypot(toSun.x, toSun.y, toSun.z);
  const dO = Math.hypot(toOcc.x, toOcc.y, toOcc.z);
  const dotOS = toOcc.x * toSun.x + toOcc.y * toSun.y + toOcc.z * toSun.z;
  if (!(dO > 0) || dO >= dS || dotOS <= 0) {
    return { sunVis: 1, inUmbra: false, umbralRatio: Infinity, aS: 0, aO: 0, th: Math.PI };
  }

  // 与 GLSL evalEclipse 一致的夜半球遮挡裁切：防止对跖点出现反日伪本影
  let nx = rx, ny = ry, nz = rz;
  if (recPolarRatio > 0 && recPolarRatio < 1 && recPole) {
    const kn = 1 / (recPolarRatio * recPolarRatio) - 1;
    const nDot = nx * recPole.x + ny * recPole.y + nz * recPole.z;
    nx += kn * nDot * recPole.x; ny += kn * nDot * recPole.y; nz += kn * nDot * recPole.z;
  }
  const lenN = Math.hypot(nx, ny, nz);
  if (lenN > 1e-9) {
    const cosH = (nx * toSun.x + ny * toSun.y + nz * toSun.z) / (lenN * dS);
    if (cosH <= -0.24) {
      return { sunVis: 1, inUmbra: false, umbralRatio: Infinity, aS: 0, aO: 0, th: Math.PI };
    }
  }

  let sx = toSun.x, sy = toSun.y, sz = toSun.z;
  let ox = toOcc.x, oy = toOcc.y, oz = toOcc.z;
  const rOcc = occEqRadius * (isMoon ? EARTH_SHADOW_ENLARGE : 1);
  if (occPolarRatio > 0 && occPolarRatio < 1 && occPole) {
    const k = 1 / occPolarRatio - 1;
    const sDot = sx * occPole.x + sy * occPole.y + sz * occPole.z;
    const oDot = ox * occPole.x + oy * occPole.y + oz * occPole.z;
    sx += k * sDot * occPole.x; sy += k * sDot * occPole.y; sz += k * sDot * occPole.z;
    ox += k * oDot * occPole.x; oy += k * oDot * occPole.y; oz += k * oDot * occPole.z;
  }

  const dSs = Math.hypot(sx, sy, sz);
  const dOs = Math.hypot(ox, oy, oz);
  const aS = Math.asin(Math.min(1, sunRadius / dSs));
  const aO = Math.asin(Math.min(1, rOcc / dOs));
  const sdx = sx / dSs, sdy = sy / dSs, sdz = sz / dSs;
  const odx = ox / dOs, ody = oy / dOs, odz = oz / dOs;
  const cx = sdy * odz - sdz * ody;
  const cy = sdz * odx - sdx * odz;
  const cz = sdx * ody - sdy * odx;
  const th = Math.atan2(Math.hypot(cx, cy, cz), sdx * odx + sdy * ody + sdz * odz);

  const occArea = circleOverlapArea(aS, aO, th);
  const sunVis = Math.max(0, Math.min(1, 1 - occArea / (Math.PI * aS * aS)));
  const rUmbra = aO - aS;
  const inUmbra = rUmbra > 0 && th <= rUmbra;
  const umbralRatio = rUmbra > 0 ? th / rUmbra : Infinity;
  return { sunVis, inUmbra, umbralRatio, aS, aO, th };
}

const _earthPos = new THREE.Vector3();
const _moonPos = new THREE.Vector3();
const _earthPole = new THREE.Vector3();
const _moonPole = new THREE.Vector3();

/** 每帧在天体世界矩阵更新后刷新地月互相遮挡的浮64高精度相对矢径 */
export function updateEarthMoonEclipses(earthRecord, moonRecord) {
  if (!earthRecord || !moonRecord) return;
  earthRecord.group.updateMatrixWorld(true);
  earthRecord.mesh.getWorldPosition(_earthPos);
  moonRecord.mesh.getWorldPosition(_moonPos);

  if (earthRecord.pose?.qPole) {
    _earthPole.set(0, 1, 0).applyQuaternion(earthRecord.pose.qPole).normalize();
  } else {
    _earthPole.set(0, 1, 0);
  }
  if (moonRecord.pose?.qPole) {
    _moonPole.set(0, 1, 0).applyQuaternion(moonRecord.pose.qPole).normalize();
  } else {
    _moonPole.set(0, 1, 0);
  }

  const eu = earthRecord.mesh.material.uniforms;
  if (eu && eu.uEclEnabled) {
    eu.uEclSunVec.value.copy(_earthPos).negate();
    eu.uEclOccVec.value.copy(_moonPos).sub(_earthPos);
    eu.uEclOccPole.value.copy(_moonPole);
    eu.uEclRecPole.value.copy(_earthPole);
    if (eu.uEclActive) {
      const sLen = eu.uEclSunVec.value.length();
      const oLen = eu.uEclOccVec.value.length();
      const cosAng = sLen > 0 && oLen > 0 && oLen < sLen
        ? eu.uEclSunVec.value.dot(eu.uEclOccVec.value) / (sLen * oLen)
        : -1;
      // 约 5.1° 宽松半锥角外不可能发生任何日食，跳过全片元 evalEclipse 运算
      eu.uEclActive.value = cosAng >= 0.996 ? 1 : 0;
    }
  }

  const mu = moonRecord.mesh.material.uniforms;
  if (mu && mu.uEclEnabled) {
    mu.uEclSunVec.value.copy(_moonPos).negate();
    mu.uEclOccVec.value.copy(_earthPos).sub(_moonPos);
    mu.uEclOccPole.value.copy(_earthPole);
    mu.uEclRecPole.value.copy(_moonPole);
    if (mu.uEclActive) {
      const sLen = mu.uEclSunVec.value.length();
      const oLen = mu.uEclOccVec.value.length();
      const cosAng = sLen > 0 && oLen > 0 && oLen < sLen
        ? mu.uEclSunVec.value.dot(mu.uEclOccVec.value) / (sLen * oLen)
        : -1;
      mu.uEclActive.value = cosAng >= 0.996 ? 1 : 0;
    }
  }
}
