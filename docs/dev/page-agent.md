# 实验性 Page Agent 隔离说明（G07 / Issue #25）

> 适用范围：`src/domain/pageAgent/config.js`、`src/domain/pageAgent/lifecycle.js`、`src/composables/usePageAgent.js`、`src/layouts/MainLayout.vue`、`src/layouts/components/side-bar/index.vue`、`src/router/routeMap.js`、`src/router/modules/testRoutes.js`、`src/test/pages/agent.vue`。
> 最后核对：2026-12-24（评审缺陷修复：取消在途初始化、stop/dispose 释放、show 抛错清理）。

## 1. 默认状态与开关

Page Agent 是**实验性、默认关闭**的功能：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `VITE_ENABLE_PAGE_AGENT` | 未设置 / `false` | 仅当值为字符串 `"true"` 时视为开启；`"1"`、`"TRUE"`、`"yes"` 等一律关闭 |
| `VITE_PAGE_AGENT_BASE_URL` | 空 | Page Agent 服务端点，**无源码默认值**；仅开关开启时使用，必须为 `http(s)` URL |
| `VITE_PAGE_AGENT_API_KEY` | 空 | 仅从环境变量读取；不提交真实密钥；为空时不传 `apiKey` |
| `VITE_PAGE_AGENT_MODEL` | `qwen3.5-plus` | 可选模型名 |

`.env.template`、`.env.development`、`.env.production` 均已显式写入 `VITE_ENABLE_PAGE_AGENT=false` 与空端点占位。所有 `VITE_*` 在构建期注入，修改后必须重新构建。

**可用条件**：`VITE_ENABLE_PAGE_AGENT === "true"` **且** `VITE_PAGE_AGENT_BASE_URL` 为合法 `http(s)` URL。任一不满足时：

- 管理端侧边栏不渲染“使用PageAgent”入口（展开/折叠态均不渲染）
- `test-agent` 测试路由不注册（即使 `VITE_SHOW_TEST_ROUTES=true`）
- `usePageAgent().show()` 直接返回 `false`，不动态 import `page-agent`、不构造实例、不显示面板、不发起外部请求
- `src/test/pages/agent.vue` 即使被直接访问也只显示“未启用”提示，不加载 `page-agent`

## 2. 隔离实现

- **无静态导入**：`usePageAgent.js` 不再 `import { PageAgent } from 'page-agent'`，只在用户显式点击入口后执行 `await import('page-agent')`；关闭状态下首屏与主布局不会加载该依赖。
- **构建期裁剪**：`usePageAgent.js` / `agent.vue` 在动态 import 前直接判断 `import.meta.env.VITE_ENABLE_PAGE_AGENT === 'true'`；生产默认关闭时 `npm run build` 仅生成空 `vendor-page-agent-*.js`（0 kB），`page-agent` 代码不进入产物，也不会加载该 chunk；开启构建时才打入实际依赖。
- **无硬编码端点/密钥**：已移除历史测试端点与 `apiKey: "NA"`；端点、API Key、模型全部从 env 读取，源码不内置外部地址。
- **入口可见性**：`canShowPageAgentEntry({ isAdmin })` = 当前用户为管理员（`admin`/`super_admin`）且 Page Agent 可用；侧边栏据此渲染入口。
- **异常隔离**：动态 import、构造、面板显示、`stop()`/`dispose()`/`panel.dispose()`、指令执行均独立 `try/catch`，失败只 `console.warn` 并返回 `false`，不抛出到主业务/路由；`panel.show()` 抛错时会立即释放已创建实例，初始化/显示失败后可再次点击重试。
- **并发与取消**：`show()` 并发调用共享同一次初始化 Promise，不会重复构造/显示；初始化带代际标记，`close()` 发生在动态 import 期间时本次初始化被取消，迟到的初始化不再构造或显示面板；`close()` 之后再次 `show()` 会发起新的初始化，旧初始化结果被丢弃（不会覆盖新状态）；`agent.vue` 同样对在途初始化去重并支持卸载取消。
- **生命周期与释放**：`close()` 递增代际、清空在途初始化引用并将 `agent` 置空，然后对已创建实例依次安全调用 `stop()`（中止在途任务、清理高亮与 mask）、`dispose()`（终止实例；page-agent 1.6.2 的 `dispose()` 会派发 `dispose` 事件，Panel 监听后自行销毁）并显式兜底调用 `panel.dispose()`（幂等：移除监听、清理定时器、移除 DOM）；任一步抛错只告警并继续后续清理，不向外抛出。`MainLayout.vue` 在 `onBeforeUnmount` 调用 `close()`，因此任务运行中关闭面板或离开主布局会中止任务并释放实例/面板，避免残留 DOM/监听；`agent.vue` 在 `onUnmounted` 取消在途初始化并同样走 `stop()`/`dispose()`/`panel.dispose()` 释放。
- **不注册全局快捷键/全局事件**：项目代码不注册 Page Agent 全局快捷键、不挂载隐藏面板、不在应用启动时创建实例；只有用户点击入口后才会创建面板（库自身在实例化时的行为见第 4 节风险）。
- **不自动执行写操作**：项目不会自动启动 Agent 或自动提交表单；指令由用户在面板中主动输入/触发（测试页仅自动显示面板，不自动执行指令）。
- **不污染主业务**：Page Agent 与评分、项目、路由、会话缓存无数据耦合；关闭时不进入主包首屏执行路径。

