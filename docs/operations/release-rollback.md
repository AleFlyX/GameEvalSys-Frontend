# 前端发布与回滚手册

> 适用仓库：`GameEvalSys-Frontend`（`GameEvalSys-Frontend` / `AleFlyX/GameEvalSys-Frontend`）。
> 范围：`main` 分支前端构建产物、`deploy/cd`（CI 产物 + Nginx）、`deploy/manual`（容器内构建 + upload-bff）、GitHub Actions CI/CD 与回滚。
> 不在范围：Java 后端发布/数据库回滚、服务器操作系统/监控组件、真实生产凭据管理；后端发布与回滚请参考后端仓库文档。
>
> **安全声明**：本文档面向有权限的发布负责人/运维人员。AI Agent 不得执行生产部署、生产回滚、数据库/容器/卷操作，也不得读取或外传生产 `.env`；Agent 只能在隔离环境按第 6 节演练。发布/回滚到生产需人工审批并遵循变更流程。
>
> 校准状态：本文命令与变量基于 F02（`frontend-infra`）落地后的 `.github/workflows/ci.yml`、`cd.yml`、`deploy/cd/docker-compose.yml`、`deploy/cd/README.md`、`scripts/ci/` 与 `package.json`。如果后续 workflow/脚本再次调整，**以最终 workflow 与 `docs/dev/ci-*.md` 为准**，并更新本文。

## 0. 当前可执行性（重要，2026-12-23）

- **CI 可用**：`ci.yml` 在 GitHub-hosted `ubuntu-latest` 运行，`build-output` artifact 可通过 `gh run download` 获取。
- **CD 当前不可执行**：按 Lead 说明，CD 的 self-hosted runner 已废弃且暂无替代 runner（写文档时查询 Actions runners API 仅见一个 offline runner；精确注册状态以 Lead/运维为准）。因此自动 CD 与 `workflow_dispatch` 回滚**当前不可执行**；新触发的 CD 会一直排队（queued）。**runner 恢复/新 runner 就绪前不要触发 `cd.yml`**；当前发布与回滚请使用 **5.3（手工 `deploy/cd` + 已验证 artifact）** 或 **5.4（`deploy/manual`）**。
- 检查 runner/排队状态（只读）：

  ```bash
  gh api repos/AleFlyX/GameEvalSys-Frontend/actions/runners \
    --jq '.runners[] | "\(.name) status=\(.status) busy=\(.busy) labels=\([.labels[].name]|join(","))"'
  gh run list -R AleFlyX/GameEvalSys-Frontend --workflow cd.yml --limit 5
  ```

- 观察到的历史遗留：存在一个 queued CD run（run `51305256494`，由 2026-12-23 的 CI 触发，因无可用 runner 一直排队）。本文档编写时**未取消、未触发、未修改**任何 run；是否取消/保留由发布负责人（Lead）决定。若恢复 runner，该 run 可能自动开始部署旧提交，**恢复 runner 前应先确认取消或重新触发**。
- CD workflow 的 YAML/脚本逻辑（来源校验、SHA 对齐、artifact 校验、标签校验）已在本地静态/脚本级验证（actionlint、YAML 解析、Compose config、mock 单测、元数据脚本），但**未在真实 GitHub Actions/runner 上执行**；详见 `docs/dev/ci-cd-alignment.md` 与 `docs/dev/ci-baseline.md`。不要声称自动 CD/回滚已验证。

## 作业存储切换检查

- 部署前确认 Java 已启用 S3 且能读历史作业。完成后端全量复制与回读后，两端重建均额外加载 `compose.objects-only.yml`。此时不挂载原件卷，临时卷仍须保留。保存当前 Compose 文件参数、私有桶和临时卷配置。仅 BFF 使用写入账号，按[手动部署](../../deploy/manual/README.md)加载独立环境文件。
- 部署后用合成作业验证直传、分片、回执、正式提交、授权下载与哈希。在存储断连演练中，检查写入失败返回 503 且未签回执。
- 如需回滚写入，先在 Java 侧移除 `compose.objects-only.yml`，恢复旧路径的本地读取并确认共享卷可读。再在 BFF 侧移除该文件并切回本地写入。若本地卷不通，暂停上传并恢复存储。保留 Java 双读、原桶、旧目录和会话卷，直至没有对象引用、未完成或可续签的回执。

## 1. 版本标识与事实来源

前端发布版本**不是** `package.json` 的 `version`（当前为 `0.0.0`），而是以下一组可追溯标识：

| 标识 | 来源 | 用途 |
| --- | --- | --- |
| `commitSha` | Git commit（40 位 SHA） | 唯一版本标识；CI run、artifact、容器标签、部署记录均以它对齐 |
| CI run id | `ci.yml` 的一次成功运行 | 下载 `build-output` artifact、手动/回滚部署的输入（`run_id`） |
| `build-meta.json` | CI 在 `deploy/dist/build-meta.json` 写入，随 artifact 发布 | CD 校验 artifact 与 commit/run 一致；容器内 `/usr/share/nginx/html/build-meta.json` 可查 |
| 容器标签 | `deploy/cd/docker-compose.yml` 的 `org.opencontainers.image.revision`、`com.gameeval.ci-run-id` | CD 部署后校验运行容器 revision；手工部署未设置时为 `unknown` |
| 部署记录 | GitHub Actions Step Summary + 宿主机 `/opt/gameevaluate-cd/deploy-history/YYYYMMDDTHHMMSSZ-<sha前12位>.json` | 记录部署/回滚历史（目录不可写时只 warning，不阻塞部署） |

`build-meta.json` 字段（`scripts/ci/lib/build-meta.mjs`）：`schemaVersion`、`repository`、`commitSha`、`ref`、`refName`、`event`、`runId`、`runAttempt`、`workflow`、`builtAt`。

## 2. 构建产物与部署配置的兼容关系

### 2.1 产物

| 路径/对象 | 产生方式 | 是否入库 | 说明 |
| --- | --- | --- | --- |
| `deploy/dist/` | `npm run build`（Vite `build.outDir`） | 否（`.gitignore` 的 `dist` 规则） | 静态产物：`index.html`、带 hash 的 `assets/`、`icon.svg` 等；本地 `npm run ci:write-build-meta` 可追加 `build-meta.json` |
| `build-output` artifact | `ci.yml` 在可信 `main` 的 `push`/手动触发时上传，路径 `deploy/dist`，保留 30 天 | 否（Actions artifact） | PR 只跑质量门禁，不生成/上传可部署产物；artifact 内含 `build-meta.json` |
| `deploy/cd/dist/` | CD 下载 artifact 到此；手工部署可复制/解压 | 否（gitignore） | `deploy/cd/Dockerfile` 直接 `COPY deploy/cd/dist /usr/share/nginx/html`，**不执行 build** |
| `deploy/manual` 镜像内产物 | `deploy/manual/Dockerfile` 在 `node:20-alpine` 中 `npm ci && npm run build` | 否 | 不消费 CI artifact，不生成 `build-meta.json`；也支持按 Dockerfile 注释改用本地 `deploy/dist` |

