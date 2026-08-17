# 作业提交 + AI 辅助评分 — 后端专属实施方案

> 当前状态（2026-07-14）
>
> - Java 已具备学生项目列表、当前提交、创建/覆盖提交、历史、成绩和旧 callback 最小实现。
> - 当前主链路由前端在文件上传完成后调用 `/submissions`；本文 callback 承接章节保留为历史兼容设计，不再作为新实现依据。
> - P1 将改为由 Java 验证 BFF 签发的文件回执，管理、下载和人工评分接口随后按阶段补齐。
> - 当前权威实施顺序、接口边界和完成定义见 [completion-plan.md](completion-plan.md)。

> 本文仅保留 Java 后端实现范围：数据模型、后端 API、BFF 文件回执验证、AI 评分触发、异步评分链路与后端阶段清单。
> 前端组件、页面、路由与入口配置请查看同目录的前端专属文档；Node.js 上传网关设计请查看同目录 BFF 专属文档。

> 进度对齐（2026-06-25）
>
> - `project` 作业配置字段已落地到迁移脚本、实体、Mapper 及项目创建/更新流程。
> - 学生端提交主链路已落地：可提交项目列表、我的提交、创建/覆盖提交、历史记录、学生查看最终分数已实现。
> - `submission_record` 与 `submission_score` 建表已存在，但 Java 侧当前仅实际使用 `submission_record`；`submission_score` 仍处于预留状态。
> - 文档中的 `submission_grading_standard` 未单独实现，当前复用现有 `scoring_standard`/`scoring_indicator` 体系承载评分标准。
> - 教师端评分、管理端列表、AI 触发/状态查询仍是后端下一阶段重点；旧 BFF callback 仅保留兼容实现，不作为新链路依据。

---

## 1. 数据模型与后端 API

### 1.1 项目表扩展字段

> 在现有 `project` 表上增加作业提交相关字段

| 字段名                    | 类型           | 默认值           | 说明                                                 |
| ------------------------- | -------------- | ---------------- | ---------------------------------------------------- |
| `allow_submission`        | `boolean`      | `false`          | 是否开启该项目的作业提交功能                         |
| `submission_start_date`   | `datetime`     | `null`           | 提交开始时间（可选，默认跟随项目开始时间）           |
| `submission_end_date`     | `datetime`     | `null`           | 提交截止时间（可选，默认跟随项目结束时间）           |
| `submission_file_types`   | `varchar(255)` | `'zip,rar,7z'`   | 允许提交的项目文件类型                               |
| `submission_ppt_types`    | `varchar(255)` | `'ppt,pptx,pdf'` | 允许提交的 PPT 文件类型                              |
| `submission_max_size`     | `bigint`       | `524288000`      | 项目文件最大字节数（默认 500MB）                     |
| `submission_ppt_max_size` | `bigint`       | `104857600`      | PPT 最大字节数（默认 100MB）                         |
| `submission_required`     | `boolean`      | `false`          | 提交是否为必填（设为 true 时，该项目的学生必须提交） |
| `enable_ai_scoring`       | `boolean`      | `false`          | 是否启用 AI 自动评分                                 |
| `enable_resubmit`         | `boolean`      | `true`           | 截止前是否允许学生覆盖重新提交                       |

### 1.2 评分标准表 `submission_grading_standard`

> **新增**。教师为项目上传的评分标准（Rubric），供 AI Agent 和教师评分的依据。

| 字段名               | 类型           | 说明                                                       |
| -------------------- | -------------- | ---------------------------------------------------------- |
| `id`                 | `bigint PK`    | 主键                                                       |
| `project_id`         | `bigint FK`    | 关联项目 ID                                                |
| `title`              | `varchar(200)` | 评分标准标题，如"C++ 游戏作品评分标准 v1"                  |
| `description`        | `text`         | 评分标准说明文字（可选）                                   |
| `file_path`          | `varchar(500)` | 评分标准文件路径（PDF/DOCX/MD，教师上传的原始文件）        |
| `file_hash`          | `varchar(128)` | 文件哈希                                                   |
| `file_original_name` | `varchar(255)` | 原始文件名                                                 |
| `dimensions`         | `json`         | **结构化评分维度**（前端可视化编辑，见下方 JSON 结构详解） |
| `is_active`          | `boolean`      | 是否为当前生效的评分标准                                   |
| `version`            | `int`          | 版本号（支持迭代更新）                                     |
| `created_by`         | `bigint FK`    | 创建人 ID（教师/管理员）                                   |
| `created_at`         | `datetime`     | 创建时间                                                   |
| `updated_at`         | `datetime`     | 更新时间                                                   |

