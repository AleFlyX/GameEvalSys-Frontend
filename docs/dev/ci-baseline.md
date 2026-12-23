# 前端构建与测试基线（F01 / Issue #13）

> 记录时间：2026-12-23（Asia/Shanghai）
> 基线提交：`9d352c839769e8b00b85a38f4b03b526e8e4ac41`（`main`，改动以未提交工作树形式验证）
> 范围：`package.json`、`package-lock.json`、`.nvmrc`、`.gitignore`、`scripts/ci/`、`docs/dev/ci-*.md`；
> 未改动 `src/`、`upload-bff/`、`deploy/manual/`、`deploy/README.md`。
> CI/CD 部署对齐（F02 / Issue #14）与「CD 当前不可执行」说明见 [ci-cd-alignment.md](ci-cd-alignment.md)。

## 1. 结论

- 锁文件可移植性已修复：`package-lock.json` 中 515 个 `resolved` 由 `https://registry.npmmirror.com/...`
  改为 `https://registry.npmjs.org/...`（仅改 URL 前缀，`integrity` 等字段未变）。
- 在**默认 npm 配置**（registry 为 `https://registry.npmjs.org/`、`allow-remote=none`，不使用
  `allow-remote=all` 或任何 registry override 参数）下，干净副本的 `npm ci` 成功。
- 测试门禁非交互且失败非零：`test:unit`、`test:gate` 均为 `vitest run`；CI 不再自适应跳过，
  缺脚本/无测试文件/测试失败都会以非零退出。
- `quality:check` 与 CI lint 参数已统一为 `npm run lint:check`；`lint:check:base` 仅保留为历史宽松参数。
- Node 版本对齐：`.nvmrc` = `24`，CI 通过 `actions/setup-node@v4` 的 `node-version-file: .nvmrc` 使用 Node 24；
  `engines.node` 保持 `^20.19.0 || >=22.12.0`（与 Vite 7 要求一致，覆盖 Node 24 LTS 与本地 Node 26）。
- `src/auto-imports.d.ts`、`src/components.d.ts` 为 `vite.config.js` 自动生成的编辑器声明文件，
  已加入 `.gitignore`，不纳入版本（见 §6）。

## 2. 实测环境

| 项 | 值 |
| --- | --- |
| 本地宿主机 | Node `v26.13.1` / npm `12.2.3` |
| CI 目标（`.nvmrc`） | Node `24.24.0` / npm `11.21.3`（下载官方二进制在隔离目录复测） |
| npm 默认配置 | `registry=https://registry.npmjs.org/`、`allow-remote=none`（`npm config get` 实测） |
| 隔离缓存 | `npm_config_cache=/root/gameeval-sys/.work/npm-cache`（仅因宿主机 `/root/.npm` 不可写；未改全局 npm 配置） |
| 隔离副本 | `/root/gameeval-sys/.work/fe-clean-run`（Node 26）与 `fe-clean-node24`（Node 24） |

隔离副本构造方式：用 `git ls-files` 复制当前工作树的跟踪文件，再补入新增的 `.nvmrc` 与 `scripts/`，
并排除 `node_modules`、`deploy/dist`、`src/auto-imports.d.ts`、`src/components.d.ts` 等本地产物/生成物；
`.git` 以只读符号链接指向仓库，用于 `git rev-parse HEAD` 校验。**未删除或覆盖共享工作树的 `node_modules`。**

## 3. 锁文件问题与方案

### 3.1 复现

原始锁文件 515 个 `resolved` 全部指向 `https://registry.npmmirror.com/`。在干净副本中直接用默认配置执行
`npm ci`（Node 26.13.1 / npm 12.2.3）：

```text
npm error code EALLOWREMOTE
npm error Fetching packages of type "remote" have been disabled
npm error Refusing to fetch "zrender@https://registry.npmmirror.com/zrender/-/zrender-6.0.0.tgz"
EXIT=1
```

原因：npm 12 默认 `allow-remote=none`，会拒绝从非当前配置 registry（默认 `https://registry.npmjs.org/`）的
远程 URL 抓取 tarball；锁文件写死了 npmmirror 地址。

### 3.2 方案

将 `package-lock.json` 中 515 处 `resolved` 前缀统一替换为 `https://registry.npmjs.org/`，其余字段保持不变
（`git diff`：515 insertions / 515 deletions，全部是 `resolved` 行）。不引入 `.npmrc`、不固定镜像源、
不依赖 `allow-remote=all`，因此：

