/* ============================================================
   贴图资产回归：mapUrl 必须指向真实存在的 JPEG / PNG 成品
   防止「代码挂了贴图、文件却没进仓库」的静默回退。
   天王星/海王星额外锁定资产本身的不变量（尺寸 / 无透明区 / u 向无缝 /
   颜色 / 大暗斑）。这两张原为 RGBA PNG，因 alpha 全 255 且着色器只采
   .rgb，已转成 JPEG 省体积；测试改用自带的 decodeJpeg 读回像素。
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { PLANETS, MOON_CFG, SUN_CFG } from "../assets/solar/bodies.js";
import { decodeJpeg } from "./jpeg-decode.mjs";

const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 极简 PNG 解码（8bit、非隔行、灰度/RGB/RGBA），只为在测试里核对贴图不变量。 */
function decodePng(buf) {
  let q = 8, w = 0, h = 0, ct = 0, bd = 0;
  const idat = [];
  while (q < buf.length) {
    const len = buf.readUInt32BE(q), type = buf.toString("ascii", q + 4, q + 8);
    const d = buf.subarray(q + 8, q + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bd = d[8]; ct = d[9]; }
    else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    q += 12 + len;
  }
  assert.equal(bd, 8, "只支持 8bit");
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  assert.ok(ch, `不支持的 colorType ${ct}`);
  const raw = inflateSync(Buffer.concat(idat)), st = w * ch, out = Buffer.alloc(h * st);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], s = y * (st + 1) + 1, dd = y * st;
    for (let x = 0; x < st; x++) {
      const a = x >= ch ? out[dd + x - ch] : 0;
      const b = y > 0 ? out[dd - st + x] : 0;
      const c = x >= ch && y > 0 ? out[dd - st + x - ch] : 0;
      let v = raw[s + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dd + x] = v & 255;
    }
  }
  return { w, h, ch, data: out };
}

/** 按文件魔数选解码器，读回像素供不变量断言用。 */
function decodeImage(path) {
  const buf = readFileSync(path);
  const isPng = PNG_MAGIC.every((b, i) => buf[i] === b);
  const isJpeg = JPEG_MAGIC.every((b, i) => buf[i] === b);
  assert.ok(isPng || isJpeg, `${path} 应为 JPEG 或 PNG`);
  return isPng ? decodePng(buf) : decodeJpeg(buf);
}

test("地球与月球已挂接位图", () => {
  assert.ok(PLANETS.find((p) => p.name === "地球").mapUrl, "地球应有 mapUrl");
  assert.ok(MOON_CFG.mapUrl, "月球应有 mapUrl");
});

test("金星：雷达地表贴图 + 云层叠层参数成对出现", () => {
  const venus = PLANETS.find((p) => p.name === "金星");
  assert.ok(venus.mapUrl, "金星应有 mapUrl（USGS Magellan 雷达地表）");
  // 光学相机穿不过金星云层，雷达图不能单独挂——必须配云层叠层才符合肉眼所见
  assert.ok(venus.cloudDeck, "金星贴图必须配 cloudDeck，否则会把雷达地表当可见光外观");
  const d = venus.cloudDeck;
  assert.ok(d.opacity > 0 && d.opacity < 1, `云层不透明度须在 (0,1) 内：${d.opacity}`);
  assert.ok(d.freq > 0 && d.drift > 0, "云层频率与漂移须为正");
  assert.ok(Number.isInteger(d.color) && d.color >= 0 && d.color <= 0xffffff, "云层色须为 0xRRGGBB");
});

test("每个 mapUrl 指向真实存在的 JPEG / PNG 成品（>10KB，文件魔数校验）", () => {
  const withMap = [...PLANETS, MOON_CFG, SUN_CFG].filter((c) => c.mapUrl);
  assert.ok(withMap.length >= 2);
  for (const cfg of withMap) {
    // mapUrl 相对 solar.html（太阳系/），测试相对 tests/ 解析
    const path = fileURLToPath(new URL(`../${cfg.mapUrl}`, import.meta.url));
    const st = statSync(path);
    assert.ok(st.size > 10240, `${cfg.name} 贴图过小：${st.size} B`);
    const head = [...readFileSync(path).subarray(0, 8)];
    const isJpeg = JPEG_MAGIC.every((b, i) => head[i] === b);
    const isPng = PNG_MAGIC.every((b, i) => head[i] === b);
    assert.ok(isJpeg || isPng, `${cfg.name} 应为 JPEG 或 PNG`);
  }
});