### 2.2 部署配置

| 配置 | 位置 | 要点 |
| --- | --- | --- |
| CD compose | `deploy/cd/docker-compose.yml` | 镜像 `gameevaluate-frontend:latest`、容器 `gameevaluate-frontend`、端口 `8999:8080`、`env_file: /opt/gameevaluate-cd/.env`、revision/run-id 标签；`build.context: ../..`，`dockerfile: deploy/cd/Dockerfile` |
| CD nginx | `deploy/cd/nginx.conf` | 模板变量见 `deploy/cd/.env.template`；`/api/v1/` rewrite 到 `NGINX_BACKEND_UPSTREAM`（模板默认 `http://host.docker.internal:8899`）；SSE `/api/v1/admin/monitor/stream` 单独关闭缓冲；`try_files $uri $uri/ /index.html`；**无 `/api/upload/` 代理、无 BFF** |
| CD Dockerfile | `deploy/cd/Dockerfile` | `nginxinc/nginx-unprivileged:1.29-alpine`；只拷贝 `deploy/cd/nginx.conf` 与 `deploy/cd/dist`；暴露 8080 |
| manual compose | `deploy/manual/docker-compose.yml` | 服务 `gameevaluate-frontend`（`8999:80`）+ `gameevaluate-upload-bff`（`3001:3001`）；BFF 使用 `env_file: .env`，Nginx 只接收模板所需变量。卷 `gameevaluate-upload-data`、`gameevaluate-upload-temp` |
| manual nginx | `deploy/manual/nginx.conf` | 额外含 `client_max_body_size`、`/api/upload/` → `NGINX_UPLOAD_BFF_UPSTREAM`（默认 `http://gameevaluate-upload-bff:3001`）；后端模板默认 `http://host.docker.internal:8080`；SSE 单独关闭缓冲 |
| manual Dockerfile | `deploy/manual/Dockerfile` | `node:20-alpine` 构建 → `nginx:1.28-alpine` 运行时；默认 npm 源 `registry.npmmirror.com` |
| 环境文件 | `/opt/gameevaluate-cd/.env`（cd，宿主机固定路径）、`deploy/manual/.env`（manual） | 不入库；含 Nginx 运行时变量（manual 另含 BFF 变量与密钥）；参考 `.env.template`、`upload-bff/.env.example`、`deploy/runner-permission-guide.md` |
| BFF | `upload-bff/`（manual compose 内） | 上传链路 `/session`、`/check`、`/chunk`、`/direct`、`/merge`、`/receipt`；回执签发依赖 `FILE_RECEIPT_SECRET`（>=32 字符），否则 503 |

### 2.3 兼容矩阵

| 组合 | 兼容性 | 说明 |
| --- | --- | --- |
| 同一 CI run 的 `build-output` + 同一 commit 的 `deploy/cd` | ✅ 推荐 | CD 流程强制：checkout `head_sha`、下载该 run 的 artifact、校验 `git HEAD == meta.commitSha == run head_sha`、`meta.repository/ref/runId` 一致后部署 |
| 任意 `deploy/cd/dist` + `deploy/cd` compose/nginx（同一 commit） | ✅ | 产物自包含；nginx 只提供静态文件与 `/api/v1` 代理。若只替换 `dist` 而保留旧 nginx compose，需确认无配置变更（见 2.4） |
| 旧产物 + 新 nginx/环境变量 | ⚠️ 需人工确认 | 静态产物通常兼容；但若新 nginx 配置新增了必需 env 变量、改了路径/代理/端口，必须同步更新 `/opt/gameevaluate-cd/.env` 并用新配置重新创建容器；否则可能启动失败或行为异常 |
| 新产物 + 旧 nginx/环境变量 | ⚠️ 需人工确认 | 同上；若新产物依赖新的 `/api/v1` 后端路径或新 env 变量（注意 `VITE_*` 为构建期注入，不在运行时生效），需先核对后端/代理兼容 |
| 改过 `VITE_*` 的两次构建 | ❌ 不可混用 | `VITE_API_BASE_URL`、`VITE_UPLOAD_BASE_URL`、`VITE_SHOW_TEST_ROUTES` 等在 build 时写死；回滚到旧产物即回到旧 `VITE_*` 配置 |
| 不同构建的 `index.html` 与 `assets/` | ❌ 禁止 | `index.html` 引用的带 hash 资源必须与 `assets/` 同源同构建；混用会导致资源缺失/白屏 |
| `deploy/cd` 静态前端 + 上传功能 | ⚠️ 不完整 | `deploy/cd` 无 BFF、无 `/api/upload/` 代理；若启用作业提交，需改为 `deploy/manual` 或额外部署/代理 BFF（当前 `deploy/cd/nginx.conf` 不会代理上传请求） |
| `deploy/manual` 前端 + 旧/新 `upload-bff` | ⚠️ 需对齐 | 前端/BFF 通过 `/session`、`/check`（`uploadId`+`projectId`+`fileType`）、`/chunk`、`/direct`、`/merge` 交互，direct/merge 返回 `fileReceipt`；Java `/submissions` 接收 `fileReceipt`/`pptReceipt`。旧版 BFF（不签发回执或不支持会话）与新版前后端不兼容 |
| `deploy/manual` 未配置 `FILE_RECEIPT_SECRET` | ❌ 上传失败 | BFF 签发回执返回 503 `FILE_RECEIPT_SECRET_INVALID`；`deploy/manual/.env.template` 中该值留空，需在 `.env` 填写 |
| `deploy/cd` 与 `deploy/manual` 同时运行 | ❌ 冲突 | 同镜像名/容器名/宿主机端口 8999；同一宿主机只能选其一 |
| F02 之前的旧 CI run/artifact | ❌ CD 拒绝 | 旧 artifact 无 `build-meta.json`；只能回滚代码后重新走 CI，或按 manual 方式重新构建（见 5.4） |
| 超过 30 天的 artifact | ❌ 不可下载 | `build-output` 保留 30 天；更早版本需重新构建或使用保留的本地产物（若有） |

### 2.4 不可混用规则与最小兼容检查

1. **产物与部署配置尽量同 commit**：手工回滚时，优先检出目标 commit 的 `deploy/cd` 配置，并用该 commit 的 CI artifact；至少执行：
   ```bash
   git diff <TARGET_SHA>..<CURRENT_SHA> -- deploy/cd upload-bff deploy/manual package.json package-lock.json vite.config.js
   ```
   若 `deploy/cd/nginx.conf`、`Dockerfile`、`docker-compose.yml` 或 `.env.template` 有变化，需评估并同步 `/opt/gameevaluate-cd/.env`（只比对变量名/默认值，不要打印或覆盖密钥）。
