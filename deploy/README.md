# GameEvalSys 前端部署

[项目首页](../README.md) · [源码构建](manual/README.md) · [CI 产物部署](cd/README.md) · [发布与回滚手册](../docs/operations/release-rollback.md)

先确认要部署的版本是否提供作业上传服务，再选择一套 Compose 模板。两套模板使用同一个前端镜像名 `gameevaluate-frontend:latest`、容器名 `gameevaluate-frontend` 和宿主机端口 `8999`，不能在同一台机器上同时运行。

| | [deploy/manual](manual/README.md) | [deploy/cd](cd/README.md) |
| --- | --- | --- |
| 构建来源 | 当前源码，在容器中执行 `npm ci` 和 `npm run build` | 已校验的 CI 产物，放入 `deploy/cd/dist/` |
| 容器 | Nginx 和 `upload-bff` | 仅 Nginx |
| 端口 | 页面 `8999 → 80`，上传网关 `3001 → 3001` | 页面 `8999 → 8080` |
| 配置来源 | [manual/.env.template](manual/.env.template) → `deploy/manual/.env` | [cd/.env.template](cd/.env.template) → 宿主机 `/opt/gameevaluate-cd/.env` |
| 上传代理 | 内置 `/api/upload/` | 无，需另行部署并代理网关 |
| 回滚依据 | 上次验证过的源码提交、构建配置和上传服务版本 | 同一 CI run 的前端资源、`build-meta.json` 和对应提交的部署配置 |

> **当前发布方式**　自托管 runner 已停用，[CD 工作流](../.github/workflows/cd.yml) 无法执行。请按上表手工部署，回滚也走手工流程。旧 runner 的[权限说明](runner-permission-guide.md)和[恢复条件](../docs/dev/ci-cd-alignment.md)仅供维护参考。

## 发布前

1. **锁定版本**　记录前后端提交和回滚目标。根目录执行 `npm run build` 会写入 `deploy/dist/`。使用 CI 产物时，要将同一份 `index.html`、`assets/` 和 `build-meta.json` 放入 `deploy/cd/dist/`。两个目录用途不同。
2. **核对产物**　[CI](../.github/workflows/ci.yml) 只在非 PR 的 `main` 构建中生成、校验并上传 `build-output`，保留 30 天。手工方式按[发布手册](../docs/operations/release-rollback.md)核对 CI run、提交和产物。源码构建不会自动生成元数据，不能只靠 `latest` 标签识别版本。
3. **准备环境**　从所选目录的模板创建本机配置。不要提交 `.env` 或任何凭据。浏览器的 `VITE_*` 变量在构建时写入资源，变更后要重新构建。运行时的 Nginx 或上传网关变量更新后需要重建对应容器。
4. **核对上传能力**　使用源码构建时，请先阅读[网关配置](../upload-bff/README.md)和[存储切换检查](../docs/operations/release-rollback.md#作业存储切换检查)。本地模式要让 Java 只读访问同一批原件。S3 模式要先升级 Java 读取端，保留已有附件和临时分片卷。
5. **选择操作手册**　按[源码部署步骤](manual/README.md)或[静态产物部署步骤](cd/README.md)执行。两套模板均需单独提供 Java 后端。

## 核对代理和访问路径

| 外部路径 | 正确行为 | 检查位置 |
| --- | --- | --- |
| `/login`、业务深层链接 | 刷新页面由 Nginx 回退到 SPA 的 `index.html` | [manual/nginx.conf](manual/nginx.conf) · [cd/nginx.conf](cd/nginx.conf) |
| `/api/v1/auth/me` | 去掉 `/api/v1` 后交给 Java，未登录时返回 HTTP 401 和 JSON | `NGINX_BACKEND_UPSTREAM` |
| `/api/v1/admin/monitor/stream` | 单独转发 SSE，关闭代理缓冲，仅超级管理员可访问 | 两套 Nginx 模板里的精确匹配规则 |
| `/api/upload/check` | 保留前缀交给 BFF。启用鉴权时，匿名请求应返回 HTTP 401 | `manual` 的 `NGINX_UPLOAD_BFF_UPSTREAM` 或独立反向代理 |

在 `manual` 中，[Compose](manual/docker-compose.yml) 单独列出传给 Nginx 的环境变量，BFF 从服务的 `env_file` 读取配置。不要把签名密钥或对象存储凭据加入 Nginx 模板。使用独立反向代理时，还应核对请求体大小、超时、刷新 Cookie 路径和可信代理范围。

## 发布后

- 对比首页引用的脚本、样式与本次构建的文件名和内容类型。未命中代理或缺少资源时，Nginx 可能用 HTTP 200 返回 HTML。
- 开启上传时，用合成文件分别验证直传与分片上传，再验证回执、正式提交和授权下载。网关 `/readyz` 只覆盖部分条件，不验证 S3 桶权限。
- 需要回滚时，按[发布与回滚手册](../docs/operations/release-rollback.md)恢复配套版本、配置和存储读取能力。保留原件卷、对象和临时卷。
