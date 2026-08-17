# Tasks

> 当前权威实施顺序与完成定义见 [completion-plan.md](completion-plan.md)。本文件保留功能拆分视角，不再把同步 Java callback 作为上传主链路。

- [ ] Task 1: 搭建 Node.js BFF 上传网关服务
  - [x] 初始化 `upload-bff/` 目录，package.json（Express + multer）
  - [x] 实现入口 `src/index.js`（启动服务器、注册路由、中间件）
  - [x] 实现 Bearer Token/JWT 鉴权中间件 `middleware/auth.js`
  - [x] 实现上传速率限制中间件 `middleware/rate-limit.js`
  - [x] 实现分片存储与合并服务 `services/chunk-manager.js`
  - [x] 实现文件校验服务 `services/file-validator.js`（Magic Number 校验）
  - [x] 将旧回调通知服务标记为兼容代码，不接入同步上传成功判定
  - [x] 实现上传路由 `routes/upload.js`（direct/chunk/check/merge）
  - [x] 添加 `config/index.js` 配置管理
  - [x] 添加 Dockerfile 和 docker-compose 集成配置
  - [x] direct/merge 返回文件元数据，前端调用 Java `/submissions` 完成提交
  - [ ] 实现上传 manifest、合并幂等和签名文件回执
  - [ ] 审核并退役 callback 与仅写入、不可重放的失败队列
  - [x] 增加 BFF `check/lint/test/quality:check` 质量脚本

- [ ] Task 2: 前端分片上传工具 `src/utils/chunked-upload.js`
  - [x] 实现文件哈希计算（当前基于 Worker + SparkMD5 分片 hash）
  - [x] 接入真实 BFF 分片上传接口
  - [x] 实现上传进度回调
  - [ ] 按实际字节汇总并发进度并支持中止现有请求

- [ ] Task 3: 创建提交 API 模块 `src/api/submission.js`
  - [x] 封装 BFF 上传接口（direct/chunk/check/merge）
  - [x] 封装现有 Java 学生端业务接口（submit/records/score）
  - [ ] 封装受保护文件下载接口

- [ ] Task 4: 创建文件上传组件
  - [x] 学生提交页内已具备文件拖拽/选择区、进度条、文件校验提示、上传状态
  - [x] 学生提交页内已具备提交记录列表
  - [ ] 后续按复用需要抽取 `FileUploader.vue` 与 `SubmitHistory.vue`

- [ ] Task 5: 创建提交页面 `src/pages/normal/submission/`
  - [x] 页面布局：上传表单卡片 + 历史记录卡片
  - [ ] Composables：`useSubmission.js` 管理表单状态和提交流程
  - [ ] 表单校验配置：`config/formRules.js`
  - [x] 将模拟上传替换为真实 BFF 上传

- [ ] Task 6: 添加入口
  - [x] 首页 `HomePage.vue` 快捷入口面板为 `normal` 角色添加"提交作业"
  - [x] 开发环境 `vite.config.js` 新增 `/api/upload` 代理到 BFF（port 3001）
  - [ ] 后端动态路由菜单需添加 `/normal/submission` 路由（文档说明供后端参考）

- [ ] Task 7: 部署配置
  - [x] 编写 BFF 的 Dockerfile
  - [x] 更新 `deploy/manual/docker-compose.yml`，增加 BFF 服务定义
  - [x] 更新 `deploy/manual/nginx.conf`，增加 `/api/upload` location
  - [x] 编写 BFF 的 `.env.template` 环境变量模板
  - [ ] 增加受保护文件下载 location 和上传卷只读挂载

# Task Dependencies
- [Task 2] 依赖 [Task 1]（BFF 接口需先确定）
- [Task 3] 依赖 [Task 1]（需要 BFF 的接口地址）
- [Task 4] 依赖 [Task 2], [Task 3]
- [Task 5] 依赖 [Task 4]
- [Task 6] 依赖 [Task 5]
- [Task 7] 依赖 [Task 1]（BFF 代码完成后才能配置构建）