**`dimensions` JSON 结构**（前端可视化配置 + AI 解析用）：

```json
[
  {
    "id": "code_quality",
    "name": "代码质量",
    "description": "代码结构、命名规范、注释、可读性",
    "maxScore": 30,
    "weight": 0.3,
    "aiPrompt": "检查代码是否遵循 C++ 最佳实践：命名规范、模块化、注释充分、无重复代码"
  },
  {
    "id": "functionality",
    "name": "功能完整性",
    "description": "游戏核心功能是否完整实现",
    "maxScore": 35,
    "weight": 0.35,
    "aiPrompt": "评估游戏是否包含所有核心玩法功能，边界情况处理是否完善"
  },
  {
    "id": "innovation",
    "name": "创新性",
    "description": "玩法、实现方式是否有创新",
    "maxScore": 15,
    "weight": 0.15,
    "aiPrompt": "分析项目的创新点：独特的游戏机制、优秀的技术方案或创意设计"
  },
  {
    "id": "presentation",
    "name": "答辩表现",
    "description": "PPT 质量、答辩逻辑",
    "maxScore": 20,
    "weight": 0.2,
    "aiPrompt": "评估 PPT 结构清晰度、逻辑完整性、技术表达准确度"
  }
]
```

> ⚡ 设计说明：`dimensions` 中的 `aiPrompt` 字段是给 AI Agent 的指令提示词，不要展示在学生端。

### 1.3 提交记录表 `submission_record`

> **新增**。存储每次提交。状态改为评分工作流，而非审批流。

| 字段名                | 类型                                            | 说明                                                                              |
| --------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `id`                  | `bigint PK`                                     | 主键                                                                              |
| `project_id`          | `bigint FK`                                     | 关联的项目 ID（不可为空）                                                         |
| `user_id`             | `bigint FK`                                     | 提交人 ID                                                                         |
| `project_name`        | `varchar(200)`                                  | 项目名称（冗余，方便列表展示）                                                    |
| `description`         | `text`                                          | 项目描述                                                                          |
| `file_path`           | `varchar(500)`                                  | 项目文件在 BFF/OSS 上的路径                                                       |
| `file_hash`           | `varchar(128)`                                  | 项目文件哈希                                                                      |
| `file_size`           | `bigint`                                        | 项目文件大小                                                                      |
| `file_original_name`  | `varchar(255)`                                  | 项目文件原始文件名                                                                |
| `ppt_path`            | `varchar(500)`                                  | PPT 文件路径                                                                      |
| `ppt_hash`            | `varchar(128)`                                  | PPT 文件哈希                                                                      |
| `ppt_size`            | `bigint`                                        | PPT 文件大小                                                                      |
| `ppt_original_name`   | `varchar(255)`                                  | PPT 文件原始文件名                                                                |
| `status`              | `enum('pending','scoring','scored','returned')` | `pending` 待分配评分 / `scoring` 评分中 / `scored` 已完成 / `returned` 已打回修改 |
| `grading_standard_id` | `bigint FK`                                     | 使用的评分标准 ID（可选，从项目自动关联）                                         |
| `final_score`         | `decimal(5,2)`                                  | 最终得分（教师确认后的分数）                                                      |
| `total_score`         | `decimal(5,2)`                                  | 满分（冗余，从评分标准获取）                                                      |
| `review_comment`      | `text`                                          | 教师评语                                                                          |
| `reviewer_id`         | `bigint FK`                                     | 评分人 ID（教师）                                                                 |
| `reviewed_at`         | `datetime`                                      | 评分完成时间                                                                      |
| `submit_count`        | `int`                                           | 该记录的提交次数（允许覆盖提交时递增）                                            |
| `created_at`          | `datetime`                                      | 提交时间                                                                          |
| `updated_at`          | `datetime`                                      | 更新时间                                                                          |