2. **产物完整性校验**：`deploy/cd/dist` 必须同时存在 `index.html`、`assets/`、`build-meta.json`；`index.html` 引用的所有 `/assets/*` 必须存在且来自该 artifact。校验命令：
   ```bash
   node scripts/ci/verify-build-meta.mjs deploy/cd/dist \
     --repo-dir . --expected-sha <FULL_SHA> \
     --expected-repo AleFlyX/GameEvalSys-Frontend \
     --expected-ref refs/heads/main --expected-run-id <RUN_ID>
   ```
   `--repo-dir` 指向的 git checkout 的 `HEAD` 必须等于 `<FULL_SHA>`；`expected-run-id` 为产生该 artifact 的 CI run。
3. **环境变量校验**：`/opt/gameevaluate-cd/.env` 必须包含 `deploy/cd/nginx.conf` 中所有 `${...}` 变量（当前 `deploy/cd/.env.template` 列出的 `NGINX_*`），`deploy/manual/.env` 还需包含 BFF 变量与 `FILE_RECEIPT_*`；不含真实密钥的变量清单见 `deploy/README.md`。修改后在对应目录（`deploy/cd` 或 `deploy/manual`）执行 `docker compose up -d --build` 重新创建容器生效。
4. **静态回退语义**：`try_files $uri $uri/ /index.html` 会让不存在的 `/assets/*` 返回 `index.html`（HTTP 200、`text/html`）。因此**不能只看 HTTP 200** 判断回滚/资源是否正确；必须比对 `index.html`/资源内容 hash 或 Content-Type。
5. **缓存**：当前 nginx 未对 `index.html` 设置显式 `Cache-Control`。回滚后浏览器或上游缓存可能仍持有旧 `index.html`，导致请求旧 hash 资源（命中静态回退得到 HTML 200 → MIME 错误/白屏）。发布/回滚后需强刷或通知用户刷新；反向代理/CDN 若缓存 HTML，需同步清理。后续可考虑对 `index.html` 增加 `no-cache`（当前未配置，属后续改进项）。

### 2.5 F02 CD 限制（需知晓，详见 `docs/dev/ci-cd-alignment.md`）

- **CD 未运行验证**：runner 已废弃、暂无替代；`cd.yml` 保留为将来正确配置，首次恢复须先在非生产/隔离环境走通 `workflow_run` 与 `workflow_dispatch` 回滚演练。当前不要触发 `cd.yml`。
- **回滚目标范围**：仅 F02 合并后产生的 CI run 才含 `build-meta.json`（且 artifact 保留 30 天）；回滚目标 commit 的 `deploy/cd/docker-compose.yml` 需已含 revision 标签（同为 F02 之后），并使用目标 commit 自带的 `scripts/ci/lib/build-meta.mjs` 校验。更早版本只能重新构建/重新走 CI。
- **Environment 保护不在代码中**：需在 GitHub 仓库 Settings → Environments 为 `production` 配置 Required reviewers / 部署分支限制；否则 `workflow_dispatch` 可能无人工审批直接部署。建议同时在分支保护中将 `Quality Gate` 设为必需检查。
- **`workflow_dispatch` 限制**：仅允许 `main` 上触发；GitHub 使用所选 ref 的 workflow 定义（建议从 `main` 发起）；仅写权限成员可触发。
- **部署后无 HTTP 健康检查**：CD 只校验容器存在与 `org.opencontainers.image.revision` 标签；`docker compose up -d` 成功不代表应用 HTTP 可用，必须按 4.3 做人工/脚本探活。
- **`/build-meta.json` 是公开静态文件**：含仓库名、commit SHA、run id 等非敏感构建信息；如策略不允许可在 `deploy/cd/nginx.conf` 加 deny（当前未改）。
- **镜像 tag 仍为 `latest`**：为兼容既有手工脚本未改为 SHA tag；版本靠容器标签、`build-meta.json`、部署历史与 CI run 追溯；宿主机旧镜像可能累积。
- **Actions 未 pin commit SHA**：workflow 使用 `@v4`/`@v7` 主版本标签；供应链加固时建议 pin SHA。
- **仓库改名/runner 标签**：`cd.yml`（job `if`、校验、记录）、`scripts/ci/lib/deploy-source.mjs`（`TRUSTED_REPOSITORY`）与文档多处硬编码 `AleFlyX/GameEvalSys-Frontend`；runner 标签为 `[self-hosted, gameeval_frontend]`。改名或更换 runner 标签时需同步修改。
- **部署历史尽力而为**：`/opt/gameevaluate-cd/deploy-history/` 不可写时仅 warning，Step Summary/日志始终记录；`/opt/gameevaluate-cd/.env` 未改动。
- **信任模型**：CD 信任可信仓库 `main` 上通过 CI 的提交；需用分支保护/Required reviews 保护 `main`，防止直接推送恶意提交被部署。

## 3. 发布前检查清单

### 3.1 PR 与代码

- [ ] PR 按 `.github/PULL_REQUEST_TEMPLATE.md` 填写：摘要、测试结果、风险、回滚方案、关联 Issue、UI 截图（可见 UI 变更）或说明不适用原因。
- [ ] 已通过 CI 质量门禁：`npm ci`、`npm run lint:check`、`npm run test:gate`、`npm run build`（以最终 `ci.yml` 为准）；失败/跳过项已有说明。
- [ ] 涉及 `src/domain/`、权限、动态路由、会话、菜单、缓存、上传的改动有测试或明确验证记录；未通过删测试/放宽门禁“变绿”。
- [ ] 新增/变更 `componentCode` 已与后端菜单/路由对齐；权限 `roles`/`permissionCodes` 语义变化已通知后端与测试（前端菜单不是授权边界）。
- [ ] 无凭据、token、Cookie、真实用户数据、生产地址进入代码/文档/截图；`.env`、`deploy/dist`、`deploy/cd/dist` 未提交。
- [ ] 文档已同步：`README.md`、`ARCHITECTURE.md`、`docs/operations/release-rollback.md`、`deploy/README.md`、`deploy/manual/README.md`（涉及命令/变量/流程变化时；`deploy/cd/README.md` 由 `frontend-infra` 维护）。

### 3.2 发布准备（人工/运维）

