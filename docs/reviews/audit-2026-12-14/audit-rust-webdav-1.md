# Rust WebDAV Part 1 (`client/manifest/model/sigv4/live_tests`) 只读审计报告

## 审计范围
全量通读：`client.rs` (1-1432)、`manifest.rs` (1-1041)、`model.rs` (1-268)、`sigv4.rs` (1-141)、`live_tests.rs` (1-584)。

## 发现清单（共 12 条）

### 1. `[高]` 未限制 HTTP 重定向与 HTTPS 降级：非默认端口泄露 Basic Auth、PUT 文档外泄/SSRF、303 静默丢备份
- 位置：`src-tauri/src/webdav/client.rs:94-100, 191-206, 233-234`
- 根因：未设 `.redirect(...)` 与 `.https_only(true)`；`reqwest`/`tower-http` `remove_sensitive_headers` 不比对 `scheme()`，同主机非默认端口 HTTPS→HTTP 保留 Basic Auth；303 把 PUT 变 GET 返回 200 误判写入成功。

### 2. `[高]` `validate_manifest_namespace` / `validate_index_namespace` 对 `.zeditor-history` 大小写敏感，可绕过历史目录隔离
- 位置：`src-tauri/src/webdav/manifest.rs:186, 201-208, 267, 294-304`

### 3. `[高]` `snapshot_path` 扩展名未受限且允许 `%5C`（反斜杠），Windows WebDAV 服务端存在路径穿越风险（待验证服务端行为）
- 位置：`src-tauri/src/webdav/manifest.rs:239-258`（及 `197-208, 287-304`）

### 4. `[中]` `WebDavClient::new` 未拒绝含 query/fragment 的 endpoint，`test_connection` 未规范化 `remote_root`
- 位置：`src-tauri/src/webdav/client.rs:66-82, 115-120, 351-358`

### 5. `[中]` `get_optional_with_etag` 无响应体上限、双倍内存拷贝且未脱敏读取错误
- 位置：`src-tauri/src/webdav/client.rs:278-287`

### 6. `[中]` `strong_etag` 放行通配符 `*` 及非引号值；`put_conditional` 将父目录缺失的 `409` 误判为并发冲突
- 位置：`src-tauri/src/webdav/client.rs:34-46, 226-243`

### 7. `[中]` WebDAV HTTP/XML 协议处理缺陷：忽略 `207 Multi-Status` XML 体，全局默认注入 `Content-Type: application/octet-stream`
- 位置：`src-tauri/src/webdav/client.rs:84-88, 152-183, 306-347`

### 8. `[中]` `validate_manifest_namespace` 与 `validate_index_namespace` 未校验 `display_name`（流入下载对话框 `defaultPath`）
- 位置：`src-tauri/src/webdav/manifest.rs:167-262, 264-332`

### 9. `[中]` `sigv4.rs` 强行置空 `CanonicalQueryString` 与注释矛盾、缺一致性校验、单测 `\0` 笔误且无 AWS KAT 向量
- 位置：`src-tauri/src/webdav/sigv4.rs:14-43, 56-66, 108-109`（及 `model.rs:67` 默认空 `region`）

### 10. `[中]` 45 秒总请求超时与 128 MiB 附件上限不匹配；`test_connection` 静默吞掉 `DELETE` 错误
- 位置：`src-tauri/src/webdav/client.rs:94-99, 378, 385`

### 11. `[低]` `insert_version` 复用 `snapshot_path` 时遗漏关联附件清理，且 `manifest.versions` 无条数上限
- 位置：`src-tauri/src/webdav/manifest.rs:48-58, 127-143, 223-259`

### 12. `[低]` 凭据结构体派生明文 `Debug`；`live_tests.rs` 清理漏删 `.zeditor-history` 目录且缺附件/非 ASCII 场景覆盖
- 位置：`src-tauri/src/webdav/model.rs:5-17, 37-55`、`client.rs:53-59`、`live_tests.rs:358-374`
