# 真实入口

1. 宿主加载插件 `dsh-lifeguard`，`client.js` 末尾 `__ModuleLoader__.load({ factory })` 注册。
2. `Health()` 组件挂在宿主状态栏的内存环槽位；每 2s `fetch('/lifeguard/health', { cache:'no-store' })`。
3. 点环 → `button.current.getBoundingClientRect()` 作为锚点 → `open:true` → 触发 `fetch('/lifeguard/breakdown')`。
4. `Panel()` 以 `position:fixed` 贴锚点下方渲染 `role="dialog" aria-label="内存构成"`，本文件描述的就是它。
5. 关：浮层外 `mousedown`（捕获阶段）或 `Escape`。

复现方式（不依赖宿主）：`/tmp/panel-harness.html` 用宿主 token 变量 + `content-fixture.json` 的同一份数据，直接调 `__DEF__.factory(resolve)` 挂载，390 / 1440 两个宽度截图为 `shot-narrow-390.png` / `shot-wide-1440.png`。
