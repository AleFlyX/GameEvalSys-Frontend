# 作业上传与提交

[上传网关](README.md) · [接口字段](README.md#上传接口) · [故障排查](README.md#故障排查) · [前端架构](../ARCHITECTURE.md)

浏览器先把每份附件交给上传网关，取得对应的签名回执。所有必需的附件就绪后，浏览器再向 Java 服务登记整份作业。**收到文件回执后仍需提交作业，提交成功以 Java 返回的业务结果为准。**

## 正常流程

下图省略了代理前缀。发往网关的请求带 `/api/upload`，发往 Java 的请求带 `/api/v1`，代理会去除后者。默认配置下，10 MiB 及以下的文件走直传，超过阈值的文件按 4 MiB 分片。

```mermaid
sequenceDiagram
    participant Web as 浏览器
    participant BFF as 上传网关
    participant Store as 本地目录或私有桶
    participant API as Java 服务

    loop 项目文件和本次附带的答辩材料
        alt 文件大小不超过直传阈值
            Web->>Web: 计算文件 SHA-256
            Web->>BFF: POST /direct
            BFF->>BFF: 核对文件大小、签名和摘要
        else 需要分片
            Web->>Web: 计算整包和每片的 SHA-256
            Web->>BFF: POST /session
            BFF-->>Web: 新建或复用会话，返回 uploadId
            Web->>BFF: GET /check
            BFF-->>Web: 返回已上传和缺失的分片索引
            loop 仅补传缺失的分片
                Web->>BFF: POST /chunk
                BFF-->>Web: 返回已上传索引
            end
            Web->>BFF: POST /merge
            BFF->>BFF: 按索引合并，核对大小和整包摘要
        end
        BFF->>Store: 写入完整文件
        Store-->>BFF: 写入成功
        BFF->>BFF: 保存回执，清理已合并的分片
        BFF-->>Web: 返回文件信息、签名回执和到期时间
    end
    Web->>API: POST /submissions
    API->>API: 校验权限、项目规则与回执
    API-->>Web: 返回作业提交结果
```

网关对每次上传请求执行鉴权和限流。分片会话按用户标识隔离，分片必须匹配会话元数据、序号与大小。第 0 片还会检查文件签名。前端可以并发上传缺失分片，网关按序合并。

## 中断之后

| 中断位置 | 下一步 |
| --- | --- |
| 切换页面 | 同一标签页内的 [Pinia 上传任务](../src/stores/modules/submissionUploadStore.js) 继续执行。切回原项目可查看进度 |
| 刷新或关闭标签页 | 重新选择文件。文件和分片布局不变、仍为同一用户和项目时，`/session` 可复用网关保留的未完成会话 |
| 合并时发现缺片 | 查看 400 响应的 `details[].missingChunks`，或调用 `/check` 核对进度，补齐后重试 `/merge` |
| 对象写入失败 | 网关返回 503，保留分片。存储恢复后可重试合并，写入成功前不会签发回执 |
| 合并成功但响应丢失 | 使用原 `uploadId` 再次调用 `/merge` 可取得已保存的结果。会话和临时文件保存在网关本地，多实例部署需将会话路由到原实例 |
| 回执过期或作业登记失败 | 当前页面在回执过期时提示重试上传。若 Java 拒绝提交，先检查业务错误和项目规则。网关写入成功的文件可能仍未被作业记录引用 |

## 提交后

[提交参数](../src/domain/submissionFiles.js) 始终包含项目文件回执 `fileReceipt`。答辩材料按项目设定为必交、选交或不收取。附带时使用独立的 `pptReceipt`，重交时省略选交材料会清除旧引用。

学生或教师查看记录后，通过 Java 的 `GET /submissions/{submissionId}/files/{fileType}` 下载授权附件。浏览器保存前核对文件大小和摘要，避免把重交后的内容保存成旧版本。网关与 Java 如何共享目录或私有桶，见[文件存储](README.md#文件存储)。