**唯一约束**：`(project_id, user_id)` — 同一项目每人只能有一条活跃记录（覆盖提交时更新）。

### 1.4 评分结果表 `submission_score`

> **新增**。存储每个提交的评分详情，支持 AI 评分 + 教师评分双轨。

| 字段名                | 类型                   | 说明                                          |
| --------------------- | ---------------------- | --------------------------------------------- |
| `id`                  | `bigint PK`            | 主键                                          |
| `submission_id`       | `bigint FK`            | 关联提交记录 ID                               |
| `grading_standard_id` | `bigint FK`            | 使用的评分标准 ID                             |
| `scorer_type`         | `enum('ai','teacher')` | 评分来源：AI 自动 / 教师人工                  |
| `scorer_id`           | `bigint FK`            | 评分人 ID（AI 评分时可为空或用特殊标记）      |
| `dimension_scores`    | `json`                 | 各维度得分详情（JSON）                        |
| `total_score`         | `decimal(5,2)`         | 该次评分总分                                  |
| `max_score`           | `decimal(5,2)`         | 满分                                          |
| `comment`             | `text`                 | 评分评语                                      |
| `ai_confidence`       | `decimal(3,2)`         | AI 评分置信度（0.00~1.00，人工评分时为 null） |
| `ai_reasoning`        | `text`                 | AI 评分的推理过程/依据（人工评分时为 null）   |
| `overridden_by`       | `bigint FK`            | 若教师覆盖了 AI 评分，记录覆盖人 ID           |
| `overridden_at`       | `datetime`             | 覆盖时间                                      |
| `overridden_reason`   | `varchar(500)`         | 覆盖原因                                      |
| `is_final`            | `boolean`              | 是否为最终确定的分数（`default false`）       |
| `created_at`          | `datetime`             | 评分时间                                      |

**`dimension_scores` JSON 结构**：

```json
[
  {
    "dimensionId": "code_quality",
    "dimensionName": "代码质量",
    "score": 25,
    "maxScore": 30,
    "comment": "命名规范良好，但缺少注释，部分函数过长",
    "aiEvidence": "检测到 3 个函数超过 50 行，2 个类缺少 Javadoc 风格注释"
  },
  {
    "dimensionId": "functionality",
    "dimensionName": "功能完整性",
    "score": 32,
    "maxScore": 35,
    "comment": "核心功能完整，边界情况处理良好",
    "aiEvidence": "通过了 8/10 的功能测试用例，2 个边缘用例失败"
  }
]
```

**评分流程规则**：

```
学生提交 → 触发 AI 评分（如开启）→ teacher 登录查看 AI 评分结果
         → teacher 确认/调整 → 保存最终分
         → 或 teacher 手动从头评分（AI 评分作为参考）
```

### 1.5 后端 API 清单

#### 学生端（Normal）

| 方法   | 路径                                             | 说明                                                                          |
| ------ | ------------------------------------------------ | ----------------------------------------------------------------------------- |
| `GET`  | `/api/v1/submissions/my?projectId={id}`          | 获取当前用户对某项目的提交记录                                                |
| `POST` | `/api/v1/submissions`                            | 创建/覆盖提交（body 传文件路径等元数据，文件已由 BFF 上传完成）               |
| `GET`  | `/api/v1/submissions/my/history?page=&size=`     | 获取当前用户的所有历史提交（分页）                                            |
| `GET`  | `/api/v1/submissions/my/projects`                | 获取当前用户可提交作业的项目列表（allow_submission=true 且当前用户为 normal） |
| `GET`  | `/api/v1/submissions/my/score?submissionId={id}` | 查看自己的评分结果（仅显示最终分数，隐藏 AI 原始推理）                        |

#### 教师端（Teacher / Admin / Scorer）

> 教师/评分员角色负责评分，需要专门的评分工作台。