- [ ] 发布提交已合入 `main`，且对应 `main` 上的 CI（`push`）成功；记录 **CI run id、commit SHA（40 位）**。
- [ ] artifact `build-output` 可下载且未过期（30 天），含 `build-meta.json`；`build-meta.json` 的 `commitSha`/`runId`/`ref=refs/heads/main` 与记录一致。
- [ ] 若为 `deploy/cd`：`/opt/gameevaluate-cd/.env` 存在、权限受控（建议 `deployer:deployer`、`600`）、变量齐全；`deploy/cd/dist` 不会混入旧构建；`deploy/cd` 配置与目标 commit 一致。
- [ ] 若为 `deploy/manual`：`deploy/manual/.env` 已配置 `FILE_RECEIPT_SECRET`（>=32 字符）、`JWT_SECRET`、`CORS_ORIGIN`、后端/上传地址；上传卷与磁盘空间充足；已知 manual 不生成 `build-meta.json`。
- [ ] 前后端兼容已确认：本次前端改动的后端接口/菜单、`/auth/routes`、`/auth/refresh`、`/submissions`、BFF 接口（`/session`、`/check`、`/chunk`、`/direct`、`/merge`、`/receipt`）已就绪；必要时后端先发布或并行兼容。
- [ ] 已确认部署方式（cd 或 manual；不可并行）；若使用 `deploy/cd` 且需要上传，已确认 BFF 方案。
- [ ] 生产环境保护：GitHub `production` environment 已配置审批/分支保护（建议）；若走 CD，确认 self-hosted runner 在线且为 `deployer` 用户（见 `deploy/runner-permission-guide.md`）；若 runner 离线（当前现状），改走 5.3/5.4 手工路径并在记录中注明。
- [ ] 已记录**回滚目标**：上一已验证的 CI run id + commit SHA（且 artifact 未过期、含 `build-meta.json`）；若不可用，已准备 manual 回滚方案与目标 commit。
- [ ] 已备份当前状态：当前 `deploy/cd/dist` 归档（`mv` 为 `dist.before-<sha>`）、当前镜像打标签（`docker tag gameevaluate-frontend:latest gameevaluate-frontend:before-<时间>`）、记录当前容器标签与部署历史；**不要**删除上传卷或执行 `docker compose down -v`。
- [ ] 已通知相关方发布窗口与回滚负责人；确认当前没有正在进行的 CD/手动部署。

## 4. 发布流程

### 4.1 自动发布（`deploy/cd`，需 runner 在线；当前不可用）

> 按 Lead 说明，CD 的 self-hosted runner 已废弃且暂无替代；本节流程当前会在排队状态停滞，且**未在真实 runner 验证**。恢复/新 runner 就绪前请直接按 4.2 / 5.3 手工执行，且不要触发 `cd.yml`。

1. PR 合入 `main` → `ci.yml` 执行质量门禁与构建，写入/校验 `deploy/dist/build-meta.json`，上传 `build-output`（PR 不产生 artifact）。
2. CI 成功后，`cd.yml`（`workflow_run`）仅当：仓库为 `AleFlyX/GameEvalSys-Frontend`、事件为 `push`、分支为 `main`、`head_repository` 为可信仓库、结论为 `success` 时才运行。
3. CD 步骤：检出可信 `main` 的部署工具 → 解析/校验 CI run（`scripts/ci/lib/deploy-source.mjs`）→ 检出触发 run 的 `head_sha` → 下载该 run 的 `build-output` 到 `deploy/cd/dist` → 校验 git HEAD / `build-meta.json` / run 一致 → 在 `deploy/cd` 用 `DEPLOY_COMMIT_SHA`、`DEPLOY_RUN_ID` 环境变量执行 `docker compose up -d --build --remove-orphans` → 校验容器标签 `org.opencontainers.image.revision == head_sha` → 写部署记录（Step Summary、宿主机 deploy-history、日志）。
4. 发布后按 4.3 验证；任何一步失败 CD 都会失败且不会进入 `docker compose`（校验阶段）或会因标签/容器检查失败暴露问题。

### 4.2 手动发布（当前可用）

runner 不可用期间，发布可走两条手工路径：

1. **`deploy/cd` + 已验证 CI artifact**（推荐，静态前端 + Nginx）：按 5.3 的步骤下载目标 run 的 `build-output`、校验 `build-meta.json`、放置到 `deploy/cd/dist`，再在目标 commit 的 `deploy/cd` 下执行带 `DEPLOY_COMMIT_SHA`/`DEPLOY_RUN_ID` 的 `docker compose up -d --build --remove-orphans`；随后按 4.3 验证。注意该路径不含上传 BFF。
2. **`deploy/manual`（容器内构建 + upload-bff）**：

```bash
# 在已检出目标 commit 的部署目录
cd deploy/manual
cp .env.template .env   # 首次；已有 .env 则保留并核对变量，务必补充 FILE_RECEIPT_SECRET 等
docker compose up -d --build --remove-orphans
```

- 该方式不生成 `build-meta.json`、无容器 revision 标签（compose 未设标签）；版本靠部署时检出的 commit 与部署记录。
- 若使用 Dockerfile 注释中的“本地 `deploy/dist`”方式，先 `npm ci && npm run build`，并确保产物与当前 commit 一致。

> 两条路径均需遵守第 2 节的兼容规则与 3.2 的发布前准备；`deploy/cd` 与 `deploy/manual` 不可同时运行。

### 4.3 发布/回滚后验证（必须）

以下 `docker compose` 命令需在对应部署目录执行（`deploy/cd` 或 `deploy/manual`，与 CD workflow 中 `working-directory: ${{ github.workspace }}/deploy/cd` 的做法一致）；其余 `curl`/`ls` 命令与目录无关。

```bash
# 1) 容器状态与运行 commit（CD 或带 DEPLOY_COMMIT_SHA 的手工 deploy/cd 部署应有 revision 标签；
#    手工未传环境变量时为 unknown，manual 未设标签）
docker compose ps
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' \
  "$(docker compose ps -q gameevaluate-frontend)"

# 2) 产物元数据与 index 内容（deploy/cd 且使用 CI artifact 时有 build-meta.json；manual 跳过第 2 项）
curl -fsS http://127.0.0.1:8999/build-meta.json
curl -fsS http://127.0.0.1:8999/ | head -20

# 3) index 引用的资源是否真实存在且类型正确（不能只看 200）
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:8999/assets/<hash>.js
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:8999/admin/project

# 4) 部署历史（CD）
ls -lt /opt/gameevaluate-cd/deploy-history | head

# 5) manual 额外检查
curl -fsS http://127.0.0.1:3001/health
curl -fsS http://127.0.0.1:3001/readyz
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' 'http://127.0.0.1:8999/api/upload/check?uploadId=x'
```

人工验收：使用隔离/测试账号（或经授权的验收账号）登录，检查首页、动态菜单、关键角色路由、403/404、刷新深链接、登录/登出、401 刷新（如可安全验证）、上传提交（若启用）；查看容器日志、浏览器控制台与网络面板；确认无旧资源 404/HTML 误返回、无权限/菜单异常。**不要在验证中操作或导出生产用户数据。**

> CD 部署后仅校验「容器存在 + revision 标签」，**没有 HTTP 健康检查**；因此 4.3 的 curl 与人工验收是发布完成的必要条件，不能只看 workflow 绿灯。`deploy/cd` 不代理上传，验证上传时以 `deploy/manual` 环境为准。

## 5. 回滚

### 5.1 回滚原则与目标选择

