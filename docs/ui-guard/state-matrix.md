# 状态矩阵

| 状态 | 触发 | 上屏 | 可做动作 |
| --- | --- | --- | --- |
| 未打开 | 内存环未点 | 只显示环与 `aria-label` | 点环打开 |
| 读数未到 | `health` 未返回 / `enabled:false` | 环灰、`内存读数还没到` | 点环打开，浮层内一行「读数还没到」 |
| 正常 | `pct < warn` | 环三级色，行按占比着色 | 展开行、关闭 |
| 警示 | `warn <= pct < critical` | 环琥珀 | 同上 |
| 危险 | `pct >= critical` | 环红；`约 N 分钟后到满` 出现（`etaMin<=60`） | 同上 |
| 会话为空 | `sessions.length === 0` | 单行「读数还没到」，无行、无底注 | 关闭 |
| 行可展开 | `session.jobs.length > 0` | 整行是按钮，`aria-expanded` | 点开/点收 |
| 行不可展开 | 无 job | 整行是 div，光标 default | 无 |
| 有未加载会话 | `staleCount > 0` | 底注 `N 个会话未加载` | 无 |
| 长列表 | 行数超屏 | 列表区 `max-height: min(420px,60vh)` 内滚动 | 滚动 |
| 关闭路径 | 点浮层外 / Escape | 浮层淡出 120ms | — |
