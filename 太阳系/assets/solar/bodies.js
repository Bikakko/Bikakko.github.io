/* ============================================================
   太阳系 · 天体数据
   一个文件内按天体分段，每段只描述自己的半径、轨道、IAU 极轴/
   自转、表面参数与专属特征；段与段之间不互相依赖。

   数据来源：
   - 轨道与位置：瞬时位置走截断 VSOP87A（IMCCE Bretagnon & Francou 1988，
     planet-ephemeris.js，含八大行星相互摄动，地球取 EMB）；
     JPL SSD Table 1（J2000 要素 + 每世纪线性速率，有效区间 1800–2050）
     保留给参考轨道线、信息卡与派生要素使用
   - 半径/卫星数：NSSDCA Planetary Fact Sheets（卫星数为 2026-11 JPL 快照）；
     水星平均半径改用 IAU 2015 / JPL SSD 物理参数表的 2439.4 km（见水星段注释）
   - 自转：IAU WGCCRE 2015 / NAIF pck00011.tpc
     （太阳 BODY10，行星 BODY199..BODY899，月球 BODY301 为 2009 IAU 值）；
     W 的周期项（NUT_PREC_PM）只有水星、月球、火星与海王星有，其余天体 pck 中全为 0；
     极轴的周期项（NUT_PREC_RA/DEC）只有月球、火星与海王星有。
     海王星特殊：pck 里它的 POLE_RA/DEC 线性速率是 0，进动**全部**在一个周期项里，
     漏掉就等于极轴整体偏 0.51°（详见海王星段注释）
   - 形状：NAIF pck00011.tpc 三轴 RADII（赤道/极半径）。
     radiusKm 保持事实表平均半径（测试/信息卡口径不变）；扁球体带 shape，
     几何用赤道半径 + scale.y 压扁；太阳/金星/月球在 pck 中为球体，无 shape。
   - 质量（massKg，仅信息卡显示，不参与物理计算）：
     八大行星取 JPL SSD Planetary Physical Parameters 的 Mass 列；
     太阳取 IAU 2015 决议 B3 的 GM☉；月球取 JPL SSD Planetary Satellite
     Physical Parameters 的 GM（DE440）。三者统一用 CODATA 2018 的 G 换算。
     物理计算仍用 sunMassRatio / massRatio（JPL GM 比值），两者口径的差异
     见 massKg 上方的注释。
   ============================================================ */
import { kmToUnit, AU_TO_UNIT, KM_PER_AU } from "./config.js";

// JPL Table 1 每世纪速率。顺序：
//   a[au/cy], e[/cy], I[deg/cy], L[deg/cy], ϖ[deg/cy], Ω[deg/cy]
// 单位与 bodies 段里的 J2000 要素一致，供 orbit-math.elementsAt 线性外推。
const jplRates = (a, e, inc, L, varpi, node) => ({
  aPerCentury: a,
  ePerCentury: e,
  incDegPerCentury: inc,
  meanLonDegPerCentury: L,
  varpiDegPerCentury: varpi,
  nodeDegPerCentury: node,
});

// 质量（kg）的权威来源，供信息卡显示，不参与任何物理计算：
// - 八大行星：JPL SSD「Planetary Physical Parameters」Mass 列（×10^24 kg），
//   该表由 GM 与 CODATA 2018 G=6.67430e-11 换算，原始不确定度见下；
// - 太阳：IAU 2015 决议 B3 定义的 GM☉=1.32712440018e20 m³/s² 配同一 G 换算，
//   与 JPL Horizons 对象页「Mass, 10^24 kg = ~1988410」一致；
// - 月球：JPL SSD「Planetary Satellite Physical Parameters」GM=4902.800 ±0.001 km³/s²
//   （DE440）配同一 G 换算。
// 地球取 **地月系合计**（EMB）：与本文件 sunMassRatio=1/328900.56 同一口径，
// 质心解算才自洽；JPL 物理参数表的 Earth 5.97217 是不含月球的地球本体，
// 两者差 1.23%，信息卡里另注明含月球。
const G_CODATA2018 = 6.67430e-11;   // m³ kg⁻¹ s⁻²
const GM_KM3_S2 = {
  sun: 132712440041.93938,
  moon: 4902.800,
};
// GM（km³/s²）→ 质量（kg）
const gmToKg = (gm) => gm * 1e9 / G_CODATA2018;

const defineBody = (data) => ({
  ...data,
  radius: kmToUnit(data.radiusKm),
  orbit: AU_TO_UNIT(data.aAU),
  mAnomalyBias: 0,
});

/* ============================================================
   太阳
   半径 695,700 km；IAU 极轴 286.13°/63.87°，W0 84.176°，
   Ẇ 14.18440°/天（25.38 天，Carrington 平均）；纬度差异由 solar-physics.js
   的 Snodgrass & Ulrich 较差自转在太阳 shader 叠加差速漂移建模。
   临边昏暗（Neckel & Labs 1994）与米粒组织 km 尺度 likewise 见该模块。
   相对黄道法线 7.252°
   ============================================================ */
