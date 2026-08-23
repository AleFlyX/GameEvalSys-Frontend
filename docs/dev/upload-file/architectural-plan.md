## 说明

原始合并版内容已拆分为：

- [前端专属实施方案](architectural-plan-frontend.md)
- [后端专属实施方案](architectural-plan-backend.md)
- [Node.js BFF 专属实施方案](architectural-plan-bff.md)

后续如需继续维护，请优先在对应专属文档中更新，避免前后端职责再次混写。

### Phase 4：前端 — 教师评分工作台（2-3 天）

- [ ] 创建 `src/pages/scoring/submission/` 目录
- [ ] `index.vue`：评分工作台主页，顶部项目选择 + 提交卡片列表
- [ ] `SubmissionGradingCard.vue`：单个提交评分卡片
- [ ] `ScorePanel.vue`：维度评分面板（滑块 + 评语）
- [ ] `AiScoreReference.vue`：AI 评分参考面板（可折叠 + 一键采纳）
- [ ] `SubmissionPreview.vue`：文件预览
- [ ] 路由注册 + 侧边栏配置

### Phase 5：前端 — 管理员作业管理（2 天）

- [ ] 创建 `src/pages/admin/submission/` 目录及页面
- [ ] `SubmissionStats.vue`：统计卡片（改为评分统计）
- [ ] `SubmissionFilter.vue`：筛选栏
- [ ] `SubmissionTable.vue`：表格列表（状态改为评分状态，增加分数列）
- [ ] `SubmissionDetail.vue`：详情抽屉 + 评分详情展示
- [ ] 路由注册 + 侧边栏配置

### Phase 6：前端 — 学生端改进（1.5 天）

- [x] `index.vue` 增加项目选择器
- [x] 提交逻辑绑定到选中的项目 ID
- [x] 已评分提交展示评分结果卡片
- [x] 历史记录按项目过滤 + 显示分数

### Phase 7：入口配置（0.5 天）

- [ ] 后端动态路由菜单添加三个菜单节点（学生/教师/管理员）
- [x] `routeMap.js` 注册三个页面组件（其中 `admin-submission`、`scoring-submission` 当前为占位页面）
- [ ] 首页快捷入口增加"提交作业"（normal）和"作业评分"（scorer）（当前已完成 normal 角色“提交作业”入口）

---

## 5. 关键设计决策

### 5.1 作业为什么要绑定项目？

| 方式                      | 优点                                             | 缺点                         |
| ------------------------- | ------------------------------------------------ | ---------------------------- |
| **绑定项目（推荐）**      | 复用项目的时间、评审团、打分标准；管理端统一查看 | 项目多了需要筛选             |
| **独立提交（当前 spec）** | 简单直接                                         | 无法与评分体系关联；管理散乱 |

**结论**：作业绑定项目，项目自带评分标准（Grading Standard），提交的作业通过该标准评分。

### 5.2 覆盖提交策略

- **允许覆盖**：学生可在截止日期前重新提交，覆盖旧记录（`enable_resubmit=true`）
- 覆盖时保留历史版本（通过 `submit_count` 递增跟踪）
- 覆盖后之前 AI/教师的评分自动失效，重新进入 `pending` 状态

### 5.3 文件存储

- 小型文件（≤10MB）：直接通过 Java 后端上传
- 大型文件（>10MB）：走 BFF 分片上传
- 文件落地后，BFF 回调 Java 后端通知文件元数据
- 文件路径存储在 `submission_record` 表中

### 5.4 评分标准为什么设计为 JSON 维度 + 文件双轨？

| 方式     | 目的                                                                                        |
| -------- | ------------------------------------------------------------------------------------------- |
| **JSON** | 前端可视化编辑、AI Agent 结构化解析、逐维度评分展示                                         |
| **文件** | 教师上传原始评分标准 PDF/DOCX，作为人工参考依据，也可在 AI 评分时作为额外上下文注入给 Agent |

**结论**：双轨并存。JSON 是结构化数据供系统和 AI 使用，文件是原始文档供人工查阅。

### 5.5 AI 评分 vs 教师评分的关系

