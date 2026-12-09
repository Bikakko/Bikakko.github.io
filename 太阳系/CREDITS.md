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
| saturn_2k.jpg | Solar System Scope「2k_saturn」土星表面图（基于 NASA 影像数据），2048×1024。NASA 无土星本体全球等距柱状真彩色产品，故采用此合规源 | Solar System Scope (https://www.solarsystemscope.com/textures/) | CC-BY 4.0 |
| venus_2k.jpg | USGS Astrogeology「Venus Magellan Colorized Global Mosaic」雷达（SAR）地表反射率全球镶嵌。**金星被不透明云层包裹，光学相机拍不到地表，雷达是唯一权威全球地表产品**；USGS 为增强小尺度构造做了彩色化，**颜色为伪彩色而非真彩色**。经 USGS planetarymaps WMS（`/maps/venus/venus_simp_cyl_quads.map`，图层 `MAGELLAN_color`，SRS EPSG:4326）按 8 块 90°×90° 瓦片、每块 4096×4096（45.5 px/°）渲染后面积平均下采样至 2048×1024，未做人工调色。**渲染时叠加半透明程序化云层**（`bodies.js` 的 `cloudDeck`），以还原肉眼所见的云层外观 | NASA / JPL / USGS Astrogeology Science Center | 公有领域 (PD-USGov) |

## 土星环光学深度剖面（assets/data/saturn_ring_tau.csv）

Saturn ring tau(r): Voyager 1 RSS X-band occultation (1980-11-13), PDS VG_2803
(Showalter 2004), NASA Planetary Data System Ring-Moon Systems Node.

许可：NASA/PDS 公有领域（美国政府作品）；引用请求遵循 PDS 数据政策。
完整引用、测量方法（X 波段 3.6 cm，衍射校正）与处理文献
（Marouf/Tyler/Rosen 1986；Zebker/Marouf/Tyler 1985）见 CSV 头部注释。
由 `tools/bake_ring_profile.py` 确定性烘制为 `assets/solar/ring-profile.js`。

## 天体物理参数（assets/solar/bodies.js）

- 轨道：JPL SSD Approximate Positions of the Planets, Table 1（J2000 要素 + 每世纪速率）
- 月球位置：截断 ELP2000-82（Chapront-Touzé & Chapront 1983），按 Jean Meeus
  《Astronomical Algorithms》第 2 版第 47 章的表 47.A / 47.B（各 60 项）实现，
  见 `assets/solar/moon-ephemeris.js`；参考系转换用 IAU 1976 岁差
  （`assets/solar/ecliptic-precession.js`）。系数表与 astropy 5.3.4
  `coordinates/orbital_elements.py`（BSD-3-Clause）逐项核对一致。
- 平均半径 / 卫星数：NSSDCA Planetary Fact Sheets（卫星数为 2026-11 JPL 快照）；
  水星平均半径改用 IAU 2015 / JPL SSD Planetary Physical Parameters 的 2439.4 km
- 自转 / 极轴：IAU WGCCRE 2015 / NAIF pck00011.tpc
  （太阳 BODY10，行星 BODY199..BODY899，月球 BODY301 为 2009 IAU 值）；
  W 的周期项取 pck 的 `BODY*_NUT_PREC_PM`（水星、月球、火星非零），
  极轴周期项取 `BODY*_NUT_PREC_RA/DEC`（月球用 `BODY3_NUT_PREC_ANGLES`，
  火星用 `BODY4_NUT_PREC_ANGLES`；pck 中 RA/DEC/PM 三组长度可以不同，
  各自按下标对应 `ANGLES[i]`）
- 形状（赤道/极半径）：NAIF pck00011.tpc 三轴 RADII
- 太阳临边昏暗：Neckel & Labs 1994, Solar Physics 153, 91（可见光 550 nm 多项式 I(μ)/I(1)=0.30+0.93μ−0.23μ²）
- 太阳较差自转：Snodgrass & Ulrich 1990, ApJ 351, 309（光球恒星自转 ω(φ)=14.713−2.396sin²φ−1.787sin⁴φ °/天）
- 米粒组织尺度：米粒 ~1000 km、超米粒 ~30000 km（OpenStax Astronomy 15.1 / Las Cumbres Observatory）

太阳表面物理常数集中在 `assets/solar/solar-physics.js`，由 `tests/solar-physics.test.mjs` 锁定。

以上均为美国政府机构 / 国际科学组织公开数据成果，无版权限制。