| 方法   | 路径                                                        | 说明                                                             |
| ------ | ----------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET`  | `/api/v1/submissions/grading-list?projectId=&status=&page=` | 获取待评分/已评分的提交列表                                      |
| `GET`  | `/api/v1/submissions/{id}`                                  | 获取提交详情（包含文件下载链接）                                 |
| `GET`  | `/api/v1/submissions/{id}/ai-score`                         | 获取 AI 对该提交的评分结果（如已生成）                           |
| `POST` | `/api/v1/submissions/{id}/score`                            | 提交教师评分（body: `{ dimensionScores, totalScore, comment }`） |
| `PUT`  | `/api/v1/submissions/{id}/score/finalize`                   | 确认最终分数（教师确认后学生端才能看到）                         |
| `POST` | `/api/v1/submissions/{id}/return`                           | 打回要求学生修改（body: `{ comment }`）                          |
| `GET`  | `/api/v1/submissions/grading-stats?projectId=`              | 评分统计（待评分数、已评分数、平均分、分数分布）                 |

#### 管理端（Admin / Super Admin）

| 方法  | 路径                                                          | 说明                                         |
| ----- | ------------------------------------------------------------- | -------------------------------------------- |
| `GET` | `/api/v1/submissions?projectId=&status=&keyword=&page=&size=` | 获取提交列表（支持按项目、状态、关键词筛选） |
| `GET` | `/api/v1/submissions/stats?projectId=`                        | 提交统计（总数、已评分、待评分、打回数）     |
| `GET` | `/api/v1/submissions/export?projectId=&status=`               | 导出提交列表 + 评分结果（CSV/Excel）         |

#### 评分标准管理

| 方法     | 路径                                       | 说明                               |
| -------- | ------------------------------------------ | ---------------------------------- |
| `GET`    | `/api/v1/grading-standards?projectId={id}` | 获取项目的评分标准列表             |
| `POST`   | `/api/v1/grading-standards`                | 创建评分标准（含 dimensions JSON） |
| `PUT`    | `/api/v1/grading-standards/{id}`           | 更新评分标准                       |
| `POST`   | `/api/v1/grading-standards/{id}/activate`  | 设为当前生效的评分标准             |
| `DELETE` | `/api/v1/grading-standards/{id}`           | 删除评分标准                       |

#### BFF 文件回执与最终提交

| 方法   | 路径                           | 说明                                                       |
| ------ | ------------------------------ | ---------------------------------------------------------- |
| `POST` | `/api/v1/submissions` | 前端携带两个 BFF 文件回执，Java 验证后登记完整提交 |

#### AI 评分触发（内部/异步）

| 方法   | 路径                                          | 说明                                                    |
| ------ | --------------------------------------------- | ------------------------------------------------------- |
| `POST` | `/api/v1/submissions/{id}/trigger-ai-scoring` | 触发 AI 评分（可提交后自动调用，或管理员手动触发）      |
| `GET`  | `/api/v1/submissions/{id}/ai-scoring-status`  | 查询 AI 评分状态（queued / processing / done / failed） |

> AI 评分设计为异步流程：提交完成后 → 后端发送消息到队列 → AI Agent 消费 → 回调写入 `submission_score`。

---

## 2. Java 后端落地结构

### 2.1 模块与类清单

> 以下以现有 Spring Boot + MyBatis/MyBatis-Plus 分层习惯命名，可按后端项目实际包名调整。

| 层级 | 建议类/文件 | 职责 |
| ---- | ----------- | ---- |
| Controller | `SubmissionController` | 学生端、教师端、管理端提交与评分 API |
| Controller | `SubmissionController` | 承接学生最终提交；旧 callback 方法仅兼容迁移 |
| Service | `SubmissionService` | 提交创建/覆盖、列表查询、状态流转、统计 |
| Service | `SubmissionScoreService` | AI/教师评分记录写入、最终分确认、学生端成绩查看 |
| Service | `SubmissionFileService` | 文件回执校验、下载授权和上传消费确认 |
| Service | `AiScoringService` | AI 评分任务入队、状态查询、结果回写 |
| Mapper | `SubmissionRecordMapper` | `submission_record` CRUD 与分页查询 |
| Mapper | `SubmissionScoreMapper` | `submission_score` CRUD 与最终分查询 |
| DTO | `SubmissionCreateDTO` | 学生提交/覆盖提交请求体 |
| DTO | `SubmissionCallbackDTO` | 旧 callback 兼容 DTO，确认无消费者后退役 |
| DTO | `SubmissionScoreDTO` | 教师评分保存/确认请求体 |
| DTO | `SubmissionQueryDTO` | 管理端/教师端列表筛选 |
| VO | `SubmissionRecordVO` | 列表与详情展示 |
| VO | `SubmissionScoreVO` | AI/教师评分详情展示 |
| VO | `SubmissionStatsVO` | 提交统计/评分统计 |
| Enum | `SubmissionStatusEnum` | `pending` / `scoring` / `scored` / `returned` |
| Enum | `ScorerTypeEnum` | `ai` / `teacher` |
| Enum | `AiScoringStatusEnum` | `none` / `queued` / `processing` / `done` / `failed` |

### 2.2 DTO 字段口径

#### `SubmissionCreateDTO`

```json
{
  "projectId": 1,
  "description": "项目说明",
  "projectFile": {
    "fileId": "optional-bff-file-id",
    "filePath": "/data/uploads/2026/06/project.zip",
    "fileHash": "md5-or-sha256",
    "fileSize": 102400,
    "fileOriginalName": "project.zip"
  },
  "pptFile": {
    "fileId": "optional-bff-file-id",
    "filePath": "/data/uploads/2026/06/demo.pptx",
    "fileHash": "md5-or-sha256",
    "fileSize": 20480,
    "fileOriginalName": "demo.pptx"
  }
}
```

后端保存时需展开到 `submission_record.file_*` 与 `submission_record.ppt_*` 字段。若前端第一阶段仍直接传平铺字段，Service 层保留兼容映射。

#### `SubmissionCallbackDTO`

```json
{
  "fileId": "20260625-abc",
  "fileName": "project.zip",
  "originalFileName": "project.zip",
  "filePath": "/data/uploads/2026/06/project.zip",
  "fileHash": "md5-or-sha256",
  "fileType": "project",
  "size": 102400,
  "projectId": 1,
  "userId": 10001,
  "uploadedAt": "2026-06-25T10:00:00"
}
```

`fileType` 取值建议为 `project` / `ppt`。BFF 当前会携带 `projectId`、`fileType`、`fileHash`、`fileName`、`filePath`、`size` 等字段，Java 侧应宽松读取 `fileName/originalFileName/fileOriginalName` 这类同义字段，避免联调被字段名细节卡住。

#### `SubmissionScoreDTO`

```json
{
  "gradingStandardId": 1,
  "dimensionScores": [
    {
      "dimensionId": "code_quality",
      "dimensionName": "代码质量",
      "score": 25,
      "maxScore": 30,
      "comment": "结构清晰，注释略少"
    }
  ],
  "totalScore": 86,
  "maxScore": 100,
  "comment": "整体完成度较好",
  "overriddenReason": "教师复核后调整功能完整性分数"
}
```

### 2.3 VO 返回口径

分页接口统一返回：

```json
{
  "list": [],
  "total": 0,
  "page": 1,
  "size": 10
}
```

`SubmissionRecordVO` 至少包含：

```json
{
  "id": 1,
  "projectId": 1,
  "projectName": "C++ 游戏设计",
  "description": "项目说明",
  "status": "pending",
  "submitCount": 1,
  "finalScore": null,
  "totalScore": 100,
  "reviewComment": "",
  "reviewerId": null,
  "gradingStandardId": 1,
  "filePath": "/data/uploads/project.zip",
  "fileHash": "hash",
  "fileSize": 102400,
  "fileOriginalName": "project.zip",
  "pptPath": "/data/uploads/demo.pptx",
  "pptHash": "hash",
  "pptSize": 20480,
  "pptOriginalName": "demo.pptx",
  "createdAt": "2026-06-25T10:00:00",
  "updatedAt": "2026-06-25T10:00:00"
}
```

学生端成绩接口只能返回最终分、教师评语和可展示的维度分，不能返回 `aiReasoning`、内部文件绝对路径、AI 原始 Prompt。

---

## 3. 核心业务规则

### 3.1 提交创建与覆盖

1. 学生提交前必须校验 `project.allow_submission=true`。
2. 当前时间必须在 `submission_start_date` 与 `submission_end_date` 窗口内；为空时回退项目开始/结束时间。
3. 文件扩展名、大小限制以后端项目配置为准，BFF 校验只是第一道门。
4. 同一 `project_id + user_id` 只保留一条活跃提交记录。
5. 若已有记录且 `enable_resubmit=true`，在截止前覆盖文件字段并递增 `submit_count`。
6. 若已有记录且 `enable_resubmit=false`，返回业务错误，不允许覆盖。
7. 覆盖提交后状态重置为 `pending`；如果已有 AI/教师非最终评分，保留历史记录但 `is_final=false`。
8. 若已有最终评分 `scored`，默认不允许覆盖；除非管理员显式打回为 `returned`。

### 3.2 状态流转

```text
pending  -> scoring  -> scored
pending  -> returned
scoring  -> returned
returned -> pending   # 学生重新提交后
scored   -> returned  # 管理员/教师重新打开
```

状态含义：

| 状态 | 含义 | 进入方式 |
| ---- | ---- | -------- |
| `pending` | 已提交，等待 AI 或教师评分 | 学生提交、覆盖提交、打回后重新提交 |
| `scoring` | AI 或教师正在评分 | AI 任务入队/处理中，或教师保存评分草稿 |
| `scored` | 教师确认最终分 | `PUT /score/finalize` |
| `returned` | 教师打回修改 | `POST /return` |

### 3.3 教师评分与最终分

1. `POST /submissions/{id}/score` 写入一条 `submission_score`，`scorer_type=teacher`。
2. 教师保存评分后，提交记录状态可更新为 `scoring`；只有 finalize 才进入 `scored`。
3. `PUT /score/finalize` 将本次教师评分标记为 `is_final=true`，并把 `submission_record.final_score/total_score/review_comment/reviewer_id/reviewed_at/status` 同步更新。
4. 同一提交只能有一条最终分；新的 finalize 需要先把旧 `submission_score.is_final` 置为 false。
5. AI 评分永远只是参考，不直接对学生可见，也不直接写 `submission_record.final_score`。

### 3.4 权限边界

| 场景 | 允许角色 | 权限规则 |
| ---- | -------- | -------- |
| 学生查看自己的提交 | `normal` | 只能访问当前登录用户记录 |
| 学生创建/覆盖提交 | `normal` | 只能为自己提交 |
| 教师评分列表 | `scorer` / `admin` / `super_admin` | 只能看有评分权限的项目；管理员可看全部 |
| 管理端提交列表 | `admin` / `super_admin` | 支持全局筛选 |
| BFF 文件回执 | 学生最终提交 | Java 校验签名、有效期、用户、项目和文件类型 |

---

## 4. BFF 文件回执验证

### 4.1 回执字段

每个上传完成文件都应携带由 BFF 签发的短期回执，至少包含：

- `fileId`
- `userId`
- `projectId`
- `fileType`
- `filePath`
- `fileHash`
- `size`
- `issuedAt` / `expiresAt`

### 4.2 最终提交验证

`POST /submissions` 收到项目文件和 PPT 回执后，Java 必须：

1. 验证回执签名和有效期。
2. 验证回执用户与当前登录用户一致。
3. 验证两个回执属于同一项目，且文件类型分别为 `project` 和 `ppt`。
4. 重新校验项目启用状态、提交窗口、覆盖提交规则和项目文件限制。
5. 验证通过后才写入 `submission_record`，并将上传会话标记为已消费。

### 4.3 兼容 callback

旧 `SubmissionUploadCallbackDTO` 和 `/submissions/callback` 仅为迁移兼容代码，不作为新前端或 BFF 实现的依赖。确认没有外部消费者后，应单独退役该接口和相关失败队列。

---

## 5. 管理端与教师端查询

### 5.1 管理端列表

`GET /api/v1/submissions?projectId=&status=&keyword=&page=&size=`

筛选规则：

- `projectId`：按项目过滤。
- `status`：按 `pending/scoring/scored/returned` 过滤。
- `keyword`：匹配项目名、提交人姓名/学号、文件原始名。
- 默认按 `updated_at desc` 排序。

返回项需要包含提交人基础信息，便于管理员定位：

```json
{
  "userId": 10001,
  "username": "student01",
  "realName": "张三",
  "studentNo": "20260001"
}
```

### 5.2 教师评分列表

`GET /api/v1/submissions/grading-list?projectId=&status=&page=&size=`

教师端列表比管理端更关注评分动作：

- 附带 `hasAiScore`。
- 附带 `aiScoringStatus`。
- 附带当前最终分或教师草稿分。
- 仅返回评分员有权限的项目数据。

### 5.3 统计口径

`SubmissionStatsVO`：

```json
{
  "total": 120,
  "pending": 30,
  "scoring": 10,
  "scored": 70,
  "returned": 10,
  "averageScore": 86.5
}
```

`averageScore` 只统计 `status=scored` 且 `final_score is not null` 的记录。

---

## 6. AI Agent 自动评分设计（后期实现）

### 6.1 整体架构

```
学生提交完成
     │
     ▼
