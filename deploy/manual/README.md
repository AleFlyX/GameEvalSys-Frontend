# 手动部署

这个目录保留原本的“前端 build 在 Docker 内执行”的部署方式，并带上独立的 Node.js 上传 BFF。

## 用法

```bash
cd deploy/manual
cp .env.template .env # 复制后按需修改 Nginx、Java 后端和 BFF 配置项
docker compose up -d --build --remove-orphans
```

## 说明

- Dockerfile 会在镜像构建阶段执行 `npm ci` 和 `npm run build`。
- `deploy/manual/.env` 同时负责 Nginx 运行时变量和上传 BFF 环境变量。
- 宿主机端口 `8999` 映射到容器 `80`。
- 宿主机端口 `3001` 映射到上传 BFF；Nginx 会把 `/api/upload/` 反向代理到该服务。
- 上传文件和临时分片分别持久化到 `gameevaluate-upload-data`、`gameevaluate-upload-temp` volume。