test("不透明的贴图不用 PNG：alpha 全 255 的 RGBA 纯属浪费体积", () => {
  // 海王星/天王星原为 1024×512 的 RGBA PNG（433KB / 30KB），alpha 全 255
  // 且着色器只采 .rgb —— 转 JPEG 后 64KB / 11KB，画面不变量全部不变。
  for (const name of ["天王星", "海王星"]) {
    const cfg = [...PLANETS].find((p) => p.name === name);
    assert.ok(cfg.mapUrl.endsWith(".jpg"),
      `${name} 贴图应为 JPEG（不透明图无需无损 RGBA）：${cfg.mapUrl}`);
  }
  // 体积上限：防止哪天又换回无损格式
  const cap = { 天王星: 40 * 1024, 海王星: 120 * 1024 };
  for (const [name, max] of Object.entries(cap)) {
    const cfg = [...PLANETS].find((p) => p.name === name);
    const size = statSync(fileURLToPath(new URL(`../${cfg.mapUrl}`, import.meta.url))).size;
    assert.ok(size <= max, `${name} 贴图 ${size} B 超过上限 ${max} B`);
  }
});

test("天王星：NASA 官方贴图的不变量（1024×512、无透明区、u 向无缝、淡青）", () => {
  const u = PLANETS.find((p) => p.name === "天王星");
  assert.ok(u.mapUrl, "天王星应有 mapUrl（NASA 官方 Uranus 3D 模型内嵌贴图）");
  const im = decodeImage(fileURLToPath(new URL(`../${u.mapUrl}`, import.meta.url)));
  assert.equal(im.w, 1024);
  assert.equal(im.h, 512);

  // 着色器只采 .rgb、不看 alpha：alpha 若有洞，洞里 rgb=0 会渲成黑块
  if (im.ch === 4) {
    for (let i = 3; i < im.data.length; i += 4) {
      assert.equal(im.data[i], 255, `alpha 通道必须全不透明（像素 ${(i - 3) / 4}）`);
    }
  }

  // u 向接缝：首列与末列的列均值差，须与内部相邻列的差同量级
  const colMean = (x) => {
    let r = 0, g = 0, b = 0;
    for (let y = 0; y < im.h; y++) { const i = (y * im.w + x) * im.ch; r += im.data[i]; g += im.data[i + 1]; b += im.data[i + 2]; }
    return [r / im.h, g / im.h, b / im.h];
  };
  const colDiff = (x0, x1) => { const a = colMean(x0), c = colMean(x1); return Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]); };
  let worstInner = 0;
  for (let x = 0; x < im.w - 1; x++) worstInner = Math.max(worstInner, colDiff(x, x + 1));
  const seam = colDiff(0, im.w - 1);
  assert.ok(seam <= worstInner + 0.5,
    `u=0/1 接缝差 ${seam.toFixed(3)} 不应超过内部相邻列最大差 ${worstInner.toFixed(3)}`);

  // 全局均值须是淡青（B > G > R），且三通道都在中高亮度区
  let r = 0, g = 0, b = 0;
  const n = im.w * im.h;
  for (let i = 0; i < im.data.length; i += im.ch) { r += im.data[i]; g += im.data[i + 1]; b += im.data[i + 2]; }
  r /= n; g /= n; b /= n;
  assert.ok(b > g && g > r, `天王星应为淡青（B>G>R），实际 RGB=(${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)})`);
  assert.ok(r > 120 && b < 220, `亮度应在淡青区间，实际 RGB=(${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)})`);
  // 「几乎无特征」：全图亮度极差不能大到出现云斑
  const rowL = [];
  for (let y = 0; y < im.h; y += 16) {
    let acc = 0;
    for (let x = 0; x < im.w; x++) { const i = (y * im.w + x) * im.ch; acc += 0.2126 * im.data[i] + 0.7152 * im.data[i + 1] + 0.0722 * im.data[i + 2]; }
    rowL.push(acc / im.w);
  }
  const span = Math.max(...rowL) - Math.min(...rowL);
  assert.ok(span < 40, `纬向亮度极差应保持「几乎无特征」（<40/255），实际 ${span.toFixed(1)}`);
});

