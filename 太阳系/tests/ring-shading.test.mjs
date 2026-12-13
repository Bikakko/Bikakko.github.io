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
  for (const k of ["uTau", "uAlbedo", "uSunDir", "uCamPos", "uEqR", "uPolarRatio", "uSunAngRad", "uExposure", "uAmbient", "uMsWeight"]) {
    assert.ok(mat.uniforms[k], `缺 uniform ${k}`);
  }
  // 本影用的扁球参数必须来自 pck00011 的 shape，而不是平均半径
  assert.ok(near(mat.uniforms.uEqR.value, kmToUnit(SATURN_CFG.shape.equatorialKm)));
  assert.ok(near(mat.uniforms.uPolarRatio.value, SATURN_CFG.shape.polarKm / SATURN_CFG.shape.equatorialKm));
  // 片元着色器必须真的用到本影判据
  assert.match(mat.fragmentShader, /planetShadow/);
  // 多次散射默认按双流漫射场近似计算（权重 1），且真的参与 I/F
  assert.equal(mat.uniforms.uMsWeight.value, 1);
  assert.match(mat.fragmentShader, /msScatter/);
  assert.match(mat.fragmentShader, /uMsWeight\s*\*\s*msScatter/);
  // 多次散射必须按面分开算（反射 side=+1 / 透射 side=−1），不能塞进相函数里
  assert.match(mat.fragmentShader, /side\s*=\s*1\.0/);
  assert.match(mat.fragmentShader, /side\s*=\s*-1\.0/);
  assert.doesNotMatch(mat.fragmentShader, /lambertPhase\(alpha\)\s*\+/);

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

/* ------------------------------------------------------------
   光度学回归：用 JS 复刻片元着色器的公式，锁住两类容易复发的错误。
   ------------------------------------------------------------ */
test("朗伯球相函数常数取自 shader 源码，且 ∫P dΩ/4π = 1", () => {
  const src = makeRingMaterial(SATURN_CFG).fragmentShader;
  // 常数必须写成 8/(3π)。上一版误写 8/π，∫P dΩ/4π = 3，I/F 整体偏大 3 倍。
  const m = src.match(/return\s*\(\s*([\d.]+)\s*\/\s*\(\s*([\d.]+)\s*\*\s*3\.14159265\s*\)/);
  assert.ok(m, "lambertPhase 的常数必须写成 <分子> / (<分母> * π) 形式");
  // 注意 π 也在分母里：系数是 8/(3π)，不是 8/3。
  const k = Number(m[1]) / (Number(m[2]) * Math.PI);
  assert.ok(near(k, 8 / (3 * Math.PI), 1e-6), `常数应为 8/(3π)，实际 ${k}`);

  // 数值积分验证归一化：∫₀^π P(α) sinα dα · 2π / 4π = 1
  const P = (a) => k * (Math.sin(a) + (Math.PI - a) * Math.cos(a));
  const N = 20000;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const a = ((i + 0.5) / N) * Math.PI;
    sum += P(a) * Math.sin(a) * (Math.PI / N);
  }
  assert.ok(near((sum * 2 * Math.PI) / (4 * Math.PI), 1, 1e-4), "∫P dΩ/4π 应为 1");
  // 端点：α=0 时 8/3，α=180° 时严格为 0（背光面全黑的根源）
  assert.ok(near(P(0), 8 / 3, 1e-9));
  assert.ok(Math.abs(P(Math.PI)) < 1e-9, "P(180°) 应为 0");
});

