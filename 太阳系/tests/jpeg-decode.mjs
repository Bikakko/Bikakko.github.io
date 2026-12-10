/* ============================================================
   极简基线 JPEG 解码器（测试专用）

   贴图资产从 PNG 转成 JPEG 后，测试仍需读回像素来核对不变量
   （尺寸 / u 向无缝 / 颜色 / 大暗斑）。测试环境是纯 Node、不引第三方
   图像库，故这里自带一个够用的解码器：

   支持：基线 DCT（SOF0）、Huffman 编码、Y/YCbCr 3 分量、常见采样因子
   （4:4:4 / 4:2:2 / 4:2:0 / 4:1:1 / 4:1:0）。
   不支持：渐进式（SOF2）、算术编码、CMYK/灰度以外的色彩空间、12bit。

   输出与 decodePng 相同形状：{ w, h, ch, data }，data 为 RGB 逐行排列。
   ============================================================ */

// 扫描顺序：SCAN[k] = 扫描第 k 个系数在 8×8 自然（行主序）布局里的下标。
// 第一个元素 0,1,8,16,9,2,… 即「右、下、左下、右下」之字形。
const SCAN = [
   0,  1,  8, 16,  9,  2,  3, 10,
  17, 24, 32, 25, 18, 11,  4,  5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13,  6,  7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
];

// IDCT 的余弦表：C[u][x] = alpha(u) * cos((2x+1)uπ/16)，alpha(0)=1/√2，其余为 1。
// 注意 alpha 已含在内，故二维 IDCT 只需在最后乘 1/4（不是每维各乘 1/2，
// 那样会多缩放一倍：纯 DC 块 DC=112 会得到 232 而非 112/8+128=142）。
const COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] = (u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

class BitReader {
  constructor(buf, pos) { this.buf = buf; this.pos = pos; this.bitBuf = 0; this.bitCnt = 0; }
  // 熵编码段里的 0xFF00 是填充字节，不是标记
  bit() {
    if (this.bitCnt === 0) {
      if (this.pos >= this.buf.length) return 0;
      let b = this.buf[this.pos++];
      if (b === 0xff) {
        const next = this.buf[this.pos];
        if (next === 0x00) this.pos++;
        else { this.pos--; return 0; }   // 撞到标记：数据提前结束
      }
      this.bitBuf = b; this.bitCnt = 8;
    }
    this.bitCnt--;
    return (this.bitBuf >> this.bitCnt) & 1;
  }
  bits(n) { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | this.bit(); return v; }
}

function buildHuffTable(counts, symbols) {
  // 规范 Huffman 表（ITU-T T.81 附录 F 的 DECODE 过程）
  const huff = {
    minCode: new Int32Array(17),
    maxCode: new Int32Array(18).fill(-1),
    valPtr: new Int32Array(17),
    values: symbols,
  };
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    if (counts[l - 1] === 0) {
      // 该长度无码字：maxCode 置 -1 表示「无」，且 code 不前进
      huff.maxCode[l] = -1;
    } else {
      huff.valPtr[l] = k;
      huff.minCode[l] = code;
      code += counts[l - 1];
      huff.maxCode[l] = code - 1;
      k += counts[l - 1];
    }
    code <<= 1;
  }
  return huff;
}

function decodeHuff(br, huff) {
  let code = 0;
  for (let l = 1; l <= 16; l++) {
    code = (code << 1) | br.bit();
    if (huff.maxCode[l] >= 0 && code <= huff.maxCode[l] && code >= huff.minCode[l]) {
      return huff.values[huff.valPtr[l] + (code - huff.minCode[l])];
    }
  }
  throw new Error("Huffman 解码失败：码字不在表内");
}

// 补码扩展：n 位里高位为 1 表示负
function extend(v, n) {
  if (n === 0) return 0;
  return v < (1 << (n - 1)) ? v - (1 << n) + 1 : v;
}

const block = new Float64Array(64);
const idctTmp = new Float64Array(64);

function idct8x8(coef, out, outStride, outOff) {
  // 二维 IDCT = 先对每一列做一维变换，再对每一行做一维变换，最后统一乘 1/4。
  // 中间结果按自然布局存：idctTmp[y*8+x] 是「列变换后」在 (y,x) 处的值。
  for (let x = 0; x < 8; x++) {                 // 固定列 x，对垂直方向 u 求和
    for (let y = 0; y < 8; y++) {               // 输出的每一行 y
      let s = 0;
      for (let u = 0; u < 8; u++) s += coef[u * 8 + x] * COS[u * 8 + y];
      idctTmp[y * 8 + x] = s;
    }
  }
  for (let y = 0; y < 8; y++) {                 // 固定行 y，对水平方向 u 求和
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) s += idctTmp[y * 8 + u] * COS[u * 8 + x];
      const val = Math.round(s * 0.25 + 128);
      out[outOff + y * outStride + x] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }
}

