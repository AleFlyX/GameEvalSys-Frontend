# 前端发布工程说明（F01–F02 对齐记录）

> 面向开发者的发布工程速查；可执行的发布/回滚步骤、兼容矩阵与检查清单以 [docs/operations/release-rollback.md](../operations/release-rollback.md) 为准。
> 状态基线：2026-12-23，`main` + `frontend-infra` 的 F01–F02 改动（`.nvmrc`、`package.json` 脚本、`.github/workflows/ci.yml`/`cd.yml`、`scripts/ci/`、`deploy/cd`、`.gitignore`）。CI/CD 细节以最终 workflow 与 `docs/dev/ci-baseline.md`、`docs/dev/ci-cd-alignment.md` 为准。
>
> **当前状态：CD 的 self-hosted runner 已废弃、暂无替代 runner，自动 CD 与 `workflow_dispatch` 回滚不可执行（会排队），且未在真实 Actions/runner 验证；当前发布/回滚走手工 `deploy/cd` + 已验证 CI artifact 或 `deploy/manual`（见 `docs/operations/release-rollback.md` 5.3/5.4）。**

## 1. 版本与产物

- 发布版本标识：Git commit SHA（40 位）+ CI run id + `build-meta.json`；`package.json` 的 `version` 不用于发布标识。
- 构建：`npm run build` → `deploy/dist`（gitignored）；CI 产物为 `build-output` artifact（仅可信 `main` 的 `push`/手工触发上传，保留 30 天；PR 不上传）。
- 元数据：`npm run ci:write-build-meta` 写 `deploy/dist/build-meta.json`；`npm run ci:verify-build-meta` 校验 `commitSha` 与 `git HEAD` 一致。
- 部署目标：`deploy/cd/dist` 由 CD 下载 artifact 填充；`deploy/cd/Dockerfile` 只拷贝该目录，不在容器内构建。
- 手工部署：`deploy/manual` 在容器内 `npm ci && npm run build`，同时启动 `upload-bff`；不生成 `build-meta.json`。

## 2. CI/CD 关键约束（F02 目标配置；CD 当前不可执行，未在真实 runner 验证）

- 可信来源：仅 `AleFlyX/GameEvalSys-Frontend` 的 `main` push（或 `main` 上的 `workflow_dispatch`）可部署；PR/fork/其他分支只跑 CI 或直接跳过。
- SHA 对齐：CD 检出触发 run 的 `head_sha`，按 `run-id` 下载 artifact，校验 `git HEAD == build-meta.commitSha == run head_sha` 以及 `repository`/`ref=refs/heads/main`/`runId`；任一项不一致不进入 docker 步骤。
- 部署可追溯：容器标签 `org.opencontainers.image.revision`、`com.gameeval.ci-run-id`；Step Summary；宿主机 `/opt/gameevaluate-cd/deploy-history/YYYYMMDDTHHMMSSZ-<sha前12位>.json`；镜像内 `/usr/share/nginx/html/build-meta.json`（公开静态文件）。
- 并发：CI `ci-${{ github.ref }}` 取消旧运行（旧运行不产生可部署成功 run）；CD `cd-production` 串行、不取消。
- 手动入口：`workflow_dispatch` 输入 `run_id`（留空=最新成功 main CI run）与 `commit_sha`（二次确认）；回滚=指定上一已验证的 `run_id`。仅在 `main` 上触发、仅写权限成员可用；生产审批依赖仓库 `production` environment 保护规则（需在 Settings 中配置，代码不强制）。
- 限制：F02 合并前产生的 CI run 无 `build-meta.json`，CD 会拒绝；artifact 保留 30 天；部署后仅校验容器存在 + revision 标签，无 HTTP 健康检查；Actions 未 pin commit SHA；仓库改名/runner 标签变更需同步 workflow、`scripts/ci/lib/deploy-source.mjs` 与文档。
- **当前**：runner 已废弃、暂无替代；不要触发 `cd.yml`。恢复前先处理可能存在的历史 queued CD run，并按 `ci-cd-alignment.md` §8 做非生产验证。

## 3. 本地与门禁验证（2026-12-23，F01/F02 阶段实测）

| 命令 | 结果 |
| --- | --- |
| `npm run test:gate` | 通过：F01/F02 阶段 12 个测试文件、194 个用例；F03–F05 合入后 2026-12-23 复测 20 个测试文件、397 个用例；Wave 3（G05/G06-F/G07）合入后 24 个测试文件 / 439 个用例；2026-12-24 评审修复后 **25 个测试文件 / 461 个用例**（新增 22：刷新失败晚到回归 5、页面直写缓存隔离 9、Page Agent 生命周期 8；Node 24.24.0/npm 11.21.3 与 Node 26.13.1/npm 12.2.3 均通过，见 `ci-baseline.md`） |
| `npm run lint:check` | 通过（无输出错误） |
| `npm run build` | 通过（产物 `deploy/dist`；F01/F02 阶段约 22.7s，F03–F05 合入后复测约 23.6s） |
| `npm run ci:write-build-meta` + `npm run ci:verify-build-meta` | 通过（commit `9d352c8...`，`runId=local`；本地写入的 `build-meta.json` 已移出 `deploy/dist` 以保持与 artifact 一致） |
| 隔离部署/回滚演练 | 通过（手工 `docker compose` 路径；未触发 `cd.yml`）；证据见 `/root/gameeval-sys/.work/frontend-docs-rehearsal/drill-evidence.log`（不提交） |