- 默认配置 `npm ci`（npm 12 / npm 11）均可直接通过；
- 包 tarball 与 `integrity` 校验保持 npm 官方源，CI 与开发者环境一致；
- 不使用私有/区域镜像，避免镜像同步延迟或不可达造成的不可复现。

> 注意：若有人使用镜像 registry 执行 `npm install`，可能把 `resolved` 重写回镜像地址并再次触发 npm 12
> `EALLOWREMOTE`。请使用 `npm ci` 安装，或显式保持 npm 官方 registry；详见 §8 技术债。

## 4. Node / engines / CI 对齐

| 配置 | 值 | 依据 |
| --- | --- | --- |
| `.nvmrc` | `24` | CI 与本地开发统一到当前 LTS 主版本；`actions/setup-node@v4` 直接读取 |
| `.github/workflows/ci.yml` | `node-version-file: .nvmrc`、`cache: npm` | 不再硬编码 `node-version: 24`，改一处即对齐 |
| `package.json#engines.node` | `^20.19.0 \|\| >=22.12.0` | 与 Vite 7 的运行时要求一致；覆盖 Node 20.19+/22.12+/24/26；不因 CI 使用 24 而收窄到单一版本 |
| 本地实测 | Node 26.13.1 与 Node 24.24.0 均通过全部四项 | 见 §5 |

## 5. 验证证据

### 5.1 干净副本全流程（Node 26.13.1 / npm 12.2.3）

在 `fe-clean-run` 中按顺序执行（未使用任何 `--allow-remote`/registry 参数）：

| 步骤 | 命令 | 退出码 | 耗时 | 摘要 |
| --- | --- | --- | --- | --- |
| 依赖安装 | `npm ci` | 0 | 27s（本地缓存已热） | `added 422 packages, and audited 423 packages`；`33 vulnerabilities`（1 low / 10 moderate / 18 high / 4 critical） |
| Lint 门禁 | `npm run lint:check` | 0 | 6s | 无错误 |
| 测试门禁 | `npm run test:gate` | 0 | 1s | `Test Files 12 passed (12)`、`Tests 194 passed (194)` |
| 非交互单测别名 | `npm run test:unit` | 0 | 1s | 与 `test:gate` 相同（`vitest run`）：12 files / 194 tests passed |
| 构建 | `npm run build` | 0 | 25s（Vite `built in 22.44s`） | 产物输出到 `deploy/dist` |
| 构建元数据 | `npm run ci:write-build-meta` | 0 | <1s | 写入 `deploy/dist/build-meta.json`（本地回退：`ref=refs/heads/main`、`runId=local`） |
| 元数据校验 | `npm run ci:verify-build-meta` | 0 | <1s | `git HEAD == commitSha == expected`、repository/ref/runId 一致 |
| 综合门禁 | `npm run quality:check` | 0 | — | `lint:check` + `test:gate` + `build` 全通过（12 files / 194 tests；`built in 23.14s`） |

CI 环境变量模拟（`GITHUB_REPOSITORY=AleFlyX/GameEvalSys-Frontend`、`GITHUB_SHA=<HEAD>`、
`GITHUB_REF=refs/heads/main`、`GITHUB_REF_NAME=main`、`GITHUB_EVENT_NAME=push`、
`GITHUB_RUN_ID=123456789`、`GITHUB_RUN_ATTEMPT=1`、`GITHUB_WORKFLOW=CI`）下重跑写入与校验：
退出码均为 0，`runId=123456789`、`ref=refs/heads/main`、`commitSha=9d352c83...`。

### 5.2 干净副本全流程（Node 24.24.0 / npm 11.21.3，CI 目标版本）

使用全新空缓存（`/root/gameeval-sys/.work/node24-cache`）与独立副本 `fe-clean-node24`：

| 步骤 | 退出码 | 耗时 | 摘要 |
| --- | --- | --- | --- |
| `npm ci` | 0 | 299s（冷缓存） | `added 422 packages, and audited 423 packages` |
| `npm run lint:check` | 0 | 6s | 无错误 |
| `npm run test:gate` | 0 | 1s | 12 files / 194 tests passed |
| `npm run build` | 0 | 24s（Vite `built in 21.07s`） | 成功 |
| CI 环境变量写/校验 `build-meta.json` | 0 | <1s | 校验通过 |

### 5.3 失败非零验证

