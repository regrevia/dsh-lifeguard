# 回滚证据

- 改动前原件：`client.js.before`（同目录），与线上 `0.7.11` 安装副本一致。
- 回滚一步：`cp docs/ui-guard/client.js.before ../../client.js && node --check ../../client.js`，再 `cp` 回 `~/.dsh/profiles/desktop/node_modules/dsh-lifeguard/client.js`，`unlag_refresh` 即可复原，不需要重启宿主。
- 本次只改 `client.js` 的渲染与文案，未动 `index.js`、`guard.mjs`、`lib/judge.mjs`、规则库与 profile 配置，宿主端行为不变。
- 无数据迁移、无存储写入：浮层只读 `/lifeguard/health` 与 `/lifeguard/breakdown`。
