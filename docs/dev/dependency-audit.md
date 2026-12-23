# 前端依赖审计与分批升级方案（G04-F / Issue #21）

- 审计日期：2026-12-23（Asia/Shanghai）；**残余风险复核实测：2026-12-24（Asia/Shanghai）**
- 范围：`GameEvalSys-Frontend/package.json`、`package-lock.json`、`vite.config.js`、`vitest.config.js` 与当前工作树（F01 基线 + F03–F05 合入后）。审计期间 `package.json`/`package-lock.json` 未被修改（mtime 19:22），源码的 F03–F05 变更不影响依赖版本结论。
- 环境：本机 `node v26.13.1 / npm 12.2.3`；CI/`.nvmrc` 为 Node 24；`engines: ^20.19.0 || >=22.12.0`。**`npm audit` 必须使用可写 npm 缓存**（如 `npm_config_cache=/root/gameeval-sys/.work/npm-cache` 或全新可写目录）；只读缓存会导致 packument 拉取失败并产生假阳性（见 §8 复现注意事项）。
- 基线结论（批 1 前，2026-12-23）：**直接生产依赖中有 3 个必须先处理**（`xlsx@0.18.5`、`axios@1.13.4`、`vite@7.3.1` 开发环境）；`npm audit` 共 **33 个漏洞包（1 low / 10 moderate / 18 high / 4 critical）**，直接依赖命中 axios/vue/xlsx（high）、echarts（moderate）、vite/vitest（critical）。**原审计阶段仅审计**：未修改 `package.json`、`package-lock.json`、未执行 `npm install`/`npm audit fix`；未重跑测试（Lead 提供基线：397 tests）。锁文件 515 个 `resolved` 均为 `registry.npmjs.org`（F01 修复已生效）。
- **批 1 实施状态（2026-12-23，已实施，commit `e0732bb`）**：已实施**批 1 安全补丁**：`axios 1.23.0`、`vite 7.3.8`、`vue 3.5.48`、`echarts 6.1.0`、`element-plus 2.14.10`（同步更新 `package-lock.json`，515 个 resolved 仍全部为 `registry.npmjs.org`）。验证：`npm ci`（干净目录，warm cache）成功；`npm run test:gate` 20 files / 397 tests 通过；`npm run lint:check` 0；`npm run build` 成功（约 25.8s）；`npm audit` 由 33 降至 **23（1 low / 8 moderate / 10 high / 4 critical）**。
- **残余风险复核（2026-12-24 实测，`npm audit --json` 23 项，与评审一致）**：逐包清单与归属见 **§2.5**，批次边界见 **§3**。关键更正：残余 **4 个 critical** 为 `cross-spawn`（传递，eslint/execa 链；`fixAvailable:true`）、`tinypool`（传递，vitest 链）、嵌套旧版 `vite@5.4.21`（`vitest/vite-node` 链；根 `vite@7.3.8` 已修复）、`vitest`（直接 devDependency，需 major）；`xlsx@0.18.5` 为 **high**（直接 prod，`fixAvailable:false`），不是 critical；其余 9 个 high（`brace-expansion`、`browserslist`、`flatted`、`js-yaml`、`minimatch`、`nanoid`、`rollup`、`ws`、`zod`）均为传递依赖且 `fixAvailable:true`。**尚未实施**：批 2（`xlsx` 替换 + 17 项非 major 残余修复）、批 3（`vitest@5.1.2`，清除 vitest/tinypool/嵌套 vite/vite-node/esbuild）；**`page-agent@1.12.4` + `zod@4.6.7` 升级与 G07（Issue #25）前端隔离均未实施**（本分支无 G07 代码，`usePageAgent` 仍硬编码外部端点）。**无 high/critical 以 risk-accept 结项**；批 2 完成前仅保留临时缓解（见 §2.5.4）。
- 说明：§1 的审计明细为**批 1 前基线（33 项）**记录，用于说明审计过程与批次依据；批 1 后的当前残余清单（23 项）以 §2.5/§3 为准。
- 原始数据：`/root/gameeval-sys/.work/dep-audit/`（`fe-npm-audit.json`、`fe-npm-outdated.json`、`osv-fe-candidates.json`、`npm-meta/`、`fe-osv-candidates.log`）。

## 1. `npm audit` 与 `npm outdated` 实测结果

> 以下 §1.1–§1.3 为 **批 1 实施前（33 项）的基线记录**，保留用于说明审计依据与批次来源；批 1 后残余清单（23 项）见 §2.5。

### 1.1 npm audit（2026-12-23）

```bash
export npm_config_cache=/root/gameeval-sys/.work/npm-cache TMPDIR=/root/gameeval-sys/.work/tmp
cd GameEvalSys-Frontend && npm audit --json > fe-npm-audit.json   # exit=1（存在漏洞）
```

| 级别 | 数量 | 直接依赖命中 |
|---|---:|---|
| critical | 4 | `vite`（direct dev）、`vitest`（direct dev）；`cross-spawn`、`tinypool`（传递 dev） |
| high | 18 | `axios`、`vue`、`xlsx`（direct prod）；`@vue/server-renderer`、`form-data`、`lodash`/`lodash-es`、`postcss`、`rollup`、`js-yaml`、`brace-expansion`、`minimatch`、`ws`、`nanoid`、`source-map-js`、`browserslist`、`flatted`、`zod`（传递） |
| moderate | 10 | `echarts`（direct prod）；`esbuild`、`vite-node`、`follow-redirects`、`qs`、`semver`、`ajv`、`@humanfs/node`、`baseline-browser-mapping`、`postcss-selector-parser`（传递） |
| low | 1 | `@babel/core`（传递 dev） |
| **合计** | **33** | 515 依赖（prod 106 / dev 409 / optional 98 / peer 2）；advisory URL 去重 105 条 |

修复方式（`fixAvailable`）：
- **无修复版本**：`xlsx`（`fixAvailable=false`）。
- **需要 major 迁移**：`vite`、`vitest`、`tinypool`、`esbuild`、`vite-node`（`fixAvailable` 指向 `vitest@5.1.2`，`isSemVerMajor=true`）——其中 vite 自身在 7.3.8 已修复，只有 vitest 1.x 链仍需 major。
- **可用非 major 修复**：其余全部（axios/vue/echarts/lodash/js-yaml/postcss/rollup/ws 等）。
- `npm audit` 当前未作为 CI 门禁（F01 记录）；不建议在批 2/3 完成、残余清零前直接把 audit 设为必过门禁。

### 1.2 npm outdated（exit=1）

20 个直接依赖落后；`wanted` 与 `latest` 差异较大的：`vitest`（1.6.1，wanted 1.6.1，latest 5.1.2）、`pinia`（3.0.4→4.1.1）、`vue-router`（4.6.4→5.7.6）、`eslint`（9.39.2→10.17.0）、`@eslint/js`（9.39.2→10.0.1）、`vite`（7.3.1→8.4.5）、`xlsx`（0.18.5 无更新）、`axios`（1.13.4→1.23.0）、`page-agent`（1.6.2→1.12.4）、`echarts`（6.0.0→6.1.0）、`element-plus`（2.13.1→2.14.10）、`vue`（3.5.27→3.5.48）、`vue-router`（4.6.4→4.6.5）、`vite-plugin-mock-dev-server`（2.1.1→2.7.2）、`vite-plugin-vue-devtools`（8.0.5→8.2.1）、`@vitejs/plugin-vue`（6.0.3→6.1.2）、`unplugin-auto-import`（21.0.0→21.1.0）、`unplugin-vue-components`（32.0.0→32.1.0）、`eslint-plugin-vue`（10.7.0；`~10.7.0` 锁定，latest 10.14.0）、`globals`（17.2.0→17.15.1）、`prettier`（3.8.1→3.10.3）、`eslint-config-prettier`（10.1.8→10.2.0）。

### 1.3 直接依赖与关键传递依赖清单

直接依赖（23 个；全部在 `src/` 或配置中有实际引用，未发现可删除的直接依赖）：

