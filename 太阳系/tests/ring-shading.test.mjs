/* ============================================================
   土星环渲染回归
   - 反照率/色度剖面：取值必须落在 NSSDCA 事实表区间内，环区边界处阶跃
   - 纹理烘制：τ 纹理逐 texel 回到 ring-profile.js 的实测值
   - 材质接线：环必须是自定义 ShaderMaterial（不再是 MeshBasicMaterial），
     行星 shader 必须拿到环几何与 τ 纹理
   - updateRingShading：太阳方向/相机位置到环局部系、行星物体空间的换算
     （含 scale.y 求逆——漏了它扁球的阴影带位置会错）
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { SATURN_CFG, PLANETS } from "../assets/solar/bodies.js";
import { RING_PROFILE } from "../assets/solar/ring-profile.js";
import {
  ringAlbedoAtKm, ringTintAtKm, getRingTextures, RING_TINT_RED,
} from "../assets/solar/ring-texture.js";
import { makeRingMaterial, updateRingShading } from "../assets/solar/ring-shading.js";
import { makePlanetMaterial } from "../assets/solar/shaders.js";
import { kmToUnit, KM_PER_UNIT } from "../assets/solar/config.js";

const ring = SATURN_CFG.ring;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test("反照率剖面：环区边界阶跃，取值来自 NSSDCA 事实表区间", () => {
  // 边界节点（取「最后一个 km ≤ r 的节点」，即阶跃后的值）
  assert.ok(near(ringAlbedoAtKm(ring.innerKm).albedo, 0.12), "C 环内缘 0.12");
  assert.ok(near(ringAlbedoAtKm(ring.cOuterKm).albedo, 0.40), "B 环内缘 0.40");
  assert.ok(near(ringAlbedoAtKm(ring.cassiniInnerKm).albedo, 0.30), "卡西尼缝 0.30");
  assert.ok(near(ringAlbedoAtKm(ring.cassiniOuterKm).albedo, 0.40), "A 环内缘 0.40");
  assert.ok(near(ringAlbedoAtKm(ring.outerKm).albedo, 0.60), "A 环外缘 0.60");

  // 阶跃前一点点仍是上一环区的值
  assert.ok(near(ringAlbedoAtKm(ring.cOuterKm - 1e-6).albedo, 0.30), "C 环外缘 0.30");
  assert.ok(near(ringAlbedoAtKm(ring.cassiniInnerKm - 1e-6).albedo, 0.60), "B 环外缘 0.60");

  // 环区内部线性过渡，且落在事实表区间内
  const c = ringAlbedoAtKm(80000).albedo;
  assert.ok(c > 0.12 && c < 0.30, `C 环中部应在 (0.12, 0.30)：${c}`);
  const b = ringAlbedoAtKm(105000).albedo;
  assert.ok(b > 0.40 && b < 0.60, `B 环中部应在 (0.40, 0.60)：${b}`);
  const cass = ringAlbedoAtKm((ring.cassiniInnerKm + ring.cassiniOuterKm) / 2).albedo;
  assert.ok(near(cass, 0.30), `卡西尼缝内恒为 0.30：${cass}`);

  // 全域都在事实表给出的总区间 [0.12, 0.60] 内
  for (let km = ring.innerKm; km <= ring.outerKm; km += 500) {
    const a = ringAlbedoAtKm(km).albedo;
    assert.ok(a >= 0.12 - 1e-9 && a <= 0.60 + 1e-9, `${km} km 处反照率越界：${a}`);
  }
});

test("色度：A/B 环偏红、C 环与卡西尼缝中性，且不做偏蓝处理", () => {
  const neutral = [1, 1, 1];
  assert.deepEqual(ringTintAtKm(80000).map(v => +v.toFixed(6)), neutral, "C 环中性");
  assert.deepEqual(
    ringTintAtKm((ring.cassiniInnerKm + ring.cassiniOuterKm) / 2).map(v => +v.toFixed(6)),
    neutral, "卡西尼缝中性",
  );
  assert.deepEqual(ringTintAtKm(105000).map(v => +v.toFixed(6)), RING_TINT_RED, "B 环极淡棕褐");
  assert.deepEqual(ringTintAtKm(130000).map(v => +v.toFixed(6)), RING_TINT_RED, "A 环极淡棕褐");

  // Estrada & Cuzzi 1996 明确指出增强色图里 C 环「发蓝」是假象——任何半径都不得偏蓝
  for (let km = ring.innerKm; km <= ring.outerKm; km += 500) {
    const [r, , b] = ringTintAtKm(km);
    assert.ok(b <= r + 1e-12, `${km} km 处色度偏蓝：r=${r} b=${b}`);
  }
});

test("纹理烘制：τ 纹理逐 texel 等于实测剖面，反照率纹理与剖面一致", () => {
  const { tauTex, albTex } = getRingTextures();
  const n = RING_PROFILE.samples;
  assert.equal(tauTex.image.width, n);
  assert.equal(tauTex.image.height, 1);
  assert.equal(tauTex.format, THREE.RedFormat);
  assert.equal(tauTex.type, THREE.HalfFloatType);
  // 完整 mip 链：2048 → 1，共 12 层；缺层会让 LinearMipmapLinear 采到未定义内容
  assert.equal(tauTex.mipmaps.length, 12);
  assert.equal(tauTex.mipmaps[0].width, n);
  assert.equal(tauTex.mipmaps[11].width, 1);
  assert.equal(tauTex.generateMipmaps, false);
  assert.equal(tauTex.minFilter, THREE.LinearMipmapLinearFilter);

  // 半浮点往返：τ∈[0, 1.71]，相对误差应在 1e-3 内（缝隙里 τ≈0.002 也不该丢）
  for (let i = 0; i < n; i++) {
    const v = THREE.DataUtils.fromHalfFloat(tauTex.image.data[i]);
    const ref = RING_PROFILE.tau[i];
    assert.ok(Math.abs(v - ref) <= 1e-3 * Math.max(1, ref), `texel ${i}：${v} vs ${ref}`);
  }
  // mip 层是对相邻两 texel 取平均，逐层递减
  for (let lv = 1; lv < tauTex.mipmaps.length; lv++) {
    const prev = tauTex.mipmaps[lv - 1];
    const cur = tauTex.mipmaps[lv];
    assert.equal(cur.width, prev.width >> 1);
    for (let i = 0; i < cur.width; i++) {
      const a = THREE.DataUtils.fromHalfFloat(prev.data[2 * i]);
      const b = THREE.DataUtils.fromHalfFloat(prev.data[2 * i + 1]);
      const c = THREE.DataUtils.fromHalfFloat(cur.data[i]);
      assert.ok(Math.abs(c - 0.5 * (a + b)) <= 2e-3, `mip ${lv} texel ${i}`);
    }
  }

  assert.equal(albTex.image.width, n);
  const span = RING_PROFILE.outerKm - RING_PROFILE.innerKm;
  for (let i = 0; i < n; i += 7) {
    const km = RING_PROFILE.innerKm + (i / (n - 1)) * span;
    const want = Math.round(Math.min(1, Math.max(0, ringAlbedoAtKm(km).albedo)) * 255);
    assert.equal(albTex.image.data[i * 4 + 3], want, `texel ${i} 反照率`);
  }
});

test("环材质是自定义 ShaderMaterial，行星 shader 拿到环几何与 τ 纹理", () => {
  const mat = makeRingMaterial(SATURN_CFG);
  assert.equal(mat.type, "ShaderMaterial");
  assert.equal(mat.side, THREE.DoubleSide);
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);
  for (const k of ["uTau", "uAlbedo", "uSunDir", "uCamPos", "uEqR", "uPolarRatio", "uSunAngRad", "uExposure", "uAmbient"]) {
    assert.ok(mat.uniforms[k], `缺 uniform ${k}`);
  }
  // 本影用的扁球参数必须来自 pck00011 的 shape，而不是平均半径
  assert.ok(near(mat.uniforms.uEqR.value, kmToUnit(SATURN_CFG.shape.equatorialKm)));
  assert.ok(near(mat.uniforms.uPolarRatio.value, SATURN_CFG.shape.polarKm / SATURN_CFG.shape.equatorialKm));
  // 片元着色器必须真的用到本影判据
  assert.match(mat.fragmentShader, /planetShadow/);

  const pm = makePlanetMaterial(SATURN_CFG);
  assert.equal(pm.uniforms.uHasRing.value, 1);
  assert.ok(near(pm.uniforms.uRingInner.value, kmToUnit(ring.innerKm)));
  assert.ok(near(pm.uniforms.uRingOuter.value, kmToUnit(ring.outerKm)));
  assert.match(pm.fragmentShader, /ringTransmittance/);

  // 无环天体不得开启环阴影
  for (const cfg of PLANETS.filter(p => !p.ring)) {
    assert.equal(makePlanetMaterial(cfg).uniforms.uHasRing.value, 0, `${cfg.name} 不该有环阴影`);
  }
});

test("updateRingShading：太阳方向/相机位置换算到环局部系与行星物体空间", () => {
  const cfg = SATURN_CFG;
  const group = new THREE.Group();
  group.position.set(30, -4, -80);
  const ringMat = makeRingMaterial(cfg);
  const planetMat = makePlanetMaterial(cfg);
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), planetMat);
  const ringMesh = new THREE.Mesh(new THREE.BufferGeometry(), ringMat);
  const pose = { qPole: new THREE.Quaternion(), qSpin: new THREE.Quaternion() };
  pose.qPole.setFromEuler(new THREE.Euler(0.3, 1.1, -0.7));
  pose.qSpin.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 2.2);
  mesh.quaternion.copy(pose.qPole).multiply(pose.qSpin);

  const p = { cfg, group, mesh, ring: ringMesh, pose };
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(31, -3, -79);

  updateRingShading(p, cam);

  const toSun = group.position.clone().negate().normalize();
  const qPoleInv = pose.qPole.clone().invert();

  // 环局部系：只做旋转（环无缩放）
  const wantSun = toSun.clone().applyQuaternion(qPoleInv).normalize();
  assert.ok(ringMat.uniforms.uSunDir.value.distanceTo(wantSun) < 1e-12, "uSunDir");
  const wantCam = cam.position.clone().sub(group.position).applyQuaternion(qPoleInv);
  assert.ok(ringMat.uniforms.uCamPos.value.distanceTo(wantCam) < 1e-12, "uCamPos");

  // 行星物体空间：逆 (qPole·qSpin) 之后再乘 S⁻¹（y 除以极/赤道比）
  const s = cfg.shape.polarKm / cfg.shape.equatorialKm;
  const wantObj = toSun.clone().applyQuaternion(mesh.quaternion.clone().invert());
  wantObj.y /= s;
  assert.ok(planetMat.uniforms.uSunDirObj.value.distanceTo(wantObj) < 1e-12, "uSunDirObj");

  // 太阳视半径按 km 算，不受 ?size= 放大天体半径影响
  const dist = group.position.length();
  assert.ok(near(ringMat.uniforms.uSunAngRad.value, 695700 / (dist * KM_PER_UNIT), 1e-15));

  // 无环天体是空操作
  const earth = PLANETS.find(x => x.name === "地球");
  assert.doesNotThrow(() => updateRingShading({ cfg: earth, group, mesh, pose }, cam));
});
