# 太阳系 · 素材致谢与许可

天体表面位图与环剖面数据来自公开权威档案；程序化表面与全部代码为原创。
各素材的再分发约束以本文件为准。

## 天体表面位图（assets/textures/）

| 文件 | 来源与版本 | 署名 | 许可 |
| --- | --- | --- | --- |
| earth_2k.jpg | NASA Earth Observatory「Blue Marble Next Generation」(Reto Stöckli)，200412 全球无云合成（含地形/水深）；经 Wikimedia Commons 公有领域镜像降采样至 2048×1024 | NASA Earth Observatory (Reto Stöckli) | 公有领域 (PD-USGov NASA) |
| moon_2k.jpg | NASA/GSFC Scientific Visualization Studio「CGI Moon Kit」(svs.gsfc.nasa.gov/4720)，LROC/LOLA 彩色全球底图 lroc_color_poles_4k.tif，4096×2048 → 2048×1024（原件经 Wayback 存档取得） | NASA/GSFC/Scientific Visualization Studio | 公有领域 (NASA) |
| mars_2k.jpg | USGS Astrogeology「Mars_Viking_MDIM21_ClrMosaic_global」，Viking 轨道器红/绿滤光片真彩色全球镶嵌图（1 km/px，由 232 m 原图降采样）；经 Wikimedia Commons 1920px 缩略图取得后重采样至 2048×1024，未做人工调色 | NASA / JPL / USGS Astrogeology Science Center | 公有领域 (PD-USGov) |
| mercury_2k.jpg | USGS Astrogeology「Mercury MESSENGER MDIS Global Mosaic 250m」（2013-05 版，MDIS NAC/WAC 750 nm 单色全球镶嵌，250 m/px；官方声明 100% 覆盖，北极 90°N–82.5°N 与南极 90°S–85°S 由平均极区镶嵌补齐，其余缺口用高入射角影像垫底）。经 USGS planetarymaps WMS（`/maps/mercury/mercury_simp_cyl_quads.map`，图层 `MESSENGER_May2013`，SRS EPSG:4326）按 8 块 90°×90° 瓦片、每块 4096×4096（45.5 px/°）渲染后面积平均下采样至 2048×1024，未做人工调色 | USGS Astrogeology / MESSENGER Team / Arizona State University | 公有领域 (USGS) |
| jupiter_2k.jpg | NASA/JPL/Space Science Institute「Cassini's Best Maps of Jupiter (Cylindrical Map)」PIA07782，Cassini ISS 窄角相机 2000-12 飞掠 750/451 nm 合成真彩色（色彩接近肉眼所见），3601×1801 降采样至 2048×1024 | NASA / JPL / Space Science Institute | 公有领域 (PD-USGov) |
| saturn_2k.jpg | Solar System Scope「2k_saturn」土星表面图（基于 NASA 影像数据），2048×1024。NASA 没有**官方**的土星本体全球等距柱状真彩色产品——PIA06193 是 126 帧拼接的全盘视图而非等距柱状图；第三方确有基于 NASA 数据的无缝柱状图（如 Björn Jónsson 的 CC BY 3.0 版本），但换源属数据决策，故仍采用此合规源 | Solar System Scope (https://www.solarsystemscope.com/textures/) | CC-BY 4.0 |
| venus_2k.jpg | USGS Astrogeology「Venus Magellan Colorized Global Mosaic」雷达（SAR）地表反射率全球镶嵌。**金星被不透明云层包裹，光学相机拍不到地表，雷达是唯一权威全球地表产品**；USGS 为增强小尺度构造做了彩色化，**颜色为伪彩色而非真彩色**。经 USGS planetarymaps WMS（`/maps/venus/venus_simp_cyl_quads.map`，图层 `MAGELLAN_color`，SRS EPSG:4326）按 8 块 90°×90° 瓦片、每块 4096×4096（45.5 px/°）渲染后面积平均下采样至 2048×1024，未做人工调色。**渲染时叠加半透明程序化云层**（`bodies.js` 的 `cloudDeck`），以还原肉眼所见的云层外观 | NASA / JPL / USGS Astrogeology Science Center | 公有领域 (PD-USGov) |
| uranus_1k.jpg | NASA Science「Uranus 3D Model」（science.nasa.gov/resource/uranus-3d-model）发布的 `Uranus_1_51118.glb`（2023-09-09）内嵌贴图，glTF `baseColorTexture`，1024×512 等距柱状投影，原文件即 PNG。**未重采样、未调色**。原文件是 1024×512 的 RGBA PNG，但 **alpha 全 255（完全不透明）且着色器只采 `.rgb`**，这个通道对渲染毫无作用却让体积虚高一个量级；故转成 JPEG（基线、q92、4:4:4、无色度抽样），433KB→64KB / 30KB→11KB。转换前后所有画质不变量经测试核验不变：尺寸、u 向接缝、整体颜色、大暗斑位置与深度（见 `tests/texture-assets.test.mjs`）。天王星没有基于观测的全球贴图——Voyager 2 1986-01 飞掠时太阳只照亮南半球，北半球从未被近距成像；此图是 NASA 官方发布的可渲染全球贴图。已核实朝向：图像顶行 = 北极、u 向东、首末列接缝差 0.12/255（无缝）。贴图里极区偏绿、赤道偏蓝，与 Irwin et al. 2024（*MNRAS* 527, 769：极区甲烷冰晶增强绿光反射）一致 | NASA Visualization Technology Applications and Development (VTAD) | 公有领域 (NASA)；遵循 NASA Images and Media Usage Guidelines |
| neptune_1k.jpg | NASA Science「Neptune 3D Model」（science.nasa.gov/resource/neptune-3d-model）发布的 `Neptune_1_49528.glb`（2023-09-09）内嵌贴图，glTF `baseColorTexture`，1024×512 等距柱状投影，原文件即 PNG。**未重采样、未调色**。原文件是 1024×512 的 RGBA PNG，但 **alpha 全 255（完全不透明）且着色器只采 `.rgb`**，这个通道对渲染毫无作用却让体积虚高一个量级；故转成 JPEG（基线、q92、4:4:4、无色度抽样），433KB→64KB / 30KB→11KB。转换前后所有画质不变量经测试核验不变：尺寸、u 向接缝、整体颜色、大暗斑位置与深度（见 `tests/texture-assets.test.mjs`）。已核实朝向：图像顶行 = 北极、u 向东、接缝最大亮度差 4.6/255（内部相邻列 3.0/255，同量级）。贴图内容与 Voyager 2 1989 实测吻合：大暗斑中心在南纬 18°（NSSDCA：20°S）、比周围暗约 12%（PIA01363：10%），暗斑南侧伴生白色甲烷冰卷云（PIA00052），南纬 55° 附近有第二个暗斑（Dark Spot 2）。**注意**：NASA 另有一份 `science.nasa.gov/3d-resources/neptune` 的 `Neptune.jpg`，官方明确标注为「Fictional. Texture created by Don Davis with cloud features. From the database of JPL/Caltech generated planetary maps」，**本项目未采用**；VTAD 这份 glb 的发布页没有虚构声明，且内容可与 Voyager 2 实测逐项对照 | NASA Visualization Technology Applications and Development (VTAD) | 公有领域 (NASA)；遵循 NASA Images and Media Usage Guidelines |

## 土星环光学深度剖面（assets/data/saturn_ring_tau.csv）

Saturn ring tau(r): Voyager 1 RSS X-band occultation (1980-11-13), PDS VG_2803
(Showalter 2004), NASA Planetary Data System Ring-Moon Systems Node.

许可：NASA/PDS 公有领域（美国政府作品）；引用请求遵循 PDS 数据政策。
完整引用、测量方法（X 波段 3.6 cm，衍射校正）与处理文献
（Marouf/Tyler/Rosen 1986；Zebker/Marouf/Tyler 1985）见 CSV 头部注释。
由 `tools/bake_ring_profile.py` 确定性烘制为 `assets/solar/ring-profile.js`。

## 土星环反照率与色度剖面（assets/solar/ring-texture.js）

- 反照率（分区值）：NSSDCA *Saturnian Rings Fact Sheet*（NASA GSFC，2022-04-19 更新）
  —— C 环 0.12–0.30、B 环 0.4–0.6、卡西尼缝 0.2–0.4、A 环 0.4–0.6。
  事实表只给区间不给逐点剖面，实现上在每个环区两端取上下限做径向线性过渡，
  环区边界处阶跃，卡西尼缝取区间中值 0.3。
- 色度（定性结论）：Estrada & Cuzzi 1996, *Icarus* 122, 221
  「Voyager Observations of the Color of Saturn's Rings」——
  环整体为「极淡棕褐」（extremely pale tan），C 环与卡西尼缝比 A/B 环更中性，
  且原文明确指出增强色图里 C 环「发蓝」是假象。故 A/B 环用极淡棕褐、
  C 环与卡西尼缝过渡到中性灰，**不做偏蓝处理**。

许可：NSSDCA 事实表为 NASA 公有领域；Estrada & Cuzzi 1996 为学术论文，
此处只引用其定性结论，未使用其数据产品。

口径说明：这是**分区标定**，不是实测径向色度剖面。Estrada & Cuzzi 1996 的
I/F 径向剖面是逐点数据，如需逐点还原需另取数据源。

## 土星环光度学（assets/solar/ring-shading.js）

经典单次散射平板解（反射/透射），相函数取朗伯球；土星本体投在环上的本影/半影
按扁球求交，环投在土星表面的阴影带按 exp(−τ/μ₀) 衰减直射光。
**未建模**：多次散射（τ>1 的 B 环在单次散射下饱和，B/A 亮度比会小于真实）、
冲日增亮、颗粒相函数细节、土星反照光对环的照明（仅常数环境项近似）。

## 天体物理参数（assets/solar/bodies.js）

- 行星瞬时位置：截断 VSOP87A（Bretagnon & Francou 1988, *Astron. Astrophys.* 202, 309；IMCCE 官方归档 `VSOP87A.{mer,ven,emb,mar,jup,sat,ura,nep}`，适用 1800–2050），见 `assets/solar/planet-ephemeris.js`；地球取地月系质心（EMB）以与质心摆动扣减自洽；经 JPL Horizons DE441 校准，内行星 ≤ 0.35″、木/土 ≤ 0.89″、天/海 ≤ 2.31″
- 参考轨道与派生要素：JPL SSD Approximate Positions of the Planets, Table 1（J2000 要素 + 每世纪速率）
- 月球位置：截断 ELP2000-82（Chapront-Touzé & Chapront 1983），按 Jean Meeus
  《Astronomical Algorithms》第 2 版第 47 章的表 47.A / 47.B（各 60 项）实现，
  见 `assets/solar/moon-ephemeris.js`；参考系转换用 IAU 1976 岁差
  （`assets/solar/ecliptic-precession.js`）。系数表与 astropy 5.3.4
  `coordinates/orbital_elements.py`（BSD-3-Clause）逐项核对一致。
- 平均半径 / 卫星数：NSSDCA Planetary Fact Sheets（卫星数为 2026-11 JPL 快照）；
  水星平均半径改用 IAU 2015 / JPL SSD Planetary Physical Parameters 的 2439.4 km
- 自转 / 极轴：IAU WGCCRE 2015 / NAIF pck00011.tpc
  （太阳 BODY10，行星 BODY199..BODY899，月球 BODY301 为 2009 IAU 值）；
  W 的周期项取 pck 的 `BODY*_NUT_PREC_PM`（水星、月球、火星、海王星非零），
  极轴周期项取 `BODY*_NUT_PREC_RA/DEC`（月球用 `BODY3_NUT_PREC_ANGLES`，
  火星用 `BODY4_NUT_PREC_ANGLES`，海王星用 `BODY8_NUT_PREC_ANGLES`；
  pck 中 RA/DEC/PM 三组长度可以不同，各自按下标对应 `ANGLES[i]`）。
  **海王星特殊**：pck 里 `BODY899_POLE_RA/DEC` 的线性速率是 0，极轴进动
  **全部**落在 `NUT_PREC_RA/DEC` 的那一个周期项里
  （N = 357.85° + 52.316°/世纪·T），漏掉就等于极轴整体偏 0.51°（表面 220 km）、
  转轴倾角从 28.318° 掉到 27.848°。
- 形状（赤道/极半径）：NAIF pck00011.tpc 三轴 RADII
- 质量（`massKg`，仅信息卡显示，不参与物理计算）：
  八大行星取 JPL SSD Planetary Physical Parameters 的 Mass 列（×10²⁴ kg，
  该表由 GM 配 CODATA 2018 G=6.67430e-11 换算）；太阳取 IAU 2015 决议 B3
  定义的 GM☉=1.32712440018e20 m³/s² 配同一 G（与 JPL Horizons 对象页
  「Mass, 10^24 kg = ~1988410」一致）；月球取 JPL SSD Planetary Satellite
  Physical Parameters 的 GM=4902.800 ±0.001 km³/s²（DE440）配同一 G。
  **地球取地月系合计（EMB）**，与 `sunMassRatio=1/328900.56` 同一口径，
  质心解算才自洽；JPL 物理参数表的 Earth 5.97217 是不含月球的地球本体，
  两者差 1.23%，信息卡里另注明「含月球」。
  物理计算仍用 `sunMassRatio` / `massRatio`（JPL GM 比值）。
- 尺度与物理量（`assets/solar/scale-math.js`，仅信息卡显示）：
  **全部由 bodies.js 已有权威量派生，不另存第二套数据源**——直径/周长/扁率/
  表面积/体积由 `radiusKm` + `shape`（pck 三轴）算；密度/重力/逃逸速度由
  `massKg` 算；自转周期由 `spin.wRateDegPerDay`（IAU WGCCRE 2015）算。
  **信息卡采用「一行一个量」**，并按「运动学 → 质量 → 尺度 → 物理量」分组：
  类型/半长轴/偏心率、公转周期/自转周期/自转方向、卫星、质量/质量·地球、
  平均直径/赤道周长/扁率/表面积/体积、平均密度/赤道重力、轨道倾角。
  量的口径写在标签上（如「平均直径」「赤道周长」「赤道重力」），行内不再拼
  第二个量——实测一行两个量会在窄列里折行，数值与标签错位（`94.00` / `M⊕）`
  被拆到两行）。行序由 `tests/scale-math.test.mjs` 读 `solar.html` 锁定。
  **平均直径与赤道周长不可合并成一行**：前者用体积平均半径 `radiusKm`
  （地球 12,742 km），后者用赤道半径 `shape.equatorialKm`（地球 40,075 km）；
  同处一行时 40,075 ÷ π = 12,756 km 与 12,742 km 对不上，会被误读成算错。
  扁率按 `(a−b)/a` 实算并如实显示（含水星 0.09% 这类 < 0.1% 的小值，
  不做隐藏）；pck 中三轴相等、按球体建模的天体（太阳/金星/月球）显示
  「0（按球体建模）」，避免把建模口径读成实测结果。
  质量同样拆两行：`质量` 只给 kg，`质量/地球` 只给相对倍数。
  **自转方向单独成行**：主文案用科普直观的「自西向东 / 自东向西」，括注
  「（顺行）/（逆行）」；两者严格等价（IAU 约定 W 速率 > 0 即从 IAU 北极
  上方看逆时针 ⇔ 自西向东 ⇔ 顺行），测试里锁了这层等价关系。
  金星（倾角 177.362°）与天王星（97.77°）是逆行的两个例子。
  `escapeVelocityKms` 保留为导出函数供调试与测试，信息卡未展示。
  派生结果与 JPL SSD Planetary Physical Parameters 的 BulkDensity /
  EquatorialGravity / SiderealRotationPeriod 三列逐位吻合
  （8/8 差 ≤ 0.09%，地球因 EMB 口径差 1.23%），故不必再单独存权威值。
  **海王星自转周期例外**：pck00011 用 2015 IAU 值（0.66526 d），
  JPL 表是更新的观测值（0.67125 d），差 0.89%；信息卡显示程序实际模拟
  所用的 pck 值，保持「看到的与模拟的一致」。
- 太阳临边昏暗：Cox (2000) Allen's Astrophysical Quantities 第 4 版表 14.7（可见光 550 nm 二阶多项式 I(μ)/I(1)=0.30+0.93μ−0.23μ²）
- 太阳较差自转：Snodgrass & Ulrich 1990, ApJ 351, 309（光球恒星自转 ω(φ)=14.713−2.396sin²φ−1.787sin⁴φ °/天）
- 米粒组织尺度：米粒 ~1000 km、超米粒 ~30000 km（OpenStax Astronomy 15.1 / Las Cumbres Observatory）
- 太阳表面图案寿命：超米粒 ~24 h（与米粒 8–20 min 同源），用于限定较差自转漂移的累积范围

太阳表面物理常数集中在 `assets/solar/solar-physics.js`，由 `tests/solar-physics.test.mjs` 锁定。

以上均为美国政府机构 / 国际科学组织公开数据成果，无版权限制。