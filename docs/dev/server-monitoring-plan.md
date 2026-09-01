# 服务器监控页面 - API 与后端方案

本文档描述了用于支持服务器监控页面的 API 接口及实用的后端数据采集方案。

## 1) 所需 API 端点

### 1.1 服务器信息

- 方法：GET
- 路径：/api/monitor/server
- 响应：
  - hostName：字符串，主机名
  - ip：字符串，IP地址
  - os：字符串，操作系统
  - uptimeSeconds：数字，运行时长（秒）
  - cpuCores：数字，CPU核心数
  - memoryTotalBytes：数字，内存总量（字节）
  - diskTotalBytes：数字，磁盘总量（字节）

### 1.2 数据库信息

- 方法：GET
- 路径：/api/monitor/database
- 响应：
  - type：字符串（mysql/postgres）
  - host：字符串，主机地址
  - port：数字，端口号
  - database：字符串，数据库名
  - status：字符串（ok/warn/error）
  - latencyMs：数字，延迟（毫秒）

### 1.3 应用服务信息

- 方法：GET
- 路径：/api/monitor/app
- 响应：
  - name：字符串，服务名
  - version：字符串，版本号
  - port：数字，端口号
  - startTime：字符串（ISO 8601格式）
  - status：字符串（running/warn/error）

### 1.4 资源指标（时间序列）

- 方法：GET
- 路径：/api/monitor/metrics
- 查询参数：
  - range：字符串（例如：1h, 6h, 24h）
  - stepSeconds：数字（例如：60）
- 响应：
  - cpu：[ { ts: 数字, value: 数字 } ]
  - memory：[ { ts: 数字, value: 数字 } ]
  - disk：[ { ts: 数字, value: 数字 } ]
  - network：[ { ts: 数字, value: 数字 } ]

### 1.5 近期告警/日志

- 方法：GET
- 路径：/api/monitor/logs
- 查询参数：
  - limit：数字（默认20）
- 响应：
  - list：[ { time: 字符串, level: 字符串, content: 字符串 } ]

### 1.6 运维操作

- 方法：POST
- 路径：/api/monitor/ops/restart
- 请求体：{ serviceName: 字符串 }
- 响应：{ taskId: 字符串 }

- 方法：POST
- 路径：/api/monitor/ops/download-log
- 请求体：{ from: 字符串, to: 字符串 }
- 响应：{ url: 字符串 }

- 方法：POST
- 路径：/api/monitor/ops/backup
- 请求体：{ type: 字符串 }
- 响应：{ taskId: 字符串 }

- 方法：POST
- 路径：/api/monitor/ops/health-check
- 请求体：{ targets: 字符串数组 }
- 响应：{ result: 字符串 }

- 方法：POST
- 路径：/api/monitor/ops/stop
- 请求体：{ serviceName: 字符串 }
- 响应：{ taskId: 字符串 }

## 2) 后端数据采集方案（实用型）

### 2.1 监控代理 + 指标存储

- 安装 node_exporter（Linux）用于暴露 CPU、内存、磁盘、网络指标。
- 安装 mysqld_exporter 用于暴露数据库指标及 Ping 延迟。
- 使用 Prometheus 按固定间隔（如 15 秒）抓取导出器数据。
- 后端通过查询 Prometheus HTTP API 来构建 /metrics 所需的时间序列数据。

### 2.2 服务器信息

- 使用轻量级代理或直接在服务器上进行操作系统调用：
  - 主机名：os.Hostname()
  - IP：读取 net.Interfaces()
  - 操作系统：/etc/os-release 或运行时信息
  - 运行时长：/proc/uptime
- 在内存中缓存 10-30 秒，避免频繁调用操作系统接口。

### 2.3 数据库信息

- 使用小连接池并 Ping 数据库：
  - 延迟 = 执行 SELECT 1 所需时间
  - 状态 = 根据延迟和错误情况返回 ok/warn/error
- 数据库元数据（主机、端口、数据库名）从配置文件或环境变量读取。

### 2.4 应用服务信息

- 从配置文件读取服务名、端口、版本。
- 启动时间从进程启动时间或服务管理器获取：
  - Systemd：systemctl show <service> -p ActiveEnterTimestamp
  - Docker：通过 docker inspect 获取容器启动时间
- 状态通过服务健康检查端点或进程存活检查获取。

### 2.5 日志与告警

- 集中式日志管理（例如 Filebeat -> Elasticsearch）或从本地文件读取。
- 对于最小可行产品（MVP），可从应用日志文件尾部读取最后 N 行，并解析日志级别和时间。
- 可选择将告警存储在小表（alerts）中，字段包含级别、时间、内容。

### 2.6 运维操作

- 将敏感操作封装为服务端任务：
  - restart：执行 systemctl restart 或 docker restart
  - download-log：生成日志的签名访问 URL
  - backup：触发数据库备份脚本
  - health-check：调用各服务的 /health 端点并汇总结果
  - stop：禁用服务或缩容
- 返回 taskId，以便 UI 轮询 /api/monitor/ops/task/{id} 接口

## 3) 数据更新策略

- 服务器信息：每 30 秒刷新一次
- 指标数据：每 15 秒刷新一次（或根据 range 和 stepSeconds 参数动态调整）
- 日志数据：每 10 秒刷新一次，限制 20 条
- 运维操作结果：每 2 秒轮询任务状态

## 4) 安全与权限

- 所有 /api/monitor/\* 端点均需 admin 角色才能访问。
- 运维操作需配合审计日志（记录操作人、时间、操作内容）。
- 不暴露原始凭据或敏感配置信息。

## 5) 最小可行产品（MVP）技术栈

- 导出器：node_exporter + mysqld_exporter
- Prometheus 用于指标采集
- 后端服务（Node/Go/Java）提供 REST API
- 简单的日志尾部读取 + 告警表