- 回滚目标必须是**曾经验证**的版本：`main` 上的成功 CI `push` run、有对应部署/验收记录、artifact 未过期且含 `build-meta.json`（F02 之后）。不要随意选择无元数据或未验收的旧 run。
- 回滚前先明确触发原因（前端缺陷/资源缺失/权限回归/配置错误/后端不兼容等）——若根因在后端/数据库/菜单数据，仅回滚前端可能无效，需与后端负责人协同。
- **配置与产物同源**：CD 回滚（runner 恢复后）会自动检出目标 run 的 `head_sha`，使用该 commit 的 `deploy/cd` 配置与 artifact；手工回滚也应优先使用目标 commit 的配置。
- 回滚不等于回滚数据库/上传文件/后端；上传卷与用户文件不因前端回滚而改变。

### 5.2 方式 A（runner 恢复后推荐；当前不可执行）：通过 CD `workflow_dispatch` 回滚到上一已验证 CI run

> **当前不可执行**：无可用 self-hosted runner（已废弃、暂无替代），触发后 job 会一直 queued；**现在请使用 5.3 或 5.4**。本节保留为 runner 恢复后的标准回滚路径。

前提：runner 在线；F02 已合并到 `main`；目标 CI run 是可信仓库 `main` 的 `push` 成功运行、有 `build-meta.json`、artifact 未过期；有权限触发 workflow；`production` environment 已按需配置保护。触发前先确认 runner 状态（见第 0 节命令），并确认没有其他 CD 在排队/运行。

```bash
# 1) 查找候选的上一已验证 main CI run（使用 databaseId 即 run id）
gh run list -R AleFlyX/GameEvalSys-Frontend --workflow ci.yml --branch main \
  --event push --status success --limit 10 \
  --json databaseId,headSha,createdAt,displayTitle,conclusion

# 2) 二次确认目标 run（必须：completed/success、event=push、headBranch=main、workflowName=CI）
gh run view <RUN_ID> -R AleFlyX/GameEvalSys-Frontend \
  --json databaseId,headSha,headBranch,event,status,conclusion,workflowName,displayTitle
# 如需确认 workflow 路径，可用 API：gh api repos/AleFlyX/GameEvalSys-Frontend/actions/runs/<RUN_ID> --jq '.path'

# 3) 触发 CD 回滚（指定 run_id；commit_sha 为二次确认，必须等于该 run 的 head_sha）
gh workflow run cd.yml -R AleFlyX/GameEvalSys-Frontend --ref main \
  -f run_id=<RUN_ID> -f commit_sha=<FULL_40_CHAR_SHA>

# 4) 跟踪 CD 并查看结果
gh run list -R AleFlyX/GameEvalSys-Frontend --workflow cd.yml --limit 5
gh run watch <CD_RUN_ID> -R AleFlyX/GameEvalSys-Frontend --exit-status
```

CD 会重新校验该 run（可信仓库、`push`、`main`、CI 工作流、`success`、`head_repository`、`run_id` 一致性），检出该 run 的 `head_sha`，下载并校验 artifact，再执行部署与容器标签校验；失败不会部署。随后按 4.3 验证，并在 Step Summary / `/opt/gameevaluate-cd/deploy-history` 核对记录。

注意：

- `workflow_dispatch` 只允许在 `main` 上触发（`github.ref == 'refs/heads/main'`）；需 F02 已合并到 `main` 后才能使用该入口。
- 仅 **F02 合并后** 产生的 CI run 带 `build-meta.json`；旧 run 会被 CD 拒绝（见 5.4）。
- 生产 `production` environment 若配置了 Required reviewers，需审批后才会执行；`concurrency: cd-production` 保证同一时间只有一个部署。

### 5.3 方式 B（当前可用，推荐）：手工部署/回滚 `deploy/cd`（使用已验证 artifact）

适用于 CD 不可用（当前 runner 已废弃）、runner 故障、需要绕过 workflow 但仍使用已验证产物的情况。以下命令在**非生产演练环境先验证**；生产执行需审批。

> 重要：CD 部署的容器由 runner 工作区中的 compose 创建，不一定对应你当前手动打开的仓库目录。操作前先用 `docker inspect <container> --format '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}'` 确认生产容器对应的 compose 工作目录，再在该目录或目标 worktree 操作；不要在两个目录同时对同名容器执行 `up`。
>
> 工作目录约定：下面 0)–1) 在当前仓库根目录执行（若生产容器来自 CD runner 工作区等其他目录，先按上面的提示切到实际工作目录并相应调整相对路径）；2)–5) 在目标 worktree 根目录执行；6) 进入目标 worktree 的 `deploy/cd` 执行（仓库根目录没有 compose 文件）。

```bash
# 0) 记录当前状态（只读；不要输出 env 内容）
docker compose -f deploy/cd/docker-compose.yml ps
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' \
  "$(docker compose -f deploy/cd/docker-compose.yml ps -q gameevaluate-frontend)"
sha256sum deploy/cd/dist/index.html
ls -lt /opt/gameevaluate-cd/deploy-history 2>/dev/null | head

# 1) 归档当前产物与镜像（保留可再次切回；不要直接 rm -rf）
mv deploy/cd/dist deploy/cd/dist.before-<CURRENT_SHA_OR_TIMESTAMP>
docker tag gameevaluate-frontend:latest gameevaluate-frontend:before-<TIMESTAMP>

# 2) 检出/准备目标 commit 的部署配置（独立目录或 worktree，避免影响当前工作树）
git worktree add /opt/gameevaluate-rollback/<TARGET_SHA> <TARGET_SHA>
cd /opt/gameevaluate-rollback/<TARGET_SHA>

# 3) 下载目标 CI run 的 artifact 并放置到 deploy/cd/dist
mkdir -p deploy/cd/dist
gh run download <RUN_ID> -R AleFlyX/GameEvalSys-Frontend -n build-output -D deploy/cd/dist

# 4) 校验 artifact 与目标 commit / run 一致
node scripts/ci/verify-build-meta.mjs deploy/cd/dist \
  --repo-dir . --expected-sha <FULL_40_CHAR_SHA> \
  --expected-repo AleFlyX/GameEvalSys-Frontend \
  --expected-ref refs/heads/main --expected-run-id <RUN_ID>

# 5) 对比配置变化（尤其 nginx.conf / Dockerfile / compose / .env.template）
git diff <TARGET_SHA>..<CURRENT_SHA> -- deploy/cd
# 若 nginx 模板新增/删除变量，先更新 /opt/gameevaluate-cd/.env（仅补变量名与值，注意保密），
# 不要打印 .env 内容，不要覆盖无关配置。

# 6) 重新构建并启动（带 SHA/run id 以便标签可追溯）
#    仓库根目录没有 compose 文件，需进入 deploy/cd（与 CD 的 working-directory 一致，compose project 名同为 cd）；
#    该 compose 的 env_file 为宿主机绝对路径 /opt/gameevaluate-cd/.env，worktree 内无需再复制 .env
cd deploy/cd
DEPLOY_COMMIT_SHA=<FULL_40_CHAR_SHA> DEPLOY_RUN_ID=<RUN_ID> \
  docker compose up -d --build --remove-orphans
```