| 包 | 当前 | 最新 | 类型 | 维护/审计备注 |
|---|---|---|---|---|
| `axios` | 1.13.4 | 1.23.0（2026-12-22） | prod | **high**；多数公告已修复于 1.15–1.21；1.23.0 OSV 0；`^1.13.4` 范围内可直接更新 |
| `vue` | 3.5.27 | 3.5.48（2026-12-18） | prod | high（经 `@vue/server-renderer`，XSS 修复于 3.5.42；SPA 无 SSR，实际暴露低）；3.5.48 OSV 0 |
| `vue-router` | 4.6.4 | 4.6.5（4.x）/5.7.6（major） | prod | 4.6.5 OSV 0；5.x 无安全驱动，暂缓 |
| `pinia` | 3.0.4 | 3.0.4（3.x 最新）/4.1.1（major） | prod | 3.0.4 为 3.x 最新；4.x 暂缓 |
| `element-plus` | 2.13.1 | 2.14.10（2026-12-18） | prod | 2.14.10 将 `lodash`/`lodash-es` 依赖提升到 `^4.18.1`（修复 4.17.23 公告）；OSV 0 |
| `@element-plus/icons-vue` | 2.3.2 | 2.3.2 | prod | 最新；OSV 0 |
| `echarts` | 6.0.0 | 6.1.0（2026-05-19） | prod | **moderate** XSS（GHSA-fgmj-fm8m-jvvx，CVSS 6.1，`<6.1.0`）；6.1.0 OSV 0 |
| `page-agent` | 1.6.2 | 1.12.4（2026-09-06） | prod | 1.12.4 OSV 0；审计时**未按环境变量关闭**（见 §2.4；G07 将实现默认关闭与 env 开关，尚未实施；依赖升级亦未实施），并带 `zod@^4` peer |
| `spark-md5` | 3.0.2 | 3.0.2 | prod | 用于分片上传；OSV 0 |
| `xlsx` | 0.18.5 | 0.18.5（npm 最新，2022-03-24） | prod | **P0**：CVE-2023-30533 / CVE-2024-22363；npm 无修复版本；见 §2.1 |
| `vite` | 7.3.1 | 7.3.8（7.x）/8.4.5（major） | dev | **critical** GHSA-p4f5-76q4-ffq7，7.3.8 修复；项目 `server.host:true` |
| `vitest` | 1.6.1 | 1.6.1（1.x）/5.1.2 | dev | **critical**（CVE-2026-47429）+ 传递 tinypool 2×critical；修复需 major |
| `@vitejs/plugin-vue` | 6.0.3 | 6.1.2 | dev | 兼容 Vite 5–8；OSV 0 |
| `vite-plugin-vue-devtools` | 8.0.5 | 8.2.1 | dev | 8.2.1 支持 Vite 8；OSV 0 |
| `vite-plugin-mock-dev-server` | 2.1.1 | 2.7.2（2026-11-22） | dev | 2.7.2 依赖 `ws ^8.23.0`（修复 ws 公告）；OSV 0 |
| `unplugin-auto-import` | 21.0.0 | 21.1.0 | dev | OSV 0 |
| `unplugin-vue-components` | 32.0.0 | 32.1.0 | dev | OSV 0 |
| `eslint` | 9.39.2 | 9.39.5（9.x）/10.17.0 | dev | 9.39.5 OSV 0；10.x 需单独评估 |
| `@eslint/js` | 9.39.2 | 9.39.5 / 10.0.1 | dev | 跟随 eslint 9.39.5 |
| `eslint-plugin-vue` | 10.7.0 | 10.14.0 | dev | `package.json` 用 `~10.7.0` 锁住 minor；升 10.14.0 需改范围 |
| `eslint-config-prettier` | 10.1.8 | 10.2.0 | dev | 低风险 |
| `globals` | 17.2.0 | 17.15.1 | dev | `^17.0.0` 范围内可更新 |
| `prettier` | 3.8.1 | 3.10.3 | dev | 当前为精确锁定；格式化工具，升 minor 低风险 |

关键传递依赖（`package-lock.json` 实测；完整 515 个包，下列为安全/兼容相关）：

| 包 | 当前 | 修复版本（OSV 实测） | 来源链 | 备注 |
|---|---|---|---|---|
| `tinypool` | 0.8.4 | 2.2.0（OSV 0；需 vitest≥4） | vitest | 2×critical（原型污染→RCE gadget）；开发测试工具 |
| `vite-node` | 1.6.1 | 随 vitest 4/5 移除/升级 | vitest | moderate；1.x 链 |
| `vite`（嵌套） | 5.4.21 | 随 vitest 升级移除 | vitest/vite-node | 受 critical GHSA-p4f5 影响；仅测试链 |
| `esbuild` | 0.27.2 + 0.21.5（嵌套） | 0.28.2 / 随 vitest 升级 | vite / vitest | 0.21.5 moderate；双版本是 F01 #3 |
| `rollup` | 4.57.0 | 4.60.0（OSV 0） | vite | **high** 任意文件写；`vite 7.3.8` 范围内可更新 |
| `postcss` | 8.5.6 | 8.5.35（OSV 0） | vite / vue / devtools | **high** 路径遍历/sourceMappingURL |
| `lodash` / `lodash-es` | 4.17.23 | 4.18.1（OSV 0） | element-plus | high `_.template` 代码注入（应用未用 `_.template`）；element-plus 2.14.10 要求 `^4.18.1` |
| `js-yaml` | 4.1.1 | 4.3.3（OSV 0） | eslint | high DoS；仅解析 eslint 配置（可信输入） |
| `form-data` | 4.0.5 | 4.0.7（OSV 0） | axios | high CRLF 注入；浏览器端不走 Node 表单路径，仍应升级 |
| `follow-redirects` | 1.15.11 | 1.16.3（OSV 0） | axios | moderate；升级 axios 时带出 |
| `brace-expansion` | 1.1.12 | 1.1.21+（1.x） | eslint→minimatch | 5 high + 2 moderate；dev 工具链 |
| `minimatch` | 3.1.2 | 3.1.4+ | eslint | 3 high；dev 工具链 |
| `cross-spawn` | 7.0.6 | 7.1.2（OSV 0） | eslint / vitest→execa | critical（Windows 命令注入）；当前 Linux 环境风险低 |
| `ws` | 8.20.0 | 8.23.4（OSV 0） | vite-plugin-mock-dev-server | 2 high + 1 moderate；升级 mock 插件带出 |
| `nanoid` | 3.3.11 / 5.1.6（devtools） | 3.3.20 / 5.1.16+ | postcss / devtools | high |
| `source-map-js` | 1.2.1 | 1.2.4（OSV 0） | vite/vue | high |
| `browserslist` | 4.28.1 | 4.30.0（OSV 0） | devtools→babel | 2 high |
| `flatted` | 3.3.3 | 3.6.1（OSV 0） | eslint | 2 high |
| `qs` | 6.15.1 | 6.17.2（OSV 0） | mock-dev-server→co-body | 4 moderate |
| `semver` | 7.7.3 | 7.8.6（OSV 0） | eslint-plugin-vue | moderate |
| `ajv` | 6.12.6 | 6.14.0/6.15.0（6.x） | eslint | moderate |
| `@babel/core` | 7.28.6 | 7.29.21 | devtools→inspector | low |
| `postcss-selector-parser` | 7.1.1 | 7.2.1 | eslint-plugin-vue | moderate/low |
| `@humanfs/node` | 0.16.7 | 0.17.0 | eslint | moderate |
| `baseline-browser-mapping` | 2.9.18 | 2.11.46 | devtools→browserslist | moderate |
| `zod` | 4.3.6（peer） | 4.6.7（OSV 0） | page-agent（peer，npm 自动安装） | **high** DoS；page-agent 1.12.4 peer 仍为 `^3.25.0 || ^4.0.0`，需显式升级/固定 |
| `@vue/server-renderer` | 3.5.27 | 3.5.48（OSV 0） | vue | high XSS（SSR 场景）；随 vue 升级 |

## 2. 风险分级与 P0

### 2.1 P0（已确认影响本项目，建议立即处置）

| 编号 | 风险 | 证据与触发路径 | 处置 |
|---|---|---|---|
| **P0-F1** | **`xlsx@0.18.5`：无 npm 修复版本的高危解析漏洞** | 生产直接依赖；`src/pages/admin/user/components/UserMultiAddForm.vue`（管理员批量建用户上传 `.xlsx/.xls`，`XLSX.read` + `sheet_to_json`）与 `csvTest.vue` 均解析用户选择的文件。CVE-2023-30533 原型污染（GHSA-4r6h-8v6p-xvw6，CVSS 7.8）+ CVE-2024-22363 ReDoS（GHSA-5pgg-2g8v-p4x9，CVSS 7.5）。npm `latest` 仍为 0.18.5（2022-03-24）；OSV 对 `xlsx` 的 npm 区间无 fixed 事件；上游修复版仅通过 SheetJS 官方 CDN 分发（0.20.3，非 npm）。与 axios 1.13.4 的原型污染/请求构造 gadget 可形成「恶意 Excel → 原型污染 → 管理员请求被劫持/令牌泄露」风险链（PoC 未构造）。 | **P0**：替换/隔离 xlsx（见批 2）；在完成前，优先把 axios 升到 1.23.0（切断主要 gadget 链）并限制导入文件来源/大小 |
| **P0-F2** | **`axios@1.13.4`：高危公告集中，同主版本可立即修复** | 生产直接依赖，所有 API 请求经 `src/utils/request.js`。审计命中 high（含 GHSA-43fc-jf86-j433 `__proto__` mergeConfig DoS、GHSA-pf86-5x62-jrwf 原型污染 gadget、GHSA-35jp-ww65-95wh MITM、GHSA-hfxv-24rg-xrqf ReDoS 等）；部分为 Node adapter 场景，但原型污染 gadget/Browser 请求路径相关公告不能排除。1.23.0 OSV 0。 | **P0 立即**：`axios` 1.13.4 → **1.23.0**（`^1.13.4` 已允许；可只更新锁文件，或把范围提升到 `^1.23.0`） |
| **P0-F3** | **`vite@7.3.1` 开发服务器 RCE（critical）+ `server.host: true`** | 直接 devDependency；`vite.config.js` 设 `server.host: true`，等价于在局域网暴露 dev server；GHSA-p4f5-76q4-ffq7「Network-exposed development server permits remote code execution」critical，`<7.3.8` 受影响；7.3.8 OSV 0。仅开发环境，不进入生产构建，但开发机可被同网段攻击。 | **P0（开发环境）**：`vite` 7.3.1 → **7.3.8**（同 7.x，低风险），并考虑本地开发默认 `host: 'localhost'`/按需开启；见批 1 |