| 场景 | 命令 | 结果 |
| --- | --- | --- |
| 注入失败测试 | 临时新增 `src/domain/__tests__/__ci_gate_probe.test.js`（`expect(1).toBe(2)`）后 `npm run test:gate` | 退出码 1；`1 failed \| 12 passed (13 files)`、`1 failed \| 194 passed (195 tests)`；临时文件已删除 |
| 无任何测试文件 | `./node_modules/.bin/vitest run --root <空目录>` | 退出码 1；`No test files found, exiting with code 1` |
| 缺失 `test:gate` 脚本 | 空 `package.json` 执行 `npm run test:gate` | 退出码 1（npm 报 missing script；未使用 `--if-present`） |
| 元数据 runId 不匹配 | `node scripts/ci/verify-build-meta.mjs deploy/dist --expected-run-id 999999 ...` | 退出码 1；`runId "123456789" does not match expected run id 999999` |
| 元数据 SHA 被篡改 | 将 `commitSha` 改为全 0 后再次校验 | 退出码 1；`git HEAD ... does not match build metadata commitSha ...` |
| 元数据缺失 | 临时移走 `build-meta.json` | 退出码 1；`build metadata not found` |
| repository/ref 不匹配 | `--expected-repo fork/... --expected-ref refs/heads/feature` | 退出码 1；两项均报 mismatches |

## 6. 生成文件 `src/auto-imports.d.ts` / `src/components.d.ts` 处理结论

- 生成来源：`vite.config.js` 中 `AutoImport({ dts: "src/auto-imports.d.ts" })` 与
  `Components({ dts: "src/components.d.ts" })`，在 `npm run dev` 与 `npm run build` 时由插件重写。
- 用途：仅给编辑器/类型提示提供自动导入与组件类型声明；项目是 JS（`jsconfig.json`、无 TypeScript 源码、
  无 `tsc`/`vue-tsc` 类型检查步骤），构建、Lint、Vitest 都不依赖它们。
- 实测：干净副本（不含这两个文件）中 `lint:check`、`test:gate`、`build` 全部通过，并在 build 时重新生成它们。
- 忽略验证：将更新后的 `.gitignore` 放入已构建的隔离副本后，`git status --short` 不再显示这两个文件
  （`git check-ignore -v` 命中 `.gitignore` 第 40/41 行）。
- 结论：**不纳入版本，加入 `.gitignore`**（`.gitignore` 末尾新增两项）。这样构建后工作树不再产生
  `?? src/auto-imports.d.ts` / `?? src/components.d.ts` 噪声，也避免与依赖升级产生无意义 diff；干净 clone 后
  执行一次 `npm run dev` 或 `npm run build` 即重新生成，IDE 类型提示恢复。不要手改这两个文件。
- 未改 `vite.config.js` 的 `dts` 路径（保持现有开发/构建行为，避免影响团队 IDE 约定）。

## 7. 脚本与 CI 门禁变更

`package.json`：

| 脚本 | 变更前 | 变更后 | 说明 |
| --- | --- | --- | --- |
| `test:unit` | `vitest`（watch 交互模式） | `vitest run` | 非交互、执行完自动退出 |
| `test:gate` | `npm run test:unit --if-present` | `vitest run` | 直接调用 vitest；缺脚本/无测试/失败均非零 |
| `quality:check` | `npm run lint:check:base && npm run test:gate && npm run build` | `npm run lint:check && npm run test:gate && npm run build` | 与 CI 的 `lint:check` 对齐；不再跳过 `no-unused-vars`、`vue/multi-word-component-names` |
| `ci:write-build-meta` | 无 | `node scripts/ci/write-build-meta.mjs deploy/dist/build-meta.json` | CI 构建后写入 SHA 元数据 |
| `ci:verify-build-meta` | 无 | `node scripts/ci/verify-build-meta.mjs deploy/dist` | 本地/CI 校验元数据与 git HEAD |

`lint:check:base`、`lint`、`format`、`build` 等保持原样；`lint:check:base` 仅保留为历史宽松参数，不再作为门禁。

`.github/workflows/ci.yml`：

- 删除 “Test gate (adaptive)” 中检查脚本并 `skip test gate` 的 shell；改为直接 `npm run test:gate`。
- 新增 `Write build metadata`、`Verify build metadata` 步骤（仅非 PR 且 `refs/heads/main`），
  产物上传 `deploy/dist`（内含 `build-meta.json`），保留 30 天。
