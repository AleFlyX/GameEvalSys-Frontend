# CI/CD 提交与产物对齐（F02 / Issue #14）

> 记录时间：2026-12-23（Asia/Shanghai）
> 关联：F01 构建/测试基线见 [ci-baseline.md](ci-baseline.md)。
>
> **当前状态：self-hosted runner 已废弃，暂无替代 runner，CD 当前不可执行。**
> `.github/workflows/cd.yml` 的修复（来源校验 / `head_sha` 对齐 / SHA 校验 / 手工入口 / 并发）
> 已保留为将来新 runner 就绪后的正确配置，**但未在真实 GitHub Actions / self-hosted runner 上运行验证**。
> 本次未推送、未触发任何 workflow、未执行 `docker compose up`、未操作生产容器/数据/`.env`。
> 新的 runner 就绪并重新启用 CD 前，请按 §11 的恢复清单复核；当前生产变更请使用既有手工部署流程
> （[deploy/manual](../../deploy/manual/README.md) 或 [deploy/cd](../../deploy/cd/README.md) 的手工步骤）。

## 1. 原问题

修改前的 `.github/workflows/cd.yml`：

- `workflow_run` 只要 `conclusion == 'success'` 就进入部署，未校验触发 run 是否来自可信仓库的 `push` 到 `main`，
  也未排除 fork/PR 触发的 run；
- 部署时 `actions/checkout` 检出浮动的 `ref: main`，而 artifact 却用 `workflow_run.id` 下载；
  在 `main` 连续推送时可能把旧提交的产物部署到新提交的部署配置上（提交/产物混用）；
- 下载 artifact 后没有任何 SHA 校验，无法证明产物来自该 run 的 `head_sha`；
- 权限仅 `contents: read`，跨 run 下载 artifact 缺少 `actions: read`；
- 无 `environment`、无按环境串行的并发组；
- 无部署记录可追溯提交 SHA，也没有回滚到上一已验证产物的 workflow 入口。

## 2. 修复后行为（目标状态，待 runner 恢复后启用）

### 2.1 触发与信任条件

`cd.yml` 同时保留 `workflow_run` 与 `workflow_dispatch` 两种入口：

| 触发 | 仓库 | 分支/事件 | 结论 | 是否部署 |
| --- | --- | --- | --- | --- |
| `workflow_run`（CI completed） | `AleFlyX/GameEvalSys-Frontend` | `event == 'push'` 且 `head_branch == 'main'` 且 `head_repository.full_name == 'AleFlyX/GameEvalSys-Frontend'` | `success` | 部署 |
| `workflow_run`（PR，含 fork PR） | 任意 | `event == 'pull_request'` 或 `head_repository` 非可信仓库 | 任意 | 跳过（job 级 `if` 直接 skip，不占用 runner、不下载产物） |
| `workflow_run` | 不可信仓库 | 任意 | 任意 | 跳过（`github.repository` 校验） |
| `workflow_run` | 可信仓库 | `main` 以外的分支 / 失败 / 取消 / 超时 | 非 `success` | 跳过 |
| `workflow_dispatch` | 可信仓库且 `github.ref == 'refs/heads/main'` | 手工触发 | — | 进入解析校验：仅部署「可信仓库 + `push` + `main` + CI 工作流 + `success`」的 run |
| `workflow_dispatch` | 非可信仓库或非 `main` ref | — | — | 跳过 |

`ci.yml` 侧：

- 保留 `push`（仅 `main`）、`pull_request`（`main`）、`workflow_dispatch`；
- 只有 `github.event_name != 'pull_request' && github.ref == 'refs/heads/main'` 才写入/校验 `build-meta.json` 并上传
  `build-output`；**PR 只做 lint/test/build 门禁，不产生可部署产物**；
- `permissions: contents: read`；`concurrency: ci-${{ github.ref }}`、`cancel-in-progress: true`。

### 2.2 部署对齐流程（`cd.yml` job `deploy`）

1. **Checkout deploy tooling (trusted main)**：先检出可信 `main` 的脚本，仅用于解析与校验；
2. **Resolve deploy source (CI run + commit)**（`actions/github-script@v7` 调用
   `scripts/ci/lib/deploy-source.mjs`）：
   - `workflow_run`：取 payload 的 `workflow_run.id` 与 `head_sha`，通过 GitHub API 重新读取该 run；
   - `workflow_dispatch`：`run_id` 为空时列出 `main` 上最新成功的 `push` CI run；指定 `run_id` 时精确取该 run
     （回滚路径）；`commit_sha` 若填写则必须等于 run 的 `head_sha`；
   - 统一校验 API 返回的 run：`repository.full_name` 与 `head_repository.full_name` 均为
     `AleFlyX/GameEvalSys-Frontend`、`event == 'push'`、`head_branch == 'main'`、`status == 'completed'`、
     `conclusion == 'success'`、`path == '.github/workflows/ci.yml'`、`name == 'CI'`、`head_sha` 为 40 位 hex；
   - 输出 `run_id`、`run_attempt`、`head_sha`；任一不满足立即失败（不进入后续步骤）。
