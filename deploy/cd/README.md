# CD 专用部署

这个目录只负责“CI 产物 + Nginx 打包”流程，不在 Docker 内构建前端。

> **当前状态：self-hosted runner 已废弃，暂无替代 runner，CD 当前不可执行。**
> 下文的自动部署与 `workflow_dispatch` 回滚配置（`.github/workflows/cd.yml`）保留为将来新 runner
> 就绪后的正确配置，**尚未在真实 GitHub Actions / runner 上验证**；runner 恢复前请不要手动触发
> `cd.yml`。本目录的手工部署方式（见下）与 `deploy/manual/` 不受影响。

## 目标自动部署流程（runner 恢复后启用，当前未验证）

1. 代码 push 到 `main` 后触发 [CI](../../.github/workflows/ci.yml)：
   `npm ci` → `lint:check` → `test:gate` → `build` → 写 `deploy/dist/build-meta.json` 并校验 → 上传
   `build-output` artifact（保留 30 天）。
2. CI 成功后触发 [CD](../../.github/workflows/cd.yml)（`workflow_run`），仅当满足以下全部条件才部署：
   - 仓库是可信仓库 `AleFlyX/GameEvalSys-Frontend`；
   - 触发事件是 `push`、分支是 `main`、结论是 `success`，且触发 run 的 head 仓库就是可信仓库（fork/PR 不会部署）。
3. CD 按触发运行的 `head_sha` 检出部署配置，按 `run-id` 下载该运行的 `build-output`，并校验：
   - `git rev-parse HEAD` == `build-meta.json` 的 `commitSha` == 触发运行 `head_sha`；
   - `build-meta.json` 的 `repository` / `ref`（`refs/heads/main`）/ `runId` 与预期一致；
   - `deploy/cd/dist/index.html` 与 `assets/` 存在。
   任一项不一致立即失败，不会执行 `docker compose`。
4. 校验通过后，在 `deploy/cd` 下执行 `docker compose up -d --build --remove-orphans`，随后校验运行中容器的
   `org.opencontainers.image.revision` 标签是否等于目标 SHA。
5. 部署成功后写入部署记录：
   - GitHub Actions 的 Step Summary 与日志；
   - 宿主机 `/opt/gameevaluate-cd/deploy-history/<UTC时间>-<sha前缀>.json`（目录不可写时降级为 warning，不使部署失败）；
   - 容器标签 `org.opencontainers.image.revision`、`com.gameeval.ci-run-id`；
   - 镜像内 `/usr/share/nginx/html/build-meta.json`（与 `deploy/cd/dist/build-meta.json` 相同）。

`build-meta.json` 内容示例：

```json
{
  "schemaVersion": 1,
  "repository": "AleFlyX/GameEvalSys-Frontend",
  "commitSha": "<40 位 commit SHA>",
  "ref": "refs/heads/main",
  "refName": "main",
  "event": "push",
  "runId": "1234567890",
  "runAttempt": "1",
  "workflow": "CI",
  "builtAt": "2026-01-01T00:00:00.000Z"
}
```

## 手工部署（保留原有方式）

不使用 workflow、直接在本机用 `deploy/cd` 部署时，流程保持不变：

1. 在运行此服务的 Linux 上创建前端 Nginx 环境配置：
   将 `deploy/cd/.env.template` 的内容复制到 `/opt/gameevaluate-cd/.env`，并按需修改。

   ```bash
   cp deploy/cd/.env.template /opt/gameevaluate-cd/.env
   ```

2. 准备 `deploy/cd/dist`：
   - 自动部署时由 CD 下载 CI 的 `build-output` 到该目录；
   - 手工部署时可在本机 `npm ci && npm run build` 后执行
     `mkdir -p deploy/cd/dist && cp -r deploy/dist/. deploy/cd/dist/`（`deploy/cd/dist` 已被 gitignore），
     或从一次成功的 CI run 下载 artifact：`gh run download <run-id> -n build-output -D deploy/cd/dist`。