批 1 后状态（2026-12-24）：P0-F1 **未实施**（`xlsx` 仍为 high，转批 2，见 §2.5/§3.2.1）；P0-F2 **已实施**（axios 1.23.0；audit 不再命中 `axios`/`form-data`/`follow-redirects`）；P0-F3 **已实施**（根 `vite` 7.3.8；audit 不再命中根 `vite`，仅余嵌套 5.4.21 → 批 3；`server.host:true` 的网络暴露收敛仍待单独处理）。

### 2.2 P1（真实风险，但需大版本或条件触发）

| 项 | 说明 | 建议 |
|---|---|---|
| `vitest@1.6.1` + `tinypool@0.8.4`（dev） | vitest critical CVE-2026-47429（仅在启用 Vitest UI server 时可被读取/执行文件；项目 `test:gate` 为 `vitest run`，未用 `--ui`）；tinypool 2×critical（原型污染→RCE gadget，需要控制 worker options，测试/开发环境）。`npm audit` 修复指向 `vitest@5.1.2`（major）。`vitest@3.2.7` 仍命中 1 moderate（CVE-2026-84373，`@vitest/mocker` 路径遍历，修复 4.1.11）且依赖 tinypool 1.1.1（仍 critical）→ 不作为目标。`vitest@4.1.12`、`5.1.2` OSV 均 0。 | 批 3：**vitest → 5.1.2**（Node 24/26 满足 engines；移除 vite 5.4.21/esbuild 0.21.5/tinypool 0.8.4 双栈），或 4.1.12 作为迁移折中。批 1 后仍为残余 critical（`vitest`/`tinypool`/嵌套 `vite`），见 §2.5 |
| `page-agent@1.6.2` / `zod@4.3.6` | `zod` high DoS（`<4.6.6`）；`page-agent` 1.12.4 + zod 4.6.7 OSV 0。审计时 `usePageAgent` 直接 `new PageAgent({ baseURL: '<历史硬编码外部测试端点>', apiKey: 'NA' })`，**未按环境变量默认关闭**，管理员菜单可见；使用时会向外部测试端点发送页面/任务信息。**G07（Issue #25）计划移除硬编码端点并默认关闭**；当前分支尚无 G07 代码（`usePageAgent.js` 仍硬编码、`VITE_ENABLE_PAGE_AGENT` 未出现），尚未实施。 | `zod` 为残余 high（传递，`fixAvailable:true`）→ **批 2** 非 major 更新（显式 `zod@^4.6.7` 或更新锁文件；`page-agent@1.6.2` peer `^3.25.0 \|\| ^4.0.0` 允许，无需先升 page-agent）；`page-agent` 1.12.4 升级与 G07 前端隔离均未实施，作为 P1 单独批次/G07 跟踪（`npm audit` 未命中 `page-agent` 本身） |
| `vue@3.5.27` / `@vue/server-renderer@3.5.27` | XSS 公告 GHSA-g2v6-rqmx-r4w6（≤3.5.41，high）；项目为纯客户端 SPA，未使用 SSR，实际暴露低。 | 批 1 **已实施**：升 vue 3.5.48（同 minor patch；audit 不再命中） |
| `echarts@6.0.0` | XSS GHSA-fgmj-fm8m-jvvx（moderate，CVSS 6.1，`<6.1.0`）；图表 tooltip/标签内容可能来自后端数据（项目/用户/评分文本）。 | 批 1 **已实施**：升 echarts 6.1.0（同 major；audit 不再命中） |
| `element-plus@2.13.1` + `lodash(-es)@4.17.23` | lodash high 代码注入（`_.template`）；应用未直接使用 `_.template`，但 element-plus 内部依赖；2.14.10 要求 lodash `^4.18.1`，可一并修复。 | 批 1 **已实施**：升 element-plus 2.14.10 + 带出 lodash/lodash-es 4.18.1（audit 不再命中） |
| `postcss` / `rollup` / `form-data` / `follow-redirects` / `js-yaml` 等 | 构建期或 dev 工具链为主，真实攻击面低于生产依赖；均可通过非 major 更新解决。 | **批 1 已修复 `postcss`/`form-data`/`follow-redirects`**（audit 不再命中）；**`rollup`、`js-yaml` 仍为残余 high**（`fixAvailable:true`，dev 工具链），归入 **批 2** 非 major 锁文件更新（见 §2.5/§3.2.2） |

### 2.3 不适用/低风险说明

- `@vue/server-renderer` XSS 需 SSR 渲染；本项目为 Vite SPA（无 SSR server），客户端构建不会执行服务端渲染逻辑。
- `xlsx` 的 ReDoS/原型污染需要管理员实际解析恶意文件；但管理员导入是真实功能路径，故仍列 P0（无修复版本是主因）。
- `cross-spawn`（残余 critical，Windows 批量文件命令注入 GHSA-ghv9-86vm-4v8m）、`ws`、`nanoid`、`rollup` 等公告多涉及 Windows 或本地开发工具/特定输入；当前 Linux 开发/CI 实际暴露低，但仍须随 **批 2** 锁文件更新消除，**不以 risk-accept 结项**。
- `vite` 基线 7.3.1 的 critical 仅影响 dev server，不影响 `vite build` 产物；批 1 根 `vite` 已升 7.3.8，残余仅 vitest/vite-node 链的嵌套 `vite@5.4.21`（批 3）。`server.host:true` 的网络暴露收敛仍待单独处理。

### 2.4 额外发现（非依赖 CVE，但影响依赖暴露面）

- `src/composables/usePageAgent.js` 将外部测试端点与 `apiKey: "NA"` 硬编码；`MainLayout.vue` 直接导入并实例化；`page-agent` 因此始终进入生产依赖与路由可发现菜单。按 G07（Issue #25）规划，应由环境变量默认关闭、仅受控环境启用；`page-agent` 仍为生产依赖，故 zod/DoS 需按生产依赖处置。**G07（Issue #25）计划实现前端隔离**：移除硬编码端点与密钥、默认关闭（`VITE_ENABLE_PAGE_AGENT`）、入口/测试路由按开关隐藏、懒加载动态 import、异常隔离。**当前状态（2026-12-24，本分支 `e0732bb`）**：G07 代码尚未落地（无 `VITE_ENABLE_PAGE_AGENT`，`usePageAgent.js` 仍硬编码端点/密钥）；`page-agent` 升级 1.12.4 与 `zod` 升级 4.6.7 亦未实施；`zod` 残余 high 归入批 2，G07 与 page-agent 升级单独跟踪。

### 2.5 批 1 后残余风险清单（2026-12-24 实测，与 `npm audit --json` 逐项一致）

复核实测（2026-12-24，Asia/Shanghai；本机 `node v26.13.1 / npm 12.2.3`；可写 npm 缓存）：

```bash
export npm_config_cache=/root/gameeval-sys/.work/npm-cache TMPDIR=/root/gameeval-sys/.work/tmp
cd /root/gameeval-sys/.work/fix/frontend-f05
npm audit --json > /root/gameeval-sys/.work/pr-logs/fix-frontend-f05-audit.json   # exit=1（存在漏洞）
```

- `metadata.vulnerabilities`：**1 low / 8 moderate / 10 high / 4 critical / total 23**；`metadata.dependencies`：prod 108 / dev 407 / optional 98 / peer 2 / total 515。
- 23 个漏洞包、56 条公告对象（55 个唯一 GHSA URL；`semver` 的 GHSA-rfgr-cjwv-66j6 同时覆盖 6.x/7.x 两段）+ 5 条 via 传递引用（`vite→esbuild`、`vite-node→vite`、`vitest→tinypool/vite/vite-node`）。
- **直接依赖命中仅 2 个**：`xlsx@0.18.5`（prod，high，`fixAvailable:false`）与 `vitest@1.6.1`（dev，critical，`fixAvailable` 指向 `vitest@5.1.2` major）；其余 21 个均为传递依赖。
- 与基线（33 项）相比：`axios`、`vue`、`@vue/server-renderer`、`echarts`、`form-data`、`follow-redirects`、`lodash`/`lodash-es`、`postcss`、根 `vite` 等已随批 1 清除；**`cross-spawn`（critical，`fixAvailable:true`）**、`rollup`、`ws`、`js-yaml`、`brace-expansion`、`minimatch`、`flatted`、`browserslist` 等可非 major 修复的 high 仍在残余清单中。