3. **Checkout triggering commit**：`ref: ${{ steps.source.outputs.head_sha }}`、`fetch-depth: 1`、
   `persist-credentials: false` —— 部署配置（`deploy/cd`、`scripts/ci`）来自与产物完全相同的提交，不再使用浮动 `main`。
4. **Download build artifact from triggering CI run**：`actions/download-artifact@v4`，`name: build-output`、
   `run-id: steps.source.outputs.run_id`、`repository: ${{ github.repository }}`、
   `github-token: ${{ secrets.GITHUB_TOKEN }}`，解压到 `deploy/cd/dist`。
5. **Verify artifact SHA and metadata**（`scripts/ci/lib/build-meta.mjs#verifyBuildMeta`）：
   - `deploy/cd/dist/build-meta.json` 存在且 schema 合法；
   - `git rev-parse HEAD`（当前 checkout）== `meta.commitSha` == `steps.source.outputs.head_sha`；
   - `meta.repository == 'AleFlyX/GameEvalSys-Frontend'`、`meta.ref == 'refs/heads/main'`、
     `meta.runId == steps.source.outputs.run_id`；
   - `deploy/cd/dist/index.html` 与 `deploy/cd/dist/assets/` 存在；
   - 任一项不一致立即失败，不执行 `docker compose`。
6. **Rebuild and restart containers**：在 `deploy/cd` 下执行
   `docker compose up -d --build --remove-orphans`，并注入 `DEPLOY_COMMIT_SHA`、`DEPLOY_RUN_ID` 用于容器标签。
7. **Verify running container revision**：通过 `docker compose ps -q gameevaluate-frontend` 找到容器并检查
   `org.opencontainers.image.revision` 标签等于目标 `head_sha`；不一致则 job 失败。
8. **Record deployment metadata**：写入 Step Summary、日志与宿主机历史
   `/opt/gameevaluate-cd/deploy-history/<UTC时间>-<sha前缀>.json`（目录不可写时仅 warning，不使部署失败）。

### 2.3 连续推送不混用

- CI 层：`concurrency.group: ci-${{ github.ref }}`、`cancel-in-progress: true`。`main` 上连续推送时，较旧的进行中
  CI run 会被取消（`conclusion != success`），不会产生成功的可部署 run；只有最新完成且成功的 run 触发 CD。
- CD 层：`concurrency.group: cd-production`、`cancel-in-progress: false`，同一生产环境串行；`environment: production`。
- 对齐层：每次部署都使用**触发 run 的 `head_sha`** 检出配置，并校验 artifact 的 `commitSha`/`runId` 与该 run 一致，
  因此即使存在多个 run/多次重跑，也不会把 A 提交的产物配到 B 提交的配置上。
- 说明：GitHub concurrency 会取消同组中「较旧的 pending」run（这是平台行为）；生产状态以实际执行完成的最后一次部署为准。

### 2.4 权限、隔离与并发

| 项 | 设置 |
| --- | --- |
| `permissions` | `contents: read` + `actions: read`（跨 run 下载 artifact 所需；无写权限） |
| 信任校验 | 多层：job `if`（仓库/事件/分支/head 仓库/结论）+ `deploy-source` API 复核 + `verifyBuildMeta` 校验 |
| Secret 使用 | 仅 `secrets.GITHUB_TOKEN` 用于下载 artifact；无 PAT、无额外 secret |
| Checkout | `persist-credentials: false`，不在工作区残留凭据 |
| Runner | 保留现有标签 `[self-hosted, gameeval_frontend]`（当前 runner 已废弃，标签不变以待新 runner 复用或统一修改） |
| Environment | `production`；仅在 GitHub 仓库设置中配置保护规则（Required reviewers / 部署分支）后才形成人工审批门禁 |
| Concurrency | `cd-production`，`cancel-in-progress: false` |

## 3. 部署记录与 SHA 追溯