- `npm ci`、`lint:check`、`test:gate`、`build` 顺序不变；Node 改用 `.nvmrc`；Checkout 设置
  `persist-credentials: false`；权限保持 `contents: read`。
- 结果：缺测试脚本时 `npm run test:gate` 直接失败，不会静默变绿；PR 只做质量门禁、不上传可部署产物
  （部署限制见 [ci-cd-alignment.md](ci-cd-alignment.md)）。

`vitest.config.js`、`vite.config.js` 未改动：现有 `vitest` 配置与 `build.outDir`（`deploy/dist`）已满足要求，
`vitest run` 由脚本约束为一次性运行。

## 8. 已知技术债与后续建议

1. **依赖漏洞**：`npm audit` 基线报告 33 个漏洞（1 low / 10 moderate / 18 high / 4 critical）；**2026-12-23 批 1 升级后（axios 1.23.0 / vite 7.3.8 / vue 3.5.48 / echarts 6.1.0 / element-plus 2.14.10）降至 23 个（1 low / 8 moderate / 10 high / 4 critical，2026-12-24 复核一致）**。残余 **4 个 critical** 为 `cross-spawn`（传递，eslint/execa 链，`fixAvailable:true`）、`tinypool`（传递，vitest 链）、嵌套 `vite@5.4.21`（vitest/vite-node 链；根 vite 7.3.8 已修复）与 `vitest@1.6.1`（直接 dev，需 major）；`xlsx@0.18.5` 为 **high**（直接 prod，npm 无修复版本）。其余 9 个 high（`brace-expansion`、`browserslist`、`flatted`、`js-yaml`、`minimatch`、`nanoid`、`rollup`、`ws`、`zod`）均可非 major 修复。**批次归属**：批 2 = `xlsx` 替换 + 17 项非 major 残余（含 `cross-spawn` 等）；批 3 = vitest 5.1.2（清除 vitest/tinypool/嵌套 vite/vite-node/esbuild 共 5 项）；**无 high/critical 以 risk-accept 结项**；逐包清单与归属见 [dependency-audit.md](dependency-audit.md) §2.5、§3。基线 high/critical 涉及
   `vite`、`vitest`、`tinypool`、`rollup`、`postcss`、`axios`、`vue`、`@vue/server-renderer`、`xlsx`、
   `cross-spawn`、`lodash`/`lodash-es`、`js-yaml`、`form-data`、`ws` 等（含 devDependencies；其中 axios/vue/postcss/lodash/form-data 等已随批 1 修复）。当前 CI 不因 audit
   失败；批 2/3 完成前建议保持该状态（特别是 `xlsx@0.18.5` 无 npm 修复版本，须在批 2 替换/评估，不能仅按版本升级处理）。
2. **npm 12 allowScripts**：本地 npm 12.2.3 与 Node 24 自带 npm 11.21.3 都会提示 5 个 install script 未在
   `allowScripts` 白名单（`vue-demi`、`esbuild@0.27.2`、`esbuild@0.21.5` ×2）。当前因平台预编译包可用，
   安装/构建/测试均通过；未来 npm 若强制阻止脚本可能影响安装，需要显式 review/approve 或调整依赖。
3. **测试栈陈旧/双版本**：`vitest` 为 `^1.0.0`，而 `vite` 为 `^7.3.1`，安装树中同时存在
   `esbuild@0.21.5` 与 `0.27.2`；建议规划升级 vitest 与相关插件并复核 `vitest.config.js`。
4. **门禁覆盖有限**：无 TypeScript/`vue-tsc` 类型检查、无覆盖率阈值；12 个测试文件/194 个测试主要集中在
   `src/domain/`，页面/组件交互缺少自动化测试；`upload-bff/` 有自己的 `node --test` 与 `quality:check`，
   不在根 CI 中执行（如需纳入 CI 需单独增加 job）。
5. **Lint 历史宽松参数**：`lint:check:base` 仍可绕过两条规则；建议确认无历史包袱后删除，或明确仅用于
   一次性迁移。`eslint --cache` 使用 `.eslintcache`（已 gitignore）。
6. **锁文件 registry 无自动守卫**：目前靠约定避免用镜像重写 `resolved`；可考虑增加 CI 检查（只允许
   `registry.npmjs.org`）或团队统一 npm 官方源。`.npmrc` 未提交，以免覆盖开发者本机 registry 设置。
7. **安装耗时**：冷缓存 `npm ci` 实测约 5 分钟（npm 11，网络波动影响大）；CI job `timeout-minutes: 20` 足够，
   但首次运行或网络差时需关注；`setup-node` 的 npm 缓存可缓解后续运行。