随后按 4.3 验证（此时工作目录为 `deploy/cd`，可直接执行其中的 `docker compose` 命令）；确认 `deploy/cd/dist/index.html` hash 与下载 artifact 一致、`curl /build-meta.json` 的 `commitSha` 为目标 SHA、容器 revision 标签为目标 SHA。

### 5.4 方式 C（当前可用）：历史版本/手工回滚 `deploy/manual`

当目标版本早于 F02（无 `build-meta.json`）、artifact 已过期，或生产使用 `deploy/manual` 时（也是 CD 不可用且需要上传 BFF 时的回滚路径）：

1. 在独立 worktree 检出目标 commit（`git worktree add /opt/gameevaluate-manual-<SHA> <SHA>`），并把当前在用的 `deploy/manual/.env` 复制到目标 worktree 的 `deploy/manual/.env`（含密钥与 `FILE_RECEIPT_SECRET`，不要提交/打印；新 worktree 不会自带未跟踪的 `.env`）。
2. 如需停掉 CD 部署的容器，先确认同为 `gameevaluate-frontend` 容器，再在运行 `deploy/cd` 的仓库/工作目录执行 `cd deploy/cd && docker compose down --remove-orphans`，避免端口/容器名冲突；不要 `down -v`（会删除上传卷）。
3. 在目标 worktree 的 `deploy/manual` 下执行 `cd /opt/gameevaluate-manual-<SHA>/deploy/manual && docker compose up -d --build --remove-orphans`（该 compose 的 `env_file` 为相对路径 `.env`）；若使用“本地 dist”备选，先在目标 worktree 根执行 `npm ci && npm run build`。
4. 确认 BFF 版本与回执配置：`upload-bff` 源码随目标 commit 一同构建；`FILE_RECEIPT_SECRET`/`JWT_SECRET`/`CORS_ORIGIN` 与前后端一致；旧版 BFF 若不签发回执/不支持会话，Java 提交可能失败。若需要旧 BFF 行为，需评估 Java `/submissions` 对 `fileReceipt` 的要求。
5. 按 4.3 验证（manual 无 `build-meta.json`，跳过；检查 `/health`、`/readyz`、上传代理与 SPA 资源）；记录回滚 commit、时间、原因与验证结果。

> 若旧 artifact 已过期但必须用 `deploy/cd` 回滚：无法从 Actions 下载旧 artifact；可选方案是回到目标 commit 重新构建/CI，并用新 CI run 产生的、带 `build-meta.json` 的 artifact 回滚，或按 manual 方式构建部署。**不要**手工伪造 `build-meta.json`。

### 5.5 再次切回（Re-rollback）与清理

- 手工方式回滚后如需切回：将 `deploy/cd/dist.before-*` 改回 `deploy/cd/dist`（或重新下载原 artifact 并校验），再在对应 commit 的 `deploy/cd` 目录下用 `docker compose up -d --build` 重建，验证 SHA/内容。
- 保留的 `dist.before-*`、`gameevaluate-frontend:before-*` 镜像和部署记录按保留策略清理（人工确认后）；不要在未确认时删除上传卷、部署历史或旧镜像标签。
- 隔离演练的容器/网络/镜像须在演练后清理；生产容器不要在演练中触碰。

## 6. 隔离环境演练（已验证）

### 6.1 目的与边界

验证“当前已构建产物 → 回滚到上一已验证产物”的部署/回滚路径：下载 artifact、放置到 `deploy/cd/dist`、校验、重建容器、验证内容、保留旧产物。演练在独立目录与独立容器名/端口完成，**不接触生产容器、不使用 `/opt/gameevaluate-cd/.env`、不触发任何 workflow**。

演练环境：Docker 29.10.1、Docker Compose v5.8.1；工作目录 `/root/gameeval-sys/.work/frontend-docs-rehearsal`（本地临时目录，不入库）。证据日志：`/root/gameeval-sys/.work/frontend-docs-rehearsal/drill-evidence.log`。

演练使用的版本：

| 角色 | commit | CI run | artifact 获取 |
| --- | --- | --- | --- |
| 当前已发布（演练起点） | `9d352c8`（merge PR #26） | `51305116710`（main push，`build-output`） | `gh run download`；与本地 `deploy/dist` 内容一致（`diff -rq` 无差异） |
| 上一已验证（回滚目标） | `82bf8a69`（2026-06-02 main，最后一次大规模上传前版本） | `26829546910`（CI success） | 原 artifact 已过期（超过保留期），按同一 commit 在隔离目录 `git archive 82bf8a69` + 复用当前 `node_modules` 执行 `npm run build` 重建；产物与当前 artifact 资源 hash 不同 |

> 说明：2026-12-23 时，`76d83814`（PR #26 分支）与 `9d352c8` 源码一致，产物内容相同；为验证真实的“不同版本回滚”，回滚目标选用 `82bf8a69`。生产回滚应使用生产曾验证且 artifact 可用的 run；本演练不替代生产审批。

### 6.2 已执行步骤与结果

1. 下载当前 artifact（`gh run download 51305116710 -n build-output`）到隔离目录；校验 `index.html`、`assets/` 存在（`deploy/dist` 与 artifact 逐文件一致）。
2. 在隔离目录构建上一版本（`git archive 82bf8a69` → 链接当前 `node_modules` → `npm run build`），产物与当前 artifact 资源 hash 不同（例如当前 `index-CakINL9v.js`，上一版 `index-C2_GyRQr.js`）。
3. 用 `git archive` 分别取出两个 commit 的 `deploy/cd/`，把各自产物放到 `deploy/cd/dist`；为避免与生产冲突，仅在**演练副本**中修改 compose：镜像 `gameevaluate-frontend:drill`、容器名 `gameevaluate-frontend-drill`、端口 `127.0.0.1:18999:8080`、`env_file: ./.env`（从 `.env.template` 复制，未使用生产 `.env`）。两个 commit 的 `deploy/cd` diff 为空。演练时第 4–7 步均在各自副本的 `deploy/cd` 目录执行。
4. 启动“当前”部署（在演练副本的 `deploy/cd` 下）：`docker compose up -d --build --remove-orphans`；验证：
   - `curl http://127.0.0.1:18999/` 返回当前 `index.html`，SHA-256 与 artifact 一致（`7b306386...`），引用 `/assets/index-CakINL9v.js`；
   - `/`、`/index.html`、`/assets/index-CakINL9v.js`、`/assets/index-6FcrKSp7.css`、`/some/spa/route` 均 200 且 Content-Type 正确（JS `application/javascript`、CSS `text/css`、路由回退 `text/html`）；
   - 容器内 `/usr/share/nginx/html/index.html` 与 artifact 一致；nginx 渲染出 `listen 8080`、`try_files ... /index.html`、`proxy_pass http://host.docker.internal:8899`。