1. **容器标签**：`deploy/cd/docker-compose.yml` 新增（不改变镜像名/端口/卷）：
   - `org.opencontainers.image.revision`：`${DEPLOY_COMMIT_SHA:-unknown}`
   - `org.opencontainers.image.source`：`https://github.com/AleFlyX/GameEvalSys-Frontend`
   - `com.gameeval.ci-run-id`：`${DEPLOY_RUN_ID:-unknown}`
2. **产物内元数据**：`deploy/dist/build-meta.json` 随 artifact 下载到 `deploy/cd/dist/`，并随 Dockerfile 复制进镜像
   `/usr/share/nginx/html/build-meta.json`（可通过 `curl http://127.0.0.1:8999/build-meta.json` 查看；
   注意该文件是公开静态资源，仅含仓库、SHA、run id 等非敏感构建信息，如需隐藏可在 `deploy/cd/nginx.conf` 加 deny）。
3. **工作流记录**：Step Summary 的 `Deployment record` 区块 + job 日志；包含 commit SHA、CI run id/attempt、
   触发方式、操作者、部署时间。
4. **宿主机历史**：`/opt/gameevaluate-cd/deploy-history/<UTC时间>-<sha前缀>.json`（尽力而为）。

核对命令（runner 恢复后）：

```bash
# 容器标签
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' \
  "$(cd deploy/cd && docker compose ps -q gameevaluate-frontend)"

# 应用内构建元数据（同一 artifact 复制进镜像）
curl -fsS http://127.0.0.1:8999/build-meta.json

# 宿主机部署历史
ls -lt /opt/gameevaluate-cd/deploy-history | head
```

## 4. 回滚到上一已验证产物

> **当前 CD 不可执行**（runner 已废弃），以下 workflow 回滚路径待新 runner 就绪后生效；此前请使用手工流程。

### 4.1 通过 CD `workflow_dispatch`（推荐，runner 恢复后）

```bash
# 1) 找到要回滚到的成功 CI run（必须是 F02 合并后产生的 run，artifact 才带 build-meta.json）
gh run list --workflow=ci.yml --branch=main --status=success --limit=10

# 2) 指定 run_id 触发 CD；commit_sha 可选，用于二次确认
gh workflow run cd.yml --ref main -f run_id=<RUN_ID> -f commit_sha=<EXPECTED_SHA>
```

CD 会重新通过 API 校验该 run 是否满足「可信仓库 + push + main + CI 工作流 + success」，
检出该 run 的 `head_sha`（含当时的 `deploy/cd` 配置），下载该 run 的 `build-output`，
按 §2.2 第 5 步校验 `git HEAD == meta.commitSha == run.head_sha`、`meta.runId == run_id`、`ref`/`repository` 后部署。
部署记录会写入新的回滚操作记录（`trigger: workflow_dispatch`、对应 `ciRunId` 与 SHA）。

- 不传 `run_id` 等价于「部署 `main` 上最新一次成功 push CI 的产物」，可用于 runner 恢复后的首次手工补部署；
- 只允许 `main` 上触发（job `if` 检查 `github.ref == 'refs/heads/main'`）；请从 `main` 发起 dispatch；
- GitHub 侧仅写权限成员可 dispatch；建议同时给 `production` environment 配置 Required reviewers。

### 4.2 手工回滚（不依赖 CD workflow，runner 不可用时也可参考）

```bash
# 1) 下载目标 run 的产物（需本机 gh 已登录且有 Actions 读取权限；不要覆盖生产工作区）
gh run download <RUN_ID> -n build-output -D deploy/cd/dist

# 2) 在目标 commit 的 checkout 中校验元数据（--repo-dir 指向该 commit 的工作区）
node scripts/ci/verify-build-meta.mjs deploy/cd/dist \
  --repo-dir . \
  --expected-sha <EXPECTED_SHA> \
  --expected-repo AleFlyX/GameEvalSys-Frontend \
  --expected-ref refs/heads/main \
  --expected-run-id <RUN_ID>

# 3) 使用该 checkout 的 deploy/cd 配置部署（仅在明确允许手工操作的环境执行）
DEPLOY_COMMIT_SHA=<EXPECTED_SHA> DEPLOY_RUN_ID=<RUN_ID> \
  docker compose up -d --build --remove-orphans

# 4) 核对容器 revision 标签
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' \
  "$(docker compose ps -q gameevaluate-frontend)"
```

> 当前生产环境的手工部署/回滚请优先遵循 [docs/operations/release-rollback.md](../operations/release-rollback.md)
> 与 [deploy/manual](../../deploy/manual/README.md) 的既有流程；本次未执行任何生产或 runner 操作。

## 5. 离线验证记录（不代表 CD 可执行）

