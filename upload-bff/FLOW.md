前端哈希/断点续传、BFF 鉴权限流、直传/分片、合并落盘、文件元数据返回、Java 最终业务提交。

```mermaid
flowchart TD
  Start["学生选择项目文件 / PPT"] --> FEHash["前端 Worker 计算 fileHash 与 chunkHash"]
  FEHash --> SizeDecision{"文件是否小于 directUploadLimit?"}

  SizeDecision -- "是：小文件" --> DirectReq["POST /api/upload/direct"]
  SizeDecision -- "否：大文件" --> CheckReq["GET /api/upload/check"]

  CheckReq --> AuthCheck{"BFF 鉴权 / 限流通过?"}
  DirectReq --> AuthCheck

  AuthCheck -- "否" --> Reject["返回 401 / 429 / 400"]
  AuthCheck -- "是" --> UploadMode{"上传模式"}

  UploadMode -- "direct" --> DirectValidate["校验 projectId / fileType / 扩展名 / 大小 / Magic Number"]
  DirectValidate --> DirectStore["保存完整文件到 uploads/yyyy/mm/dd"]
  DirectStore --> Done["返回 fileId / filePath / fileHash / size / projectId"]

  UploadMode -- "chunked" --> ChunkStats["读取 temp 中已上传分片"]
  ChunkStats --> Missing["返回 uploadedChunks / missingChunks"]
  Missing --> UploadChunks["前端并发上传缺失分片 POST /api/upload/chunk"]
  UploadChunks --> ChunkValidate["校验分片索引 / chunkHash / 大小 / 第 0 片 Magic Number"]
  ChunkValidate --> SaveChunk["保存 chunk-xxxxx.part 到 temp/fileHash目录"]
  SaveChunk --> AllChunks{"所有分片上传完成?"}
  AllChunks -- "否" --> UploadChunks
  AllChunks -- "是" --> MergeReq["POST /api/upload/merge"]

  MergeReq --> MergeValidate["校验 fileHash / totalChunks / fileType / projectId"]
  MergeValidate --> MissingCheck{"是否存在缺失分片?"}
  MissingCheck -- "是" --> MissingError["返回 400 + missingChunks"]
  MissingCheck -- "否" --> MergeFile["按索引顺序合并到 uploads/yyyy/mm/dd"]
  MergeFile --> SizeCheck["校验合并后文件不超过 maxFileSize"]
  SizeCheck --> CleanChunks["逐个删除已合并分片文件"]
  CleanChunks --> Done

  Done --> Submit["前端两个文件上传完成后 POST /submissions"]
  Submit --> JavaRecord["Java 侧登记完整提交记录"]
  JavaRecord --> Closed["上传业务闭环完成"]

  Reject --> EndFail["用户修正后重试"]
  MissingError --> CheckReq

  class Start actor;
  class FEHash,DirectReq,CheckReq,UploadChunks,MergeReq core;
  class AuthCheck,UploadMode,SizeDecision,AllChunks,MissingCheck control;
  class ChunkStats,Missing,JavaRecord data;
  class DirectValidate,ChunkValidate,MergeValidate,SizeCheck runtime;
  class DirectStore,SaveChunk,MergeFile,CleanChunks,Done,Submit,Closed runtime;
  class Reject,MissingError,EndFail risk;

  classDef actor fill:#FFCC99,stroke:#CC6600,color:#333333;
  classDef core fill:#CCFFFF,stroke:#0066CC,color:#333333;
  classDef runtime fill:#CCFFCC,stroke:#009966,color:#333333;
  classDef control fill:#FFFFCC,stroke:#CC6600,color:#333333;
  classDef data fill:#CCCCFF,stroke:#663399,color:#333333;
  classDef risk fill:#FFCCCC,stroke:#CC3333,color:#333333;
  classDef neutral fill:#FFFFFF,stroke:#999999,color:#333333;
```

**Diagram Quick Read**

- 主路径：前端算哈希，根据大小选择 `direct` 或 `chunked`，BFF 完成校验、落盘、合并并返回文件元数据；两个文件都上传完成后，前端调用 Java 提交接口登记完整记录。
- 断点续传：`/check` 以 `fileHash` 查询已存在分片，只上传缺失分片。
- 闭环标准：不是“文件落盘”就结束，而是最终提交接口成功登记业务元数据后闭环。
- 关键异常：缺分片返回 `400 + missingChunks`；最终提交失败时文件已落盘，用户可重试提交。
- 当前边界：BFF 负责文件流、校验、存储并返回文件元数据；Java 负责提交记录、业务状态和后续评分链路。
