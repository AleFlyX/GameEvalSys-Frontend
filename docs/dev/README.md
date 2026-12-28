# GameEvalSys 前端开发指南

[项目首页](../../README.md) · [架构说明](../../ARCHITECTURE.md) · [上传网关](../../upload-bff/README.md) · [发布与回滚](../operations/release-rollback.md)

首次运行请按项目首页配置前端和 Java 服务。只有需要上传文件时才需要启动本仓库内的 `upload-bff`。前端开发不需要执行 SQL，数据库初始化和升级由配套后端仓库的 `docs/operations/database-migration.md` 说明。

## 从任务找到代码

| 我要做什么 | 从哪里开始 | 需要注意什么 |
| --- | --- | --- |
| 新增页面或处理菜单 404 | [动态路由指南](router.md) · [组件映射](../../src/router/routeMap.js) | 核对 `GET /auth/routes` 返回的 `componentCode` 和映射表，未知组件会显示 404 |
| 排查登录、刷新或权限错误 | [会话管理](../../src/domain/auth/session.js) · [路由守卫](../../src/router/index.js) · [请求拦截器](../../src/utils/request.js) | 分别检查 HTTP 状态和业务 `code`，用[请求 ID](request-id.md) 关联服务端日志 |
| 修改评分标准、项目打分或学生互评 | [评分规则](../../src/domain/scoring/) · [互评名单](../../src/domain/peerRoster.js) · [评分页面](../../src/pages/normal/scoring/) | 项目详情和评分按会话身份缓存，切换账号后需丢弃旧响应，见[缓存说明](app-cache.md) |
| 调整作业提交或重交 | [上传时序图](../../upload-bff/FLOW.md) · [文件传输](../../src/pages/normal/submission/transferSubmissionFile.js) · [上传状态](../../src/stores/modules/submissionUploadStore.js) · [提交参数](../../src/domain/submissionFiles.js) | 先取得文件回执，再向 Java 提交整份作业。重交时未附的选交材料会被移除 |
| 修改教师评分与附件下载 | [作业评分页](../../src/pages/scoring/submission/index.vue) · [评分规则](../../src/domain/submissionGrading.js) · [下载校验](../../src/domain/submissionDownload.js) | 按提交版本核对附件和评分草稿。保存草稿与确认成绩使用不同接口 |
| 调整 AI 配置 | [超管页面](../../src/pages/super-admin/ai-settings/) · [配置接口](../../src/api/aiSettings.js) | 评分辅助由 Java 服务配置。浏览器端的 [Page Agent](page-agent.md) 是独立实验功能，默认关闭 |
| 修改主题或系统监控 | [主题同步](../../src/composables/useTheme.js) · [颜色变量](../../src/assets/main.css) · [监控接口](../../src/api/monitor.js) | 切换明暗主题时同时检查图表和普通组件，监控接口使用独立请求客户端 |

## 验证与发布

从前端仓库根目录执行，前提是相应目录已用 `npm ci` 安装依赖。

| 范围 | 命令或手册 |
| --- | --- |
| 只测作业相关文件 | `npm run test:unit -- submission` |
| 前端检查、测试与构建 | `npm run quality:check`，产物在 `deploy/dist/` |
| 上传网关的语法、ESLint 与测试 | `npm --prefix upload-bff run quality:check`，独立于前端检查 |
| 核对 CI 产物与版本 | [CI 工作流](../../.github/workflows/ci.yml) · [构建元数据](../../scripts/ci/lib/build-meta.mjs) |
| 选择部署方式和回滚版本 | [部署说明](../../deploy/README.md) · [发布与回滚手册](../operations/release-rollback.md) |

目前自动 CD 缺少可用的自托管 runner。手工使用 [CI 产物部署](../../deploy/cd/README.md) 时需另配上传网关和代理。[源码构建部署](../../deploy/manual/README.md) 包含上传网关。

## 历史资料

- [路由迁移方案](dynamic-route-plan.md)、[旧评分缓存指南](scoring-cache-guide.md)和[早期上传设计](upload-file/spec.md) 保留设计背景。排查上传问题请从[当前接口与错误码](../../upload-bff/README.md) 入手。
- [构建基线](ci-baseline.md)、[CI/CD 对齐记录](ci-cd-alignment.md) 与[依赖审计](dependency-audit.md) 记录特定时间的结果。当前版本与命令见 [package.json](../../package.json) 和 [package-lock.json](../../package-lock.json)。
- [旧版 SQL 示例](sql.md) 只用于了解早期数据模型。请勿用这些建表语句或示例数据初始化当前系统。