const SUN = defineBody({
  name: "太阳", type: "恒星",
  radiusKm: 695700,
  aAU: 0, e: 0, incDeg: 0, nodeDeg: 0, varpiDeg: 0, meanLonDeg: 0, orbitDays: 0,

  pole: {
    raDeg: 286.13, decDeg: 63.87,
    raRatePerCentury: 0, decRatePerCentury: 0,
  },
  spin: { w0Deg: 84.176, wRateDegPerDay: 14.18440 },
  obliquityDeg: 7.252,

  moons: 0,
  massKg: gmToKg(GM_KM3_S2.sun),
  colorA: 0xffd9a0,
  desc: "—", periodLabel: "—", eccLabel: "—", incLabel: "—",

  // 光晕属于视觉层，不属于真实比例；参数留在太阳段内（珠白到淡金白 K 冕）
  corona: {
    radii: [1.75, 2.90, 4.20],
    opacities: [0.50, 0.24, 0.10],
    colors: [0xffdfba, 0xffefe0, 0xf8f9ff],
  },
});

/* ============================================================
   水星
   平均半径 2,439.4 km（IAU 2015 / JPL SSD 物理参数表，±0.1）；
   J2000 六根数见下；恒星自转 1407.5 h；
   相对轨道面 0.034°，顺行
   ============================================================ */
const MERCURY = defineBody({
  name: "水星", type: "类地行星",
  // IAU 2015 建议平均半径 2439.4 km（Perry 等 2015，MESSENGER 无线电掩星），
  // 与 JPL SSD Planetary Physical Parameters 的 Mean Radius 一致。
  // 旧值 2439.7 是 2009 IAU 报告 / NSSDCA 事实表口径，已弃用。
  radiusKm: 2439.4,
  // pck00011 BODY199：赤道 2440.53 / 极 2438.26（近球体）
  shape: { equatorialKm: 2440.53, polarKm: 2438.26 },

  aAU: 0.38709927, e: 0.20563593,
  incDeg: 7.00497902, nodeDeg: 48.33076593,
  varpiDeg: 77.45779628, meanLonDeg: 252.25032350,
  orbitDays: 87.969,
  rates: jplRates(0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081),
  ephemeris: "vsop87a-mercury",

  pole: {
    raDeg: 281.0103, decDeg: 61.4155,
    raRatePerCentury: -0.0328, decRatePerCentury: -0.0049,
  },
  spin: {
    w0Deg: 329.5988, wRateDegPerDay: 6.1385108,
    // pck00011 BODY199_NUT_PREC_PM：W 的 5 个周期项（3:2 共振的物理天平动）。
    // 省略它们会让日下点经度出现约 0.015°（≈0.6 km 表面弧长）的零均值误差。
    periodicDeg: [
      { ampDeg: 0.01067257, phaseDeg: 174.7910857, rateDegPerDay: 4.092335 },
      { ampDeg: -0.00112309, phaseDeg: 349.5821714, rateDegPerDay: 8.184670 },
      { ampDeg: -0.00011040, phaseDeg: 164.3732571, rateDegPerDay: 12.277005 },
      { ampDeg: -0.00002539, phaseDeg: 339.1643429, rateDegPerDay: 16.369340 },
      { ampDeg: -0.00000571, phaseDeg: 153.9554286, rateDegPerDay: 20.461675 },
    ],
  },
  obliquityDeg: 0.034,

  moons: 0, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 6023600,   // m/m☉，JPL GM 比值；下同
  massKg: 0.330103e24,   // JPL phys_par Mercury ±0.000021e24
  colorA: 0x9a8f85, colorB: 0x5c524a, colorC: 0xc9bdb0,
  noiseFreq: 9.0, bandAmp: 0.0,
  // USGS「Mercury MESSENGER MDIS Global Mosaic 250m」（2013-05 版）750 nm 单色全球镶嵌，
  // 官方声明 100% 覆盖、极区无缺口；陨石坑与辐射纹真实。来源与处理见 CREDITS.md
  mapUrl: "assets/textures/mercury_2k.jpg",
});

/* ============================================================
   金星
   6,051.8 km；恒星自转 5832.44 h（逆行，Ẇ 为负）；
   相对轨道面 177.362°
   ============================================================ */
