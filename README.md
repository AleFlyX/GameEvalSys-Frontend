# 课题项目打分系统前端

![Vue](https://img.shields.io/badge/Vue-3.5.48-42B883?style=flat-square&logo=vuedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7.3.8-646CFF?style=flat-square&logo=vite&logoColor=white)
![Element Plus](https://img.shields.io/badge/Element%20Plus-2.14.10-409EFF?style=flat-square&logo=element&logoColor=white)
![Pinia](https://img.shields.io/badge/Pinia-3.0.4-F7DF1E?style=flat-square&logo=pinia&logoColor=black)
![Node](https://img.shields.io/badge/Node-%5E20.19.0%20%7C%7C%20%3E%3D22.12.0-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-black?style=flat-square)

基于 Vue 3 + Vite + Pinia + Element Plus 的课题项目打分管理前端，支持多角色权限控制、动态菜单/路由、项目管理、作业提交、评审打分与统计分析。

架构细节见 [ARCHITECTURE.md](ARCHITECTURE.md)，发布与回滚见 [docs/operations/release-rollback.md](docs/operations/release-rollback.md)。

## 功能概览

- 登录与会话：JWT access token + `sid` 会话标识；统一会话模块 `src/domain/auth/session.js` 负责读写/旧 key 迁移/会话代际/多标签同步；登录后调用 `GET /auth/me` 水合 profile；access token 过期时用 `sid` + HttpOnly refresh Cookie 调 `/auth/refresh` 单飞刷新并重试原请求；刷新失败会清理会话、Store、动态路由与菜单缓存并引导重新登录
- 动态路由与菜单：业务路由由后端 `GET /auth/routes` 下发，前端通过 `src/router/routeMap.js` 的 `componentCode -> 组件` 白名单映射页面；菜单按身份缓存到 `menuTree:v2:<role>:<id>`（TTL 24h、版本 2、旧 `menuTree` 迁移一次），登出/会话失效时卸载已注入路由并清空缓存；后端不可用时用当前身份缓存回退
- RBAC 权限控制：支持 `super_admin`、`admin`、`scorer`、`normal` 四类角色；路由按 `meta.roles` 与 `meta.permissionCodes`（any）/`permissionCodesAll`（all）校验，权限来自 `/auth/me` 水合的 profile，要求权限但用户权限为空时拒绝；前端仅做页面访问控制，后端仍是授权权威
- 管理功能：用户管理、评审队伍管理、项目管理、项目受审队伍管理、打分标准管理、菜单管理（含 SQL 预览）、在线用户管理
- 超级管理员可在「AI 配置」按业务设置输出 Token 上限和超时，分别限制课程简述和作业材料长度。「填入推荐值」只更新待保存表单中的限制与后台任务租约，保留密钥、开关及每日预算。保存前请核对报告与作业租约均至少比各自的超时长 5 秒。旧后端只显示共享输出上限和超时。
- 业务功能：项目打分、打分标准/记录缓存、平台统计、项目统计、作业提交（大文件分片上传）
- 缓存与诊断：`scoreStore`/`projectStore` 按会话身份隔离、登出/切换/多标签退出清理、失败不写坏缓存，请求在途期间身份变化后旧身份响应不得写入当前身份缓存；主 axios 实例携带 `X-Request-Id` 并在错误日志/提示中输出请求 ID；拦截器对旧身份请求的晚到 HTTP/网络/业务错误跳过通用提示（仍保留日志与 requestId，见 [docs/dev/app-cache.md](docs/dev/app-cache.md)、[docs/dev/request-id.md](docs/dev/request-id.md)）
- 实验功能：Page Agent 默认关闭，仅受控环境通过 `VITE_ENABLE_PAGE_AGENT=true` + 合法端点开启（见 [docs/dev/page-agent.md](docs/dev/page-agent.md)）
- 监控：`super_admin` 可查看服务器监控与在线用户（SSE 实时流 + 降级轮询）
- 上传网关：`upload-bff/` 独立 Node/Express 服务，负责分片/直传、合并落盘、鉴权、限流与文件回执
- 部署支持：本地开发代理、Nginx 历史路由兼容、CI 构建产物 + `deploy/cd`（静态前端 + Nginx）与 `deploy/manual`（容器内构建 + 上传 BFF）两种 Docker Compose 部署

## 技术栈

- Vue 3、Vue Router 4、Pinia、Element Plus
- Axios、ECharts、xlsx、spark-md5、page-agent
- Vite 7、ESLint 9 + Prettier、Vitest
- Node.js `^20.19.0 || >=22.12.0`（仓库 `.nvmrc` 为 `24`；CI 使用 Node 24，实测 Node 24.24.0/npm 11.21.3 与 Node 26.13.1/npm 12.2.3 均通过全部门禁，见 [docs/dev/ci-baseline.md](docs/dev/ci-baseline.md)）

## 运行要求

- Node.js：`^20.19.0 || >=22.12.0`（推荐使用 `.nvmrc` 中的 Node 24；Node 24/26 均已实测通过，见 `docs/dev/ci-baseline.md`）
- npm：与 Node 配套的 npm（锁文件以 `npm ci` 为准）

## 快速开始

### 1. 安装依赖

```bash
npm ci
```

本地调试也可用 `npm install`，但依赖变更后请同步提交 `package-lock.json`。

### 2. 启动开发环境

```bash
npm run dev
```

默认端口 `5173`，并会自动打开浏览器。开发代理（见 `vite.config.js`）：

- `/api/v1` → `http://localhost:8080`（转发时去掉 `/api/v1` 前缀，对应 Java 后端）
- `/api/upload` → `http://localhost:3001`（对应 `upload-bff`，本地需另行启动）

开启 mock（可选）：在本地 `.env.development.local`（已被 `.gitignore` 忽略）设置 `VITE_USE_MOCK=true`，mock 数据位于 `mock/`。

### 3. 生产构建

```bash
npm run build
```

构建输出目录为 `deploy/dist`（见 `vite.config.js`）。`deploy/dist` 被 `.gitignore` 忽略，不提交到版本库。

如需本地生成/校验构建元数据（CI 会执行）：

```bash
npm run ci:write-build-meta   # 写入 deploy/dist/build-meta.json
npm run ci:verify-build-meta  # 校验 build-meta.json 与 git HEAD 一致
```

### 4. 预览构建结果

```bash
npm run preview
```

### 5. 代码检查、测试与格式化

```bash
npm run lint:check      # ESLint 检查（不修改文件，CI 门禁）
npm run test:unit       # Vitest 非交互运行（vitest run）
npm run quality:check   # lint:check + test:gate + build（提交前推荐）
npm run format          # Prettier 格式化 src/
```

`npm run lint` 会带 `--fix` 自动修复；`npm run test:gate` 与 `test:unit` 等价（`vitest run`）。

### 6. 本地运行上传 BFF（可选）

```bash
cd upload-bff
npm ci
cp .env.example .env   # 已被 .gitignore 忽略；按需填写，至少为回执签发配置 FILE_RECEIPT_SECRET（>=32 字符）
npm run dev            # 默认 3001；生产可用 npm start
npm test               # node --test
npm run quality:check  # 语法检查 + ESLint + 测试
```

上传页面为 `/normal/submission`（`normal-submission` 静态兜底路由；实际菜单/权限以后端下发为准）；完整流程见 `upload-bff/FLOW.md`。

## 环境变量

在项目根目录参考 `.env.template`；已跟踪的 `.env.development`、`.env.production` 仅保留非敏感默认值。需要覆盖某个 mode 的默认值时使用 `.env.<mode>.local`（如 `.env.production.local`，优先级高于 `.env.<mode>`）；其他本地值可放 `.env.local`，上传 BFF 的密钥放 `upload-bff/.env`。上述本地文件均已被 `.gitignore` 忽略。**不要提交任何真实密钥、token 或生产地址**。

| 变量名 | 说明 | 默认值 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Java 接口基础路径 | `/api/v1` |
| `VITE_UPLOAD_BASE_URL` | 上传 BFF 基础路径 | `/api/upload` |
| `VITE_SHOW_TEST_ROUTES` | 是否注册测试页面 `componentCode`（`true` 启用） | `false` |
| `VITE_USE_LOCAL_ROUTE` | 历史本地路由兼容开关；业务路由始终以后端 `/auth/routes` 为准 | `false` |
| `VITE_DELAY_REQUEST` | 请求前延迟 5 秒（`true` 启用，仅调试） | `false` |
| `VITE_USE_MOCK` | 启用 `mock/` 与 mock 插件（`true` 启用） | `false` |
| `VITE_DEV_DEBUG_ENABLED` | `v-dev` 调试元素总开关 | `false`（`.env.development` 为 `true`） |
| `VITE_DIRECT_UPLOAD_LIMIT` | 直传阈值（字节） | `10485760` |
| `VITE_UPLOAD_CHUNK_SIZE` | 分片大小（字节） | `4 * 1024 * 1024` |
| `VITE_UPLOAD_MERGE_TIMEOUT` | 合并请求超时（毫秒） | `5 * 60 * 1000` |
| `VITE_ENABLE_PAGE_AGENT` | 实验性 Page Agent 开关（仅字符串 `"true"` 开启；默认关闭，生产不得默认开启） | 未设置 / `false` |
| `VITE_PAGE_AGENT_BASE_URL` | Page Agent 服务端点（仅开关开启时使用，无源码默认值；必须为 `http(s)` URL） | 空 |
| `VITE_PAGE_AGENT_API_KEY` | Page Agent API Key（仅受控环境从 env 注入，不提交真实密钥） | 空 |
| `VITE_PAGE_AGENT_MODEL` | Page Agent 模型名 | `qwen3.5-plus` |

说明：`.env.template` 已列出 `VITE_API_BASE_URL`、`VITE_SHOW_TEST_ROUTES`、`VITE_USE_LOCAL_ROUTE`、`VITE_DELAY_REQUEST`、`VITE_USE_MOCK` 与 Page Agent 四项；`VITE_UPLOAD_*`/`VITE_DEV_DEBUG_ENABLED` 未在模板中时使用代码默认值或本地值。所有 `VITE_*` 都在构建期注入，**修改后必须重新构建**；部署配置（nginx/Docker env）的变量见 [deploy/README.md](deploy/README.md)。Page Agent 开关/端点/风险说明见 [docs/dev/page-agent.md](docs/dev/page-agent.md)。

## 路由与权限

### 公共路由

由 `src/router/modules/publicRoutes.js` 定义：

- `/login` 登录页
- `/about` 关于页
- `/403` 无权限页
- `/404` 未找到页
- `/` 主布局（`MainLayout`，重定向 `/home`）；其中 `/home` 与 `/normal/submission` 预置为 `staticFallback` 兜底路由，可被后端同路径路由覆盖

### 业务路由（后端下发）

业务路由主定义已迁移到后端 `GET /auth/routes`，前端不再维护完整的 `normalRoutes` / `adminRoutes` / `superAdminRoutes` 静态模块。`src/router/routeMap.js` 只保留 `componentCode -> 本地组件` 白名单（完整表见 [ARCHITECTURE.md](ARCHITECTURE.md) 第 5.6 节）。

`docs/dev/routes4.json` 中的示例（**实际路径以 `GET /auth/routes` 为准**）：

| 示例路径 | componentCode | 页面 |
| --- | --- | --- |
| `/home` | `normal-home` | 首页 |
| `/scoring`、`/scoring/:projectId` | `normal-scoring-list`、`normal-project-scoring` | 打分项目列表、项目打分 |
| `/normal/submission` | `normal-submission` | 提交作业（静态兜底/可被后端覆盖） |
| `/admin/project`、`/admin/project/edit/:id` | `admin-project-list`、`admin-project-edit` | 项目管理、编辑项目 |
| `/admin/user` | `admin-user` | 用户管理 |
| `/admin/reviewer-group`、`/admin/reviewer-groups/add`、`/admin/reviewer-groups/edit/:id` | `admin-reviewer-group`、`admin-reviewer-group-upsert` | 评审队伍管理/编辑 |
| `/admin/scoring-stds` | `admin-scoring-stds` | 打分标准 |
| `/admin/project-groups` | `admin-project-group` | 项目受审队伍管理 |
| `/admin/statistic/platform` | `admin-statistic` | 平台统计 |
| `/admin/project/statistic`、`/admin/project/statistic/:projectId` | `admin-project-statistic`、`admin-project-statistic-detail` | 项目统计与详情 |
| `/super-admin/menu` | `super-menu-management` | 菜单管理 |
| `/super-admin/monitor/server`、`/super-admin/monitor/online` | `super-monitor-server`、`super-monitor-online` | 服务器监控、在线用户 |

不在上表的 `componentCode`（如 `admin-submission`、`scoring-submission`）同样存在于 `routeMap.js`，由后端按菜单下发决定实际路径。

### 动态路由加载流程

1. 登录成功后（`src/pages/public/login/LoginPage.vue` → `userStore.login`）：`POST /auth/login` 写入会话 → `ensureProfile({ force: true })` 调 `GET /auth/me` 水合角色/权限并回写 `userInfo` → `fetchAndInjectBackendRoutes(router)` 拉取 `GET /auth/routes`，按当前身份写入菜单缓存 `menuTree:v2:<role>:<id>`，将后端节点转换为 `RouteRecord` 并注入 `mainLayout` 下，再跳转 `redirect` 或 `/home`。若 profile 失败会停留在登录页并提示；若路由接口失败，本次登录会提示“动态路由加载失败，请稍后重试”。
2. 刷新页面或直接访问深链接时，全局守卫（`src/router/index.js`）在 `routesReady` 为假且存在 token 时注入动态路由：优先请求后端；合法空数组（`[]`）视为成功（清理旧菜单缓存、写入当前身份空树、不注入业务路由，深链接落 `/404`）；请求失败/非数组时才用当前身份缓存 `bootstrapRoutesFromStorage` 回退。若当前命中 404，会重入原路径以匹配新注入的路由。
3. 每次导航由 `resolveAuthAccess` 校验 `meta.requireAuth`、`meta.roles` 与权限规则：未登录跳 `/login`；受保护路由先水合 profile，加载失败跳 `/403`；角色/权限不足跳 `/403`。公开路由不触发 `/auth/me`。
4. 登出、401 刷新失败、跨标签外部退出等会话清理路径会调用 `resetDynamicRouteState()`：卸载已注入动态路由、恢复被覆盖的静态 fallback、清空 `menuTree`/`routesReady` 与全部身份菜单缓存。

### 角色与权限语义

- 角色：`super_admin`、`admin`、`scorer`、`normal`。
- `meta.roles`：为空放行；否则要求用户角色（profile 的 `roles`，回退 `[role]`）与要求有交集；路由角色可为字符串或数组；用户角色缺失/为空时拒绝。
- 权限规则：`meta.permissionCodes`（或 `meta.permissions`）为 any（任一命中）；`meta.permissionCodesAll`（或 `meta.permissionsAll`）为 all（全部命中）；两组同时存在需同时满足。要求为空放行；要求非空但用户权限为空/未水合时拒绝。
- 权限来源：`/auth/me` 返回的 profile（`permissions` 或 `permissionCodes`），登录后与受保护路由首次访问时水合；`profileStatus` 为 `loading` 时等待，`failed` 时受保护路由跳 `/403`（公开页仍可访问）。`/auth/routes` 返回的 `permissionCodes`/`roles` 仍用于单条路由限制；注意当前转换器只透传这两个字段，未生成 `permissionCodesAll`/`permissionsAll`，all 语义需后端/转换器后续扩展。
- 以上为前端页面访问控制；接口授权始终以后端为准，浏览器本地缓存（菜单/路由）不是安全边界。详见 [ARCHITECTURE.md](ARCHITECTURE.md) 第 5.5 节。

### 与后端 B05 权限对齐（前端注意项）

后端 B05（RBAC 权限矩阵与会话安全审计，后端仓库 `GameEvalSys-Backend/docs/security/rbac-matrix.md`）落地后，前端需遵守以下契约：

- **项目详情 `GET /projects/{id}` 归属校验**：仅管理员（`admin`/`super_admin`）或被分配到该项目的 `scorer` 可读取；普通用户、未分配的 scorer 直接按 ID 访问会被后端拒绝（业务 `code=403/404`）。前端只在已授权项目上下文调用（列表/打分页通过 `/projects/authorized`、`/projects/{id}/groups`、`/projects/{id}/records` 等）；不要用前端路由/缓存替代后端归属校验。
- **admin 创建 `super_admin`**：后端返回 **HTTP 200 + 业务 `code=400`**（“无权创建超级管理员”），前端按业务错误提示并保留在表单；`src/components/business/user/user-form/UserForm.vue` 与 `src/pages/admin/user/components/UserMultiAddForm.vue` 中的 `super_admin` 选项**暂时保留**（未按登录角色隐藏），管理员提交会被后端拒绝。后续应隐藏/禁用该选项或给出明确提示（列为已知项）；用户列表的角色筛选保留 `super_admin` 仅用于筛选。
- **会话踢下线**：`admin` 可访问 `/admin/online-users/**`、`/admin/sessions/**` 并踢普通用户及其他 `admin` 的会话，但**不可踢 `super_admin` 会话**（`kick`/`kick-all` 接口会被后端拒绝）；前端在线用户/会话页面当前挂在 super-admin 菜单（`super-monitor-online`），若后续向 admin 开放入口需处理该限制与错误提示。
- **Token 轮换与刷新失败**：刷新成功后**旧 access token 立即失效**（服务端拉黑旧 `jti`），前端必须使用新 token 重试/替换本地存储；刷新失败为 **HTTP 200 + 业务 `code=401`**（清除 refresh Cookie；缺参数等为业务 400），前端按刷新失败清理会话并跳登录。严格单次 refresh 轮换（旧 refresh 重放撤销整个会话），多标签并发刷新可能触发重登；前端已有 `refreshPromise` 单飞与 session 跨标签同步，但跨标签无共享刷新锁，属后端已接受风险。
- **其他管理约束**：`admin` 不可修改/删除 `super_admin`，不可删除其他 `admin` 或自己，不可修改自己的角色；`/admin/menus/**`、`/admin/monitor/**`、`/actuator/**` 仅 `super_admin`；`/admin/sessions/**`、`/admin/online-users/**`、`/admin/users/**` 等管理接口由后端强制角色限制。安全层 403（HTTP 403）与业务层 403（HTTP 200 + `code=403`）并存，均由现有拦截器提示（旧身份请求跳过通用提示，见“接口约定”）。

### 新增页面

1. 在 `src/pages/` 实现页面。
2. 在 `src/router/routeMap.js` 注册 `componentCode -> () => import(...)`。
3. 在后端菜单管理中使用相同 `componentCode` 下发路由（路径、`roles`/`roleCodes`、`permissionCodes` 由后端提供）。
4. 未命中的 `componentCode` 会使用 `NotFound` 兜底组件，并在控制台输出含 `componentCode`/`menuCode`/`routeName`/`path` 的诊断告警、在路由 `meta` 标记 `unknownComponent`；不要在前端重新添加静态业务路由。

## 接口约定

- 前缀：`/api/v1`（`VITE_API_BASE_URL`）；经 Vite/nginx 代理或 `rewrite` 去掉前缀后转发给 Java 后端。
- 认证头：`Authorization: Bearer <token>`（access token 存于 `localStorage.accessToken`，兼容旧 key `token`）。
- 统一响应结构：

```json
{
  "code": 200,
  "message": "操作成功",
  "data": {}
}
```

前端已在 `src/utils/request.js` 中完成：

- 请求拦截：自动注入 token、GET 请求附加 `_t` 防缓存参数
- 请求 ID：为每个逻辑请求生成/携带合法 `X-Request-Id`（`[A-Za-z0-9._-]{8,64}`，优先 `crypto.randomUUID()`）；重试（401 刷新后重放、同会话 token 轮换）沿用同一 ID，`/auth/refresh` 使用独立 ID；响应/错误优先读取响应头 `X-Request-Id`（大小写兼容），未回写时回退前端生成值
- 响应拦截：`code === 200` 返回响应；同身份业务错误统一提示并 reject（旧身份请求跳过通用提示，仍 reject 原业务载荷）；`Blob` 响应直接返回
- 401 处理：存在 `sid` 且非 `/auth/login`、`/auth/refresh`、`/auth/logout` 时，使用独立 `refreshClient`（`withCredentials: true`）调用 `POST /auth/refresh`（请求体仅 `{ sid }`，refresh token 由 HttpOnly Cookie 携带）；并发 401 复用同一刷新 Promise（按会话 epoch 区分），成功后同步 localStorage/Store/请求头并重试原请求最多一次；刷新失败清理会话、Store、动态路由与菜单缓存并弹窗引导重新登录。退出/切换后的晚到 401 或刷新响应会被静默丢弃；HTTP 200 但业务 `code !== 200`（含登录密码错误的 `code=401`）只按业务错误提示，不触发刷新/清理
- 刷新契约（与后端 B05 对齐）：刷新成功后**旧 access token 立即失效**（服务端拉黑旧 `jti`），前端必须用新 token 重试/替换本地存储；刷新失败（会话/令牌/用户失效）为 **HTTP 200 + 业务 `code=401`**（清除 refresh Cookie），`/auth/refresh` 由 raw `refreshClient` 发出，`doRefreshToken` 对任何非 200 业务码均按刷新失败处理并清理会话；严格单次 refresh 轮换，旧 refresh 重放会撤销整个会话
- 同身份请求的 HTTP 错误：`403`/`404`/`400`/`500` 分别按后端 `message` 或对应默认文案提示并追加 `（请求 ID: <id>）`，其他 HTTP 状态码走 `default` 分支（后端 `message` 或 `error.message`/“请求出错，请稍后重试”）；网络错误同样携带请求 ID；登录 401、业务错误与重登弹窗保持既有精确文案，requestId 记录在控制台日志与 `error.requestId`
- 旧身份请求静默（Issue #44）：请求拦截器记录发起请求的 `_authToken`/`_authSid`/`_sessionEpoch`；响应到达时按与 401 相同的会话变更判定 `sid 变化 || (epoch 变化 && 发起时 token 未变)` 识别旧身份（退出/切换账号/多标签切换），该请求的 HTTP 非 401 错误（`400/403/404/500` 及 `default` 其他状态码）、网络错误与 HTTP 200 业务 `code !== 200` 均跳过通用 `message.error`，仍保留脱敏错误日志、`requestId` 并 reject 原错误/原业务 `res`（不改为 `SESSION_SUPERSEDED`），由页面层既有发起身份校验静默。同会话跨标签 token 轮换时 storage 同步可能使 epoch 递增，但 sid 未变且发起时 token 已变化，不属于旧身份，仍按同身份提示；缺少 `_sessionEpoch` 的 config 不做旧身份判断。同身份提示文案、requestId 与错误契约不变
- 诊断日志：错误日志只输出 `requestId/method/path/status/code/message` 白名单字段，不记录 token、Cookie、请求体或完整响应体；排查流程与后端 CORS/日志契约见 [docs/dev/request-id.md](docs/dev/request-id.md)

认证接口（`src/api/user.js`，均经主 `service`）：

| 接口 | 用途 |
| --- | --- |
| `POST /auth/login` | 登录，返回 `token`、`sid`、`expireTime`、`userInfo` |
| `POST /auth/refresh` | 刷新 access token（`{ sid }` + refresh Cookie） |
| `POST /auth/logout` | 退出登录 |
| `GET /auth/me` | 当前用户 profile（`id`、`role`、`roles`、`permissions` 等），供 `userStore.ensureProfile()` 水合 |
| `GET /auth/routes` | 当前用户动态路由/菜单树 |
| `GET /auth/sessions/me` | 我的会话列表（已封装） |
| `GET /admin/online-users`、`GET /admin/online-users/overview` | 管理端在线用户列表/概览 |
| `POST /admin/sessions/{sid}/kick`、`POST /admin/users/{userId}/kick-all`、`GET /admin/sessions?userId=` | 会话管理 |

`/auth/me` 由 `userStore.login()`（强制）和受保护路由守卫（`ensureProfile()`）调用；公开路由不会触发。`/auth/me` 返回 401 会清理会话；业务/网络错误保留 token 但标记 `profileStatus='failed'`，受保护路由跳 `/403`。

上传接口由独立客户端调用 BFF（默认 `/api/upload`）：前端封装使用 `POST /session`、`GET /check`、`POST /chunk`、`POST /direct`、`POST /merge`；`fileReceipt` 由 direct/merge 响应返回（BFF 另提供 `POST /receipt` 用于单独换取/复用回执）；文件落盘后由前端调用 Java `POST /submissions` 完成业务提交。详见 `upload-bff/README.md`、`upload-bff/FLOW.md` 与 [ARCHITECTURE.md](ARCHITECTURE.md) 第 8 节。

监控接口（`src/api/monitor.js`，独立 axios 实例，不弹全局错误）：`GET /admin/monitor/dashboard` 等聚合/分项接口，SSE 通过 `GET /admin/monitor/stream?accessToken=<token>` 建立连接；nginx 对该路径单独关闭代理缓冲（见 `deploy/*/nginx.conf`）。详见 `docs/dev/frontend-monitoring-guide.md`。

## 项目结构

```text
.
├─ src
│  ├─ api                  # 接口封装（user/menu/project/scoring/submission/statistic/monitor 等）
│  ├─ assets               # 全局样式与静态资源
│  ├─ components           # common 通用组件、business 业务组件、icons
│  ├─ composables          # useLoading/useTheme/useMessage/usePageAgent 等
│  ├─ directives           # v-dev 调试指令
│  ├─ domain               # auth 会话/权限/守卫决策、dynamicRoutes 路由转换/状态/菜单缓存、menu 菜单规则、__tests__
│  ├─ layouts              # MainLayout、侧边栏、顶栏、PagePanel
│  ├─ pages                # public / normal / admin / super-admin / scoring 页面
│  ├─ router               # 公共路由、动态路由注入、componentCode 白名单
│  ├─ stores               # Pinia 模块（user/theme/loading/score/project）
│  ├─ test                 # Vitest setup 与测试辅助页面
│  └─ utils                # request.js、ConfirmBox、chunked-upload 等
├─ upload-bff              # 独立上传网关（Node/Express，端口 3001）
├─ deploy
│  ├─ cd                   # CI 产物 + Nginx 部署（不构建前端、不含 BFF）
│  ├─ manual               # 容器内构建前端 + 上传 BFF 的完整部署
│  ├─ dist                 # 本地/CI 构建输出（gitignored）
│  └─ runner-permission-guide.md
├─ scripts/ci              # build-meta 写入/校验、CD 来源校验脚本
├─ docs                    # 开发/架构/运维/测试文档（发布/回滚手册位于 docs/operations/）
├─ mock                    # mock 数据（VITE_USE_MOCK=true）
├─ public                  # 静态文件
├─ .github                 # workflows、PR 模板、AI 指令
└─ .env.*                  # 环境变量模板（真实 .env、upload-bff/.env 不提交）
```

## 构建、CI/CD 与部署

- 生产构建：`npm run build` → `deploy/dist`；构建产物是静态文件（`index.html` + `assets/`），不包含后端地址。
- CI（`.github/workflows/ci.yml`）：在 PR / `main` push / 手动触发时执行 `npm ci`、`lint:check`、`test:gate`、`build`；仅非 PR 且 `ref == refs/heads/main` 时写入/校验 `build-meta.json` 并上传 `build-output` artifact（保留 30 天；PR 不产生可部署产物）。
- CD（`.github/workflows/cd.yml`）：目标行为是仅可信仓库 `AleFlyX/GameEvalSys-Frontend` 的 `main` push 成功 CI run（或 `main` 上的手动触发）可部署；由 self-hosted runner 检出目标 `head_sha`、下载对应 run 的 artifact 到 `deploy/cd/dist`、校验 `git HEAD == build-meta.json.commitSha == run head_sha` 后执行 `docker compose up -d --build --remove-orphans`，再校验容器 revision 标签并写部署记录（Step Summary + `/opt/gameevaluate-cd/deploy-history/`）；`workflow_dispatch` 输入 `run_id`/`commit_sha` 用于手动部署与回滚。
  - **当前状态：self-hosted runner 已废弃、暂无替代 runner，CD 当前不可执行**（自动 CD 与 `workflow_dispatch` 会排队，且未在真实 runner 验证）。当前发布/回滚请走手工 `deploy/cd` + 已验证 CI artifact 或 `deploy/manual`，步骤见 [docs/operations/release-rollback.md](docs/operations/release-rollback.md)；CD 恢复前置见 `docs/dev/ci-cd-alignment.md`。
  - 最终触发条件、变量与命令以 `.github/workflows/*.yml`、`scripts/ci/` 与 `docs/dev/ci-*.md` 为准。
- 发布/回滚手册：[docs/operations/release-rollback.md](docs/operations/release-rollback.md)（兼容关系、回滚目标、演练步骤与发布检查清单）。

### 部署方式（二选一，不能在同一宿主机并行）

两种 deploy 目录共用镜像名 `gameevaluate-frontend:latest`、容器名 `gameevaluate-frontend` 与宿主机端口 `8999`，不要同时启动。

**A. `deploy/cd`（CI 产物 + Nginx）**

前置：`deploy/cd/dist` 已由 CI/人工放置（含 `index.html` 与 `assets/`）；宿主机已有 `/opt/gameevaluate-cd/.env`（从 `deploy/cd/.env.template` 复制并按要求调整）。

```bash
cd deploy/cd
docker compose up -d --build --remove-orphans
```

- 宿主机 `8999 -> 8080`；Nginx 将 `/api/v1/` 重写后转发到 `NGINX_BACKEND_UPSTREAM`（模板默认 `http://host.docker.internal:8899`），SSE `/api/v1/admin/monitor/stream` 单独关闭缓冲。
- 该目录**不包含** `upload-bff`，也没有 `/api/upload/` 代理；需要作业上传时请使用 `deploy/manual` 或另行部署/代理 BFF。

**B. `deploy/manual`（容器内构建 + upload-bff）**

```bash
cd deploy/manual
cp .env.template .env   # 按需修改 Nginx、Java 后端、BFF 与 FILE_RECEIPT_SECRET 等配置
docker compose up -d --build --remove-orphans
```

- 前端容器构建阶段执行 `npm ci` 与 `npm run build`；宿主机 `8999 -> 80`。
- 同时启动 `gameevaluate-upload-bff`（宿主机 `3001 -> 3001`），Nginx 将 `/api/upload/` 代理到 BFF；`client_max_body_size 600m`。
- 上传文件/临时分片持久化到 `gameevaluate-upload-data`、`gameevaluate-upload-temp` 卷；`.env` 同时提供 Nginx 与 BFF 变量。
- `deploy/manual/.env.template` 目前缺少 `FILE_RECEIPT_SECRET` 等回执变量；未配置（>=32 字符）时上传合并/直传会在签发回执阶段返回 503，部署时请补充（详见 `deploy/manual/README.md`）。

更细的变量、目录说明与回滚步骤见 [deploy/README.md](deploy/README.md)、[deploy/cd/README.md](deploy/cd/README.md)、[deploy/manual/README.md](deploy/manual/README.md) 与 [docs/operations/release-rollback.md](docs/operations/release-rollback.md)。

## 开发约定

- 主架构规范见 [docs/basic/frontend-architecture-standard.md](docs/basic/frontend-architecture-standard.md)；当前实现说明见 [ARCHITECTURE.md](ARCHITECTURE.md)。
- API 调用统一放在 `src/api`，页面中不直接写裸 Axios；上传/监控独立实例也封装在 `src/api` 内。
- 业务路由只来自后端 `GET /auth/routes`，新增页面在 `src/router/routeMap.js` 注册 `componentCode`；角色/权限码透传后端字段，不在前端按路径推断。
- 业务公共组件优先沉淀到 `src/components/business`，通用逻辑优先沉淀到 `src/composables`，纯规则/转换放 `src/domain` 并补测试。
- 提交前运行 `npm run quality:check`；PR 使用 `.github/PULL_REQUEST_TEMPLATE.md`（摘要、测试结果、风险、回滚、关联 Issue、UI 截图要求）。
- Agent 约束见 [AGENTS.md](AGENTS.md)：禁止操作生产数据、禁止触发自动部署；不要提交凭据/真实用户数据。

## 常见问题

1. **接口 401 / 登录失效**
   - 检查 `localStorage.accessToken`（或旧 `token`）与 `sid` 是否存在；确认 refresh Cookie 未被浏览器/代理丢弃（刷新接口需要 `withCredentials` 且同源/正确 CORS）。
   - 检查后端 `/auth/login`、`/auth/refresh` 是否可用；刷新失败会清理本地认证并跳转登录。
   - 若刷新成功但页面仍失效，检查请求是否带了新 token、`refreshPromise` 是否与退出/重登竞态（会话 epoch 不一致时会丢弃旧响应）。
2. **刷新页面 404 或业务页空白**
   - 检查 nginx 是否配置 `try_files $uri $uri/ /index.html;`（本仓库两套 nginx 均已配置）。
   - 检查 `GET /auth/routes` 是否返回菜单树、当前身份菜单缓存 `menuTree:v2:<role>:<id>` 是否被清空/过期/损坏、后端 `componentCode` 是否在 `src/router/routeMap.js` 中注册（未命中会落到 404 兜底并输出诊断告警）。
   - 检查登录用户是否有对应 `roles`/`permissionCodes`；无权限会被守卫重定向 `/403`。若 `/auth/me` 失败（业务/网络错误），受保护路由也会跳 `/403` 并提示“无法加载用户权限信息，请稍后重试”，公开页仍可访问；401 则清理会话回登录页。
3. **回滚后出现旧资源/白屏或 MIME 错误**
   - 确认 `deploy/cd/dist/index.html` 与 `assets/` 来自同一构建；nginx 对缺失的 `/assets/*` 会回退到 `index.html`（返回 200、`text/html`），不能只看状态码，需比对内容与资源 hash（见 `docs/operations/release-rollback.md`）。
   - 客户端需强刷/清理缓存，或确认 CDN/反向代理未缓存旧 `index.html`。
4. **上传返回 503 或失败**
   - `FILE_RECEIPT_SECRET` 未配置或少于 32 字符时，BFF 签发回执会返回 503 `FILE_RECEIPT_SECRET_INVALID`；检查 `deploy/manual/.env` 或 `upload-bff/.env`。
   - 检查 BFF 是否运行（`GET /health`、`GET /readyz`）、`UPLOAD_DIR`/`TEMP_DIR` 是否可写、Nginx 是否代理 `/api/upload/`（仅 `deploy/manual` 有）。
5. **本地跨域**
   - 开发环境使用 `vite.config.js` 的 `server.proxy`，无需在组件中处理跨域；生产由同源 nginx 代理。
6. **`npm ci` 失败**
   - 使用 `.nvmrc` 对应 Node/npm 与最新 `package-lock.json`；干净环境 `npm ci` 的可复现性说明与实测记录见 `docs/dev/ci-baseline.md`。
7. **CD 一直排队 / 不执行**
   - 当前 self-hosted runner 已废弃、暂无替代，`cd.yml` 触发后不会执行；请改用手工 `deploy/cd` + 已验证 CI artifact 或 `deploy/manual`（见 `docs/operations/release-rollback.md` 第 0/4/5 节），不要反复触发 `cd.yml`。
8. **登录后提示“获取用户权限信息失败”或直接 403**
   - 检查 `GET /auth/me` 是否可用、用户是否有有效权限；业务/网络错误时 token 会保留但 `profileStatus='failed'`，可 `refreshProfile()`、刷新页面或重新登录恢复；401 会清理会话回登录页。
9. **需要定位某次请求 / 用户反馈错误**
   - 从错误提示或浏览器控制台 `[request] ... failed { requestId: "..." }` 获取请求 ID；HTTP 传输/网络错误的 toast 直接带 `（请求 ID: <id>）`，登录/业务错误/重登弹窗的 requestId 在控制台日志与 `error.requestId`。
   - 后端日志按 MDC `requestId` 检索；跨域部署需确认 CORS 允许请求头并暴露响应头 `X-Request-Id`。详见 [docs/dev/request-id.md](docs/dev/request-id.md)。

## 已知项与后续跟进

以下为当前已知、尚未在本仓库修复的项（不在本次文档任务改动范围）：

1. **admin 用户表单仍显示 `super_admin` 选项**：`src/components/business/user/user-form/UserForm.vue`、`src/pages/admin/user/components/UserMultiAddForm.vue` 未按登录角色隐藏该选项；admin 提交会被后端以 HTTP 200 + `code=400` 拒绝。后续应在 UI 隐藏/禁用或给出明确提示；后端已兜底，不构成提权。
2. **`upload-bff/README.md` 落后于代码**：`/session`、`/receipt`、回执签发等已实现，但 README 的“当前状态/接口”仍写“暂未完成”；以 `upload-bff/src/routes/`、`upload-bff/.env.example` 与 [ARCHITECTURE.md](ARCHITECTURE.md) 第 8 节为准。
3. **`src/router/modules/testRoutes.js` 未被引用**：`router/index.js` 未引入该文件，且其引用的 `@/test/pages/uploadFile.vue` 不存在；测试组件实际通过 `routeMap` 在 `VITE_SHOW_TEST_ROUTES=true` 时注册。建议清理或修复。
4. **`deploy/manual/.env.template` 缺少回执变量**：未包含 `FILE_RECEIPT_SECRET`、`FILE_RECEIPT_TTL_SECONDS`、`FILE_RECEIPT_ISSUER`、`FILE_RECEIPT_AUDIENCE`；按模板启动时 direct/merge 签发回执会返回 503 `FILE_RECEIPT_SECRET_INVALID`。部署前须在宿主机 `.env` 补充（`FILE_RECEIPT_SECRET` ≥32 字符，只放宿主机/密钥管理）；建议后续在模板中补占位符。
5. **CD 当前不可执行**：self-hosted runner 已废弃、暂无替代；`cd.yml` 保留为将来配置且未在真实 runner 验证。当前发布/回滚走 `docs/operations/release-rollback.md` 的手工 `deploy/cd`（已验证 artifact）或 `deploy/manual`；恢复 runner 前不要触发 `cd.yml`（历史 queued run 处理见发布手册第 0 节）。
6. **缓存边界（G05 已更新）**：`scoreStore`/`projectStore` 已按会话身份隔离，登出/`clearUserStore`/多标签外部退出会清空内存与全部已登记用户缓存持久化 key；`guest` 与用户命名空间严格分离，`pending-user` 仅内存；失败不写坏缓存；请求在途期间若会话身份变化（退出/切换/多标签外部退出/重新登录），旧身份响应不得写入当前身份缓存（`fetchScoreStandard`/`fetchProjectDetails` 晚到响应按 `SESSION_SUPERSEDED` 丢弃）。缓存为明文 localStorage，后端授权仍是唯一安全边界；`monitor`/`upload` 独立客户端与页面局部状态不在该缓存清单内；页面局部内存缓存（如 `useScoringList` 的 `completionRateCache`）不持久化但按身份隔离；评分页直连请求（`useScoringList`、`useGroupScoringRecords`，含 `useScoringList.fetchScoringOverview`）在写回前校验发起身份，旧身份成功响应不覆盖当前页面数据，旧身份失败不再提示；拦截器同时跳过旧身份请求的非 401/业务错误通用提示。其他页面（如 `HomePage`、评分提交页 `scoring/submission`、`normal/submission`、`admin/*`、`super-admin/*` 等）直连请求未捕获发起身份，旧身份成功写回与页面/调用方自身错误提示不在此静默口径内（拦截器仅跳过自身通用 toast）。详见 [docs/dev/app-cache.md](docs/dev/app-cache.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md) 第 7.4、11 节。
7. **Page Agent 实验功能（G07）**：默认关闭，需 `VITE_ENABLE_PAGE_AGENT=true` 且配置合法 `VITE_PAGE_AGENT_BASE_URL` 才启用；管理端入口仅管理员可见，测试路由需同时开启 `VITE_SHOW_TEST_ROUTES=true`。`page-agent@1.6.2` 与 `zod` 的审计风险未在本轮升级处理；启用前需确认端点与数据授权，不要在生产默认开启。详见 [docs/dev/page-agent.md](docs/dev/page-agent.md)。
8. **请求 ID 覆盖范围（G06-F）**：主 `src/utils/request.js` 与 `refreshClient` 已接入 `X-Request-Id`；`src/api/monitor.js`、`src/api/submission.js` 上传客户端尚未接入。后端 filter/CORS/MDC 由并行任务 `backend-obs` 实现，合并后需联调确认 CORS 暴露响应头与日志检索。详见 [docs/dev/request-id.md](docs/dev/request-id.md)。

## 相关文档

- [ARCHITECTURE.md](ARCHITECTURE.md) — 分层、目录职责、路由权限、会话请求、状态缓存、上传与部署拓扑
- [AGENTS.md](AGENTS.md) — 工程规范、测试/构建命令、提交/PR 与 Agent 安全约束
- [docs/operations/release-rollback.md](docs/operations/release-rollback.md) — 构建产物/部署配置兼容关系、回滚与隔离演练步骤、发布检查清单
- [docs/dev/frontend-release.md](docs/dev/frontend-release.md) — F01–F02 发布工程对齐记录、已实测命令与已知限制
- [docs/dev/app-cache.md](docs/dev/app-cache.md) — G05 前端用户缓存清单/身份隔离/TTL/失效/清理与已知边界
- [docs/dev/page-agent.md](docs/dev/page-agent.md) — G07 Page Agent 开关、默认状态、隔离实现、风险与回退
- [docs/dev/request-id.md](docs/dev/request-id.md) — G06-F 请求 ID 契约、CORS、日志脱敏、排查流程与限制
- [deploy/README.md](deploy/README.md)、[deploy/cd/README.md](deploy/cd/README.md)、[deploy/manual/README.md](deploy/manual/README.md)
- [docs/basic/frontend-architecture-standard.md](docs/basic/frontend-architecture-standard.md)、[docs/basic/api-call.md](docs/basic/api-call.md)、[docs/basic/课题项目打分系统 - 前端项目说明.md](docs/basic/课题项目打分系统%20-%20前端项目说明.md)
- [docs/dev/README.md](docs/dev/README.md)、[docs/dev/router.md](docs/dev/router.md)、[docs/dev/dynamic-route-plan.md](docs/dev/dynamic-route-plan.md)、[docs/dev/frontend-monitoring-guide.md](docs/dev/frontend-monitoring-guide.md)
- [docs/refactor/frontend-auth-session-upgrade.md](docs/refactor/frontend-auth-session-upgrade.md)、[docs/refactor/refresh-token-httponly-cookie-migration.md](docs/refactor/refresh-token-httponly-cookie-migration.md)
- [upload-bff/README.md](upload-bff/README.md)、[upload-bff/FLOW.md](upload-bff/FLOW.md)
- `.github/PULL_REQUEST_TEMPLATE.md`

## 路由迁移说明（2026-05-28）

自 2026-05-28 起，仓库已调整路由加载策略：前端不再维护完整的业务路由静态模块（`normalRoutes`/`adminRoutes`/`superAdminRoutes`），业务路由由后端接口 `GET /auth/routes` 提供。前端仅保留：

- `publicRoutes`（登录、404、403、about、layout 基础路由及静态兜底）
- `routeMap`（`componentCode -> 本地组件` 映射表）
- `src/domain/dynamicRoutes/`（转换、菜单状态与持久化）
- `src/router/permission.js`（拉取、回退与注入）

对接要点：

1. 后端实现 `GET /auth/routes`，返回当前用户可访问的菜单/路由树（字段参考 `docs/dev/routeTemplate.json`、`docs/dev/dynamic-route-plan.md`）。
2. 前端在登录成功后（先 `/auth/me` 水合 profile，再拉取 `/auth/routes`）或刷新时守卫触发拉取并注入路由；菜单树按身份持久化到 `localStorage["menuTree:v2:<role>:<id>"]`（TTL 24h、版本 2），转换器为 `src/domain/dynamicRoutes/dynamicRouteConverter.js` 的 `convertBackendNodes`，注入/卸载逻辑位于 `src/router/permission.js`（`injectRoutes`、`resetInjectedRoutes`、`bootstrapRoutesFromStorage`、`fetchAndInjectBackendRoutes`）。
3. 新增页面时：在前端实现页面并在 `src/router/routeMap.js` 注册 `componentCode`，然后在后端菜单管理使用相同 `componentCode` 下发。后端未提供的 `roles`/`permissionCodes` 不会被前端按路径推断。
4. 如后端路由暂时不可用，刷新时会回退到当前身份的菜单缓存（校验身份/版本/TTL）；登录成功后首次拉取失败会提示“动态路由加载失败，请稍后重试”；后端返回合法空数组视为成功（不回退旧路由，深链接落 `/404`）。生产环境应以后端为唯一业务路由来源，避免双数据源与刷新 404 问题。
