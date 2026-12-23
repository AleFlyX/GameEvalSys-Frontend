# 异常改动梳理（2026-04-21）

## 1. 总览

基于 `git status --short` 统计：

- 已跟踪文件修改：38
- 未跟踪新增文件：31
- 变更主要集中在 `src/`（业务代码）和 `docs/`（文档）

说明：本次仓库存在大量与 CI 接入无直接关系的并行改动，属于“同一工作区下的混合改动”状态。

---

## 2. 按风险分组

### A. 与本次 CI 任务直接相关（低风险，可保留）

- `.github/workflows/ci.yml`
- `package.json`

结论：这是本轮改造的目标改动。

### B. 业务代码大范围改动（中高风险，建议单独 PR）

典型范围：

- `src/pages/admin/**`
- `src/pages/normal/**`
- `src/pages/public/login/**`
- `src/api/**`
- `src/layouts/**`
- `src/composables/**`

结论：改动面广，建议按“模块拆分”提交，避免与基础设施改动混在一起。

### C. 实验/临时/样例文件（高噪音，建议清理或隔离）

典型文件：

- `src/pages/normal/home/HomePageTmp2.vue`
- `src/pages/normal/home/HomePageTmp3.vue`
- `src/pages/public/login/test/**`
- `src/test/pages/agent.vue`
- `src/layouts/PagePanel copy.vue`
- `src/pages/normal/scoring/groups/components/test/ScoringForm copy.vue`

结论：命名显示为临时或实验用途，建议迁移到 `experiments/` 或删除，避免进入主分支。

### D. 自动生成/派生文件（建议纳入规范管理）

典型文件：

- `src/auto-imports.d.ts`
- `src/components.d.ts`

结论：属于工具生成物，需要明确策略：

- 方案 1：提交到仓库（保证开箱即用）
- 方案 2：加入 `.gitignore` 并在 CI 生成

当前建议：保持“提交到仓库”，并统一由 `npm run build` 产出。

### E. 资源与文档新增（低风险，但需评审）

典型文件：

- `src/assets/qqew.jpg`
- `docs/**` 下多份新增文档

结论：需确认是否为正式资产（版权、用途、是否被引用）。

---

## 3. 建议的拆分提交策略（单人可执行）

1. `infra/ci`：只包含 CI 和脚本改动。
2. `refactor/business-*`：按模块拆分业务改动（例如 project、scoring、login）。
3. `docs/*`：文档独立提交。
4. `chore/cleanup`：清理临时文件、copy 文件、实验文件。

这样能降低回归风险，也便于以后定位问题。

---

## 4. 本次已完成的 CI 强化

- CI 改为显式三段门禁：`Lint gate`、`Test gate`、`Build gate`
- 新增 `test:gate` 脚本：`npm run test:unit --if-present`
- `quality:check` 已串联 `lint + test + build`
- 新增 `workflow_dispatch`（支持手动触发）
- 新增 `concurrency`（同分支并发时取消旧任务）
- 新增 `timeout-minutes` 与最小 `permissions`

说明：当前测试门禁为“渐进式门禁”。一旦你接入 `test:unit`，CI 会自动强制执行测试。