const VENUS = defineBody({
  name: "金星", type: "类地行星",
  radiusKm: 6051.8,

  aAU: 0.72333566, e: 0.00677672,
  incDeg: 3.39467605, nodeDeg: 76.67984255,
  varpiDeg: 131.60246718, meanLonDeg: 181.97909950,
  orbitDays: 224.701,
  rates: jplRates(0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418),
  ephemeris: "vsop87a-venus",

  pole: {
    raDeg: 272.76, decDeg: 67.16,
    raRatePerCentury: 0, decRatePerCentury: 0,
  },
  spin: { w0Deg: 160.20, wRateDegPerDay: -1.4813688 },
  obliquityDeg: 177.362,

  moons: 0, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 408523.71,
  massKg: 4.86731e24,    // JPL phys_par Venus ±0.00023e24
  // 可见光下的金星是几乎均匀的淡黄白云层，对比很弱；
  // 旧 0.55 带状振幅会做出气态巨行星般的条纹，与真实云层不符。UV 标记未建模。
  // 程序化分支盘心总增益约 ×2.05，且 hex 经 THREE.Color 转线性空间，故通道
  // 取值按增益反推、压低到 sRGB≤185，避免亮区裁剪到 255（显示约 205–250 淡奶黄）
  // 仅在位图未加载时作为回退底色
  colorA: 0xb3b0a4, colorB: 0xa8a496, colorC: 0xb8b4a6,
  noiseFreq: 3.2, bandAmp: 0.10,
  // USGS「Venus Magellan Colorized Global Mosaic」雷达（SAR）地表反射率全球镶嵌。
  // 光学相机穿不过金星云层，雷达是唯一权威全球地表产品；颜色为 USGS 为增强
  // 小尺度构造做的伪彩色，不是真彩色。来源与处理见 CREDITS.md
  mapUrl: "assets/textures/venus_2k.jpg",
  // 云层叠层：真实人眼近距离飞近金星时，看到的是高反照率（~0.76）极均匀的
  // 乳白—极淡奶油黄浓硫酸云球；由于可见光下强烈米氏散射会洗平对比度，
  // 只能辨认出极轻柔、宽阔、丝滑流动的云雾起伏，看不到明显条带或橙红雷达地表。
  // color 按显示空间给（与原样采样的位图同空间混合）；drift 为云顶相对地表的
  // 超自转漂移角速度（rad/s，实时而非模拟时间，与地球云层同一时间基准）
  cloudDeck: { color: 0xf5f0e2, opacity: 0.97, freq: 1.65, bandAmp: 0.16, drift: 0.012 },
  atmo: { color: 0xfef4dc, warmColor: 0xffdfa8, rim: 0.62, power: 5.8 },
});

/* ============================================================
   月球
   1,737.4 km；潮汐锁定，恒星自转 655.72 h

   位置：走截断 ELP2000-82（moon-ephemeris.js，Meeus 第 47 章表 47.A/B
   各 60 项）。月球不是二体问题，只用平均要素会差出 16,000 km / 2.5°。
   下面的平均要素（of-date 口径）仅保留给派生量用：平均距离、倾角、
   质量比、转轴倾角与信息卡显示。

   平均要素（J2000 + 每世纪速率）：
     L = 218.3164477° + 481267.88123421°/cy  → 27.321582 d（含岁差的 of-date 周期）
     ϖ =  83.3532465° +   4069.0137287°/cy   → 近点月 27.554550 d
     Ω = 125.0445479° -   1934.1362891°/cy   → 交点退行 18.61 年
   注意 L̇ − 岁差 = 13.176358 °/天，与 IAU 的 Ẇ 完全一致 → 确实是
   「分点 of date」口径（frame: "of-date"），与行星的 J2000 口径不同。

   自转 W0 38.3213°，Ẇ 13.17635815°/天；平均极轴相对 J2000 轨道面 5.159°，
   含天平动的最大倾角 6.68°。
   ============================================================ */
