/* ============================================================
   太阳系 · 尺度与物理量派生

   全部由 bodies.js 已有的权威量推出，不引入第二套数据源：
   - 半径/三轴：radiusKm + shape（NAIF pck00011 三轴 RADII）
   - 质量：massKg（JPL SSD / IAU 2015，见 bodies.js）
   - 自转：spin.wRateDegPerDay（IAU WGCCRE 2015 / pck00011）

   派生量与 JPL SSD「Planetary Physical Parameters」的 BulkDensity /
   EquatorialGravity 两列逐位吻合（实测 8/8 差 ≤ 0.09%，地球因取 EMB
   口径差 1.23%），故不必再单独存一份权威值——少一套数据就少一处
   可能自相矛盾的地方。

   纯函数、不碰 DOM、不依赖 three，可在 Node 直接测试。
   ============================================================ */

/* ---------- 尺度 ---------- */

// 平均直径（km）。用 radiusKm（体积平均半径），与信息卡其余口径一致。
export const meanDiameterKm = (cfg) => 2 * cfg.radiusKm;

// 赤道周长（km）。扁球体用赤道半径，球体直接用 radiusKm。
export const equatorialCircumferenceKm = (cfg) =>
  2 * Math.PI * (cfg.shape ? cfg.shape.equatorialKm : cfg.radiusKm);

// 扁率 f = (a−b)/a。无 shape 的天体（pck 中为球体）返回 0。
export const flattening = (cfg) =>
  cfg.shape ? (cfg.shape.equatorialKm - cfg.shape.polarKm) / cfg.shape.equatorialKm : 0;

// 表面积（km²），按扁球体算（无 shape 退化为球）。
export const surfaceAreaKm2 = (cfg) => {
  if (!cfg.shape) return 4 * Math.PI * cfg.radiusKm ** 2;
  const a = cfg.shape.equatorialKm, b = cfg.shape.polarKm;
  // 扁球体表面积：a² + (b²/2e)·ln((1+e)/(1−e))，e 为偏心率
  const e = Math.sqrt(1 - (b / a) ** 2);
  if (e < 1e-9) return 4 * Math.PI * a ** 2;
  return 2 * Math.PI * a ** 2 + Math.PI * (b ** 2 / e) * Math.log((1 + e) / (1 - e));
};

// 体积（km³），按扁球体算（无 shape 退化为球）。
export const volumeKm3 = (cfg) => {
  const a = cfg.shape ? cfg.shape.equatorialKm : cfg.radiusKm;
  const b = cfg.shape ? cfg.shape.polarKm : cfg.radiusKm;
  return (4 / 3) * Math.PI * a ** 2 * b;
};

/* ---------- 物理量 ---------- */

// 平均密度（g/cm³）。用体积平均半径算，与 JPL BulkDensity 口径一致。
export const bulkDensityGcm3 = (cfg) => {
  const r = cfg.radiusKm * 1e5;                 // km → cm
  const vol = (4 / 3) * Math.PI * r ** 3;       // cm³
  // kg/cm³ → g/cm³ 要乘 1000（1 kg = 1000 g）
  return (cfg.massKg / vol) * 1000;
};

// 赤道表面重力（m/s²）。扁球体用赤道半径。
export const equatorialGravity = (cfg) => {
  const r = (cfg.shape ? cfg.shape.equatorialKm : cfg.radiusKm) * 1000;   // m
  return (6.67430e-11 * cfg.massKg) / r ** 2;
};

// 逃逸速度（km/s），按赤道算。
export const escapeVelocityKms = (cfg) =>
  Math.sqrt(2 * 6.67430e-11 * cfg.massKg / ((cfg.shape ? cfg.shape.equatorialKm : cfg.radiusKm) * 1000)) / 1000;

// 恒星自转周期（天）。取自 spin.wRateDegPerDay，负值表示逆向自转。
export const rotationPeriodDays = (cfg) => 360 / Math.abs(cfg.spin.wRateDegPerDay);

// 是否逆向自转（IAU 约定：W 速率 < 0 即逆行）。
export const isRetrogradeSpin = (cfg) => cfg.spin.wRateDegPerDay < 0;

/* ---------- 文案 ---------- */