#### 2.5.1 critical / high（4 + 10 = 14 项）

| 包 | 已安装（节点/版本） | 级别 | isDirect | audit `range` | `fixAvailable` | 来源链 | 归属 |
|---|---|---|---|---|---|---|---|
| `cross-spawn` | `cross-spawn@7.0.6` | critical | 否 | `7.0.0 - 7.1.0` | `true` | `eslint@9.39.2 → ^7.0.6`；`execa@8.0.1`（vitest 链）`→ ^7.0.3` | **批 2**（非 major 锁文件） |
| `tinypool` | `tinypool@0.8.4` | critical | 否 | `<=2.1.1` | `vitest@5.1.2`（major） | `vitest → tinypool` | **批 3**（vitest major） |
| `vite` | `vite-node/vite@5.4.21`、`vitest/vite@5.4.21` | critical | 否 | `<=6.4.5` | `vitest@5.1.2`（major） | `vitest`/`vite-node` → 嵌套旧版 `vite@5.4.21`；根 `vite@7.3.8` 已修复、不在清单 | **批 3**（vitest major） |
| `vitest` | `vitest@1.6.1` | critical | **是** | `<=4.0.0-beta.19` | `vitest@5.1.2`（major） | 直接 devDependency（`^1.0.0`） | **批 3**（vitest major） |
| `brace-expansion` | `brace-expansion@1.1.12` | high | 否 | `<=1.1.20` | `true` | `minimatch@3.1.2 → ^1.1.7` | **批 2**（非 major 锁文件） |
| `browserslist` | `browserslist@4.28.1` | high | 否 | `<=4.28.6` | `true` | `@babel/helper-compilation-targets@7.28.6 → ^4.24.0`；`update-browserslist-db@1.2.3` peer | **批 2**（非 major 锁文件） |
| `flatted` | `flatted@3.3.3` | high | 否 | `<=3.4.1` | `true` | `flat-cache@4.0.1 → ^3.2.9` | **批 2**（非 major 锁文件） |
| `js-yaml` | `js-yaml@4.1.1` | high | 否 | `4.0.0 - 4.3.1` | `true` | `@eslint/eslintrc@3.3.3 → ^4.1.1` | **批 2**（非 major 锁文件） |
| `minimatch` | `minimatch@3.1.2` | high | 否 | `<=3.1.3` | `true` | `eslint@9.39.2`、`@eslint/config-array@0.21.1`、`@eslint/eslintrc@3.3.3` → `^3.1.2` | **批 2**（非 major 锁文件） |
| `nanoid` | `@vue/devtools-core/nanoid@5.1.6` | high | 否 | `4.0.0 - 5.1.15` | `true` | `@vue/devtools-core@8.0.5 → nanoid ^5.1.5`（嵌套；根 `nanoid@3.3.11` 未被命中） | **批 2**（非 major 锁文件） |
| `rollup` | `rollup@4.57.0` | high | 否 | `4.0.0 - 4.58.0` | `true` | `vite@7.3.8 → rollup ^4.43.0` | **批 2**（非 major 锁文件） |
| `ws` | `ws@8.20.0` | high | 否 | `8.0.0 - 8.22.2` | `true` | `vite-plugin-mock-dev-server@2.1.1 → ws ^8.20.0` | **批 2**（非 major 锁文件） |
| `xlsx` | `xlsx@0.18.5` | high | **是** | `*` | `false` | 直接 prodDependency（`^0.18.5`）；无 npm 修复版本 | **批 2**（P0-F1 替换） |
| `zod` | `zod@4.3.6` | high | 否 | `<4.6.6` | `true` | `page-agent@1.6.2`（含 `@page-agent/core`/`@page-agent/llms`）peer `^3.25.0 \|\| ^4.0.0` 自动安装 | **批 2**（非 major 锁文件） |

#### 2.5.2 moderate / low（8 + 1 = 9 项）

| 包 | 已安装（节点/版本） | 级别 | isDirect | audit `range` | `fixAvailable` | 来源链 | 归属 |
|---|---|---|---|---|---|---|---|
| `@humanfs/node` | `@humanfs/node@0.16.7` | moderate | 否 | `<0.16.8` | `true` | `eslint@9.39.2 → ^0.16.6` | **批 2**（非 major 锁文件） |
| `ajv` | `ajv@6.12.6` | moderate | 否 | `<6.14.0` | `true` | `eslint@9.39.2`、`@eslint/eslintrc@3.3.3` → `^6.12.4` | **批 2**（非 major 锁文件） |
| `baseline-browser-mapping` | `baseline-browser-mapping@2.9.18` | moderate | 否 | `>=2.0.0 <2.11.0` | `true` | `browserslist@4.28.1 → ^2.9.0` | **批 2**（非 major 锁文件） |
| `esbuild` | `vite-node/esbuild@0.21.5`、`vitest/esbuild@0.21.5` | moderate | 否 | `<=0.24.2` | `vitest@5.1.2`（major） | `vite-node`/`vitest` → 嵌套 `vite@5.4.21` → `esbuild ^0.21.3`；根 `esbuild@0.27.2` 不在清单 | **批 3**（vitest major） |
| `postcss-selector-parser` | `postcss-selector-parser@7.1.1` | moderate | 否 | `7.0.0 - 7.1.7` | `true` | `eslint-plugin-vue@10.7.0 → ^7.1.0` | **批 2**（非 major 锁文件） |
| `qs` | `qs@6.15.1` | moderate | 否 | `2.2.5 - 6.16.0` | `true` | `co-body@6.2.0 → qs ^6.5.2`（`vite-plugin-mock-dev-server` 链） | **批 2**（非 major 锁文件） |
| `semver` | `@babel/core/semver@6.3.1`、`@babel/helper-compilation-targets/semver@6.3.1`、`@babel/helper-create-class-features-plugin/semver@6.3.1`、`semver@7.7.3` | moderate | 否 | `6.0.0 - 6.3.1 \|\| 7.0.0 - 7.8.5` | `true` | `@babel/*@7.28.6 → ^6.3.1`；`eslint-plugin-vue`/`vue-eslint-parser → ^7.6.3` | **批 2**（非 major 锁文件） |
| `vite-node` | `vite-node@1.6.1` | moderate | 否 | `<=2.2.0-beta.2` | `vitest@5.1.2`（major） | `vitest@1.6.1 → vite-node 1.6.1` | **批 3**（vitest major） |
| `@babel/core` | `@babel/core@7.28.6` | low | 否 | `<=7.29.0` | `true` | `vite-plugin-vue-devtools → vite-plugin-vue-inspector → @babel/core ^7.23.0` | **批 2**（非 major 锁文件） |

#### 2.5.3 critical / high 公告明细（逐条来自 `vulnerabilities[*].via`）