const MOON = defineBody({
  name: "月球", type: "卫星",
  radiusKm: 1737.4,

  aAU: 384400 / KM_PER_AU, e: 0.0549,
  incDeg: 5.145, nodeDeg: 125.0445479,
  varpiDeg: 83.3532465, meanLonDeg: 218.3164477,
  orbitDays: 27.321661,
  rates: {
    meanLonDegPerCentury: 481267.88123421,
    varpiDegPerCentury: 4069.0137287,
    nodeDegPerCentury: -1934.1362891,
  },
  // 平均要素是「分点 of date」口径；位置本身走 ELP，
  // 派生量（转轴倾角）需要按此标记先换到 J2000 黄道
  frame: "of-date",
  // 位置模型标记：orbit-math.orbitalPosition 见此改走 moon-ephemeris.js
  ephemeris: "elp2000-truncated",

  // m_moon/(m_earth+m_moon)，用于地月质心
  massRatio: 1 / 82.30056,
  massKg: gmToKg(GM_KM3_S2.moon),   // JPL sats phys_par GM=4902.800 ±0.001 km³/s² (DE440)

  pole: {
    raDeg: 269.9949, decDeg: 66.5392,
    raRatePerCentury: 0.0031, decRatePerCentury: 0.0130,
    // pck00011 BODY301_NUT_PREC_RA / _DEC，角度取 BODY3_NUT_PREC_ANGLES。
    // 光学天平动：RA 主项 −3.8787°、DEC 主项 1.5419°，省掉会让月面坐标差 1.6°。
    // pck 原文规定 RA 用 sin、DEC 用 cos（orientation-math.poleAnglesAt）。
    // rateDegPerDay = pck 的度/世纪 ÷ 36525（文件注释里的度/天只有 6 位有效数字）。
    periodicDeg: [
      { raAmpDeg: -3.8787, decAmpDeg: 1.5419, phaseDeg: 125.045, rateDegPerDay: -0.0529921 },
      { raAmpDeg: -0.1204, decAmpDeg: 0.0239, phaseDeg: 250.089, rateDegPerDay: -0.1059842 },
      { raAmpDeg: 0.07, decAmpDeg: -0.0278, phaseDeg: 260.008, rateDegPerDay: 13.0120009 },
      { raAmpDeg: -0.0172, decAmpDeg: 0.0068, phaseDeg: 176.625, rateDegPerDay: 13.3407154 },
      { raAmpDeg: 0.0, decAmpDeg: 0.0, phaseDeg: 357.529, rateDegPerDay: 0.9856003 },
      { raAmpDeg: 0.0072, decAmpDeg: -0.0029, phaseDeg: 311.589, rateDegPerDay: 26.4057084 },
      { raAmpDeg: 0.0, decAmpDeg: 0.0009, phaseDeg: 134.963, rateDegPerDay: 13.064993 },
      { raAmpDeg: 0.0, decAmpDeg: 0.0, phaseDeg: 276.617, rateDegPerDay: 0.3287146 },
      { raAmpDeg: 0.0, decAmpDeg: 0.0, phaseDeg: 34.226, rateDegPerDay: 1.7484877 },
      { raAmpDeg: -0.0052, decAmpDeg: 0.0008, phaseDeg: 15.134, rateDegPerDay: -0.1589763 },
      { raAmpDeg: 0.0, decAmpDeg: 0.0, phaseDeg: 119.743, rateDegPerDay: 0.0036096 },
      { raAmpDeg: 0.0, decAmpDeg: 0.0, phaseDeg: 239.961, rateDegPerDay: 0.1643573 },
      { raAmpDeg: 0.0043, decAmpDeg: -0.0009, phaseDeg: 25.053, rateDegPerDay: 12.9590088 },
    ],
  },
  spin: {
    w0Deg: 38.3213, wRateDegPerDay: 13.17635815,
    wRate2DegPerDay2: -1.4e-12,
    // pck00011 BODY301_NUT_PREC_PM（W 的 13 个周期项，主项 3.5610°）
    periodicDeg: [
      { ampDeg: 3.561, phaseDeg: 125.045, rateDegPerDay: -0.0529921 },
      { ampDeg: 0.1208, phaseDeg: 250.089, rateDegPerDay: -0.1059842 },
      { ampDeg: -0.0642, phaseDeg: 260.008, rateDegPerDay: 13.0120009 },
      { ampDeg: 0.0158, phaseDeg: 176.625, rateDegPerDay: 13.3407154 },
      { ampDeg: 0.0252, phaseDeg: 357.529, rateDegPerDay: 0.9856003 },
      { ampDeg: -0.0066, phaseDeg: 311.589, rateDegPerDay: 26.4057084 },
      { ampDeg: -0.0047, phaseDeg: 134.963, rateDegPerDay: 13.064993 },
      { ampDeg: -0.0046, phaseDeg: 276.617, rateDegPerDay: 0.3287146 },
      { ampDeg: 0.0028, phaseDeg: 34.226, rateDegPerDay: 1.7484877 },
      { ampDeg: 0.0052, phaseDeg: 15.134, rateDegPerDay: -0.1589763 },
      { ampDeg: 0.004, phaseDeg: 119.743, rateDegPerDay: 0.0036096 },
      { ampDeg: 0.0019, phaseDeg: 239.961, rateDegPerDay: 0.1643573 },
      { ampDeg: -0.0044, phaseDeg: 25.053, rateDegPerDay: 12.9590088 },
    ],
  },
  // 月球赤道相对月球轨道面 6.68°，Cassini 定律下几乎恒定（实测 6.66–6.73°）。
  // 旧值 5.159 是拿 IAU 极轴的**线性项**去和轨道法线求夹角得到的 —— 而那线性项
  // 其实是天平动进动锥的锥心（离黄极只有 0.02°），根本不是真实自转轴。
  obliquityDeg: 6.68,
  obliquityMaxDeg: 6.68,   // Cassini 定律下最大≈平均，保留字段以兼容既有引用

  moons: 0, moonsAsOf: "2026-11",
  desc: "384,400 km",
  colorA: 0xb8b4ac, colorB: 0x706c66, colorC: 0xd8d4cc,
  noiseFreq: 4.2, bandAmp: 0,
  // 与所有行星共用自定义着色器（柔和晨昏线 + 无透视色调偏移的 sRGB 月面贴图）
  // CGI Moon Kit LROC 彩色全球底图（NASA/GSFC/SVS PD），真实陨石坑与月海
  mapUrl: "assets/textures/moon_2k.jpg",
});

/* ============================================================
   地球（含月球系统）
   6,371.0 km；JPL 行是地月质心（EM Bary），地球本体按质量比
   从质心扣回，偏移 4,670.7 km。
   W0 190.147°，Ẇ 360.9856235°/天（23.9345 h）；极轴 RA 0°/Dec 90°，
   岁差 -0.641°/-0.557° 每世纪；相对轨道面 23.439°，顺行。
   ============================================================ */
