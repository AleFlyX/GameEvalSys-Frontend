# Checklist

> 当前权威实施顺序与完成定义见 [completion-plan.md](completion-plan.md)。同步 Java callback 已退出上传成功主链路。

## Node.js BFF 上传网关
- [x] BFF 服务可正常启动，监听端口 3001
- [x] JWT/Bearer 鉴权中间件正常工作，无 token 请求返回 401
- [x] `POST /api/upload/chunk` 能正常接收并存储分片
- [x] `GET /api/upload/check?fileHash=xxx` 能正确返回已上传分片列表
- [x] `POST /api/upload/merge` 能正常合并分片并逐个清理临时分片文件
- [x] `POST /api/upload/direct` 能正常接收小文件
- [x] direct/merge 成功后返回文件元数据，由前端调用 Java `/submissions` 完成业务提交
- [x] Magic Number 校验能识别并拦截伪装类型的文件
- [x] 分片缺失时合并接口返回 400 并提示缺失索引
- [ ] BFF 返回可由 Java 验证的签名文件回执
- [ ] 上传 manifest、合并幂等和最终文件哈希校验

## 前端分片上传
- [x] `chunked-upload.js` 能计算分片 hash（当前为 Worker + SparkMD5）
- [x] 文件 > 10MB 时走真实 BFF 分片上传流程
- [x] 文件 ≤ 10MB 时走真实 BFF 直传流程
- [x] 页面展示哈希、检查、上传、合并阶段及上传进度
- [ ] 并发分片按实际字节精确汇总进度和速度
- [x] 上传中断后重新选择相同 hash 文件会检查并补传缺失分片
- [ ] 取消上传时终止已经发出的网络请求

## 提交页面
- [x] `/normal/submission` 路由可正常访问
- [x] 表单包含项目选择、项目描述、项目文件、PPT 文件
- [x] 必填字段未完成时提交按钮禁用并提示
- [x] 文件类型/大小不合法时表单校验拦截并提示
- [x] 提交成功后显示成功反馈并刷新记录列表

## 提交记录列表
- [x] 页面底部展示历史提交记录
- [x] 每条记录显示提交时间、项目名称、审核状态
- [x] 支持分页浏览

## 入口
- [x] 首页快捷入口中 `normal` 角色能看到"提交作业"按钮
- [x] Vite 开发代理正确转发 `/api/upload` 到 BFF
- [x] 动态路由菜单配置已形成文档说明
- [ ] 后端正式落库学生、管理员和评分员菜单

## 质量门禁

- [x] BFF 语法检查、ESLint 和 Node 测试脚本可执行
- [x] BFF `/health`、`/readyz` 集成测试通过
- [x] 前端 `npm run lint:check` 通过
- [x] 前端 194 个现有单元测试通过
- [ ] 上传接口、上传工具和提交页面具备完整自动化测试