Java 后端验证 BFF 文件回执 → submission_record 创建完成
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

### 6.2 AI 评分任务表（建议新增）

若当前阶段暂不引入 Redis Stream，可先用数据库任务表实现可靠轮询：

| 字段名 | 类型 | 说明 |
| ------ | ---- | ---- |
| `id` | `bigint PK` | 主键 |
| `submission_id` | `bigint FK` | 提交记录 ID |
| `status` | `varchar(20)` | `queued` / `processing` / `done` / `failed` |
| `retry_count` | `int` | 重试次数 |
| `last_error` | `text` | 最近失败原因 |
| `queued_at` | `datetime` | 入队时间 |
| `started_at` | `datetime` | 开始处理时间 |
| `completed_at` | `datetime` | 完成时间 |
| `created_at` | `datetime` | 创建时间 |
| `updated_at` | `datetime` | 更新时间 |

第一阶段可以只提供接口和状态字段，不真正调用 LLM：

- `POST /api/v1/submissions/{id}/trigger-ai-scoring`：创建或重置任务为 `queued`。
- `GET /api/v1/submissions/{id}/ai-scoring-status`：返回任务状态。
- Worker 未接入前，手动触发可返回 `queued`，并在日志中记录“AI worker disabled”。

### 6.3 AI 评分 Prompt 模板（示意）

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

