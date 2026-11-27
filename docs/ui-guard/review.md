# 审查：内存构成浮层（改前 → 改后）

证据：设计合同 `CONTRACT.md`、交互清单 `interaction-inventory.json`、字段映射 `field-mapping.md`、状态矩阵 `state-matrix.md`、改前截图 `shot-before.png`、视口 390/1440 `shot-narrow-390.png` / `shot-wide-1440.png`、构成指标 `runtime-metrics.json`、同值数据 `content-fixture.json`。

## P0

1. 窄窗右侧被裁：面板位置在挂载时算一次就固定，之后视口变窄（窗口缩放、分栏）不再重算，`left` 仍按旧宽度算出的值放，右侧越界并由 `overflow:hidden` 切掉半个字。证据：`client.js:114-124` 已改为 `setPos` + `resize` 监听 + `ResizeObserver(document.documentElement)`，挂载后立即同步一次；实测 1200→360 视口，右边缘从越界 2px 收敛到 `right 352 / vw 360`（`runtime-metrics.json` `overRightPx -8`）。
2. 定位基准被祖先的 `transform` 改写：浮层原渲染在输入框那一层的子树里，该层一旦带 transform，`position:fixed` 就相对它定位，整块往右偏；换宽度时同样跑偏。证据：`client.js:181-183` 改为 `createPortal(panel, document.body)`，宿主没暴露 `react-dom` 时回落到内联渲染，不抛错。

## P1

1. 标题右上角必须给分母：只写 `4261 MB` 时读者无法判断 4261 是多是少，分母 20672 决定「要不要现在停会话」这个动作，属后果类信息，不能删。改为 `4261 MB / 20672 MB`，堆值二级文字、分母三级文字拉开层级，全行 `tabular-nums` 右对齐。位置 `client.js:172`。
2. 标题下 `上次崩溃 3815 MB · 4 天前 · 31 次` 是历史事故记录，与当前各会话占用无可比关系，且把一屏最贵的一行让给了它。删除复测：同一份数据去掉该行后，行序、占比、展开行为、`etaMin` 条件行全部不变 → 删除。位置 `client.js:170` 附近 `notes` 构造。
3. 每行作业状态默认写「运行中」：运行中占绝对多数，属默认态，占字不传递信息。改为只在非运行态（已结束/已失败/已终止/已停止/正在停）出状态，运行中只留输出体积。位置 `client.js:93`。

## P2

1. 行尾原名与占比同色，两个数字列抢同一层级。改占比降为三级文字（`--dsw-alias-label-tertiary`），体积仍为二级；数字仍 `tabular-nums` 右对齐。位置 `client.js:80`。
2. 长会话名截断后无处可查。补 `title` 到名字上，悬停可读全名，不再塞副行。位置 `client.js:81`。
3. 面板带 1px 边框但宽度按内容盒算，窄档会多吃 2px。补 `box-sizing: border-box`，实测外宽恒为 344px（比例尺内 `PANEL_WIDTH 344`）。位置 `client.js:179`。

## 已验证

- 窄档不再越界：视口 390 / 360 / 300 三档实测右边缘分别为 `360`、`352`、`292`，越界量 `-30 / -8 / -8 px`；300 档面板自动收窄到 284px。证据：`runtime-metrics.json`。
- 两档视口构成一致：390 与 1440 的 `panelWidth 344 · textNodeCount 24 · secondaryCopyCount 23 · surfaceCount 14 · pillCount 0 · dividerCount 0`；比上一版少 1 段文字（删掉崩溃记录行）。证据：`runtime-metrics.json`。
- 文案只剩标签/值/动作/后果四类：标题 1、右上角堆读数 1、每行 3 段（名字、体积、占比）、底注 1（`2380 个会话未加载`）。副标题、说明句、实现解释均为 0。
- 数字不重复：整块只出现一处堆总量、一处每行体积、一处占比；`estimatedMB` 与 `wallMB` 不再同屏并列，避免两个不同源的总量互相打架。
- 只使用宿主 token：`--dsw-alias-label-*`、`--dsw-alias-specific-menu`、`--dsw-radius-md/sm`、`--dsw-elevation-prominent`；无新增配色/圆角/阴影/嵌套卡片/渐变文字。证据：`style-lint` 对 `client.js` 输出 `文字色 0 · 背景色 0 · 圆角 0 · 字号 0 · 阴影 0`。
- 交互清单仍为 3 个动作（展开行、点外部关闭、Escape 关闭），无破坏性动作；`validate-interaction-inventory.mjs` 通过（3 actions）。
- 排印与文案硬闸门：`ui-strings-lint` 对 `client.js` `error 0 · warn 0`（15 条可见串）；`zh-lint` 对 `client.js` `0 error / 0 warning`。
- 文案删除复测：删掉行内「估」、崩溃记录行、默认「运行中」三处后，`content-fixture.json` 同一数据重跑，行序、占比、展开行为、`etaMin` 条件行全部不变 → 决策不变。证据：`client.js:93`。
- 构成压力量化指标：`secondaryCopyCount 23 · surfaceCount 14 · pillCount 0 · dividerCount 0`，390 与 1440 同值，较上一版 24 少一行。证据：`runtime-metrics.json`。
- 空白填充压力：任何「按…折算」型副标题都在删除名单里，删掉后总量仍由右上角一次给全 → 副标题删除。证据：`client.js:170` 旁的 `notes` 数组现只剩两条条件行。
- 文字按钮压力：面板内文本动作 0 个、图标按钮 0 个，交互全走整行按钮 + `aria-expanded`，不引入文字按钮与图标混排，故拒绝加「展开全部」类文字按钮。证据：`interaction-inventory.json` 3 个动作。
- 装饰压力：拒绝条状图的渐变与光晕，细条为纯色 3px、2px 圆角，颜色只由占比阈值决定。证据：`client.js:60` 附近 `Ring` ；

- 关闭路径：`Escape` 与点外部都在 `document` 捕获阶段监听，portal 到 body 后仍生效（监听挂在 document，不依赖子树）。

## 尚未验证

- 宿主真实输入框那一层的 `transform` 情况只能靠 portal 兜底，未在运行中的宿主里直接复现原始偏移；本条依据是 `client.js:181-183` 的渲染位置与窄档实测数字。
- `ResizeObserver` 只观察 `documentElement`；若宿主把对话区放进独立滚动容器而窗口尺寸不变，分栏变化不一定触发重算。需要在真实宿主里拖一次分栏确认。
- 浅色主题下次级/三级文字对比度：离线 harness 只跑深色 token 一组。
- 列表滚动（`max-height: min(420px,60vh)`）手感实测只到 7 行，20 行以上未跑。