## 3. 受控环境启用步骤

1. 在本地/受控环境的 `.env.development` 或 `.env.production.local`（不提交）设置：
   ```dotenv
   VITE_ENABLE_PAGE_AGENT=true
   VITE_PAGE_AGENT_BASE_URL=https://<your-page-agent-endpoint>
   VITE_PAGE_AGENT_API_KEY=<仅受控环境使用的密钥>
   VITE_PAGE_AGENT_MODEL=qwen3.5-plus
   ```
2. 重新构建/启动：`npm run build` 或 `npm run dev`。
3. 使用管理员账号登录，侧边栏出现“使用PageAgent”；测试页入口需同时设置 `VITE_SHOW_TEST_ROUTES=true`。
4. 验证外部端点与数据范围已获授权；不要在生产构建默认开启。
5. 关闭：删除上述配置或设 `VITE_ENABLE_PAGE_AGENT=false` 后重新构建；无需改代码或依赖。

## 4. 已知风险与后续评估

以下来自 `docs/dev/dependency-audit.md`（2026-12-23 审计，批 1 后仍未处理）：

- **依赖版本**：当前 `page-agent@1.6.2`，审计建议升级到 `1.12.4` 并显式处理 `zod`（peer，当前 `4.3.6`，存在 high DoS，建议 `4.6.7`）。本轮 G07 **不升级/不删除依赖**，留待单独批次验证 PageAgent UI/API 兼容性。
- **外部数据流**：Page Agent 会把当前页面信息/任务指令发送到 `VITE_PAGE_AGENT_BASE_URL` 配置的服务；仅在受控环境、经授权且不涉及真实敏感数据时启用。不要在生产默认开启，不要把真实密钥提交到仓库或文档。
- **第三方库行为**：`page-agent` 1.6.2 在实例化/显示面板时可能自行注册全局监听、渲染 DOM 或发起请求；这些行为只会在显式开启并点击入口后发生，但无法由本项目完全审计。升级到 1.12.4 后需重新评估其全局副作用、权限与数据流。
- **端点/密钥配置**：`VITE_*` 为构建期变量，会被写入构建产物；不要把生产密钥放进前端构建。仅使用受控代理端点或临时/受限凭据，并在受控环境启用。
- **入口权限**：仅管理员可见，但前端入口隐藏不是安全边界；真正的端点鉴权/数据权限由 Page Agent 服务与网络策略控制。
- **历史遗留死代码（非阻塞）**：`src/router/modules/testRoutes.js` 当前未被任何模块 import，实际测试路由注册在 `src/router/routeMap.js`（按 `VITE_SHOW_TEST_ROUTES` 与 Page Agent 可用性筛选）；因此 `testRoutes.js` 中的 `meta.roles` 修改无运行时效果。本次修复保留该文件不做重构，待后续路由清理批次统一处理。

## 5. 测试与验证

- `src/domain/__tests__/pageAgent/pageAgentIsolation.test.js`：默认/非法开关解析、缺端点/非法 URL 不启用、管理端入口可见性、关闭时不动态 import/不构造/不显示面板、开启时按 env 懒加载与复用实例、并发 `show()` 共享初始化、初始化期间 `close()` 取消与 close 后重新 `show()`、构造完成但显示前被 `close()`（重入）时释放实例、`panel.show()` 抛错时释放实例并可重试、已激活实例再次 `show()` 抛错时释放、`close()` 中 `stop()`/`dispose()` 抛错的异常隔离、`releasePageAgent` 对空实例/缺失方法的安全兜底、构造异常隔离与重试、无 API Key 不传 `apiKey`、`MainLayout` 在 `onBeforeUnmount` 调用 `close()` 的源码契约（单测环境无 DOM，行为由 `usePageAgent` 用例覆盖）。
- `src/domain/__tests__/pageAgent/pageAgentRoutes.test.js`：`test-agent` 路由在关闭/缺端点/未开测试路由时不注册，开启且配置合法时注册。
- 手工验证（受控环境）：关闭构建下打开管理员侧边栏无入口、Network 无外部请求、控制台无 page-agent 加载；开启后点击入口仅按配置端点初始化，关闭面板/离开布局后任务中止且实例/面板释放（DOM 与监听不残留）；初始化进行中关闭/离开布局后不再弹出面板。

## 6. 回退

- 最快回退：`VITE_ENABLE_PAGE_AGENT=false`（或删除 env）并重新构建；入口、测试路由、动态加载均消失，无数据迁移。
- 代码回退：`usePageAgent.js` 恢复为不加载/不显示即可；`page-agent` 依赖仍保留在 `package.json`（本任务不修改依赖），后续可按审计结论决定升级或移除。