因 runner 已废弃，**未进行**真实 `workflow_run`/`workflow_dispatch`/`docker compose up`/生产验证；
仅做了以下本地/静态验证：

1. **actionlint 1.7.7**（下载官方 release 二进制到 `/root/gameeval-sys/.work/bin/actionlint`）：

   ```bash
   actionlint -ignore 'label "gameeval_frontend" is unknown' .github/workflows/ci.yml .github/workflows/cd.yml
   # 退出码 0
   ```

   说明：唯一原始报错是 `label "gameeval_frontend" is unknown`（actionlint 不认识 self-hosted 自定义标签）；
   runner 标签属既有配置，未改。未新增 `.github/actionlint.yaml`（不在本次写作用域），因此复跑需带 `-ignore`。
2. **YAML 解析**：用 `js-yaml` 解析 `ci.yml`/`cd.yml`，确认 job `if` 与步骤序列符合预期。
3. **Compose 校验**：将 `deploy/cd/docker-compose.yml` 复制到隔离目录，把 `env_file` 指向临时占位文件后执行
   `docker compose -f docker-compose.yml config`（**未执行 `up`/未启动任何容器**）：
   - 退出码 0；
   - 设置 `DEPLOY_COMMIT_SHA=<sha> DEPLOY_RUN_ID=123456789` 时，`config` 输出包含对应
     `org.opencontainers.image.revision` 与 `com.gameeval.ci-run-id` 标签；
   - 不设置时两标签为 `unknown`（保持手工部署向后兼容）。
4. **来源解析逻辑单元测试**（`.work/test-ci-libs.mjs`，mock GitHub API，18 个断言全部通过）：
   - `workflow_run` 正常路径输出 `run_id/run_attempt/head_sha`；
   - 拒绝 fork head 仓库、PR run、失败 run、payload/API SHA 不一致、非法 SHA；
   - `workflow_dispatch` 显式 `run_id`+`commit_sha` 成功；`commit_sha` 不匹配失败；非数字 run_id 失败；
   - 不传 `run_id` 时从列表挑选最新成功 `main` push run（跳过失败与 PR run）；无成功 run 失败；
   - 拒绝非可信仓库、非 CI workflow path、API 错误、未知触发事件；
   - `createBuildMeta`/`validateBuildMeta` 字段派生与非法输入校验。
5. **元数据脚本实测**（隔离副本，详见 [ci-baseline.md](ci-baseline.md) §5）：
   - 本地回退与 CI 环境变量两种写入/校验均成功；
   - 篡改 `commitSha`、错误 `runId`、缺失元数据、错误 `repository`/`ref` 均退出码 1。

## 6. 已知限制与风险

1. **CD 未运行验证**：runner 已废弃，`cd.yml` 未经真实 GitHub Actions 触发；首次恢复时必须先在非生产/隔离环境
   走一遍 `workflow_run` 与 `workflow_dispatch` 回滚演练（见 §11）。
2. **Environment 保护规则不在代码中**：若仓库未提前创建 `production` environment 或未配置 Required reviewers，
   GitHub 会在首次引用时自动创建无保护规则的环境，`workflow_dispatch` 将无人工审批直接部署。恢复 CD 前务必在
   Settings → Environments 配置保护规则与部署分支限制。
3. **回滚范围限制**：
   - 只有 F02 合并后产生的 CI run 才带 `build-meta.json`，更早的历史 artifact 会被校验拒绝；
   - artifact 保留 30 天（`retention-days: 30`），超过保留期的 run 无法回滚，只能回退代码重新跑 CI 或使用手工部署；
   - 回滚目标 commit 的 `deploy/cd/docker-compose.yml` 需已包含 revision 标签（同为 F02 之后），否则第 7 步标签校验会失败；
   - 回滚使用目标 commit 自带 `scripts/ci/lib/build-meta.mjs` 进行校验（F02 之后才有），若未来元数据格式变更需保持向后兼容。
4. **健康检查缺失**：部署后只校验容器存在与 revision 标签，`docker compose up -d` 成功不代表应用 HTTP 可用；
   建议后续增加 healthcheck/HTTP 探活（沿用既有行为，本次未引入）。
5. **元数据公开**：`/build-meta.json` 为 nginx 静态资源，暴露仓库名、commit SHA、run id；均为非敏感构建信息，
   如策略不允许可在 `deploy/cd/nginx.conf` 增加 `location = /build-meta.json { return 404; }`（本次未改 nginx）。
6. **镜像 tag 仍为 `latest`**：为兼容现有手工脚本未改为 SHA tag；SHA 通过容器标签、`build-meta.json` 与部署记录追溯，
   宿主机旧镜像可能累积，后续可评估按 SHA 打 tag。
