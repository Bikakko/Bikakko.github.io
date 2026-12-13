/* ============================================================
   太阳系 · Solar · 调试探针（?debug=1）
   用于验证自转轴、季节、比例与相机状态，生产访问不受影响
   ============================================================ */
import * as THREE from "three";
import { SUN_CFG, MOON_CFG } from "./bodies.js";
import { solarSystemBarycenter, barycenterOffsetSolarRadii } from "./orbit-math.js";
import {
  AU_UNIT, KM_PER_UNIT, RADIUS_SCALE, TAU, DEG,
} from "./config.js";

export function installDebug({ space, rig, hud, camera, lightHud, timePanel }) {
  const { planets } = space;
  const orbit = rig.orbit;

  window.__dbg = {
    get planets() { return planets.map(p => p.cfg.name); },
    // 某颗行星的自转轴在世界空间的方向。
    // 必须直接取 pose.qPole：mesh.matrixWorld 含 scale.y 压扁（扁球体），
    // 对非均匀缩放矩阵做 setFromRotationMatrix 提取出的四元数是错的——
    // 土星（扁率 9.8%）上实测偏差 1.35°，会误导后续的姿态审计。
    // qPole 由 pose.js 用单位向量建基，不涉及缩放。
    axis(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(p.pose.qPole).normalize();
      return { x: +up.x.toFixed(4), y: +up.y.toFixed(4), z: +up.z.toFixed(4) };
    },
    // 太阳直射点的**行星心**纬度：行星→太阳方向与自转轴的夹角余角。
    // （与 Horizons ObsSub-LAT 对比时要先换算成大地纬度，扁球体两者相差可观）
    subsolarLat(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(p.pose.qPole).normalize();
      const wp = new THREE.Vector3();
      p.group.getWorldPosition(wp);
      const toSun = wp.clone().negate().normalize();
      const s = axis.dot(toSun);                    // sin(直射纬度)
      return +(Math.asin(Math.max(-1, Math.min(1, s))) * 180 / Math.PI).toFixed(2);
    },
    // 把某行星推到指定平近点角（度），用于扫一圈看季节
    setAngle(name, deg) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return false;
      // 与 orbit-math 一致：M = L(T) − ϖ(T)，不再用固定恒星周期叠加相位
      const T = hud.getSimTime() / 36525;
      const r = p.cfg.rates || {};
      const L = p.cfg.meanLonDeg + (r.meanLonDegPerCentury || 0) * T;
      const varpi = p.cfg.varpiDeg + (r.varpiDegPerCentury || 0) * T;
      const M = (L - varpi) * DEG;
      p.cfg.mAnomalyBias = deg * DEG - M;
      return true;
    },
    get sunRadius() { return SUN_CFG.radius; },
    // 太阳系质心：世界坐标与相对日心的偏移（太阳半径倍数）
    bary() {
      const v = solarSystemBarycenter(hud.getSimTime(), new THREE.Vector3());
      // offsetR 与 HUD 同一口径：按真实日面半径（km）折算，不受 ?size= 影响
      return { world: v.toArray(), offsetR: +barycenterOffsetSolarRadii(v).toFixed(4) };
    },
    get simTime() { return hud.getSimTime(); },
    // 时间探针：核对民用时间、时区与实时跟随状态
    get time() {
      return {
        simTime: +hud.getSimTime().toFixed(9),
        utc: new Date(hud.getUtcMs()).toISOString(),
        live: hud.isLive(), paused: hud.isPaused(), rate: hud.getRate(),
        zone: hud.getZone(),
      };
    },
    // 手动推进一帧：浏览器面板隐藏时 rAF 会停摆，用它驱动时间轴
    advance(dt = 1 / 60) {
      hud.advance(dt);
      if (timePanel) timePanel.refresh();
      return this.time;
    },
    // 光速时钟探针：用于验证 ?light=1&lt= 截图复现与回放状态
    get light() {
      return lightHud
        ? { on: lightHud.isOn(), seconds: +lightHud.getLightSec().toFixed(2) }
        : null;
    },
    // 光标缩放探针：返回光标下目标平面点的世界坐标
    probe(x, y) {
      camera.updateMatrixWorld();
      const d = orbit.dist;
      const ndcX = (x / innerWidth) * 2 - 1;
      const ndcY = -(y / innerHeight) * 2 + 1;
      const halfH = d * Math.tan(camera.fov * Math.PI / 360);
      const halfW = halfH * camera.aspect;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const p = right.multiplyScalar(ndcX * halfW).addScaledVector(up, ndcY * halfH);
      return {
        world: orbit.target.clone().add(p).toArray(),
        target: orbit.target.toArray(),
        dist: orbit.dist,
        near: camera.near,
      };
    },
    project(world) {
      const v = new THREE.Vector3(world[0], world[1], world[2]).project(camera);
      return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, z: v.z };
    },
    screenOf(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const v = new THREE.Vector3();
      p.group.getWorldPosition(v);
      v.project(camera);
      return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
    },
    worldOf(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const v = new THREE.Vector3();
      p.group.getWorldPosition(v);
      return v.toArray();
    },
    labelProbe(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const v = new THREE.Vector3();
      p.group.getWorldPosition(v);
      v.project(camera);
      const halfW = innerWidth / 2, halfH = innerHeight / 2;
      const sx = (v.x * halfW) + halfW;
      const sy = (-v.y * halfH) + halfH;
      const wp = new THREE.Vector3();
      p.group.getWorldPosition(wp);
      const dist = camera.position.distanceTo(wp);
      const rPx = (p.cfg.radius / (dist * Math.tan(camera.fov * Math.PI / 360))) * halfH;
      const sun = new THREE.Vector3(0, 0, 0).project(camera);
      return {
        sx: +sx.toFixed(3), sy: +sy.toFixed(3), dist: +dist.toFixed(9), rPx: +rPx.toFixed(3),
        syOut: +Math.min(sy + rPx + 10, innerHeight - 26).toFixed(3),
        sun: {
          x: +((sun.x * halfW) + halfW).toFixed(3),
          y: +((-sun.y * halfH) + halfH).toFixed(3),
          z: +sun.z.toFixed(6),
        },
      };
    },
    get focusName() {
      const f = rig.getFocusTarget();
      return f ? f.cfg.name : null;
    },
    // 轨道线相对质心轨道的平移（地球会随月球质心偏移）
    orbitLines() {
      return planets.map(p => ({
        name: p.cfg.name,
        offset: p.orbitLine ? p.orbitLine.position.toArray().map(v => +v.toFixed(9)) : null,
      }));
    },
    // 轨道线渲染探针：贴近观察时是否已切到自适应折线，以及它在屏幕上的真实形状
    // （最大段长、最小离天体像素距离），用来验证折角修复是否真的生效
    orbitProbe() {
      camera.updateMatrixWorld();
      const v = new THREE.Vector3();
      const toScreen = (x, y, z) => {
        v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
        const depth = -v.z;
        v.applyMatrix4(camera.projectionMatrix);
        return {
          sx: (v.x * 0.5 + 0.5) * innerWidth,
          sy: (-v.y * 0.5 + 0.5) * innerHeight,
          depth,
        };
      };
      return planets.map(p => {
        const near = p.orbitNear, far = p.orbitLine;
        if (!near) return { name: p.cfg.name, near: false };
        const arr = near.geometry.getAttribute("position").array;
        const count = near.geometry.drawRange.count;
        const off = near.position;
        const body = new THREE.Vector3();
        p.group.getWorldPosition(body);
        const bs = toScreen(body.x, body.y, body.z);
        let maxSeg = 0, onScreen = 0, inFront = 0, minD = Infinity;
        let prev = null;
        for (let i = 0; i < count; i++) {
          const q = toScreen(arr[i * 3] + off.x, arr[i * 3 + 1] + off.y, arr[i * 3 + 2] + off.z);
          if (q.depth <= camera.near) { prev = null; continue; }
          inFront++;
          const inView = q.sx >= 0 && q.sx <= innerWidth && q.sy >= 0 && q.sy <= innerHeight;
          if (inView) onScreen++;
          const dBody = Math.hypot(q.sx - bs.sx, q.sy - bs.sy);
          if (inView && dBody < minD) minD = dBody;
          if (prev && (inView || prev.inView)) {
            const L = Math.hypot(q.sx - prev.sx, q.sy - prev.sy);
            if (L > maxSeg) maxSeg = L;
          }
          prev = { sx: q.sx, sy: q.sy, inView };
        }
        return {
          name: p.cfg.name,
          farVisible: far.visible, nearVisible: near.visible,
          count, inFront, onScreen,
          maxSegPx: +maxSeg.toFixed(3),
          minDistToBodyPx: Number.isFinite(minD) ? +minD.toFixed(2) : null,
          bodyPx: { x: +bs.sx.toFixed(1), y: +bs.sy.toFixed(1) },
        };
      });
    },
    // 把某条自适应轨道线在屏幕内的顶点投影出来（按绘制顺序），用于核对形状
    orbitScreen(name, max = 4000) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p || !p.orbitNear) return null;
      camera.updateMatrixWorld();
      const v = new THREE.Vector3();
      const arr = p.orbitNear.geometry.getAttribute("position").array;
      const count = p.orbitNear.geometry.drawRange.count;
      const off = p.orbitNear.position;
      const out = [];
      for (let i = 0; i < count && out.length < max; i++) {
        v.set(arr[i * 3] + off.x, arr[i * 3 + 1] + off.y, arr[i * 3 + 2] + off.z)
          .applyMatrix4(camera.matrixWorldInverse);
        const depth = -v.z;
        v.applyMatrix4(camera.projectionMatrix);
        const sx = (v.x * 0.5 + 0.5) * innerWidth, sy = (-v.y * 0.5 + 0.5) * innerHeight;
        if (depth <= camera.near) continue;
        if (sx < -400 || sx > innerWidth + 400 || sy < -400 || sy > innerHeight + 400) continue;
        out.push([+sx.toFixed(2), +sy.toFixed(2), +depth.toFixed(6)]);
      }
      return { name, count, points: out };
    },
    get zoomAnchor() { return rig.getZoomAnchorName(); },
    // 太阳远景眩光探针：日面像素半径、远近权重（近景为 0）、距离尺度与遮挡可见度
    get glare() { return space.sunGlare ? space.sunGlare.userData.state : null; },
    // 环探针：核对环材质的光度学几何量（太阳方向/相机位置须在环局部系里）
    // 以及行星 shader 收到的物体空间太阳方向——阴影算错时这里最先暴露
    ring(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p || !p.ring) return null;
      const u = p.ring.material.uniforms;
      const pu = p.mesh.material.uniforms;
      const f = (v) => (v && v.toArray ? v.toArray().map(x => +x.toFixed(6)) : null);
      return {
        name,
        material: p.ring.material.type,
        sunDirLocal: f(u.uSunDir && u.uSunDir.value),
        camPosLocal: f(u.uCamPos && u.uCamPos.value),
        eqR: u.uEqR && +u.uEqR.value.toFixed(8),
        polarRatio: u.uPolarRatio && +u.uPolarRatio.value.toFixed(6),
        sunAngRad: u.uSunAngRad && u.uSunAngRad.value,
        exposure: u.uExposure && u.uExposure.value,
        ambient: u.uAmbient && u.uAmbient.value,
        msWeight: u.uMsWeight ? u.uMsWeight.value : null,
        planetHasRing: pu.uHasRing ? pu.uHasRing.value : null,
        planetSunDirObj: f(pu.uSunDirObj && pu.uSunDirObj.value),
        ringInner: pu.uRingInner ? +pu.uRingInner.value.toFixed(8) : null,
        ringOuter: pu.uRingOuter ? +pu.uRingOuter.value.toFixed(8) : null,
      };
    },
    // 临时改环参数做 A/B（只影响当前会话，不写回 cfg）。
    // 例：setRing('土星', { ringInner: 1e3 }) 关掉环对行星的阴影，
    //     setRing('土星', { eqR: 0 }) 关掉行星对环的本影，
    //     setRing('土星', { msWeight: 0 }) 关掉多次散射（背光面会全黑，用于 A/B）。
    setRing(name, patch) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p || !p.ring) return null;
      const u = p.ring.material.uniforms;
      const pu = p.mesh.material.uniforms;
      if (patch.eqR !== undefined) u.uEqR.value = patch.eqR;
      if (patch.exposure !== undefined) u.uExposure.value = patch.exposure;
      if (patch.ambient !== undefined) u.uAmbient.value = patch.ambient;
      if (patch.msWeight !== undefined && u.uMsWeight) u.uMsWeight.value = patch.msWeight;
      if (patch.ringInner !== undefined) pu.uRingInner.value = patch.ringInner;
      if (patch.ringOuter !== undefined) pu.uRingOuter.value = patch.ringOuter;
      if (patch.hasRing !== undefined) pu.uHasRing.value = patch.hasRing;
      if (patch.tauMinFilter !== undefined) {
        u.uTau.value.minFilter = patch.tauMinFilter;
        u.uTau.value.needsUpdate = true;
      }
      return this.ring(name);
    },
    // 云层叠层探针：核对 uDeck/uHasMap 是否真的点亮，以及各参数当前值
    deck(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const u = p.mesh.material.uniforms;
      if (!u || !u.uDeck) return { name, deck: false };
      return {
        name,
        deck: u.uDeck.value === 1,
        hasMap: u.uHasMap.value === 1,
        color: u.uDeckColor.value.toArray().map(v => +v.toFixed(4)),
        opacity: u.uDeckOpacity.value,
        freq: u.uDeckFreq.value,
        bandAmp: u.uDeckBand.value,
        drift: u.uDeckDrift.value,
      };
    },
    // 临时改云层参数做 A/B（只影响当前会话，不写回 cfg）
    setDeck(name, patch) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const u = p.mesh.material.uniforms;
      if (!u || !u.uDeck) return null;
      if (patch.opacity !== undefined) u.uDeckOpacity.value = patch.opacity;
      if (patch.drift !== undefined) u.uDeckDrift.value = patch.drift;
      if (patch.bandAmp !== undefined) u.uDeckBand.value = patch.bandAmp;
      if (patch.freq !== undefined) u.uDeckFreq.value = patch.freq;
      return this.deck(name);
    },
    // 贴图开关探针：核对 uHasMap 是否真的点亮，以及位图是否已挂上。
    // 外观审计要 A/B「贴图 vs 程序化兜底」的盘心颜色时用它临时关掉贴图。
    map(name) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const u = p.mesh.material.uniforms;
      if (!u || !u.uHasMap) return { name, map: false };
      const t = u.uMap.value;
      return {
        name,
        hasMap: u.uHasMap.value === 1,
        url: p.cfg.mapUrl || null,
        size: t && t.image ? [t.image.width, t.image.height] : null,
      };
    },
    // 临时开关贴图做 A/B（只影响当前会话，不写回 cfg）。
    // setMap('海王星', { on: false }) 走程序化兜底；{ on: true } 恢复位图。
    setMap(name, patch) {
      const p = planets.find(x => x.cfg.name === name);
      if (!p) return null;
      const u = p.mesh.material.uniforms;
      if (!u || !u.uHasMap) return null;
      if (patch.on !== undefined) u.uHasMap.value = patch.on ? 1 : 0;
      return this.map(name);
    },
    view() {
      const f = rig.getFocusTarget();
      return {
        theta: +orbit.theta.toFixed(9), phi: +orbit.phi.toFixed(9),
        dist: +orbit.dist.toFixed(9), tDist: +orbit.tDist.toFixed(9),
        target: orbit.target.toArray().map(v => +v.toFixed(9)),
        panOffset: orbit.panOffset.toArray().map(v => +v.toFixed(12)),
        focus: f ? f.cfg.name : null,
      };
    },
    get scale() {
      return { auUnit: AU_UNIT, kmPerUnit: KM_PER_UNIT, radiusScale: RADIUS_SCALE };
    },
    radiiKm() {
      const out = { "太阳": 695700 };
      for (const p of planets) out[p.cfg.name] = p.cfg.radiusKm;
      return out;
    },
    // 实际几何半径：太阳 + 八行星（世界单位）
    radii() {
      const out = { "太阳": SUN_CFG.radius };
      for (const p of planets) out[p.cfg.name] = +p.mesh.geometry.parameters.radius.toFixed(10);
      return out;
    },
    orbitsAU() {
      const out = {};
      for (const p of planets) out[p.cfg.name] = p.cfg.aAU;
      return out;
    },
    moon() {
      return {
        radiusKm: MOON_CFG.radiusKm, radius: MOON_CFG.radius,
        distanceKm: +(MOON_CFG.orbit * KM_PER_UNIT).toFixed(1),
        distance: MOON_CFG.orbit,
        periodDays: MOON_CFG.orbitDays,
      };
    },
    // 当前自转角（弧度）与当前周期内圈数，用于核对真实自转周期
    spins() {
      return planets.map(p => ({
        name: p.cfg.name,
        rotation: +p.spinRad.toFixed(6),
        turns: +(p.spinRad / TAU).toFixed(3),
      }));
    },
    // 比例审计：半径比例应恒为 RADIUS_SCALE，轨道比例应恒为 AU_UNIT
    audit() {
      return planets.map(p => ({
        name: p.cfg.name,
        radiusScale: +(p.cfg.radius / (p.cfg.radiusKm / KM_PER_UNIT)).toFixed(9),
        orbitScale: +(p.cfg.orbit / p.cfg.aAU).toFixed(9),
      }));
    },
  };
}