| 包 | 包级级别 | 公告（GHSA / 公告级别 / 受影响范围） | 修复目标 |
|---|---|---|---|
| `cross-spawn` | critical | GHSA-ghv9-86vm-4v8m（critical，`>=7.0.0 <7.1.0`）；GHSA-m6qr-m48x-3xhh（high，`>=7.0.4 <7.1.0`）；GHSA-w3gc-668g-rf8f（high，`>=7.0.0 <7.1.1`） | 7.1.2 |
| `tinypool` | critical | GHSA-5gmw-xhrv-c9v3（critical，`<=2.1.0`）；GHSA-85c8-ppgw-ccpr（critical，`<2.1.2`） | 随 vitest 4/5（≥2.1.2） |
| `vite` | critical | GHSA-p4f5-76q4-ffq7（critical，`>=4.0.0 <6.4.6`）；GHSA-587h-7wmj-h5pm（high，`<=6.4.3`）；GHSA-4w7w-66w2-5vf9、GHSA-v6wh-96g9-6wx3、GHSA-698v-4r3x-3vcv、GHSA-r825-w8mm-5pxw、GHSA-rq7h-c2jc-7f22、GHSA-fx2h-pf6j-xcff（moderate）；GHSA-9jrq-w75r-8gcw（low）；另 via `esbuild` | 6.4.6+（随 vitest 移除嵌套 5.4.21） |
| `vitest` | critical | GHSA-5xrq-8626-4rwp（critical，`<3.2.6`）；另 via `tinypool`、`vite`、`vite-node` | 5.1.2（或 4.1.12） |
| `brace-expansion` | high | GHSA-3jxr-9vmj-r5cp、GHSA-mh99-v99m-4gvg、GHSA-rgw5-rvv9-x895、GHSA-qhr7-859c-m2p7、GHSA-6j4f-fj2g-mc7p（high）；GHSA-f886-m6hf-6m8v、GHSA-q2hr-2g5m-vwhr（moderate） | 1.1.21 |
| `browserslist` | high | GHSA-c83g-rgw3-j3cx（high，`<=4.28.6`）；GHSA-73wf-gq98-2v4g（high，`<=4.28.6`） | 4.30.0 |
| `flatted` | high | GHSA-25h7-pfq9-p65f（high，`<3.4.0`）；GHSA-rf6f-7fwh-wjgh（high，`<=3.4.1`） | 3.6.1 |
| `js-yaml` | high | GHSA-52cp-r559-cp3m、GHSA-5p4m-2wfm-xmqj、GHSA-2883-xcg3-v3hh（high）；GHSA-h67p-54hq-rp68（moderate） | 4.3.3 |
| `minimatch` | high | GHSA-3ppc-4f35-3m26、GHSA-7r86-cg39-jmmj（high，`<3.1.3`）；GHSA-23c5-xmqv-rm74（high，`<3.1.4`）；另 via `brace-expansion` | 3.1.4 |
| `nanoid` | high | GHSA-28wg-ghj8-5hjv（high，`>=4.0.0 <5.1.16`）；GHSA-xwg4-73v4-xw9w（high，`>=4.0.0 <5.1.11`） | 5.1.16 |
| `rollup` | high | GHSA-mw96-cpmx-2vgc（high，`>=4.0.0 <4.59.0`） | 4.60.0 |
| `ws` | high | GHSA-96hv-2xvq-fx4p、GHSA-37g9-w4hg-h9qr（high）；GHSA-58qx-3vcg-4xpx（moderate） | 8.23.4 |
| `xlsx` | high | GHSA-4r6h-8v6p-xvw6（high，`<0.19.3`）；GHSA-5pgg-2g8v-p4x9（high，`<0.20.2`） | 无 npm 修复版本（批 2 替换） |
| `zod` | high | GHSA-mrhx-c7xc-m3w5（high，`<4.6.6`） | 4.6.7 |

> 完整公告 URL、`isDirect`/`range`/`fixAvailable` 原值与节点列表见 `/root/gameeval-sys/.work/pr-logs/fix-frontend-f05-audit.json`（`vulnerabilities` 字段）；moderate/low 的公告明细见同文件。

#### 2.5.4 归属汇总与 risk-accept 边界

| 归属 | 包数 | 级别分布 | 包清单 |
|---|---|---|---|
| 批 2（P0-F1 `xlsx` 替换） | 1 | high 1 | `xlsx` |
| 批 2（非 major 锁文件更新） | 17 | critical 1 / high 9 / moderate 6 / low 1 | `cross-spawn`；`brace-expansion`、`browserslist`、`flatted`、`js-yaml`、`minimatch`、`nanoid`、`rollup`、`ws`、`zod`；`@humanfs/node`、`ajv`、`baseline-browser-mapping`、`postcss-selector-parser`、`qs`、`semver`；`@babel/core` |
| 批 3（vitest major） | 5 | critical 3 / moderate 2 | `vitest`、`tinypool`、`vite`（嵌套 5.4.21）；`vite-node`、`esbuild`（嵌套 0.21.5） |
| **risk-accept** | **0** | — | **无**：14 个 high/critical 均有明确批次，不以 risk-accept 结项 |
| **合计** | **23** | **4 critical / 10 high / 8 moderate / 1 low** | — |

- 批 2 的 17 项全部 `fixAvailable:true` 且均为非 major；目标版本均在当前父包 semver 范围内（详见 §3.2.2），无需升级父包大版本。`cross-spawn` 虽是 critical，但为 Windows 批量文件命令注入、仅开发工具链；当前 Linux 开发/CI 暴露低，仍归批 2 修复，不作为风险接受。
- 批 3 的 5 项均来自 `vitest@1.6.1` 测试链（`vite`/`esbuild` 为嵌套旧版；根 `vite@7.3.8` 与根 `esbuild@0.27.2` 不在残余清单）；`vitest`/`tinypool` 的 `fixAvailable` 指向 `vitest@5.1.2`（major），见 §3.3。
- `xlsx` 是唯一 `fixAvailable:false` 的残余项，只能替换/隔离（§3.2.1）；不能以“升级版本”方式消除。
- 批 2 完成前的临时缓解：`xlsx` 继续限制管理员导入来源/大小（P0-F1）；dev 工具链公告（`cross-spawn` 等）仅影响开发/测试环境，要求开发机不对外暴露 dev server（`server.host:true` 的暴露面收敛仍待处理）。若批 2 排期延后，须在 Issue #21 记录**临时 risk-accept** 与复核日期，且仅限 dev-only 项；生产直接依赖 `xlsx` 与 `vitest` 链不得长期接受。

## 3. 升级批次与残余项归属

> **边界（2026-12-24）**：**批 1 已实施**（commit `e0732bb`，2026-12-23）；**批 2、批 3 均未实施**；批 4 为非安全大版本/常规维护、不纳入本轮。§2.5 的 23 项残余各有唯一归属，**无 high/critical 以 risk-accept 结项**。
>
> 约束：禁止 `npm audit fix --force`；禁止无依据跨 major；每批独立 commit、独立验证、可回滚；**需要由 Lead/集成任务在审计报告之外执行**。测试基线（Lead 提供）：397 tests；CI Node 24。建议在干净副本验证（保留当前 `node_modules`，不直接删除；F01 的隔离副本方法见 `docs/dev/ci-baseline.md` §9）。`npm audit` 复现必须使用可写缓存（见 §8）。

### 3.1 批 1：P0 立即批（已实施，2026-12-23，commit `e0732bb`）

实际变更（5 个直接依赖）：

| 包 | 变更 | 结果 |
|---|---|---|
| `axios` | 1.13.4 → **1.23.0** | 清除 axios high；带出 `form-data` 4.0.7 / `follow-redirects` 1.16.3（audit 不再命中） |
| `vite` | 7.3.1 → **7.3.8** | 清除根 `vite` critical（GHSA-p4f5-76q4-ffq7）；嵌套 `vite@5.4.21` 仍在，见批 3 |
| `vue` / `@vue/server-renderer` | 3.5.27 → **3.5.48** | 清除 `vue`/`@vue/server-renderer` high |
| `echarts` | 6.0.0 → **6.1.0** | 清除 `echarts` moderate XSS |
| `element-plus` | 2.13.1 → **2.14.10** | 带出 `lodash`/`lodash-es` 4.18.1，清除 high |

- `package-lock.json` 同步更新；515 个 `resolved` 仍全部为 `registry.npmjs.org`。
- 验证：`npm ci`（干净目录，warm cache）成功；`npm run test:gate` 20 files / 397 tests 通过；`npm run lint:check` 0；`npm run build` 成功（约 25.8s）；`npm audit` 33 → **23（1 low / 8 moderate / 10 high / 4 critical）**；2026-12-24 复核结果一致。
- **批 1 未实施**（从原审计的批 1 建议中拆出）：`page-agent`/`zod` 升级、`rollup`/`ws`/`js-yaml`/`brace-expansion`/`minimatch`/`flatted`/`browserslist`/`cross-spawn` 等传递锁文件更新、以及 `eslint*`/`prettier`/`globals`/`unplugin*`/`vite-plugin-*` 等直接依赖小版本更新。其中安全相关项已按 §2.5 归入 **批 2 / 批 3**；非安全直接依赖更新属常规维护，归入批 4 或单独排期，不再计入批 1。

### 3.2 批 2：P0 xlsx 替换 + 残余非 major 修复（待实施，0.5–1 天）

目标：完成 P0-F1（`xlsx` 替换）并清除 §2.5 中 17 个 `fixAvailable:true` 的残余项（1 critical + 9 high + 6 moderate + 1 low）。完成后残余应仅剩 **5 项**（`vitest`、`tinypool`、嵌套 `vite`、`vite-node`、`esbuild`，3 critical / 2 moderate），全部由批 3 清除。

#### 3.2.1 `xlsx@0.18.5` 替换（P0-F1）

`xlsx@0.18.5` 无 npm 修复版本，需代码级替换或策略性引入官方非 npm 分发。候选（2026-12-23 实测）：