7. **CI 并发与部署顺序**：`main` 的 CI 会取消同 ref 进行中的旧 run；GitHub concurrency 也会取消同组较旧的 pending run；
   在极端的手工 dispatch 与自动 push 交错时，生产最终状态取决于最后执行的部署，操作者需结合 Step Summary/历史文件确认。
8. **信任边界**：CD 信任「可信仓库 `main` 上的提交」及其 CI 结果；若 `main` 被直接推送恶意提交且 CI 通过，该提交会被部署
   （这是 CI/CD 的固有信任模型）。应通过分支保护/Required reviews 保护 `main`。
9. **仓库改名/迁移**：信任仓库名在 `cd.yml` job `if`、校验步骤、记录步骤以及 `scripts/ci/lib/deploy-source.mjs`
   （`TRUSTED_REPOSITORY`）、README/文档中多处硬编码；改名时需同步修改。runner 标签 `gameeval_frontend` 若随新 runner
   变化也需调整。
10. **新增 `actions/github-script@v7` 依赖**：self-hosted runner 需能拉取该官方 action；现有 `checkout@v4`/`download-artifact@v4`
    已要求支持 node20 的 runner，新 runner 需满足。
11. **Actions 未 pin 到 commit SHA**：使用主版本标签（`@v4`/`@v7`）；供应链加固时建议固定 SHA。
12. **未改动范围**：`deploy/manual/`、`upload-bff/`、生产容器、`/opt/gameevaluate-cd/.env` 均未改动；当前生产手工流程不受影响。

## 7. 变更文件

- `.github/workflows/cd.yml`：触发条件、权限、`environment`/并发、来源解析、`head_sha` 检出、artifact 校验、
  容器标签核对、部署记录、`workflow_dispatch` 回滚入口。
- `.github/workflows/ci.yml`：Node 对齐 `.nvmrc`、移除自适应测试跳过、写/校验 `build-meta.json`、
  仅非 PR main 上传 artifact、权限/并发注释说明。
- `scripts/ci/lib/build-meta.mjs`：`createBuildMeta` / `validateBuildMeta` / `verifyBuildMeta`。
- `scripts/ci/write-build-meta.mjs`、`scripts/ci/verify-build-meta.mjs`：CLI 入口（CI 与本地可用）。
- `scripts/ci/lib/deploy-source.mjs`：`validateCiRun` / `resolveDeploySource`（GitHub API 校验，含单测）。
- `deploy/cd/docker-compose.yml`：新增 revision/source/ci-run-id 容器标签（默认 `unknown`，不改镜像名/端口）。
- `deploy/cd/README.md`：CD 当前不可执行声明、目标流程、手工部署、回滚入口、追溯核对命令。
- `deploy/cd/Dockerfile`、`deploy/cd/nginx.conf`、`deploy/cd/.env.template`、`deploy/manual/`、`upload-bff/`：未改动。
- `package.json` / `package-lock.json` / `.nvmrc` / `.gitignore` / `docs/dev/ci-*.md`：见 [ci-baseline.md](ci-baseline.md)。

## 8. 新 runner 就绪后的启用检查清单

1. 确认新 self-hosted runner 已注册，标签与 `runs-on: [self-hosted, gameeval_frontend]` 一致（或同步修改 workflow 与文档）。
2. 确认 runner 用户具备 Docker 权限，`/opt/gameevaluate-cd/.env` 可读、`/opt/gameevaluate-cd/deploy-history` 可写
   （参考 [deploy/runner-permission-guide.md](../../deploy/runner-permission-guide.md)）。
3. 在仓库 Settings → Environments 创建 `production`，配置 Required reviewers / 部署分支限制（仅 `main`）。
4. 先在非生产验证：确认 CI 在 `main` push 上上传带 `build-meta.json` 的 `build-output`；
   触发一次 CD 并核对 Step Summary、容器标签、`/build-meta.json`、`/opt/gameevaluate-cd/deploy-history`；
   再用上一成功 run 的 `workflow_dispatch`（带 `run_id`/`commit_sha`）做一次回滚演练。
5. 验证 PR 与 fork PR 不触发部署（检查 Actions 中 CD run 被 skip，无 docker 操作）。
6. 在分支保护中将 `Quality Gate` 设为必需检查；确认 `ci.yml` 的 `paths-ignore` 与团队约定一致。
7. 若生产需要从当前 `latest` 镜像回退到 F02 之前的版本，请继续使用既有手工部署流程，不要依赖新 CD 回滚路径。
