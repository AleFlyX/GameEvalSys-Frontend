# GameEvalSys · 项目评分系统前端

[![Vue 3](https://img.shields.io/badge/Vue-3-287E60?style=flat-square&logo=vuedotjs&logoColor=white)](package.json)
[![Vite 7](https://img.shields.io/badge/Vite-7-6451BD?style=flat-square&logo=vite&logoColor=white)](vite.config.js)
[![Node.js 24](https://img.shields.io/badge/Node.js-24-397333?style=flat-square&logo=nodedotjs&logoColor=white)](.nvmrc)
[![MIT License](https://img.shields.io/badge/license-MIT-374151?style=flat-square)](LICENSE)

GameEvalSys 用于课程项目评审。学生可以提交作业、参与互评和查看成绩，教师可以建立评分标准、审阅附件并导出统计结果。本仓库包含 **Vue 单页应用**和独立的 **Node.js 上传网关**。账号、权限、评分和成绩由 Java 后端管理。

[快速开始](#快速开始) · [Java 后端](https://github.com/vanishingblank/GameEvalSys-Backend) · [上传网关](upload-bff/README.md) · [开发文档](docs/dev/README.md) · [系统架构](ARCHITECTURE.md) · [部署](deploy/README.md)

## 可以做什么

| 使用者 | 常用操作 |
| --- | --- |
| 学生 | 查看可提交的项目，上传项目文件和答辩材料，查看已确认的成绩。从首页打开分给自己的互评任务 |
| 评审员 | 在获分配的项目中逐项打分，查看作业和附件，保存评分草稿、打回作业或确认成绩 |
| 管理员 | 导入班级名单，给学生分组，选择评分方式和项目评审员。传统项目仍可使用小组库与评审团 |
| 超级管理员 | 管理菜单、查看服务监控，配置 AI 模型、限额与各项功能开关 |

AI 辅助功能默认关闭。启用后，教师可以编辑标准草稿、查看作业参考分和依据、复核互评结果或生成统计报告。**作业成绩由教师确认后才对学生可见。**

教师可以在「新增项目」里选班、分组并预览评分任务。发布后，学生通过普通账号提交作品，并在启用互评时评价其他组。受邀评审员从评分工作台进入对应项目。班级模式需要配套后端和 V12 数据库迁移。

## 快速开始

推荐使用 [Node.js 24](.nvmrc) 和 npm，与前端 CI 保持一致。以下命令从本仓库根目录执行。主应用和上传网关各有一份锁文件，分别安装依赖。

### 1. 启动页面

```bash
npm ci
npm run dev
```

打开 [http://localhost:5173/login](http://localhost:5173/login)。端口被占用时以 Vite 输出为准。默认配置已经包含开发代理，可以直接打开登录页和[关于页](http://localhost:5173/about)。

### 2. 登录并核对菜单

按[后端仓库](https://github.com/vanishingblank/GameEvalSys-Backend)的「快速开始」启动 Java 服务，并使用首次初始化的管理员账号登录。若在功能分支上联调，先确认两个仓库都已切换到配套版本。完成滑块验证后，页面会加载用户信息与菜单。[Mock 数据](mock) 只覆盖部分请求，完整登录需要后端。

| 浏览器请求 | Vite 开发代理 | 什么时候需要 |
| --- | --- | --- |
| `/api/v1/auth/me` | `http://localhost:8080/auth/me`，去掉 `/api/v1` | 登录、菜单、评分和统计 |
| `/api/upload/direct` | `http://localhost:3001/api/upload/direct`，保留前缀 | 上传新附件 |

登录后，在浏览器网络面板确认 `/api/v1/auth/me` 和 `/api/v1/auth/routes` 都返回业务码 `200`。菜单按当前身份加载，后端负责角色和资源归属校验。

### 3. 启用作业上传（可选）

在另一个 Bash 终端执行。以下示例假设已在同一台机器上按后端快速开始生成 `signing.env`。使用其他配置时，按[网关启动说明](upload-bff/README.md#本地启动)设置服务端环境变量。

```bash
cd upload-bff
npm ci
source "$HOME/.config/gameeval/signing.env"
npm run dev
```

在新终端执行 `curl -fsS http://localhost:3001/readyz`，预期 HTTP 200。再用一份合成作业验证上传、正式提交和授权下载。[上传时序图](upload-bff/FLOW.md)说明了直传、断点续传和回执的处理过程。

- **密钥**　网关的 `JWT_SECRET` 和 `FILE_RECEIPT_SECRET` 要分别与 Java 端一致。二者独立生成。只向网关加载签名配置，数据库凭据留在 Java 端。
- **本地附件**　网关默认写入 `upload-bff/uploads/`。将 Java 的 `AI_SUBMISSION_UPLOAD_DIR` 指向同一目录并授予只读访问。即使关闭 AI，下载也要读取原文件。
- **对象存储**　切换私有 S3 桶或 RustFS 时，先让 Java 能读取新旧文件，再启用网关写入。`/readyz` 不检查桶权限，见[存储配置](upload-bff/README.md#文件存储)。

## 从新建项目到公布成绩

1. **配置项目**　管理员创建评分标准，按分类添加指标，再创建项目并分配评审。需要学生互评时，在首次评分前保存完整名单。
2. **提交作业**　项目文件必交。教师可将答辩材料设为必交、选交或不收取。上传完成后，学生还要点击提交，由 Java 保存记录。允许重交时，新提交替换整份作业，选交材料留空会清除旧引用。
3. **审阅与确认**　教师在「作业评分」中查看附件和评分依据，按指标修改草稿，再确认最终分。小组互评和个人作业评分分别记录。

## 本地配置

开发覆盖项写入 `.env.development.local`。修改后重启 Vite。生产构建会把 `VITE_*` 写入客户端资源，修改这些变量后需要重新构建。**不要把数据库口令、签名密钥或模型服务密钥写入前端变量。**

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api/v1` | Java API 请求前缀 |
| `VITE_UPLOAD_BASE_URL` | `/api/upload` | 上传请求前缀 |
| `VITE_DIRECT_UPLOAD_LIMIT` | `10485760` | 直传上限，单位为字节（10 MiB） |
| `VITE_UPLOAD_CHUNK_SIZE` | `4194304` | 分片大小，单位为字节（4 MiB），不能超过网关限制 |
| `VITE_UPLOAD_MERGE_TIMEOUT` | `300000` | 合并请求超时，单位为毫秒 |
| `VITE_USE_MOCK` | `false` | 在开发环境启用部分模拟接口 |

地址转发见 [vite.config.js](vite.config.js)，其他开关见[环境变量模板](.env.template)和[上传实现](src/pages/normal/submission/transferSubmissionFile.js)。浏览器中的实验性 [Page Agent](docs/dev/page-agent.md) 与后端 AI 评分分别配置。

## 开发与测试

| 任务 | 命令 |
| --- | --- |
| 检查代码风格，不自动修复 | `npm run lint:check` |
| 运行 Vitest | `npm run test:unit` |
| 依次执行 ESLint、Vitest 和生产构建 | `npm run quality:check` |
| 生成 `deploy/dist/` 并在本机预览 | `npm run build && npm run preview` |
| 单独检查上传网关的语法、风格和测试 | `cd upload-bff && npm run quality:check` |

新增页面时，在 [src/pages](src/pages) 实现视图，在 [routeMap.js](src/router/routeMap.js) 注册组件，再让后端菜单下发相同的 `componentCode`。请求封装放在 [src/api](src/api)，可独立测试的业务规则放在 [src/domain](src/domain)。更多入口见[开发文档](docs/dev/README.md)。

[前端 CI](.github/workflows/ci.yml) 使用根目录的锁文件，上传网关需要单独检查。提交变更前请阅读[开发约定](AGENTS.md)，并按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md)记录验证结果、风险和回滚方式。

## 部署与排障

| 部署方式 | 适用场景 | 上传支持 |
| --- | --- | --- |
| [deploy/manual](deploy/manual/README.md) | 从源码构建页面和网关 | 含上传网关和 `/api/upload/` 代理 |
| [deploy/cd](deploy/cd/README.md) | 手动部署经过校验的 CI 静态产物 | 需另行部署和代理上传网关 |

两套模板共用宿主机端口 `8999` 和前端容器名。请二选一。当前自托管 runner 已停用，自动 CD 和通过工作流回滚均不可用。源码部署还需核对[网关镜像的 Node 版本](deploy/manual/README.md#构建与运行)。发布前请阅读[回滚手册](docs/operations/release-rollback.md)。

| 现象 | 先检查什么 |
| --- | --- |
| 登录后又回到登录页 | 检查刷新请求是否携带 HttpOnly Cookie。经代理的路径应为 `/api/v1/auth/refresh`。本地 HTTP 与正式 HTTPS 的 Cookie 配置见后端 README |
| 业务页出现 403 或 404 | 核对 `/auth/me`、`/auth/routes` 和组件码。仅在刷新深层链接时报 404 时，检查 Nginx 的 SPA 回退 |
| 上传成功但找不到作业 | 核对 `POST /api/v1/submissions` 是否成功。只有上传回执时，作业尚未正式提交 |
| 上传返回 HTML 或 503 | 检查代理是否命中网关，再检查 `/readyz`、目录权限、回执签名配置和存储连通性 |
| 需要关联前后端日志 | 从主 API 的响应头获取 `X-Request-Id`，按[请求排查指南](docs/dev/request-id.md)定位 |

## 许可证

本仓库采用 [MIT License](LICENSE)。