| 方案 | 版本/来源 | 实测 | 评价 |
|---|---|---|---|
| **推荐：`read-excel-file` + `write-excel-file`** | 9.3.32 / 4.1.23（均为 2026-12-22 发布） | OSV 0；npm 持续维护 | 仅支持 `.xlsx`（不支持旧 `.xls`）；`UserMultiAddForm` 读取与模板写出均可迁移；体积/依赖更小；需改 UI 接受类型与两处调用；`csvTest.vue` 同步调整或删除测试页 |
| 备选：`@e965/xlsx` | 0.20.3（2024-07-19） | OSV 0 | SheetJS 0.20.3 的 npm 重发布/分支，API 基本 drop-in（改 import）；改动最小；但长期维护与后续 CVE 响应不确定（2024 年后无新版本） |
| 备选：官方 SheetJS tarball | `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（实测 HTTP 200） | 上游 0.20.3 已修两公告；OSV npm 区间仍无 fixed，审计可能继续报 `xlsx` | 保留 API 与 `.xls`；但 `resolved` 不再是 `registry.npmjs.org`，违反 F01 #6 的锁文件源约束/离线可复现；需显式策略例外与 CDN 可用性保障；不推荐作为默认 |
| 不推荐：`exceljs` | 4.4.0（2023-10） | OSV 0 | 维护停滞、依赖多（archiver/tmp/uuid 等），不优于现方案 |

- 推荐实施：优先 `read-excel-file` + `write-excel-file`（若产品必须支持 `.xls` 旧格式，再选 `@e965/xlsx` 或官方 tarball 并记录策略）。`UserMultiAddForm.vue` 的模板下载（`aoa_to_sheet`/`writeFile`）与文件解析（`XLSX.read`/`sheet_to_json`）需一并迁移；`csvTest.vue` 可移除或迁移。
- 验证：同批 1 的 `lint:check`/`test:gate`/`build`；新增/保留针对导入解析的单元测试（可用最小 xlsx fixture）；手工验证管理员批量导入（正常/格式错误/超大文件）与模板下载；确认构建产物不再包含 `xlsx` 大 chunk（原 manualChunks 中 `vendor-xlsx` 需调整/删除）。
- 回滚：保留旧 `xlsx` 版本实现于 revert commit；若新库存在浏览器兼容问题可回退到 `@e965/xlsx` 作为中间态。

#### 3.2.2 残余非 major 锁文件更新（17 项）

| 包 | 当前 → 目标 | audit 级别 | 父包/允许范围（`package-lock.json` 实测） | 备注 |
|---|---|---|---|---|
| `cross-spawn` | 7.0.6 → **7.1.2** | critical | `eslint@9.39.2` `^7.0.6`；`execa@8.0.1` `^7.0.3` | 批 2 唯一 critical；Windows 批量文件命令注入；`fixAvailable:true` |
| `brace-expansion` | 1.1.12 → **1.1.21** | high | `minimatch@3.1.2` `^1.1.7` | 7 条 DoS 公告；与 `minimatch` 同步升级后复核 |
| `browserslist` | 4.28.1 → **4.30.0** | high | `@babel/helper-compilation-targets@7.28.6` `^4.24.0`；`update-browserslist-db@1.2.3` peer `>=4.21.0` | 2 high；`baseline-browser-mapping` 随之升 |
| `flatted` | 3.3.3 → **3.6.1** | high | `flat-cache@4.0.1` `^3.2.9` | 2 high（原型污染/递归 DoS） |
| `js-yaml` | 4.1.1 → **4.3.3** | high | `@eslint/eslintrc@3.3.3` `^4.1.1` | 4 条（3 high + 1 moderate） |
| `minimatch` | 3.1.2 → **3.1.4** | high | `eslint@9.39.2`、`@eslint/config-array@0.21.1`、`@eslint/eslintrc@3.3.3` `^3.1.2` | 3 high ReDoS |
| `nanoid` | 5.1.6（`@vue/devtools-core` 下）→ **5.1.16** | high | `@vue/devtools-core@8.0.5` `^5.1.5` | 2 high；根 `nanoid@3.3.11` 未被命中；若 `npm update` 未带出嵌套实例，升级同 major 父包或使用 `overrides` |
| `rollup` | 4.57.0 → **4.60.0** | high | `vite@7.3.8` `^4.43.0`（嵌套 vite `^4.20.0`） | 1 high 任意文件写；`fixAvailable:true` |
| `ws` | 8.20.0 → **8.23.4** | high | `vite-plugin-mock-dev-server@2.1.1` `^8.20.0` | 2 high + 1 moderate；升级插件到 2.7.2 亦可带出，但非必需 |
| `zod` | 4.3.6 → **4.6.7** | high | `page-agent@1.6.2`（含 `@page-agent/core`/`@page-agent/llms`）peer `^3.25.0 \|\| ^4.0.0` | 1 high；建议显式固定/安装 `zod@^4.6.7`，避免 `npm ci` 回退；`page-agent` 1.12.4 升级与 G07 不阻塞本项 |
| `@humanfs/node` | 0.16.7 → **0.16.8+** | moderate | `eslint@9.39.2` `^0.16.6` | 1 moderate |
| `ajv` | 6.12.6 → **6.14.0** | moderate | `eslint@9.39.2`、`@eslint/eslintrc@3.3.3` `^6.12.4` | 1 moderate ReDoS |
| `baseline-browser-mapping` | 2.9.18 → **2.11.46** | moderate | `browserslist@4.28.1` `^2.9.0` | 1 moderate；随 `browserslist` 升 |
| `postcss-selector-parser` | 7.1.1 → **7.2.1** | moderate | `eslint-plugin-vue@10.7.0` `^7.1.0` | 3 条（2 moderate + 1 low） |
| `qs` | 6.15.1 → **6.17.2** | moderate | `co-body@6.2.0` `^6.5.2`（`vite-plugin-mock-dev-server` 链） | 4 moderate DoS |
| `semver` | 6.3.1（`@babel/*` 下）/ 7.7.3 → **6.3.2 / 7.8.6** | moderate | `@babel/core` 等 `^6.3.1`；`eslint-plugin-vue`/`vue-eslint-parser` `^7.6.3` | 两段范围分别修复；嵌套 6.x 需确认 `npm update` 是否带出 |
| `@babel/core` | 7.28.6 → **7.29.21** | low | `vite-plugin-vue-inspector@5.3.2` `^7.23.0` | 1 low；`fixAvailable:true` |

- 说明：17 项均 `fixAvailable:true`、均可在现有父包 semver 范围内解决（上表“父包/允许范围”为 `package-lock.json` 实测）；目标版本取审计修复范围外最近版本/OSV 记录（2026-12-23/24），实施时以当时 `npm audit` 复核为准。
- 实施方式：`npm update <包>` / 锁文件更新；嵌套实例（`@vue/devtools-core` 下 `nanoid`、`@babel/*` 下 `semver@6.3.1`）若 `npm update` 未带出，需升级同 major 父包（如 `vite-plugin-vue-devtools` 8.2.1 / `@vue/devtools-core`）或使用 `overrides`（谨慎，需 `npm ls` 与 `npm audit` 验证）。禁止 `npm audit fix --force`。
- 验证：
  ```bash
  npm ci && npm run lint:check && npm run test:gate && npm run build
  npm ls cross-spawn rollup ws js-yaml brace-expansion minimatch flatted browserslist nanoid zod ajv qs semver @babel/core @humanfs/node postcss-selector-parser baseline-browser-mapping xlsx
  npm audit --json | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['metadata']['vulnerabilities']); print(sorted(d['vulnerabilities']))"
  # 期望：仅剩 vitest、tinypool、vite、vite-node、esbuild 5 项；xlsx 已替换、不再命中
  ```
- 回滚：`git revert <批 2 commit>`（或恢复 `package.json`/`package-lock.json` 后 `npm ci`）；`xlsx` 旧实现保留于 revert commit，必要时可回退到 `@e965/xlsx` 作为中间态。不要删除共享 `node_modules` 作为回滚手段。

### 3.3 批 3：P1 vitest 1.x → 4.1.12 / 5.1.2（待实施，约 1 天）

- 目标：清除残余 5 项：`vitest@1.6.1`（critical，direct dev）、`tinypool@0.8.4`（critical）、嵌套 `vite@5.4.21`（critical）、`vite-node@1.6.1`（moderate）、`esbuild@0.21.5`（moderate）；并移除 `vite` 5.4.21 / `esbuild` 0.21.5 双栈。
- 版本选择：
  - **`vitest@5.1.2`**（2026-11-25，OSV 0）：engines `^22.12.0 || ^24.0.0 || >=26.0.0`；`.nvmrc=24`、CI Node 24、本机 Node 26 均满足；peer `vite ^6.4 || ^7 || ^8`（与 vite 7.3.8 兼容）。这是 `npm audit` 的修复目标（`fixAvailable` 指向 `vitest@5.1.2`），也是当前主线。
  - **`vitest@4.1.12`**（2026-10-15，OSV 0）：engines `^20 || ^22 || >=24`，peer `vite ^6 || ^7 || ^8`；若 5.x 迁移阻力大可选它作为干净目标。
  - **不要选 `3.2.7`**：仍命中 CVE-2026-84373（moderate，修复 4.1.11）并依赖 tinypool 1.1.1（critical）。
- 配置适配：`vitest.config.js` 很简洁（`environment: 'node'`、`globals: true`、`include`、`setupFiles`、alias、`plugins: []`）；需按所选大版本核对配置项与 `src/test/setup.js`；无 `@vitest/ui` 依赖；无浏览器模式。新增/调整 package.json 范围（`^1.0.0` → `^5.1.2` 或 `^4.1.12`），删除旧 `node_modules` 需在隔离副本执行（当前共享 `node_modules` 不动）。
- 与批 2 的关系：建议批 2 先于批 3 实施/合并（批 3 会重写测试链锁文件；`cross-spawn` 由批 2 在 eslint 链升至 7.1.2，批 3 升级 vitest 后需复核 `execa` 链仍解析到 7.1.2 或更高）。
- 验证：
  ```bash
  npm ci
  npm run lint:check
  npm run test:gate      # 397 tests 应全绿（注意 Node 24 与本地 Node 26 差异）
  npm run build
  npm ls vite esbuild tinypool vite-node
  npm audit --json | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['metadata']['vulnerabilities'])"
  # 期望：批 2 已完成时为 0；若批 2 未完成，仅剩批 2 的 18 项（含 xlsx）
  ```
- 回滚：revert 批 3 commit + `npm ci`；若 CI Node 24 有兼容问题，回退到 4.1.12 再评估。
- 备注：node_modules 的 install scripts（F01 #2 记录 5 个：vue-demi、esbuild@0.27.2、esbuild@0.21.5×2）在升级 vitest 后 esbuild 版本/数量会变化，需重新核对 npm 12 `allowScripts` 与 CI 行为。

### 3.4 批 4：P2 非安全大版本 / 常规依赖更新（不纳入本轮）

| 项 | 当前 → 目标 | 评估 |
|---|---|---|
| `vite` 7.3.8 → **8.4.5** | Vite 8 改用 `rolldown`（依赖不再含 rollup/esbuild 主链），peer 新增 `@vitejs/devtools`；`@vitejs/plugin-vue@6.1.2`、`vite-plugin-vue-devtools@8.2.1`、`vite-plugin-mock-dev-server@2.7.2` 声明支持 Vite 8/rolldown（当前安装为 6.0.3/8.0.5/2.1.1，未见安全驱动）。 | 无安全驱动（7.3.8 已 OSV 0）；需验证构建产物、manualChunks、mock 插件与 devtools；建议在 vitest 5 之后单独批；风险中 |
| `vue-router` 4.6.4 → **5.7.6** | 大版本；无当前安全公告驱动 | 独立评估动态路由/权限域（`domain/dynamicRoutes`、`router/permission.js`）兼容；4.6.5 的 patch 可并入常规维护；不纳入本轮 |
| `pinia` 3.0.4 → **4.1.1** | 大版本；无安全驱动 | 独立评估 store 插件/API；不纳入本轮 |
| `eslint` 9.39.2 → **10.17.0** | 大版本；Node engines `^20.19 || ^22.13 || >=24` 与 Node 24 兼容；9.x 最新 9.39.5 为无安全驱动的 patch | 需核对 `eslint-plugin-vue@10.7.0`、`@eslint/js@10` 与新 flat config；独立批 |
| 其余非安全直接依赖（`@vitejs/plugin-vue` 6.0.3→6.1.2、`vite-plugin-vue-devtools` 8.0.5→8.2.1、`vite-plugin-mock-dev-server` 2.1.1→2.7.2、`unplugin-*`、`eslint-plugin-vue` 10.7.0→10.14.0（需改 `~10.7.0` 范围）、`prettier` 3.8.1→3.10.3、`globals`、`eslint-config-prettier` 等） | 无安全驱动 | 常规依赖维护；其中父包升级可帮助带出嵌套实例修复，但 §3.2.2 的 17 项均无需升级父包大版本即可完成。注意 `eslint-plugin-vue` 新规则可能新增 lint 错误，`prettier` 精确锁定变更需人工确认格式 diff |
| `page-agent` 1.6.2 → 1.12.4 + G07 前端隔离（Issue #25） | 1.x 同 major；本分支无 G07 代码，`usePageAgent` 仍硬编码端点；`zod` 见批 2 | `npm audit` 未命中 `page-agent` 本身；升级需验证 PageAgent UI/API 与外部端点配置，G07 要求默认关闭、受控环境启用；单独批次/PR 跟踪，不纳入本轮残余漏洞清单 |

## 4. 未用依赖评估

- 直接依赖 23 个均有实际引用：`axios`（`src/utils/request.js`、`api/*`）、`vue`/`vue-router`/`pinia`/`element-plus`/`@element-plus/icons-vue`、`echarts`（`StatisticPannel.vue` 等）、`xlsx`（`UserMultiAddForm.vue`、`csvTest.vue`）、`spark-md5`（`utils/chunked-upload`、上传测试页）、`page-agent`（`usePageAgent.js`、`test/pages/agent.vue`）、`vite-plugin-*`/`unplugin-*`（`vite.config.js`）、`vitest`（测试）、`eslint*`/`prettier`/`globals`（lint/format）。
- 结论：**无可直接删除的未使用直接依赖**；`xlsx` 是「替换」而非「移除功能」；`page-agent` 是「按环境开关后仍为按需功能」。`vite-plugin-vue-devtools` 为 devDependency 且在 `vite.config.js` 无条件加载，可考虑仅 dev 启用（非本次安全必需）；`csvTest.vue` 若确认不是路由页面可随 xlsx 迁移清理（测试页面，非依赖）。
- `upload-bff/package.json` 独立于根工程，未纳入本次审计（F01 #15 已记录）。

## 5. 与 F01 技术债 / `docs/dev/ci-baseline.md` 对齐

不重复 `ci-baseline.md` §8 全文，仅对应本次结论：

- **#1 依赖漏洞**：基线 33 个漏洞（1/10/18/4）本次复现一致；批 1 后残余 23 项（1/8/10/4，2026-12-24 复核一致），逐包清单与归属见 §2.5/§3。本轮新增的是「可直接修复清单」「xlsx 无修复版本」「P0 优先级与批次」，并修正为与 `npm audit --json` 逐项一致的残余风险清单（4 critical = `cross-spawn`/`tinypool`/嵌套 `vite`/`vitest`；`xlsx` 为 high）。
- **#2 npm 12 allowScripts**：批 3（vitest 升级）将改变 esbuild 版本/数量；实施后需重新核对 5 个 install script 白名单与 `npm ci` 在 npm 12/Node 24 自带 npm 下的行为。
- **#3 测试栈陈旧/双版本**：`vitest@1.6.1` + 根 `vite@7.3.8` 仍携带嵌套 `vite@5.4.21`/`esbuild@0.21.5` 双栈，即本报告 P1；批 3 直接消除双栈（不要选仍带 tinypool 1.1.1 的 vitest 3.x），并清除残余的 `vitest`/`tinypool`/嵌套 `vite`/`vite-node`/`esbuild` 5 项。
- **#6 锁文件 registry 无自动守卫**：当前 515 个 `resolved` 全部 `registry.npmjs.org`；若采用 SheetJS CDN tarball 方案会破坏该约束，故本报告优先推荐 npm 内维护库（`read-excel-file`/`write-excel-file` 或 `@e965/xlsx`）。
- **#8/#9 Node/npm 漂移与 engines**：`vitest@5.1.2` 要求 Node `^22.12 || ^24 || >=26`，与 `.nvmrc=24`、CI Node 24、本地 Node 26.13.1 一致；`engines` 中的 `>=22.12.0` 允许非 LTS 版本，仍建议收窄（F01 #9），但不阻塞本批。
- **#4/#5/#10–#16**：类型检查/覆盖率/格式化范围/声明文件/CD 未执行等不在依赖审计范围内；本轮未新增 CI 门禁。**验证仍需在云端 Actions 实跑**（F01 #16 未变）。

## 6. 依赖机器人建议（Dependabot / Renovate）

- 当前仓库无依赖机器人配置。建议 **Dependabot**（原生、`.github/dependabot.yml`，需由配置任务落盘；**仅提交可审查 PR，不自动合并**）：
  - npm 生态，weekly（周一），`open-pull-requests-limit: 5`，`labels: ["dependencies","frontend"]`；
  - 分组：`runtime-patch`（prod 依赖 minor/patch；但不含 `xlsx`）、`dev-tooling-patch`（vite/vitest/eslint/prettier/plugins 的 patch/minor）、`security`（Dependabot security updates 单独开启）；
  - `ignore`：`vue-router`、`pinia`、`eslint`、`vite`、`vitest`、`xlsx` 的 major 更新，交由人工批次；`xlsx` 不再由机器人升级（无 npm 修复版本，避免噪声）。
  - 不配置 auto-merge；PR 必须附 `lint:check`、`test:gate`、`build` 结果；不把 `npm audit` 作为 required check，直到批 2/3 完成、残余清零（当前 23 项，见 §2.5）。
  - 安全更新：Dependabot security updates 可开启，但 `xlsx` 会持续告警且无可用修复，需在 Issue/规则中记录风险接受或跟踪替换；批 2 完成前其余残余项按 §2.5.4 的临时缓解处理，不以 risk-accept 结项。
- Renovate 备选：`automerge: false`、`rangeStrategy: "bump"`、`prConcurrentLimit: 5`、`schedule: ["before 6am on monday"]`；用 `packageRules` 按 `matchPackagePatterns` 分组、major 单独 `dependencyDashboardApproval`；不启用 automerge。
- 原仓库 npm 脚本 `quality:check`（lint:check + test:gate + build）可作为机器人 PR 的验证入口；当前 CI 使用 `npm ci` + gates。

## 7. 未验证项 / 局限

- 原审计阶段（2026-12-23）**未运行** `npm ci`、`npm run lint:check`、`npm run test:gate`、`npm run build`、Playwright/E2E；397 tests 基线来自 Lead。**批 1 已补做**：`npm ci`、`lint:check` 0、`test:gate` 20 files / 397 tests、`build` 约 25.8s 通过（见 §3.1）。**本次文档修订（2026-12-24）** 重跑 `npm audit --json`（23 项，与评审一致）与 `npm run test:gate`（20 files / 397 tests 通过，记录于提交说明）；未重复 `build`/浏览器/E2E。批 2/3 的通过性仍需在实施时验证。
- `npm audit --json` 结果依赖运行环境：必须使用**可写** npm 缓存；只读缓存会因 packument 拉取失败产生 55 项假阳性（见 §8.2 注意事项）。残余复核时点为 2026-12-24，advisory 数据库会随新公告变化；批 2/3 实施时须以当时 `npm audit` 为准并重新核对清单。
- 未运行 `npm audit fix`（含 `--dry-run`）；`fixAvailable` 结论来自 `npm audit --json` 字段；实际执行后可能因上游发布变化而不同。
- 未执行 `xlsx` 替换方案的代码迁移/打包体积对比；`read-excel-file`/`write-excel-file` 对当前 `.xls`/复杂工作簿的兼容性待验证；`@e965/xlsx` 长期维护性未评估。
- 未做漏洞 PoC；P0 风险链（xlsx→原型污染→axios gadget）为基于公告与代码路径的推断，非已利用事实。
- OSV 仅查询了直接依赖 + 关键传递依赖（75 个 npm 坐标），未逐项查询全部 515 个传递包；结果时点 2026-12-23。
- 未在 CI Node 24 环境实际安装/构建（本地 Node 26.13.1/npm 12.2.3）；npm 12 与 Node 24 自带 npm 11 的 allowScripts 行为差异见 F01 #2/#8。
- `page-agent` 外部端点与数据流仅做代码静态观察；本分支尚未落地 G07 代码，未验证其请求内容与隐私影响（建议并入 G07/Issue #25）。
- `npm outdated` 会随 registry 新版本变化；`wanted` 受 `package.json` 范围影响（如 `eslint-plugin-vue` 的 `~10.7.0`、`prettier` 的精确版本）。

## 8. 复现命令与关键输出

### 8.1 批 1 前基线（33 项，2026-12-23）

```bash
export npm_config_cache=/root/gameeval-sys/.work/npm-cache \
       TMPDIR=/root/gameeval-sys/.work/tmp
cd /root/gameeval-sys/GameEvalSys-Frontend
node -v && npm -v                  # v26.13.1 / 12.2.3
npm audit --json > /root/gameeval-sys/.work/dep-audit/fe-npm-audit.json     # exit=1
npm outdated --json > /root/gameeval-sys/.work/dep-audit/fe-npm-outdated.json # exit=1
npm ls --depth=0
# 关键输出：metadata.vulnerabilities = {low:1, moderate:10, high:18, critical:4, total:33}
# 依赖 515（prod 106 / dev 409 / optional 98 / peer 2）；outdated 20 个直接包
```

### 8.2 批 1 后残余复核（23 项，2026-12-24）

```bash
export npm_config_cache=/root/gameeval-sys/.work/npm-cache \
       TMPDIR=/root/gameeval-sys/.work/tmp
cd /root/gameeval-sys/.work/fix/frontend-f05      # 分支工作树（main 之外的隔离副本）
node -v && npm -v                                 # v26.13.1 / 12.2.3
npm audit --json > /root/gameeval-sys/.work/pr-logs/fix-frontend-f05-audit.json  # exit=1
# 关键输出：metadata.vulnerabilities = {low:1, moderate:8, high:10, critical:4, total:23}
# 依赖 515（prod 108 / dev 407 / optional 98 / peer 2）；23 个漏洞包 / 56 条公告对象 / 55 个唯一 GHSA URL

python3 - <<'PY'
import json
d=json.load(open('/root/gameeval-sys/.work/pr-logs/fix-frontend-f05-audit.json'))
print(d['metadata']['vulnerabilities'])
order={'critical':4,'high':3,'moderate':2,'low':1}
for k,x in sorted(d['vulnerabilities'].items(), key=lambda kv:(-order[kv[1]['severity']], kv[0])):
    print(k, x['severity'], 'isDirect=' + str(x['isDirect']), 'range=' + repr(x['range']), 'fixAvailable=' + str(x['fixAvailable']))
PY
```

> **复现注意事项（重要）**：`npm audit --json` 的 metavuln 传递计算需要拉取受影响包的 packument。若使用**只读 npm 缓存目录**（例如本机 `/root/.npm` 位于只读挂载 `/` 上），packument 拉取会失败并被 `@npmcli/metavuln-calculator` 静默吞掉，导致父包被误判为依赖 `*` 可达漏洞版本，输出 **55 项假阳性（12 low / 16 moderate / 21 high / 6 critical）且所有 `fixAvailable` 为 `false`**。该结果不是锁文件真实状态。复现 23 项必须使用可写缓存（上述 `npm_config_cache` 或全新可写目录）；本次已分别用 `.work/npm-cache` 与全新可写缓存交叉验证，结果均为 23 项且逐字段一致。

```bash
# OSV 查询示例（npm，单条）
curl -sS -X POST https://api.osv.dev/v1/query \
  -H 'Content-Type: application/json' \
  -d '{"package":{"name":"axios","ecosystem":"npm"},"version":"1.13.4"}'

# 验证命令（实施批次时执行）
npm ci && npm run lint:check && npm run test:gate && npm run build
```

关键实测值（基线 33 项时点 2026-12-23；残余 23 项时点 2026-12-24）：

- 批 1 后残余 **critical**：`cross-spawn@7.0.6`（3 条公告，包级 critical，`fixAvailable:true`）；`tinypool@0.8.4`（2×critical，`fixAvailable:vitest@5.1.2` major）；嵌套 `vite@5.4.21`（9 条公告，含 GHSA-p4f5-76q4-ffq7 critical；根 `vite@7.3.8` 不命中）；`vitest@1.6.1`（GHSA-5xrq-8626-4rwp critical + via `tinypool`/`vite`/`vite-node`，`fixAvailable:vitest@5.1.2` major）。
- 批 1 后残余 **high**：`xlsx@0.18.5`（2 high，npm 无 fixed，`fixAvailable:false`）；`brace-expansion@1.1.12`（7 条）、`minimatch@3.1.2`（3 条）、`js-yaml@4.1.1`（4 条）、`ws@8.20.0`（3 条）、`browserslist@4.28.1`（2 条）、`flatted@3.3.3`（2 条）、`nanoid@5.1.6`（2 条）、`rollup@4.57.0`（1 条）、`zod@4.3.6`（1 条）；以上 9 项均 `fixAvailable:true` → 批 2。
- 批 1 已清除：`axios@1.13.4` high、`vue@3.5.27`/`@vue/server-renderer` high、`echarts@6.0.0` moderate、`vite@7.3.1` critical、`postcss@8.5.6`（4 条）、`lodash@4.17.23`（2 条）、`form-data`、`follow-redirects` 等（8.5.35 / 4.18.1 / 4.0.7 / 1.16.3 OSV 0）。
- 基线值保留：`axios@1.13.4` 命中 high（多公告，1.23.0 OSV 0）；`xlsx@0.18.5` 2 high（npm 无 fixed）；`vite@7.3.1` critical（7.3.8 OSV 0）；`vitest@1.6.1` critical（5.1.2/4.1.12 OSV 0；3.2.7 仍 1 moderate 且 tinypool 1.1.1 仍 critical）；`postcss@8.5.6` 4 条（8.5.35 OSV 0）；`lodash@4.17.23` 2 条（4.18.1 OSV 0）；`js-yaml@4.1.1` 4 条（4.3.3 OSV 0）；`ws@8.20.0` 3 条（8.23.4 OSV 0）；`zod@4.3.6` high（4.6.7 OSV 0）。