const EARTH = defineBody({
  name: "地球", type: "类地行星",
  radiusKm: 6371.0,
  // pck00011 BODY399：赤道 6378.1366 / 极 6356.7519。
  // 一光秒 299792.458 km ÷ 赤道周长 2π·6378.1366 ≈ 7.4808 → 7.48
  shape: { equatorialKm: 6378.1366, polarKm: 6356.7519 },

  aAU: 1.00000261, e: 0.01671123,
  incDeg: -0.00001531, nodeDeg: 0.0,
  varpiDeg: 102.93768193, meanLonDeg: 100.46457166,
  orbitDays: 365.256,
  rates: jplRates(0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0),
  ephemeris: "vsop87a-emb",

  pole: {
    raDeg: 0.0, decDeg: 90.0,
    raRatePerCentury: -0.641, decRatePerCentury: -0.557,
  },
  spin: { w0Deg: 190.147, wRateDegPerDay: 360.9856235 },
  obliquityDeg: 23.439,

  moons: 1, moonsAsOf: "2026-11",
  // JPL 根数是地月质心，质量也取地月合计（含月球），质心解算才自洽
  sunMassRatio: 1 / 328900.56,
  massKg: 6.045626e24,   // 地月系合计（EMB）；JPL phys_par Earth 5.97217e24 不含月球
  colorA: 0x2f6fa8, colorB: 0x2e7a3e, colorC: 0xf2f6ff,
  noiseFreq: 3.6, bandAmp: 0.0,
  earthLike: true,
  // Blue Marble Next Generation（NASA PD，无云合成）；云层由 shader 动态叠加
  mapUrl: "assets/textures/earth_2k.jpg",
  atmo: { color: 0x6ca8ff, warmColor: 0xff8c48, rim: 0.68, power: 7.0 },

  satellites: [MOON],
});

/* ============================================================
   火星
   3,389.5 km；恒星自转 24.623 h；
   IAU 2015 极轴线性项 317.269202°/54.432516°，加上 pck 的周期项后
   相对 J2000 轨道面 25.1916° —— 与 NSSDCA 事实表的 25.19° 一致。
   只用线性项会得到 23.916°，那是错的（周期项里最大的一项在 1800–2050
   内几乎是常数偏置，不是摆动）。
   ============================================================ */
const MARS = defineBody({
  name: "火星", type: "类地行星",
  radiusKm: 3389.5,
  // pck00011 BODY499：赤道 3396.19 / 极 3376.20
  shape: { equatorialKm: 3396.19, polarKm: 3376.20 },

  aAU: 1.52371034, e: 0.09339410,
  incDeg: 1.84969142, nodeDeg: 49.55953891,
  varpiDeg: 336.05637041, meanLonDeg: 355.44656795,
  orbitDays: 686.98,
  rates: jplRates(0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343),
  ephemeris: "vsop87a-mars",

  pole: {
    raDeg: 317.269202, decDeg: 54.432516,
    raRatePerCentury: -0.10927547, decRatePerCentury: -0.05827105,
    // pck00011 BODY499_NUT_PREC_RA（5 个非零项，角度取 BODY4_NUT_PREC_ANGLES[10..14]）。
    // 末项 0.419057° 的角度速率只有 0.5042615°/世纪，1800–2050 内几乎是常数偏置。
    periodicRaDeg: [
      { ampDeg: 6.8e-05, phaseDeg: 198.991226, rateDegPerDay: 0.524010458548939 },
      { ampDeg: 0.000238, phaseDeg: 226.292679, rateDegPerDay: 1.04807258393155 },
      { ampDeg: 5.2e-05, phaseDeg: 249.663391, rateDegPerDay: 1.57209377575086 },
      { ampDeg: 9e-06, phaseDeg: 266.18351, rateDegPerDay: 2.09611599712526 },
      { ampDeg: 0.419057, phaseDeg: 79.398797, rateDegPerDay: 1.38059274469541e-05 },
    ],
    // pck00011 BODY499_NUT_PREC_DEC（5 个非零项，角度取 ANGLES[15..19]）。
    // 末项 1.591274° 同样是常数偏置 —— 省掉它转轴倾角会从 25.19° 掉到 23.92°。
    periodicDecDeg: [
      { ampDeg: 5.1e-05, phaseDeg: 122.433576, rateDegPerDay: 0.524023018414784 },
      { ampDeg: 0.000141, phaseDeg: 43.058401, rateDegPerDay: 1.0480732464668 },
      { ampDeg: 3.1e-05, phaseDeg: 57.663379, rateDegPerDay: 1.57209450295688 },
      { ampDeg: 5e-06, phaseDeg: 79.476401, rateDegPerDay: 2.09611634498015 },
      { ampDeg: 1.591274, phaseDeg: 166.325722, rateDegPerDay: 1.38059274469541e-05 },
    ],
  },
  spin: {
    w0Deg: 176.049863, wRateDegPerDay: 350.891982443297,
    // pck00011 BODY499_NUT_PREC_PM（W 的 6 个非零项，角度取 ANGLES[20..25]）。
    // 末项 0.584542° 在 1800–2050 内近似常数，省掉会让赤道经度整体偏 0.58°。
    periodicDeg: [
      { ampDeg: 0.000145, phaseDeg: 129.071773, rateDegPerDay: 0.524025539340178 },
      { ampDeg: 0.000157, phaseDeg: 36.352167, rateDegPerDay: 1.04807795644353 },
      { ampDeg: 4e-05, phaseDeg: 56.668646, rateDegPerDay: 1.57209937127995 },
      { ampDeg: 1e-06, phaseDeg: 67.364003, rateDegPerDay: 2.09610555021218 },
      { ampDeg: 1e-06, phaseDeg: 104.79268, rateDegPerDay: 2.6201352158193 },
      { ampDeg: 0.584542, phaseDeg: 95.391654, rateDegPerDay: 1.38059274469541e-05 },
    ],
  },
  obliquityDeg: 25.1916,

  moons: 2, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 3098708,
  massKg: 0.641691e24,   // JPL phys_par Mars ±0.000030e24
  colorA: 0xb5573a, colorB: 0x7d3a26, colorC: 0xe8b08c,
  noiseFreq: 6.0, bandAmp: 0.0,
  // MGS MOLA 彩色晕渲全球 mosaic（USGS PD）：锈色地表、暗色标记与极冠
  mapUrl: "assets/textures/mars_2k.jpg",
  atmo: { color: 0xe8a882, rim: 0.25, power: 8.0 },
});