test("海王星：NASA 官方贴图的不变量（1024×512、无透明区、u 向无缝、湛蓝、大暗斑在南纬）", () => {
  const n = PLANETS.find((p) => p.name === "海王星");
  assert.ok(n.mapUrl, "海王星应有 mapUrl（NASA 官方 Neptune 3D 模型内嵌贴图）");
  const im = decodeImage(fileURLToPath(new URL(`../${n.mapUrl}`, import.meta.url)));
  assert.equal(im.w, 1024);
  assert.equal(im.h, 512);

  // 着色器只采 .rgb、不看 alpha：alpha 若有洞，洞里 rgb=0 会渲成黑块
  if (im.ch === 4) {
    for (let i = 3; i < im.data.length; i += 4) {
      assert.equal(im.data[i], 255, `alpha 通道必须全不透明（像素 ${(i - 3) / 4}）`);
    }
  }

  const lum = (x, y) => {
    const i = (y * im.w + x) * im.ch;
    return 0.2126 * im.data[i] + 0.7152 * im.data[i + 1] + 0.0722 * im.data[i + 2];
  };

  // u 向接缝：首列与末列的列均值差，须与内部相邻列的差同量级
  const colMean = (x) => {
    let r = 0, g = 0, b = 0;
    for (let y = 0; y < im.h; y++) { const i = (y * im.w + x) * im.ch; r += im.data[i]; g += im.data[i + 1]; b += im.data[i + 2]; }
    return [r / im.h, g / im.h, b / im.h];
  };
  const colDiff = (x0, x1) => { const a = colMean(x0), c = colMean(x1); return Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]); };
  let worstInner = 0;
  for (let x = 0; x < im.w - 1; x++) worstInner = Math.max(worstInner, colDiff(x, x + 1));
  const seam = colDiff(0, im.w - 1);
  assert.ok(seam <= worstInner + 0.5,
    `u=0/1 接缝差 ${seam.toFixed(3)} 不应超过内部相邻列最大差 ${worstInner.toFixed(3)}`);

  // 全局均值须是湛蓝（B > G > R），且明显比天王星更蓝更饱和
  let r = 0, g = 0, b = 0;
  const cnt = im.w * im.h;
  for (let i = 0; i < im.data.length; i += im.ch) { r += im.data[i]; g += im.data[i + 1]; b += im.data[i + 2]; }
  r /= cnt; g /= cnt; b /= cnt;
  assert.ok(b > g && g > r, `海王星应为湛蓝（B>G>R），实际 RGB=(${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)})`);
  assert.ok(b > 200 && r < 135, `海王星应明显比天王星更蓝，实际 RGB=(${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)})`);

  // 大暗斑（Voyager 2 实测：中心约 20°S，比周围暗约 10%）。
  // 贴图里最暗的 9×9 邻域必须落在南半球低纬，且比该行均值暗 8–25 级。
  const rowMean = [];
  for (let y = 0; y < im.h; y++) { let s = 0; for (let x = 0; x < im.w; x++) s += lum(x, y); rowMean.push(s / im.w); }
  let best = { d: -1, y: -1, x: -1 };
  for (let y = 8; y < im.h - 8; y++) {
    for (let x = 0; x < im.w; x++) {
      let s = 0, k = 0;
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { s += lum((x + dx + im.w) % im.w, y + dy); k++; }
      const d = rowMean[y] - s / k;
      if (d > best.d) best = { d, y, x };
    }
  }
  const lat = 90 - (best.y + 0.5) / im.h * 180;
  assert.ok(lat < -10 && lat > -30, `大暗斑应在南纬 10–30°，实际 ${lat.toFixed(1)}°`);
  assert.ok(best.d > 8 && best.d < 25, `大暗斑深度应在 8–25 级（实测约 10%），实际 ${best.d.toFixed(1)}`);
});