export function decodeJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error("不是 JPEG");
  let pos = 2;
  let width = 0, height = 0;
  const qts = {};
  const huffDC = {}, huffAC = {};
  let comps = [];
  let restartInterval = 0;

  while (pos < buf.length) {
    if (buf[pos] !== 0xff) { pos++; continue; }
    const marker = buf[pos + 1];
    pos += 2;
    if (marker === 0xd9) break;                    // EOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;   // 无载荷
    const len = buf.readUInt16BE(pos);
    const seg = buf.subarray(pos + 2, pos + len);
    const segStart = pos;
    pos += len;

    if (marker === 0xdb) {                          // DQT
      let p = 0;
      while (p < seg.length) {
        const pq = seg[p] >> 4, tq = seg[p] & 15;
        p++;
        const t = new Int32Array(64);
        if (pq === 0) { for (let i = 0; i < 64; i++) t[SCAN[i]] = seg[p + i]; p += 64; }
        else { for (let i = 0; i < 64; i++) t[SCAN[i]] = seg.readUInt16BE(p + i * 2); p += 128; }
        qts[tq] = t;
      }
    } else if (marker === 0xc0) {                   // SOF0 基线
      height = seg.readUInt16BE(1);
      width = seg.readUInt16BE(3);
      const n = seg[5];
      comps = [];
      for (let i = 0; i < n; i++) {
        const o = 6 + i * 3;
        comps.push({
          id: seg[o], h: seg[o + 1] >> 4, v: seg[o + 1] & 15, tq: seg[o + 2],
          dcPred: 0,
        });
      }
    } else if (marker === 0xc2) {
      throw new Error("不支持渐进式 JPEG（SOF2）");
    } else if (marker === 0xc4) {                   // DHT
      let p = 0;
      while (p < seg.length) {
        const tc = seg[p] >> 4, th = seg[p] & 15;
        p++;
        const counts = seg.subarray(p, p + 16); p += 16;
        let total = 0;
        for (let i = 0; i < 16; i++) total += counts[i];
        const symbols = seg.subarray(p, p + total); p += total;
        const tbl = buildHuffTable(counts, symbols);
        if (tc === 0) huffDC[th] = tbl; else huffAC[th] = tbl;
      }
    } else if (marker === 0xdd) {                   // DRI
      restartInterval = seg.readUInt16BE(0);
    } else if (marker === 0xda) {                   // SOS：进入熵编码数据
      const ns = seg[0];
      const scanComps = [];
      for (let i = 0; i < ns; i++) {
        const cs = seg[1 + i * 2], tdta = seg[2 + i * 2];
        const c = comps.find((x) => x.id === cs);
        if (!c) throw new Error(`SOS 引用了未定义的分量 ${cs}`);
        c.dcTable = tdta >> 4;
        c.acTable = tdta & 15;
        scanComps.push(c);
      }

      const maxH = Math.max(...comps.map((c) => c.h));
      const maxV = Math.max(...comps.map((c) => c.v));
      const mcuW = Math.ceil(width / (8 * maxH));
      const mcuH = Math.ceil(height / (8 * maxV));
      const mcuPxW = 8 * maxH, mcuPxH = 8 * maxV;

      // 每个分量在 MCU 内的采样平面
      const planes = comps.map((c) => ({
        comp: c,
        cw: mcuW * 8 * c.h,
        ch: mcuH * 8 * c.v,
        data: new Uint8Array(mcuW * 8 * c.h * mcuH * 8 * c.v),
      }));

      const br = new BitReader(buf, pos);
      const coef = new Float64Array(64);
      let mcuCount = 0;

      for (let my = 0; my < mcuH; my++) {
        for (let mx = 0; mx < mcuW; mx++) {
          if (restartInterval > 0 && mcuCount > 0 && mcuCount % restartInterval === 0) {
            // 对齐到字节边界，跳过 RSTn 标记，重置 DC 预测
            br.bitCnt = 0;
            while (br.pos + 1 < buf.length) {
              if (buf[br.pos] === 0xff && buf[br.pos + 1] >= 0xd0 && buf[br.pos + 1] <= 0xd7) { br.pos += 2; break; }
              br.pos++;
            }
            for (const c of comps) c.dcPred = 0;
          }
          mcuCount++;

          for (const pl of planes) {
            const c = pl.comp;
            const qt = qts[c.tq];
            const dcT = huffDC[c.dcTable], acT = huffAC[c.acTable];
            for (let by = 0; by < c.v; by++) {
              for (let bx = 0; bx < c.h; bx++) {
                coef.fill(0);
                const s = decodeHuff(br, dcT);
                const diff = extend(br.bits(s), s);
                c.dcPred += diff;
                coef[0] = c.dcPred * qt[0];
                for (let k = 1; k < 64;) {
                  const rs = decodeHuff(br, acT);
                  const r = rs >> 4, ssss = rs & 15;
                  if (ssss === 0) { if (r === 15) { k += 16; continue; } else break; }
                  k += r;
                  if (k > 63) break;
                  coef[SCAN[k]] = extend(br.bits(ssss), ssss) * qt[SCAN[k]];
                  k++;
                }
                const px = (mx * c.h + bx) * 8;
                const py = (my * c.v + by) * 8;
                idct8x8(coef, pl.data, pl.cw, py * pl.cw + px);
              }
            }
          }
        }
      }

      // 上采样并转 RGB
      const out = new Uint8Array(width * height * 3);
      const Y = planes[0];
      const Cb = planes[1], Cr = planes[2];
      if (!Cb || !Cr) throw new Error("只支持 3 分量（Y/Cb/Cr）JPEG");

      const sample = (pl, x, y) => {
        const c = pl.comp;
        const sx = Math.min(pl.cw - 1, Math.floor((x * c.h) / maxH));
        const sy = Math.min(pl.ch - 1, Math.floor((y * c.v) / maxV));
        return pl.data[sy * pl.cw + sx];
      };

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const yy = sample(Y, x, y);
          const cb = sample(Cb, x, y) - 128;
          const cr = sample(Cr, x, y) - 128;
          const r = yy + 1.402 * cr;
          const g = yy - 0.344136 * cb - 0.714136 * cr;
          const b = yy + 1.772 * cb;
          const o = (y * width + x) * 3;
          out[o] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
          out[o + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
          out[o + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
        }
      }
      return { w: width, h: height, ch: 3, data: out };
    }
  }
  throw new Error("JPEG 缺少 SOS 扫描数据");
}