### 6.4 AI 评分队列设计

| 组件     | 技术选型（建议） | 说明                                  |
| -------- | ---------------- | ------------------------------------- |
| 消息队列 | Redis Stream     | 轻量，与现有 Redis 复用               |
| Worker   | Java + Spring    | 与后端同语言，便于代码复用            |
| LLM 调用 | 可插拔接口       | 支持 OpenAI / Azure OpenAI / 本地模型 |
| 代码解析 | tree-sitter      | 提取代码结构、函数签名、AST 概要      |
| 文件读取 | 直接读磁盘/OSS   | worker 需有 BFF 存储目录的读权限      |

### 6.5 查询 AI 评分状态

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

## 7. 与现有评分体系打通

当前后端已存在 `scoring_standard` / `scoring_indicator` 体系时，不建议为了作业评分立即平行建设另一套标准表。落地建议：

1. 第一阶段复用现有评分标准表，`submission_record.grading_standard_id` 指向当前项目启用的标准。
2. `submission_score.dimension_scores` 保存快照，避免后续标准调整影响历史评分。
3. 教师最终确认后，同步 `submission_record.final_score`，便于统计和学生端查询。
4. 后续若作业评分维度与答辩评分差异明显，再独立拆出 `submission_grading_standard`。
5. 成绩汇总时可按项目配置加入“作业分权重”，与答辩评分共同生成项目最终成绩。
6. 通知和查重作为后续扩展：提交成功通知评审员，AI 评分完成通知教师，相似度检测可并入 AI worker。