> F03–F05（会话/权限水合、动态路由生命周期与菜单缓存）合入后复测：`lint:check` 退出码 0、`test:gate` 20 files / 397 tests、`build` 成功（23.6s）。发布/回滚机制与构建产物格式未因其改变，但发布前仍需按 `docs/operations/release-rollback.md` 执行完整门禁与验证。
>
> Wave 3（G05 缓存口径、G06-F 请求 ID、G07 Page Agent 隔离）合入后复测：24 files / 439 tests；2026-12-24 评审修复（F03 刷新失败晚到、F06 页面直写缓存隔离、F08 Page Agent 生命周期）后复测：`test:gate` 25 files / 461 tests、`lint:check` 0、`build` 成功（约 25s）；默认构建下 `vendor-page-agent` 为空 chunk（0 kB），Page Agent 默认关闭。发布/回滚机制与构建产物格式未变；详见 `docs/dev/app-cache.md`、`docs/dev/request-id.md`、`docs/dev/page-agent.md`。

演练要点（详见 `docs/operations/release-rollback.md` 第 6 节；演练基于 F01/F02 的 `9d352c8`，未包含 F03–F05 的会话/路由代码变更，部署与回滚机制不受影响）：

- 当前产物：CI run `51305116710`（`9d352c8`）；回滚目标：`82bf8a69`（CI run `26829546910`，原 artifact 过期，按同 commit 隔离重建）。
- 在隔离副本（容器 `gameevaluate-frontend-drill`、`127.0.0.1:18999`、独立 `.env`）中完成：部署当前 → 验证 `index.html`/资源 hash → 归档并替换为上一版本 `dist` → 重建容器 → 校验内容 → 保留旧产物并再次切回 → 清理演练容器；另验证了 F02 compose 的 revision/run-id 标签注入。
- 观察到：缺失的 `/assets/*` 会被 nginx `try_files` 回退到 `index.html`（HTTP 200、`text/html`）；回滚校验不能只看状态码。

## 4. 已知限制与后续建议

1. **CD 当前不可执行**：self-hosted runner 已废弃、暂无替代；`cd.yml` 仅作为将来配置保留，未在真实 GitHub Actions/runner 验证；当前发布/回滚走 `docs/operations/release-rollback.md` 的手工 `deploy/cd` artifact 或 `deploy/manual`。恢复前需处理可能遗留的 queued CD run，并按 `ci-cd-alignment.md` §8 检查 `production` environment 保护、runner 标签/Docker 权限等。
2. **CD 部署后无 HTTP 健康检查**：只校验容器存在 + revision 标签；发布/回滚必须按 `docs/operations/release-rollback.md` 4.3 做 curl/浏览器验收。`/build-meta.json` 为公开静态文件；镜像 tag 仍为 `latest`，版本靠标签/元数据/部署历史追溯。
3. `deploy/cd` 不含 `upload-bff` 与 `/api/upload/` 代理；启用作业上传需使用 `deploy/manual` 或另行部署/代理 BFF。
4. `deploy/manual/.env.template` 缺少 `FILE_RECEIPT_SECRET` 等回执变量，按模板启动时 direct/merge 会因回执签发返回 503；需在 `.env` 补充（≥32 字符随机值），建议后续在模板中补占位符。
5. `upload-bff/README.md` 的状态/接口章节落后于代码（`/session`、`/receipt`、回执签发已实现）；以 `upload-bff/src/routes/` 与 `.env.example` 为准，建议后续同步。
6. 历史文档/遗留代码：`docs/dev/router.md`、`src/domain/dynamicRoutes/README.md` 已于 2026-12-23 按最终实现更新（按身份菜单缓存 `menuTree:v2:<role>:<id>`、`resetInjectedRoutes`/`resetDynamicRouteState`、空树成功语义、未知 `componentCode` 诊断等）；`docs/dev/dynamic-route-plan.md` 已标注为历史方案（以实现为准）。仍待清理：`src/router/modules/testRoutes.js` 未被引用且含不存在的 `@/test/pages/uploadFile.vue`；`upload-bff/README.md` 落后于代码。这两项不在本次文档任务改动范围，建议后续同步。
7. nginx 对缺失 `/assets/*` 返回 `index.html` 200、且未显式设置 `index.html` 缓存头；回滚后需强刷/清上游缓存。可评估增加 `location ^~ /assets/ { try_files $uri =404; }` 与 `index.html` no-cache（属后续改进，当前未改）。
8. 旧 artifact 仅保留 30 天；更早版本回滚需按 `deploy/manual` 重新构建或回滚代码后重新走 CI；F02 之前的 commit 无 `build-meta.json`、compose 无 revision 标签，不能用于 CD 回滚。

## 5. 相关文档

- 发布/回滚手册（权威）：[docs/operations/release-rollback.md](../operations/release-rollback.md)
- 架构：[ARCHITECTURE.md](../../ARCHITECTURE.md)
- 规范与 Agent 约束：[AGENTS.md](../../AGENTS.md)
- 部署：[deploy/README.md](../../deploy/README.md)、[deploy/cd/README.md](../../deploy/cd/README.md)、[deploy/manual/README.md](../../deploy/manual/README.md)
- F01/F02 详细记录：[docs/dev/ci-baseline.md](ci-baseline.md)、[docs/dev/ci-cd-alignment.md](ci-cd-alignment.md)