3. 进入 `deploy/cd` 后执行（建议带上 SHA/run id 以便容器标签可追溯）：

   ```bash
   DEPLOY_COMMIT_SHA="$(git rev-parse HEAD)" DEPLOY_RUN_ID="manual" \
     docker compose up -d --build --remove-orphans
   ```

   不设置 `DEPLOY_COMMIT_SHA` / `DEPLOY_RUN_ID` 时标签为 `unknown`，不阻塞部署。

## 手工触发 CD（部署最新 / 回滚；runner 恢复后可用，当前不可执行）

`cd.yml` 提供 `workflow_dispatch` 入口，且只允许在 `main` 上触发（`github.ref == 'refs/heads/main'`）：

- 部署 `main` 上最新一次成功的 push CI 产物（不带参数）：

  ```bash
  gh workflow run cd.yml --ref main
  ```

- 回滚到某个已验证的 CI run（推荐同时传 `commit_sha` 二次确认）：

  ```bash
  # 先找到上一已验证的成功 CI run
  gh run list --workflow=ci.yml --branch=main --status=success --limit=10
  gh workflow run cd.yml --ref main -f run_id=<RUN_ID> -f commit_sha=<EXPECTED_SHA>
  ```

  CD 会通过 GitHub API 重新校验该 run：必须是可信仓库、`push`、`main`、CI 工作流、`success`、
  `head_repository` 为可信仓库；随后检出该 run 的 `head_sha`（包含当时的 `deploy/cd` 配置），
  下载并校验该 run 的 artifact 后再部署。因此回滚后的部署配置、产物、镜像标签均来自同一提交。

  注意：
  - 只有 **F02 合并之后产生** 的 CI run 才带 `build-meta.json`；更早的 run/artifact 没有 SHA 元数据，CD 会拒绝部署。
    这类历史版本只能通过回滚代码后重新走 CI，或按 `deploy/manual` 手工构建部署。
  - `workflow_dispatch` 在 GitHub 侧只允许有写权限的仓库成员触发；建议同时在仓库 Settings → Environments →
    `production` 配置 Required reviewers / 部署分支保护，使生产部署需要人工批准。
  - 回滚到旧提交时，旧提交的 `deploy/cd/docker-compose.yml` 必须已包含 revision 标签（F02 合并后才有）。

## 部署后核对（可追溯 SHA；runner 恢复后适用）

```bash
# 容器标签
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' \
  "$(cd deploy/cd && docker compose ps -q gameevaluate-frontend)"

# 应用内构建元数据（nginx 根目录下的 build-meta.json，由同一 artifact 复制进镜像）
curl -fsS http://127.0.0.1:8999/build-meta.json

# 宿主机部署历史
ls -lt /opt/gameevaluate-cd/deploy-history | head
```

## 环境变量与文件

- `deploy/cd/.env`（宿主机固定路径 `/opt/gameevaluate-cd/.env`）只负责 Nginx 运行时变量，由 `env_file:` 注入容器。
- `DEPLOY_COMMIT_SHA`、`DEPLOY_RUN_ID` 是 **compose 插值变量**：由 CD 的 docker 步骤（或手工部署的 shell）导出，
  不是 `env_file` 的内容；不设置时标签为 `unknown`。
- `deploy/cd/Dockerfile` 不执行前端 build，只复制 `deploy/cd/nginx.conf` 与 `deploy/cd/dist`。
- 宿主机端口 `8999` 映射到容器 `8080`；镜像名保持 `gameevaluate-frontend:latest`（为兼容现有手工脚本，
  未改为 SHA tag，SHA 通过容器标签与 `build-meta.json` 追溯）。
- 手工部署方式见 [deploy/manual](../manual/README.md)，与本流程互不影响；`upload-bff` 不受影响。

更完整的发布/回滚背景与已知限制见 [docs/dev/ci-cd-alignment.md](../../docs/dev/ci-cd-alignment.md) 与
[docs/dev/ci-baseline.md](../../docs/dev/ci-baseline.md)。