/* ============================================================
   木星
   69,911 km；恒星自转 9.925 h（System III）；
   相对轨道面 3.120°，顺行；115 颗卫星（2026-11）
   ============================================================ */
const JUPITER = defineBody({
  name: "木星", type: "气态巨行星",
  radiusKm: 69911,
  // pck00011 BODY599：赤道 71492 / 极 66854（扁率 ~6.5%，肉眼可见的扁球）
  shape: { equatorialKm: 71492, polarKm: 66854 },

  aAU: 5.20288700, e: 0.04838624,
  incDeg: 1.30439695, nodeDeg: 100.47390909,
  varpiDeg: 14.72847983, meanLonDeg: 34.39644051,
  orbitDays: 4332.59,
  rates: jplRates(-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106),
  ephemeris: "vsop87a-jupiter",

  pole: {
    raDeg: 268.056595, decDeg: 64.495303,
    raRatePerCentury: -0.006499, decRatePerCentury: 0.002413,
  },
  spin: { w0Deg: 284.95, wRateDegPerDay: 870.5360000 },
  obliquityDeg: 3.120,

  moons: 115, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 1047.3486,
  massKg: 1898.125e24,   // JPL phys_par Jupiter ±0.088e24
  // Cassini ISS PIA07782 真彩色圆柱全球图（PD-USGov NASA/JPL/SSI）；
  // 加载后 shader 以真实云带替代程序化带纹，下列底色仅作未加载兜底
  mapUrl: "assets/textures/jupiter_2k.jpg",
  colorA: 0xd8b98c, colorB: 0x8a6844, colorC: 0xf0e2c8,
  noiseFreq: 2.6, bandAmp: 1.0,
  atmo: { color: 0xd8c8a8, rim: 0.28, power: 8.5 },
});

/* ============================================================
   土星
   58,232 km；恒星自转 10.656 h（System III）；
   相对轨道面 26.730°，顺行；293 颗卫星（2026-11）
   环：C 内缘 74,658 km 至 A 外缘 136,780 km；
       卡西尼缝 117,580–122,170 km；恩克缝约 133,590 km。
       环不透明度由 Voyager RSS τ(r) 实测剖面驱动（ring-profile.js）；
       颗粒反照率与色度取 NSSDCA 分区值 + Estrada & Cuzzi 1996 的色度结论
       （ring-texture.js）；光度学与阴影在 ring-shading.js / shaders.js。
       下列缝隙半径保留作参考模型，供测试交叉校验剖面数据。
   ============================================================ */
const SATURN = defineBody({
  name: "土星", type: "气态巨行星",
  radiusKm: 58232,
  // pck00011 BODY699：赤道 60268 / 极 54364（扁率 ~9.8%，太阳系最扁行星）
  shape: { equatorialKm: 60268, polarKm: 54364 },

  aAU: 9.53667594, e: 0.05386179,
  incDeg: 2.48599187, nodeDeg: 113.66242448,
  varpiDeg: 92.59887831, meanLonDeg: 49.95424423,
  orbitDays: 10759.2,
  rates: jplRates(-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794),
  ephemeris: "vsop87a-saturn",

  pole: {
    raDeg: 40.589, decDeg: 83.537,
    raRatePerCentury: -0.036, decRatePerCentury: -0.004,
  },
  spin: { w0Deg: 38.90, wRateDegPerDay: 810.7939024 },
  obliquityDeg: 26.730,

  moons: 293, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 3497.898,
  massKg: 568.317e24,    // JPL phys_par Saturn ±0.026e24
  // Solar System Scope 土星表面图（CC-BY 4.0，基于 NASA 数据，见 CREDITS.md）；
  // NASA 没有**官方**的土星本体全球等距柱状真彩色产品——PIA06193 是 126 帧
  // 拼接的全盘视图，不是等距柱状图；故采用此合规源。
  // （第三方确有基于 NASA 数据的无缝柱状图，如 Björn Jónsson 的 CC BY 3.0 版本，
  //   换源属数据决策，需另行确认。）
  // 加载后 shader 以真实云带替代程序化带纹，下列底色仅作未加载兜底
  mapUrl: "assets/textures/saturn_2k.jpg",
  colorA: 0xe3cf9e, colorB: 0xb59a68, colorC: 0xfaf0d2,
  noiseFreq: 2.8, bandAmp: 0.85,

  ring: {
    innerKm: 74658,
    outerKm: 136780,
    // C/B 环边界（NSSDCA Saturnian Rings Fact Sheet：91,975 km）。
    // 只供 ring-texture.js 的反照率剖面分界用；可见结构仍由实测 τ 决定。
    cOuterKm: 91975,
    cassiniInnerKm: 117580,
    cassiniOuterKm: 122170,
    enckeKm: 133590,
    enckeHalfWidth: 0.0025,
    gap(t) { return ringGap(t, this); },
  },
  atmo: { color: 0xe6d8b0, rim: 0.32, power: 8.5 },
});