---

## 8. 动态路由菜单配置

后端动态菜单需要补三个入口，前端 `routeMap.js` 已接入正式页面：

| 菜单名 | path | component key | 建议角色 |
| ------ | ---- | ------------- | -------- |
| 提交作业 | `/normal/submission` | `normal-submission` | `normal` |
| 作业评分 | `/scoring/submissions` | `scoring-submission` | `scorer`, `admin`, `super_admin` |
| 作业管理 | `/admin/submissions` | `admin-submission` | `admin`, `super_admin` |

菜单落库要点：

- `visible=true`，`enabled=true`。
- 父级挂载到对应角色常用模块下：学生端放普通功能区，评分端放评分管理区，管理员端放项目/作业管理区。
- 权限标识可使用 `submission:submit`、`submission:score`、`submission:manage`。
- 若系统支持按钮级权限，评分页增加 `submission:score:save`、`submission:score:finalize`、`submission:return`。

---

## 9. 联调与验收清单

### Phase BE1：数据层与模型

- [ ] `project` 表增加 `allow_submission`、`enable_ai_scoring`、`enable_resubmit` 等作业配置字段
- [ ] 明确评分标准采用“复用现有 scoring 标准”还是新增 `submission_grading_standard`
- [x] 创建 `submission_record` 表（状态改为评分工作流：pending/scoring/scored/returned）
- [x] 创建 `submission_score` 表（含 AI 评分专用字段）
- [ ] 若启用 AI 状态查询，新增 `submission_ai_task` 表或在现有表补状态字段
- [ ] 为 `(project_id, user_id)` 增加唯一约束或等价业务幂等约束