5. 执行回滚（在演练副本中）：`docker tag` 保存当前镜像（`gameevaluate-frontend:drill-9d352c8`）→ `mv dist dist.rollback-9d352c8` 保留旧产物 → 将 `82bf8a69` 产物复制为 `dist` → `docker compose up -d --build --remove-orphans`。验证：
   - 服务端 `index.html` SHA-256 变为 `7cbaa826...`，与上一版本 artifact 一致，引用 `/assets/index-C2_GyRQr.js`；
   - 新资源 `/assets/index-C2_GyRQr.js` 返回 `200 application/javascript`；旧资源 `/assets/index-CakINL9v.js` 返回 **`200 text/html`**（`try_files` 回退到 `index.html`）——印证 2.4 第 4 条：不能以 200 判断资源存在；
   - `dist.rollback-9d352c8` 完整保留，可再次切回。
6. 再次切回当前版本（re-rollback）：把保留的 `dist.rollback-9d352c8` 复制回 `dist`，重新 `docker compose up -d --build`；`index.html` SHA-256 回到 `7b306386...`，引用 `index-CakINL9v.js`。
7. 清理：`docker compose down --remove-orphans`（仅移除演练容器/网络）；确认无 `gameevaluate` 演练容器残留。
8. 额外验证 F02 后的 `deploy/cd/docker-compose.yml` 标签机制：在隔离副本的 `deploy/cd` 下使用当前 `deploy/cd` 配置（保留 `org.opencontainers.image.revision`/`com.gameeval.ci-run-id` 标签；按演练隔离要求仅替换镜像名/容器名/端口与 `env_file` 为演练值，使用 `./.env` 而不使用生产 `/opt/gameevaluate-cd/.env`），执行 `DEPLOY_COMMIT_SHA=9d352c839769e8b00b85a38f4b03b526e8e4ac41 DEPLOY_RUN_ID=51305116710 docker compose up -d --build`；`docker inspect` 验证容器标签为 `revision=9d352c83...`、`run=51305116710`，随后 `docker compose down --remove-orphans`。该步骤说明 CD 的容器 revision 校验依赖的标签注入方式可用。

结论：在隔离环境中，`deploy/cd` 的部署、替换 `dist`、重建容器、内容级校验与回滚/再次切回均可复现；容器 revision 标签注入已验证；`build-meta.json` 的写入/校验脚本已在本地以 `npm run ci:write-build-meta` + `npm run ci:verify-build-meta` 验证（commit `9d352c8...`、`runId=local` 通过），但真实 CD 中的 artifact 校验与部署链路需在 F02 合并且人工触发一次受控演练后确认（见 6.4）。本次回滚演练使用的旧 artifact 无 `build-meta.json`，手工校验以文件 hash/内容为准。

### 6.3 复用演练步骤（不接触生产）

以下步骤可在任意隔离机器上重复；所有路径替换为带时间戳的临时目录，端口选未占用端口（示例 `18999`）。

```bash
set -euo pipefail
REPO=/path/to/GameEvalSys-Frontend
WORK=/path/to/isolated/rehearsal-$(date +%Y%m%d-%H%M%S)
mkdir -p "$WORK/artifacts/current" "$WORK/artifacts/prev"

# 1) 当前与回滚目标（均为已验证 commit/run；旧 artifact 过期则用隔离构建替代）
cd "$REPO"
gh run download <CURRENT_RUN_ID> -R AleFlyX/GameEvalSys-Frontend -n build-output -D "$WORK/artifacts/current"
gh run download <PREV_RUN_ID> -R AleFlyX/GameEvalSys-Frontend -n build-output -D "$WORK/artifacts/prev"

# 2) 准备隔离部署副本（各自 commit 的 deploy/cd 配置 + 对应产物）
mkdir -p "$WORK/deploy-current" "$WORK/deploy-prev"
git archive <CURRENT_SHA> deploy/cd | tar -x -C "$WORK/deploy-current"
git archive <PREV_SHA> deploy/cd | tar -x -C "$WORK/deploy-prev"
mkdir -p "$WORK/deploy-current/deploy/cd/dist" "$WORK/deploy-prev/deploy/cd/dist"
cp -a "$WORK/artifacts/current/." "$WORK/deploy-current/deploy/cd/dist/"
cp -a "$WORK/artifacts/prev/." "$WORK/deploy-prev/deploy/cd/dist/"
# 仅修改演练副本：改镜像/容器名/端口/env_file，避免与生产冲突
#   image: gameevaluate-frontend:drill
#   container_name: gameevaluate-frontend-drill
#   ports: ["127.0.0.1:18999:8080"]
#   env_file: ["./.env"]（从 .env.template 复制，勿用生产 .env）
# 如当前沙箱/runner 的 /root/.docker 只读，可设置：
#   export DOCKER_CONFIG="$WORK/docker-config" BUILDX_CONFIG="$WORK/buildx"

# 3) 部署当前版本并核对内容
cd "$WORK/deploy-current/deploy/cd"
cp .env.template .env
docker compose up -d --build --remove-orphans
curl -fsS http://127.0.0.1:18999/ | sha256sum
sha256sum dist/index.html

# 4) 回滚到上一版本（保留旧产物；复制目标产物；重建）
docker tag gameevaluate-frontend:drill gameevaluate-frontend:drill-<CURRENT_SHA_SHORT>
mv dist dist.rollback-<CURRENT_SHA_SHORT>
cp -a "$WORK/deploy-prev/deploy/cd/dist" dist
docker compose up -d --build --remove-orphans
curl -fsS http://127.0.0.1:18999/ | sha256sum
sha256sum dist/index.html

# 5) 验证资源 Content-Type 与 SPA 回退（不要只看 200）
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:18999/assets/<hash>.js
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:18999/admin/project

# 6) 再次切回（可选）后清理演练容器；不要清理生产容器/卷
# mv dist dist.rollback-prev && cp -a dist.rollback-<CURRENT_SHA_SHORT> dist && docker compose up -d --build
docker compose down --remove-orphans
```

演练完成标准：两次 `sha256sum` 与对应产物一致；目标资源 Content-Type 正确、SPA 回退为 `text/html`；旧产物已归档；演练容器已清理；无生产资源/端口/容器被触碰。

### 6.4 演练未覆盖项

- 未在生产 runner/生产宿主机执行，未验证 `/opt/gameevaluate-cd/.env` 权限与 `production` environment 审批。
- 未触发真实 `cd.yml`（避免部署，且 runner 已废弃）；F02 的 CD 流程（来源校验、artifact build-meta 校验、容器标签校验）仅在本地做过 YAML/Compose config/mock 单测/脚本验证，**未在真实 GitHub Actions/runner 执行**；待新 runner 就绪后按 `docs/dev/ci-cd-alignment.md` §8 先做非生产验证与回滚演练，再启用生产 CD。
- 未验证后端接口、登录/上传链路与真实浏览器缓存行为；上线前需在预发/隔离环境补做 4.3 中的接口与浏览器验证。
- 未覆盖长于 30 天的 artifact 保留期策略与旧 run 回滚；已知限制见 5.4 与 2.3。

