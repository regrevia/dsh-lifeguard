# 字段映射：读数 → 上屏

| 上屏位置 | 来源字段 | 规则 |
| --- | --- | --- |
| 标题 | 固定文案 `内存构成` | 不放数字，数字全在右上角 |
| 右上角 | `state.heapMB / state.wallMB MB` + `state.pct` 决定环色 | tabular-nums，右对齐；不再重复合计 |
| 标题下第一行 | `state.lastCrash.{heapMB,ageMin,count}` | 有读数才出现；`count>1` 才拼 `N 次`；`ageMin` 走 `shortAge()` |
| 标题下第二行 | `state.trendMBPerMin` 与 `heapMB/wallMB` 算出的 `etaMin` | 只在 `etaMin<=60` 时出现，文案 `约 N 分钟后到满`；速率本身不上屏 |
| 行首 | `session.title \|\| session.project \|\| id.slice(0,8)` | 单行省略，`title` 属性给全文 |
| 行中列 | `session.estimateMB` | 定宽 58px 右对齐，已在表头声明估算，行内不再写「估」 |
| 行尾列 | `estimateMB / breakdown.estimatedMB` | 定宽 34px 右对齐，四舍五入到整数百分比 |
| 细条 | 同上占比 | 3px 高；≥85 红、≥70 琥珀、其余三级文字色 |
| 展开区 | `session.jobs[].status` + `job.retained` | `STATUS` 映射中文；`retained` 有值才拼 `输出 N` |
| 底注 | `breakdown.staleCount` | 为 0 不出现 |

删掉的三类：行内「估/估计」、标题下重述合计的折算说明、单列一行的「最近每分钟 +46 MB」。