test("多次散射（双流漫射场）：α→180° 背光面可见，薄环可忽略，冲日受光面观感不变", () => {
  const PI = Math.PI;
  const P_L = (a) => (8 / (3 * PI)) * (Math.sin(a) + (PI - a) * Math.cos(a));
  const P_code = (a) => 3 * P_L(a);                      // 修复前的错误常数

  // ---- 与片元着色器逐行同构的复刻（sFn/mFn/m2Fn/jInt/kInt/msScatter）----
  const sFn = (z) => Math.abs(z) < 0.02
    ? 1 - z * (0.5 - z * (0.16666667 - z * (0.041666667 - z * 0.0083333333)))
    : (1 - Math.exp(-z)) / z;
  const mFn = (v) => v < 0.1
    ? 0.5 - v * (0.33333333 - v * (0.125 - v * (0.033333333 - v * 0.0069444444)))
    : (1 - Math.exp(-v) * (1 + v)) / (v * v);
  const m2Fn = (v) => v < 0.1
    ? 0.5 - v * (0.16666667 - v * (0.041666667 - v * (0.0083333333 - v * 0.0013888889)))
    : (v - 1 + Math.exp(-v)) / (v * v);
  const jInt = (x1, x2, tau) =>
    Math.exp(-Math.min(x1, x2) * tau) * tau * sFn(Math.abs(x1 - x2) * tau);
  const kInt = (x1, x2, tau) => {
    const d = (x1 - x2) * tau;
    return d >= 0
      ? Math.exp(-x2 * tau) * tau * tau * mFn(d)
      : Math.exp(-x1 * tau) * tau * tau * m2Fn(-d);
  };
  const msScatter = (tau, w0, aMu0, aMu, side) => {
    const MU_BAR = 0.57735027;
    const m = 1 / MU_BAR;
    const k = Math.sqrt(Math.max(1 - w0, 0)) * m;
    const a = 1 / aMu0, b = 1 / aMu;
    const B = w0 / (4 * MU_BAR * MU_BAR);
    const G = B / (a + k);
    const E = Math.exp(-k * tau);
    const p = k + m, q = k - m;
    const z = (a - k) * tau;
    const Phi0 = E * tau * sFn(z);
    const Phi0p = E * (Math.exp(-z) - k * tau * sFn(z));
    const D0 = m * Phi0 + Phi0p;
    const den = p * p - q * q * E * E;
    const C1 = G * (p - q * E * D0) / den;
    const C2 = G * (q * E - p * D0) / den;
    let I;
    if (side > 0) {
      const iPhi = Math.abs(z) < 0.05
        ? kInt(k + b, 0, tau)
        : (jInt(k + b, 0, tau) - jInt(a + b, 0, tau)) / (a - k);
      I = G * iPhi + C1 * jInt(k + b, 0, tau) + C2 * jInt(b, k, tau);
    } else {
      const iPhi = Math.abs(z) < 0.05
        ? kInt(k, b, tau)
        : (jInt(k, b, tau) - jInt(a, b, tau)) / (a - k);
      I = G * iPhi + C1 * jInt(k, b, tau) + C2 * jInt(0, k + b, tau);
    }
    return (w0 / aMu) * I;
  };

  const span = RING_PROFILE.outerKm - RING_PROFILE.innerKm;
  const n = RING_PROFILE.samples;
  const tauAtKm = (km) => RING_PROFILE.tau[Math.min(n - 1, Math.max(0,
    Math.round((km - RING_PROFILE.innerKm) / span * (n - 1))))];

  function IF(tau, w0, mu0, mu, alpha, P, ms = 0) {
    const aMu0 = Math.max(Math.abs(mu0), 1e-4), aMu = Math.max(Math.abs(mu), 1e-4);
    const k = w0 * 0.25 * P(alpha);
    let v;
    if (mu0 * mu > 0) {
      v = k * (aMu0 / (aMu0 + aMu)) * (1 - Math.exp(-tau * (1 / aMu0 + 1 / aMu)));
      v += ms * msScatter(tau, Math.min(w0, 0.9), aMu0, aMu, +1);
      return v;
    }
    const e0 = Math.exp(-tau / aMu0), e1 = Math.exp(-tau / aMu), d = aMu0 - aMu;
    v = Math.abs(d) < 1e-3 * Math.max(aMu0, aMu)
      ? k * (tau / aMu) * e1
      : k * (aMu0 / d) * (e0 - e1);
    v += ms * msScatter(tau, Math.min(w0, 0.9), aMu0, aMu, -1);
    return v;
  }
  const disp = (v) => 1 - Math.exp(-v);
  // 曝光取自材质的实际 uniform，避免常量改动后测试悄悄失去意义。
  const EXPOSURE = makeRingMaterial(SATURN_CFG).uniforms.uExposure.value;

  // 1) 相函数常数修复前后在「I/F·EXPOSURE」上的等价性：
  //    修复前常数是 8/π（I/F 偏大 3 倍），修复后 8/(3π)；当时靠把曝光 7→21 配对，
  //    两者乘积逐位相同——这条等价关系是历史事实，与当前取哪档曝光无关。
  for (const km of [85000, 91900, 105000, 117000, 120000, 130000]) {
    const tau = tauAtKm(km), w0 = ringAlbedoAtKm(km).albedo;
    const before = disp(IF(tau, w0, 0.3, 0.3, 0, P_code) * 7);
    const after = disp(IF(tau, w0, 0.3, 0.3, 0, P_L) * 21);
    assert.ok(Math.abs(before - after) < 1e-12, `${km} km：曝光配对应保持受光面不变`);
  }

  // 1b) 当前曝光必须等于 7：与「常数 8/(3π)」配对的设计值。
  //     定档依据（冲日受光面）：E=21 时 B 环中/外只差 3/255，结构被压平，
  //     且环亮带（232/255）比本体亮区（218/255）还亮；E=7 时差 58/255，
  //     环与本体亮度相当。测试锁住「B 环内部结构不被压平」这一性质。
  assert.equal(EXPOSURE, 7, "曝光应为 7（与常数 8/(3π) 配对的设计值）");
  {
    const tauB1 = tauAtKm(105000), w0B1 = ringAlbedoAtKm(105000).albedo;
    const tauB2 = tauAtKm(117000), w0B2 = ringAlbedoAtKm(117000).albedo;
    const dB1 = disp(IF(tauB1, w0B1, 0.3, 0.3, 0, P_L, 1) * EXPOSURE);
    const dB2 = disp(IF(tauB2, w0B2, 0.3, 0.3, 0, P_L, 1) * EXPOSURE);
    const gap = (dB2 - dB1) * 255;
    // 实测：E=7 时 B 环内外差 16–19/255（各几何），E=21 只有 3.2/255——差 5 倍。
    // 阈值取 10/255，既锁住「结构不被压平」，也不至于对几何变化过敏感。
    assert.ok(gap > 10, `B 环内外应保留可见结构（>10/255），实际 ${gap.toFixed(1)}/255`);
    assert.ok(dB2 < 0.9, `B 环外缘不应接近饱和，实际 ${dB2.toFixed(4)}`);
  }

  // 2) 背光面（相机与太阳异侧）α→180°：无多次散射时全黑，有则可见
  const mu0 = 0.25, mu = -0.30;
  const alpha = Math.acos(
    Math.sqrt(1 - mu0 * mu0) * Math.sqrt(1 - mu * mu) * Math.cos(PI) + mu0 * mu);
  assert.ok(alpha > 170 * PI / 180, `该几何的相位角应接近 180°，实际 ${(alpha * 180 / PI).toFixed(1)}°`);

  for (const km of [105000, 130000]) {          // B 环、A 环：τ 大，多次散射显著
    const tau = tauAtKm(km), w0 = ringAlbedoAtKm(km).albedo;
    const off = disp(IF(tau, w0, mu0, mu, alpha, P_L, 0) * EXPOSURE);
    const on = disp(IF(tau, w0, mu0, mu, alpha, P_L, 1) * EXPOSURE);
    // α≈177° 而非严格 180°，朗伯球还剩 1e-5 量级的尾巴；阈值取 1e-4（远低于可见），
    // 关键是「开启后至少亮两个数量级」。
    assert.ok(off < 1e-4, `${km} km：关闭多次散射时背光面应不可见，实际 ${off}`);
    assert.ok(on > 0.005, `${km} km：开启后背光面应可见，实际 ${on}`);
    assert.ok(on > 100 * off, `${km} km：开启后应显著变亮：${on} vs ${off}`);
  }

  // 3) 薄环（卡西尼缝）几乎不受多次散射影响——多次散射 ∝ τ²
  const tauC = tauAtKm(120000), w0C = ringAlbedoAtKm(120000).albedo;
  const tauB = tauAtKm(105000), w0B = ringAlbedoAtKm(105000).albedo;
  const fC = msScatter(tauC, w0C, Math.abs(mu0), Math.abs(mu), -1);
  const fB = msScatter(tauB, w0B, Math.abs(mu0), Math.abs(mu), -1);
  assert.ok(fC < 1e-3, `卡西尼缝的多次散射应可忽略，实际 ${fC}`);
  assert.ok(fB > 100 * fC, `B 环多次散射应远大于卡西尼缝：${fB} vs ${fC}`);
  // τ 翻倍 → 多次散射约 ×4（薄环极限）
  const thin1 = msScatter(0.01, 0.3, 0.25, 0.3, -1);
  const thin2 = msScatter(0.02, 0.3, 0.25, 0.3, -1);
  assert.ok(thin2 / thin1 > 3.5 && thin2 / thin1 < 4.5, `薄环应 ∝ τ²：${thin2 / thin1}`);

  // 4) 冲日受光面：多次散射几乎不改变观感（E=7 下已不再饱和，增量略大于 E=21）
  for (const km of [105000, 130000]) {
    const tau = tauAtKm(km), w0 = ringAlbedoAtKm(km).albedo;
    const off = disp(IF(tau, w0, 0.3, 0.3, 0.05, P_L, 0) * EXPOSURE);
    const on = disp(IF(tau, w0, 0.3, 0.3, 0.05, P_L, 1) * EXPOSURE);
    assert.ok(Math.abs(on - off) < 0.05, `${km} km：冲日受光面观感应基本不变：${off} → ${on}`);
  }

  // 5) 极端几何不得出现 NaN / inf（掠射角、共振 a=k、a=b、厚环、高反照率）
  for (const [tau, w0, a, b] of [
    [1.0, 0.5, 0.15, 1e-4], [1.0, 0.5, 1e-4, 0.15], [1.0, 0.5, 1e-4, 1e-4],
    [1.0, 0.5, 1 / Math.sqrt(1.5), 0.3], [1.0, 0.5, 0.3, 0.3],
    [6.0, 0.5, 0.2, 0.2], [1e-4, 0.5, 0.2, 0.2], [1.0, 0.95, 0.2, 0.2],
  ]) {
    for (const side of [+1, -1]) {
      const v = msScatter(tau, w0, a, b, side);
      assert.ok(Number.isFinite(v) && v >= 0, `τ=${tau} ϖ0=${w0} μ0=${a} μ=${b} side=${side} → ${v}`);
    }
  }

  // 6) 前向散射相函数、背光透射增益与土星反照光：归一化、大相位提亮且不冲淡冲日与本影对比
  const mat = makeRingMaterial(SATURN_CFG);
  const src = mat.fragmentShader;
  assert.match(src, /float hgPhase/);
  assert.match(src, /float ringPhase/);
  assert.match(src, /float saturnShine/);

  const mixMatch = src.match(/mix\(\s*lambertPhase\(alpha\)\s*,\s*hgPhase\(\s*cosA\s*,\s*([\d.]+)\s*\)\s*,\s*([\d.]+)\s*\)/);
  assert.ok(mixMatch, 'ringPhase 应调用 mix(lambertPhase(alpha), hgPhase(cosA, g), wFwd)');
  const g = parseFloat(mixMatch[1]);
  const wFwd = parseFloat(mixMatch[2]);
  assert.ok(g > 0 && g < 1, `g 应在 (0, 1) 内，实际 ${g}`);
  assert.ok(wFwd > 0 && wFwd < 0.5, `wFwd 应在 (0, 0.5) 内，实际 ${wFwd}`);

  const hg = (cosA) => (1 - g * g) / Math.pow(Math.max(1 + g * g + 2 * g * cosA, 1e-4), 1.5);
  const ringPhase = (a, cosA) => (1 - wFwd) * P_L(a) + wFwd * hg(cosA);

  // 相函数球面积分 ∫P dΩ / 4π = 1
  const N = 4000;
  let intVal = 0;
  for (let i = 0; i < N; i++) {
    const cosA = -1 + 2 * (i + 0.5) / N;
    intVal += ringPhase(Math.acos(cosA), cosA) * (2 / N);
  }
  assert.ok(Math.abs(intVal / 2 - 1) < 1e-3, `ringPhase 归一化积分应 ≈ 1，实际 ${intVal / 2}`);

  // 大相位角前向散射（α=175°）显著高于纯朗伯
  const a175 = (175 * PI) / 180;
  assert.ok(ringPhase(a175, Math.cos(a175)) > 20 * P_L(a175), '175° 前向散射应远高于纯朗伯');

  const boostMatch = src.match(/float transMsBoost = side < 0\.0 \? ([\d.]+) : 1\.0/);
  const gammaMatch = src.match(/pow\(directMapped,\s*([\d.]+)\)/);
  const shineMatch = src.match(/return\s+([\d.]+)\s*\*\s*geom\s*\*\s*geom/);
  assert.ok(boostMatch && gammaMatch && shineMatch, '着色器应保留可校验的透射增益、暗部伽马与反照光系数');
  const transBoost = parseFloat(boostMatch[1]);
  const transGamma = parseFloat(gammaMatch[1]);
  const shineCoef = parseFloat(shineMatch[1]);
  const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  function evalDisp(km, alphaDeg, m0, m1, dotRL, lit) {
    const tau = tauAtKm(km);
    const w0 = ringAlbedoAtKm(km).albedo;
    const a = (alphaDeg * PI) / 180, cosA = Math.cos(a);
    const P = () => ringPhase(a, cosA);
    const IF0 = IF(tau, w0, m0, m1, a, P, 0);
    const msOnly = IF(tau, w0, m0, m1, a, P, 1) - IF0;
    const totalIF = IF0 + msOnly * (m0 * m1 < 0 ? transBoost : 1);
    let directMapped = disp(totalIF * EXPOSURE * lit);
    if (m0 * m1 < 0 && directMapped > 1e-5) directMapped = Math.pow(directMapped, transGamma);
    const geom = Math.min(1, SATURN_CFG.shape.equatorialKm / km);
    const shine = shineCoef * geom * geom * smoothstep(-0.45, 0.75, dotRL) * (1 - Math.exp(-tau * 1.6)) * w0;
    const shineMapped = disp(shine * EXPOSURE);
    return directMapped + shineMapped * (1 - 0.65 * directMapped) + w0 * mat.uniforms.uAmbient.value;
  }

  // 冲日 B 环结构不压平且不饱和
  const dB1 = evalDisp(105000, 0, 0.3, 0.3, 0.8, 1);
  const dB2 = evalDisp(117000, 0, 0.3, 0.3, 0.8, 1);
  assert.ok(dB2 < 0.9, `冲日 B2 不得饱和：${dB2}`);
  assert.ok((dB2 - dB1) * 255 > 10, `冲日 B2-B1 应保持清晰层次：${(dB2 - dB1) * 255}`);

  // 背光面（α=175°，unlit，典型倾角 μ0=0.25, μ=-0.30）C 环清晰可辨，A 环透光亮于最密 B 环核心（111743 km）
  const backC = evalDisp(80000, 175, 0.25, -0.30, 0.8, 1);
  const backB = evalDisp(111743, 175, 0.25, -0.30, 0.8, 1);
  const backA = evalDisp(128000, 175, 0.25, -0.30, 0.8, 1);
  assert.ok(backC * 255 > 35, `背光 175° 下 C 环应清晰可见：${backC * 255}/255`);
  assert.ok(backA > backB, `背光 175° 下 A 环应亮于最密 B 环核心：A=${backA} vs B=${backB}`);

  // 本影对比与昼侧反照光
  const umbraB = evalDisp(95000, 175, 0.45, -0.45, -0.9, 0);
  const umbraDayEdgeB = evalDisp(95000, 175, 0.45, -0.45, 0.9, 0);
  assert.ok(umbraB < 0.04, `夜侧本影应保持深暗剪影：${umbraB}`);
  assert.ok(umbraDayEdgeB > umbraB + 0.03, `土星昼侧反照光应温和补亮内环：${umbraDayEdgeB} vs ${umbraB}`);
});