// 带千分位的 km 数字。尺度跨越 3.5e3 – 1.4e6 km，统一不加小数更易读。
export const fmtKm = (km) => Math.round(km).toLocaleString("en-US");

// 长度按量级选单位：< 1e6 km 用 km，≥ 1e6 km 用「万 km」。
export const fmtLength = (km) =>
  km >= 1e6 ? `${(km / 1e4).toLocaleString("en-US", { maximumFractionDigits: 1 })} 万 km`
    : `${fmtKm(km)} km`;

// 相对倍数：< 1 用 4 位小数，< 1000 用 2 位，≥ 1000 用千分位整数。
export const fmtRatio = (r) =>
  r >= 1000 ? r.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : r >= 1 ? r.toFixed(2)
      : r.toFixed(4);

// 自转周期（天）→ 文案。≥ 1 天用「天」，否则用「小时」。
// 方向另由 spinDirectionLine 单独成行，故这里不再带「（逆行）」括注——
// 一行只放一个量。
export const fmtRotation = (cfg) => {
  const d = rotationPeriodDays(cfg);
  return d >= 1 ? `${d.toFixed(2)} 天` : `${(d * 24).toFixed(2)} 小时`;
};

/* 自转方向 → 文案。
   两种说法严格等价（IAU 约定 W 速率 > 0 表示从 IAU 北极上方看为逆时针）：
     顺行   ⇔ 自西向东 ⇔ wRateDegPerDay > 0
     逆行   ⇔ 自东向西 ⇔ wRateDegPerDay < 0
   面板用「自西向东 / 自东向西」作主文案，科普上比「顺行 / 逆行」直观；
   后者需要读者先知道它是相对公转方向定义的。金星（倾角 177.36°）与
   天王星（97.77°）是逆行的两个例子。 */
export const spinDirectionLine = (cfg) =>
  isRetrogradeSpin(cfg) ? "自东向西（逆行）" : "自西向东（顺行）";

/* ---------- 信息卡整行文案 ----------
   约定：信息卡每行只放一个量，标签即量的名称——所以直径、赤道周长、
   扁率各占一行。口径不同就不能同处一行：平均直径用体积平均半径
   （地球 12,742 km），赤道周长用赤道半径（40,075 km）；混在一起时
   40,075 ÷ π = 12,756 km 与 12,742 对不上，读者会以为算错了。 */

/** 平均直径（= 2 × 体积平均半径）。扁球体的赤道直径更大，故标签要写明「平均」。 */
export function diameterLine(cfg) {
  return fmtLength(meanDiameterKm(cfg));
}

/** 赤道周长。扁球体用赤道半径，球体退化为 radiusKm。 */
export function equatorLine(cfg) {
  return fmtLength(equatorialCircumferenceKm(cfg));
}

/** 扁率。pck 中三轴相等的天体（太阳/金星/月球）没有 shape，
    标「按球体建模」以免被读成「实测为完美球体」。 */
export function flatteningLine(cfg) {
  const f = flattening(cfg);
  return f === 0 ? "0（按球体建模）" : `${(f * 100).toFixed(2)}%`;
}

/** 表面积相对地球的倍数。地球自身显示「1 倍地球」。 */
export function areaLine(cfg, earthCfg) {
  if (cfg === earthCfg) return "1 倍地球";
  return `${fmtRatio(surfaceAreaKm2(cfg) / surfaceAreaKm2(earthCfg))} 倍地球`;
}

/** 体积相对地球的倍数。地球自身显示「1 倍地球」。 */
export function volumeLine(cfg, earthCfg) {
  if (cfg === earthCfg) return "1 倍地球";
  return `${fmtRatio(volumeKm3(cfg) / volumeKm3(earthCfg))} 倍地球`;
}

/** 平均密度（体积平均半径口径，与 JPL BulkDensity 一致）。 */
export function densityLine(cfg) {
  return `${bulkDensityGcm3(cfg).toFixed(3)} g/cm³`;
}

/** 赤道表面重力（与 JPL EquatorialGravity 同口径）。 */
export function gravityLine(cfg) {
  return `${equatorialGravity(cfg).toFixed(2)} m/s²`;
}
