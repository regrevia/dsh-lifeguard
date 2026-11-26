# 审查：内存构成浮层（改前 → 改后）

证据：设计合同 `CONTRACT.md`、交互清单 `interaction-inventory.json`、字段映射 `field-mapping.md`、状态矩阵 `state-matrix.md`、改前截图 `webp 089b8379…`、改后截图 `shot-rows-2x.png`、视口 390/1440 `shot-narrow-390.png` / `shot-wide-1440.png`、构成指标 `runtime-metrics.json`。

## P0
无 P0 级发现。改后每一行都只承载必要信息，没有任何数字重复出现两次。证据：`shot-rows-2x.png` 逐行核对，7 行内只有名字 / 体积 / 占比三段，标题区只有总量一处。

## P1
1. 行内重复「估」：7 行各写一次 `估 615 MB` 形式，表头已声明整块是估计值。文案删除复测：删掉「估」后同一份数据重跑，用户决策（停哪个会话）完全不变 → 删除，位置 `client.js` 行 134 附近的 `detail` 构造。
2. 标题下重述合计：`按记录体积折算，估计合计 2.4 GB` 与右上角 `2950 / 20672 MB` 说同一件事，且两个数还不同源（折算值 vs 实测堆）。删除复测：删掉后总量信息仍由右上角一次给全 → 删除。
3. 单列速率行 `最近每分钟 +46 MB`：不给到满时间就只是噪音。改为条件化：只有 `etaMin<=60` 才出 `约 N 分钟后到满`，位置 `client.js` 注释行 block。

## P2
1. 底注 `另有 2380 个会话没打开，不占内存` 的前半句已被数字说明，后半句是实现解释。压到 `2380 个会话未加载`。
2. 标题与右上角读数原为 `flex` 两端对齐，数字列跨行不齐；改 `grid: minmax(0,1fr) auto` + `tabular-nums`。证据：client.js:145 附近 headStyle。
3. 行内体积 / 占比原为浮在行尾，没有共同列边；改三列定宽栅格 `minmax(0,1fr) 58px 34px`，`column-gap:10`。证据：client.js:75 三列 headStyle；实测 `NNN MB` 251→309、`NN%` 319→353 两档视口一致。

## 已验证
- 设计合同约束：只使用宿主 token，无新增配色/圆角/阴影/嵌套卡片。证据：`style-lint` 输出 `文字色 0 · 背景色 0 · 圆角 0 · 字号 0 · 阴影 0`。
- 交互清单：3 个动作（展开行、点外部关闭、Escape 关闭），无破坏性动作，`validate-interaction-inventory.mjs` valid (3 actions)。
- 字段映射与状态矩阵：11 个状态全覆盖，含 `sessions` 为空、`trend=0`、`staleCount=0`、`count<=1` 四种边界。
- 视口证据 390 / 1440 两档实测：`width` 分别为 390 与 1440，面板外宽恒为 346px，列边缘完全一致 —— `NNN MB` 在 251→309，`NN%` 在 319→353，条 33→353，标题读数右边缘 353。证据 `runtime-metrics.json`。
- 构成指标（390 与 1440 同值）：`headingCount 1 · secondaryCopyCount 24 · textActionCount 0 · iconOnlyActionCount 0 · surfaceCount 14 · pillCount 0 · dividerCount 0`。装饰胶囊与分割线均为 0。
- 文案删除复测：删掉行内「估」、标题下折算说明、速率行后，`content-fixture.json` 同一数据重跑，右上角总量、行序、占比、展开行为全部不变 → 三处删除均不改变决策。
- 排印与文案硬闸门：`ui-strings-lint` 对 `client.js` 0 命中；`zh-lint` 对 `client.js` 0 命中（0 error / 36 warning 全部落在 `index.js` 的 MCP 工具文档，属既有状态）；`detect.mjs` 无输出。
- 空转填充压力：标题下原本最多三行说明，现最多一行且条件化，`secondaryCopyCount` 收敛到 24（7 行 × 3 段数字 + 标题读数 + 底注）。副标题写法被拒绝：任何「按…折算」型副标题都在删除名单里。
- 文字按钮压力：面板内文本动作 0 个，全部交互靠整行按钮 + `aria-expanded`，不引入文字按钮或图标按钮混排。
- 装饰压力：拒绝条状图的渐变与光晕，细条为纯色 3px、2px 圆角，颜色只由占比阈值决定。

## 尚未验证
- 宿主浅色主题下次级文字的对比度：离线 harness 只用了深色 token 一组，需在真实宿主里切主题复核。
- 20 行以上长列表在 `max-height: min(420px,60vh)` 内的滚动手感，实测只到 7 行。
- 已安装副本与源文件的字节一致性只能在 `unlag_refresh` 后由用户界面确认；本次仅 `shasum` 比对。