8. **Node/npm 版本漂移**：CI 由 `.nvmrc` 固定到 Node 24 主版本（实际 24.24.0 自带 npm 11.21.3），本地宿主机为
   Node 26.13.1/npm 12.2.3；未固定 npm 版本（无 `packageManager` 字段），两者在 install-scripts 行为上已有差异，
   后续可评估统一 npm 版本。
9. **engines 范围**：`>=22.12.0` 也允许非 LTS 的 23/25 等版本；这是为兼容 Vite 7 的官方声明而保留，若团队
   只支持 LTS，可考虑收窄为 `^20.19.0 || ^22.12.0 || >=24.0.0`（需同步 `.nvmrc` 与 CI 说明）。
10. **生成声明文件**：已 gitignore；新 clone 后需运行一次 `npm run dev` 或 `npm run build` 才生成
    `src/auto-imports.d.ts`、`src/components.d.ts`（仅影响编辑器提示，不影响构建/测试）。
11. **格式化范围**：`npm run format` 仅格式化 `src/`；`scripts/ci/` 与 YAML 未纳入 Prettier 检查，靠 ESLint 与
    actionlint 保证基本质量。
12. **CD 当前不可执行**：self-hosted runner 已废弃且暂无替代，CD 相关配置仅作为将来恢复后的正确配置保留，
    未在真实 Actions/runner 上验证；详见 [ci-cd-alignment.md](ci-cd-alignment.md)。
13. **Actions 版本固定**：workflow 使用 `actions/checkout@v4`、`actions/setup-node@v4`、
    `actions/upload-artifact@v4`、`actions/download-artifact@v4`、`actions/github-script@v7` 主版本标签，
    未固定到 commit SHA；供应链加固时建议 pin SHA。
14. **`paths-ignore` 行为**：纯 `docs/**`、`*.md` 变更不会触发 CI；相关 PR 需在描述中提供本地门禁命令证据
    （与仓库文档约定一致）。
15. **`deploy/manual` 与 `upload-bff` 未在本次重建/验证**：`deploy/manual/Dockerfile` 仍在镜像构建阶段设置
    `npm config set registry https://registry.npmmirror.com`（按范围未改）；npm 默认 `replace-registry-host=npmjs`
    会在配置镜像源时替换锁文件中的 npmjs host，但本次未实际构建 manual 镜像或运行 `upload-bff` 测试。
    若后续 manual 构建出现依赖源问题，请检查镜像 registry 与 npm 版本。`upload-bff` 未改动，根 Lint 仍覆盖其 JS。
16. **未在云端 GitHub Actions 实跑**：本次未 push、未触发 workflow；Node 24 验证使用官方二进制在隔离目录完成，
    GitHub 托管 runner 的 `actions/setup-node` 缓存、npm 实际小版本与云端网络耗时尚未实测；首次 push/PR 后需确认
    `Quality Gate` 通过（`npm ci` 冷缓存可能接近 5 分钟，job 限制 20 分钟）。

## 9. 复现命令

```bash
# 隔离副本（不要删除/覆盖共享工作树的 node_modules）
mkdir -p /root/gameeval-sys/.work/fe-clean-run
cd /root/gameeval-sys/GameEvalSys-Frontend
git ls-files -z | tar --null -T - -cf - | tar -xf - -C /root/gameeval-sys/.work/fe-clean-run
cp -a .nvmrc scripts /root/gameeval-sys/.work/fe-clean-run/
cd /root/gameeval-sys/.work/fe-clean-run
ln -s /root/gameeval-sys/GameEvalSys-Frontend/.git .git   # 仅用于 git rev-parse HEAD 校验

export npm_config_cache=/root/gameeval-sys/.work/npm-cache
export TMPDIR=/root/gameeval-sys/.work/tmp

npm ci
npm run lint:check
npm run test:gate
npm run build
npm run ci:write-build-meta
npm run ci:verify-build-meta

# 综合门禁
npm run quality:check

# 本地未设置 GITHUB_* 时，write-build-meta 使用 git HEAD/remote 回退（event/runId=local）
```

> 生产部署/runner 操作禁止：本次验证未 push、未触发任何 workflow、未操作生产容器/数据/`/opt/gameevaluate-cd/.env`。
> CD 相关验证范围与限制见 [ci-cd-alignment.md](ci-cd-alignment.md)。