```
提交完成
  ├─ (如开启 AI) → 异步触发 AI 评分 → 写入 submission_score (scorer_type=ai)
  │                  → 教师登录看到 AI 评分参考
  │                  → 教师可选择：
  │                    a) 采纳 AI 评分 → 一键填充 → 可微调 → 确认
  │                    b) 完全自己评 → AI 分仅作参考
  │                    c) 部分采纳 → 手动调整某些维度
  └─ (未开启 AI) → 教师直接评分
```

- AI 评分始终以 `is_final=false` 存储
- 教师提交评分后，一条新的 `submission_score`（`scorer_type=teacher`, `is_final=true`）写入
- 若教师覆盖了 AI 分数，`overridden_by` 和 `overridden_reason` 记录覆盖链路

---

## 6. AI Agent 自动评分设计（后期实现）

### 6.1 整体架构

```
学生提交完成
     │
     ▼
Java 后端收到 BFF 回调 → submission_record 创建完成
     │
     ▼
提交异步消息到 AI 评分队列（RabbitMQ / Redis Stream）
     │
     ▼
AI Scoring Worker（独立服务或线程）
  ├ 1. 从 submission_record 获取 file_path
  ├ 2. 从 submission_grading_standard 获取 dimensions（含 aiPrompt）
  ├ 3. 下载/读取学生提交的代码文件
  ├ 4. 构造评分 Prompt（包含评分标准 + 代码内容）
  ├ 5. 调用 LLM API 进行评分
  ├ 6. 解析 LLM 返回的结构化结果
  └ 7. 写入 submission_score（scorer_type=ai, is_final=false）
     │
     ▼
教师登录 → 看到 AI 评分参考 → 确认/调整 → 最终评分
```

### 6.2 AI 评分 Prompt 模板（示意）

```
你是 C++ 课程作业评分助手。请根据以下评分标准对学生提交的代码进行评分。

## 评分标准
{grading_standard.description}

## 评分维度
{dimensions JSON 中每个维度的 name + description + maxScore + aiPrompt}

## 学生提交的项目描述
{submission.description}

## 学生代码摘要
{从提交的代码文件中提取的关键结构、函数列表、主要实现}

请严格按照以下 JSON 格式返回评分结果：
{
  "dimensionScores": [
    { "dimensionId": "code_quality", "score": 25, "comment": "...", "evidence": "..." },
    ...
  ],
  "totalScore": 86,
  "summary": "整体评价...",
  "confidence": 0.85,
  "reasoning": "评分推理过程..."
}
```

### 6.3 AI 评分队列设计

| 组件     | 技术选型（建议） | 说明                                  |
| -------- | ---------------- | ------------------------------------- |
| 消息队列 | Redis Stream     | 轻量，与现有 Redis 复用               |
| Worker   | Java + Spring    | 与后端同语言，便于代码复用            |
| LLM 调用 | 可插拔接口       | 支持 OpenAI / Azure OpenAI / 本地模型 |
| 代码解析 | tree-sitter      | 提取代码结构、函数签名、AST 概要      |
| 文件读取 | 直接读磁盘/OSS   | worker 需有 BFF 存储目录的读权限      |

### 6.4 查询 AI 评分状态

学生端和管理端可通过 `GET /api/v1/submissions/{id}/ai-scoring-status` 查询：

```json
{
  "status": "processing", // queued | processing | done | failed
  "queuedAt": "2026-06-10T10:00:00",
  "startedAt": "2026-06-10T10:00:05",
  "completedAt": null,
  "error": null
}
```

---

## 7. 与现有评分体系打通（后续扩展）

一旦作业与项目绑定，后续可自然扩展：

1. **评分打通**：评分工作台（`/scoring`）中增加"作业评分"选项卡，评审员可以在同一界面看到小组答辩打分和作业评分
2. **成绩关联**：作业分 + 答辩分按权重计算最终成绩
3. **通知机制**：学生提交作业后，通知评审团有新提交待评分；AI 评分完成后通知教师确认
4. **查重功能**：对提交的项目文件进行相似度检测（可与 AI 评分流程合并）
5. **通知机制**：提交作业后通知评审员有新提交待审核
6. **查重功能**：对提交的项目文件进行相似度检测