## 7. 常见失败与排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| CD run 一直 `queued` / 不开始 | 无可用 self-hosted runner（已废弃/离线）或 runner 标签不匹配 `[self-hosted, gameeval_frontend]` | 当前不要触发 `cd.yml`；改用 5.3/5.4 手工路径。恢复 runner 后检查 `gh api .../actions/runners` 与 §0；恢复前先处理历史 queued run，避免自动部署旧版本 |
| CD 被跳过/失败：`Refusing to deploy` | 非可信仓库、非 `main`、非 `push`、CI 非 success，或 `run_id`/`commit_sha` 不一致 | 用 `gh run view` 核对该 run 的 `event/head_branch/conclusion/head_repository/head_sha`；重新选择已验证 `main` push run |
| CD 失败：build metadata not found / invalid | artifact 早于 F02、未包含 `build-meta.json` 或产物目录不完整 | 使用 F02 之后的 run；旧版本走 manual 重建（5.4）；不要伪造 meta |
| CD 失败：git HEAD does not match build metadata | 检出 commit 或 artifact 不匹配 | 不要手工修正；重新选择正确 run；检查 workflow 是否被改动 |
| CD 失败：container revision 不匹配 | compose 未重建/误用旧镜像/标签未注入 | 检查 `docker compose ps`、`docker inspect`、`DEPLOY_COMMIT_SHA`；重新执行 `up -d --build` |
| 回滚后白屏/MIME 错误 | 浏览器/代理缓存旧 `index.html`；nginx 对缺失 `/assets/*` 回退 `index.html` 返回 200 | 强刷/清缓存；确认 `dist` 为完整同一构建；必要时临时清理上游缓存；后续可对 `index.html` 增加 no-cache 配置（待 infra 评估） |
| `curl /api/upload/...` 返回 HTML 200 | `deploy/cd` 无 `/api/upload/` 代理 | 使用 `deploy/manual`（含 BFF）或另行代理 BFF；不要误认为上传成功 |
| 上传 direct/merge 503 `FILE_RECEIPT_SECRET_INVALID` | manual `.env` 未配置 `FILE_RECEIPT_SECRET` 或长度 <32 | 在宿主机 `.env` 配置随机密钥（>=32 字符，与 JWT_SECRET 不同），重建 BFF 容器；不在仓库/聊天中暴露 |
| CD 部署成功但上传不可用 | 使用 `deploy/cd`（无 BFF/代理） | 确认部署模式；启用上传需 manual 或独立 BFF |
| CD 绿灯/容器已启动但页面不可用 | CD 只校验容器存在 + revision 标签，无 HTTP 健康检查 | 必须按 4.3 做 curl/浏览器验收；检查 nginx 配置、env、后端代理、`/build-meta.json` 与静态资源 |
| `workflow_dispatch` 回滚未经审批直接部署 | `production` environment 未配置 Required reviewers/部署分支限制 | 在仓库 Settings → Environments 为 `production` 配置保护规则后再启用 CD（见 `ci-cd-alignment.md` §8） |
| 回滚后 revision 标签为 `unknown`/空 | 手工部署未传 `DEPLOY_COMMIT_SHA`，或目标 commit 的 compose 尚未包含标签（F02 之前） | 手工部署传 `DEPLOY_COMMIT_SHA=<sha> DEPLOY_RUN_ID=<run_id>`；目标 compose 需为 F02 之后版本；否则改用 `build-meta.json`/文件 hash 追溯 |
| `/build-meta.json` 返回 404 | 使用 `deploy/manual`（无该文件）或 nginx 已加 deny 规则 | 确认部署方式；`deploy/manual` 以 commit/构建产物记录追溯，不要伪造 meta |
| 容器启动后 nginx 配置错误 | `/opt/gameevaluate-cd/.env` 缺少 nginx 模板变量或值非法 | 对照 `deploy/cd/.env.template` 与 `deploy/cd/nginx.conf` 补齐变量；重建容器；不要打印密钥 |
| 部署历史未写入 warning | `/opt/gameevaluate-cd/deploy-history` 不可写/权限不足 | 检查目录与 runner 用户权限（`deploy/runner-permission-guide.md`）；Step Summary 仍可查 |
| 手工部署与 CD 互相覆盖/端口冲突 | 两套部署同时运行（同容器名/镜像名/端口） | 停用其中一套并确认；同一宿主机仅保留一种部署方式 |
| 旧 run 无法回滚 | artifact 超过 30 天或早于 F02 | 走 manual 重新构建（5.4）或先用代码回滚重新走 CI 得到新 run |
| 回滚后菜单/路由异常 | 后端菜单/`componentCode`/权限与旧前端不匹配，或菜单缓存残留（旧版本可能为 `menuTree`，新版本为 `menuTree:v2:<role>:<id>`） | 退出登录/清理浏览器对应 `localStorage` key 后重登触发重新拉取 `/auth/routes`；新版登出/401 会自动清理动态路由与菜单缓存；检查后端菜单与旧 `routeMap` 的 `componentCode` 是否兼容；必要时后端同步回滚 |

## 8. 相关文档

- [ARCHITECTURE.md](../../ARCHITECTURE.md)（路由/权限/会话/缓存/上传/部署拓扑）
- [AGENTS.md](../../AGENTS.md)（Agent 禁止生产操作、提交/PR 约束）
- [docs/dev/frontend-release.md](../dev/frontend-release.md)（F01–F02 发布工程对齐记录与已知限制）
- [deploy/README.md](../../deploy/README.md)、[deploy/cd/README.md](../../deploy/cd/README.md)、[deploy/manual/README.md](../../deploy/manual/README.md)
- [deploy/runner-permission-guide.md](../../deploy/runner-permission-guide.md)
- `.github/workflows/ci.yml`、`.github/workflows/cd.yml`、`scripts/ci/`（`lib/build-meta.mjs`、`lib/deploy-source.mjs`、`write-build-meta.mjs`、`verify-build-meta.mjs`）
- `docs/dev/ci-baseline.md`（F01 基线）、`docs/dev/ci-cd-alignment.md`（F02 对齐、CD 当前不可执行说明、runner 恢复清单 §8）；若最终 workflow 再变，以 workflow 与该文档为准
- [docs/refactor/refresh-token-httponly-cookie-migration.md](../refactor/refresh-token-httponly-cookie-migration.md)（refresh Cookie 与 401 行为）
- [upload-bff/README.md](../../upload-bff/README.md)、[upload-bff/FLOW.md](../../upload-bff/FLOW.md)（上传链路；README 状态以代码为准）