// 参考缝隙模型：t 为归一化半径（0 = 内缘，1 = 外缘）。
// 返回 0 表示缝隙中心，1 表示完全覆盖；缝隙位置由真实半径换算。
// 渲染不再使用它（不透明度来自 ring-profile.js 实测 τ 剖面）；
// 保留供测试交叉校验剖面在缝隙处确实低不透明。
export function ringGap(t, ring) {
  const span = ring.outerKm - ring.innerKm;
  const c0 = (ring.cassiniInnerKm - ring.innerKm) / span;
  const c1 = (ring.cassiniOuterKm - ring.innerKm) / span;
  const encke = (ring.enckeKm - ring.innerKm) / span;
  const mid = (c0 + c1) / 2;
  const half = (c1 - c0) / 2;
  return Math.min(
    1,
    Math.abs(t - mid) / half,
    Math.abs(t - encke) / ring.enckeHalfWidth,
  );
}

/* ============================================================
   天王星
   25,362 km；恒星自转 17.24 h（逆行，Ẇ 为负）；
   相对轨道面 97.770°；29 颗卫星（2026-11）
   ============================================================ */
const URANUS = defineBody({
  name: "天王星", type: "冰巨星",
  radiusKm: 25362,
  // pck00011 BODY799：赤道 25559 / 极 24973
  shape: { equatorialKm: 25559, polarKm: 24973 },

  aAU: 19.18916464, e: 0.04725744,
  incDeg: 0.77263783, nodeDeg: 74.01692503,
  varpiDeg: 170.95427630, meanLonDeg: 313.23810451,
  orbitDays: 30685.4,
  rates: jplRates(-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589),
  ephemeris: "vsop87a-uranus",

  pole: {
    raDeg: 257.311, decDeg: -15.175,
    raRatePerCentury: 0, decRatePerCentury: 0,
  },
  spin: { w0Deg: 203.81, wRateDegPerDay: -501.1600928 },
  obliquityDeg: 97.770,

  moons: 29, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 22902.98,
  massKg: 86.8099e24,    // JPL phys_par Uranus ±0.0040e24
  // 外观：NASA 官方 Uranus 3D 模型（VTAD）内嵌的等距柱状贴图，1024×512，无损 PNG
  // （与 glb 内嵌字节逐位相同，未重采样、未调色）。真实天王星可见光下几乎无特征——
  // 甲烷大气吸收红光呈淡青，只剩极弱纬向带与几条细亮 streak。贴图里极区偏绿、
  // 赤道偏蓝，与 Irwin et al. 2024（甲烷冰晶使极区反射更多绿光）一致。
  // 朝向已核实：图像顶行 = 北极、u 向东、首末列接缝差 0.12/255（无缝），alpha 全 255。
  mapUrl: "assets/textures/uranus_1k.jpg",
  // 程序化兜底（贴图加载完成前 / 加载失败时显示）。三色按贴图实测反推，
  // 使加载前后的盘心颜色一致、不出现跳变；色差压到很小以贴合「几乎无特征」。
  // 程序化分支盘心总增益 = lightGain 1.75 + ambient 0.30 = 2.05，hex 须按它反推；
  // 又因该分支在线性空间缩放、贴图分支在显示空间缩放，两者只在中等光照下对齐，
  // 故按实测（同一几何下贴图 vs 兜底的盘心差）二次标定：
  //   贴图盘心 RGB(125,147,157) → 初版兜底 RGB(129,146,151)（B 偏低 6 级）
  //   标定后 0x919CA1 / 0x909A9F / 0x919EA4：盘心与贴图逐通道差约 1 级
  //   B/C 围绕 A 对称、差值取初版一半：初版纬向带对比达 13 级，比贴图和真实天王星都硬
  colorA: 0x919CA1, colorB: 0x909A9F, colorC: 0x919EA4,
  // 兜底噪声放到大尺度（1.2）并提高纬向带权重（0.6）：无特征行星的可见结构是纬向带，
  // 不是云斑；原 3.2 / 0.25 会让 81% 权重落在 fbm 上，渲染出云状斑块。
  noiseFreq: 1.2, bandAmp: 0.6,
  atmo: { color: 0x9ce0e8, rim: 0.26, power: 9.0 },
});

/* ============================================================
   海王星
   24,622 km；IAU 2015 自转 15.966 h（旧事实表 16.11 h）；
   极轴 299.36°/43.46°，相对 J2000 轨道面 28.318°（NSSDCA 事实表 28.32°）；
   16 颗卫星（2026-11）
   ============================================================ */