### Phase BE2：学生端 API

- [x] `GET /api/v1/submissions/my/projects`
- [x] `GET /api/v1/submissions/my?projectId=`
- [x] `POST /api/v1/submissions`
- [x] `GET /api/v1/submissions/my/history`
- [x] `GET /api/v1/submissions/my/score?submissionId=`
- [ ] 补充提交窗口、覆盖提交、文件限制的后端单元/集成测试

### Phase BE3：BFF 文件回执联调

- [ ] Java 校验 BFF 文件回执签名和有效期
- [ ] 使用 BFF `/api/upload/direct` 获取回执并完成 `/submissions`
- [ ] 使用 BFF `/api/upload/merge` 获取回执并完成 `/submissions`
- [ ] 验证跨用户、跨项目和错误 `fileType` 的回执被拒绝
- [ ] 验证重复提交同一回执不会生成重复业务记录
- [ ] 明确旧 callback 的兼容窗口和退役日期

### Phase BE4：教师评分 API

- [ ] `GET /api/v1/submissions/grading-list`
- [ ] `GET /api/v1/submissions/{id}`
- [ ] `GET /api/v1/submissions/{id}/ai-score`
- [ ] `POST /api/v1/submissions/{id}/score`
- [ ] `PUT /api/v1/submissions/{id}/score/finalize`
- [ ] `POST /api/v1/submissions/{id}/return`
- [ ] `GET /api/v1/submissions/grading-stats`
- [ ] 验证教师无权访问非授权项目提交

### Phase BE5：管理端 API

- [ ] `GET /api/v1/submissions`
- [ ] `GET /api/v1/submissions/stats`
- [ ] `GET /api/v1/submissions/export`
- [ ] 管理列表返回提交人信息、项目名、文件名、状态、最终分
- [ ] 统计接口与前端 `normalizeSubmissionStats` 字段保持一致

### Phase BE6：AI 评分最小闭环

- [ ] `POST /api/v1/submissions/{id}/trigger-ai-scoring`
- [ ] `GET /api/v1/submissions/{id}/ai-scoring-status`
- [ ] AI worker 未启用时返回明确状态，不影响教师人工评分
- [ ] AI 评分结果写入 `submission_score`，`scorer_type=ai`，`is_final=false`
- [ ] 学生端成绩接口不泄露 AI 原始推理

### Phase BE7：动态菜单

- [ ] 后端菜单落库 `/normal/submission`
- [ ] 后端菜单落库 `/scoring/submissions`
- [ ] 后端菜单落库 `/admin/submissions`
- [ ] 验证 `normal`、`scorer`、`admin`、`super_admin` 角色侧边栏入口正确

### Phase BE8：回归测试

- [ ] 学生提交项目文件 + PPT 后，历史记录刷新并展示 `pending`
- [ ] 学生截止前覆盖提交，`submit_count + 1` 且状态回到 `pending`
- [ ] 教师提交评分并 finalize 后，学生端可看到最终分
- [ ] 教师打回后，学生端可重新提交
- [ ] 管理端按项目、状态、关键词筛选正常
- [ ] 导出文件包含提交记录和最终评分