const NEPTUNE = defineBody({
  name: "海王星", type: "冰巨星",
  radiusKm: 24622,
  // pck00011 BODY899：赤道 24764 / 极 24341
  shape: { equatorialKm: 24764, polarKm: 24341 },

  aAU: 30.06992276, e: 0.00859048,
  incDeg: 1.77004347, nodeDeg: 131.78422574,
  varpiDeg: 44.96476227, meanLonDeg: 304.87997031,
  orbitDays: 60189.0,
  rates: jplRates(0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664),
  ephemeris: "vsop87a-neptune",

  pole: {
    raDeg: 299.36, decDeg: 43.46,
    raRatePerCentury: 0, decRatePerCentury: 0,
    // pck00011 BODY899_NUT_PREC_RA = (0.70)、_DEC = (−0.51)，都只有 1 项且共用
    // BODY8_NUT_PREC_ANGLES[0] = (357.85°, 52.316°/世纪, 0)，所以走共用角度的 periodicDeg。
    // **pck 里 POLE_RA/DEC 的线性速率本来就是 0 —— 海王星的极轴进动全部在这一个周期项里**，
    // 漏掉它不是「忽略一个小摆动」：N 的速率只有 52.316°/世纪（周期 6.88 世纪），
    // 1800–2050 内 N 只从 253° 走到 384°，sin N 几乎不变，等于一个恒定偏置 ——
    // 极轴方向偏 0.510°（表面 220 km），转轴倾角从 28.318° 掉到 27.848°。
    periodicDeg: [
      { raAmpDeg: 0.70, decAmpDeg: -0.51, phaseDeg: 357.85, rateDegPerDay: 52.316 / 36525 },
    ],
  },
  spin: {
    w0Deg: 249.978, wRateDegPerDay: 541.1397757,
    // pck00011 BODY899_NUT_PREC_PM = (−0.48)，同样共用上面那个角度。
    // W 偏差随历元变化：1800 年 +0.460°（赤道 199 km）、2000 年 +0.018°、2050 年 −0.195°。
    periodicDeg: [
      { ampDeg: -0.48, phaseDeg: 357.85, rateDegPerDay: 52.316 / 36525 },
    ],
  },
  obliquityDeg: 28.3181,

  moons: 16, moonsAsOf: "2026-11",
  sunMassRatio: 1 / 19412.24,
  massKg: 102.4092e24,   // JPL phys_par Neptune ±0.0048e24
  // 外观：NASA 官方 Neptune 3D 模型（VTAD，与天王星同源）内嵌的等距柱状贴图，
  // 1024×512，无损 PNG —— 与 glb 内嵌字节逐位相同，未重采样、未调色、未转码。
  // 贴图内容与 Voyager 2 1989 实测吻合：大暗斑中心在南纬 18°（实测 20°S）、
  // 比周围暗约 12%（实测 10%），暗斑南侧伴生白色甲烷冰卷云，极区有暗带。
  // 朝向已核实：图像顶行 = 北极、u 向东、接缝最大亮度差 4.6/255（内部相邻列 3.0/255，同量级）。
  mapUrl: "assets/textures/neptune_1k.jpg",
  // 程序化兜底（贴图加载完成前 / 加载失败时显示）。三色按贴图实测反推，
  // 使加载前后不出现颜色跳变；真实海王星的可见结构是**极弱**纬向带，
  // 所以噪声放大尺度、纬向带权重提高，并把 C 压到只比 A 略亮 ——
  // C 明显亮于 A 会在 bands>0.70 的区域渲出大片亮斑（实测亮度上限 222 vs 贴图 156）。
  // 程序化分支盘心总增益 = lightGain 1.75·lightAmt + ambient 0.30（?focus= 取景下
  // 盘心 ndl≈cos40°，lightAmt≈0.848，合计 ≈1.783），且该分支在线性空间缩放，
  // 而贴图分支在显示空间原样输出 —— 两者只在同一几何下才能对齐，故按实测标定：
  //   贴图盘心 RGB(102,132,185)、盘内平均 (93,117,162)、亮度范围 42–156
  //   标定后兜底盘内平均 (93,117,162) 与亮度范围 45–169 都对齐贴图，盘心差 ≤5 级
  //   （贴图盘心恰好落在亮带上，不是典型位置，故优先对齐整盘而非盘心）
  colorA: 0x8896AD, colorB: 0x7B899F, colorC: 0x8B99B1,
  noiseFreq: 1.4, bandAmp: 0.6,
  atmo: { color: 0x70a8ff, rim: 0.28, power: 9.0 },
});

export const SUN_CFG = SUN;
export const MOON_CFG = MOON;
export const SATURN_CFG = SATURN;
export const PLANETS = [MERCURY, VENUS, EARTH, MARS, JUPITER, SATURN, URANUS, NEPTUNE];
// 信息卡「相对地球」倍数的基准：地月系合计，与地球段 massKg 同一口径。
export const EARTH_MASS_KG = EARTH.massKg;
export const EARTH_CFG = EARTH;
