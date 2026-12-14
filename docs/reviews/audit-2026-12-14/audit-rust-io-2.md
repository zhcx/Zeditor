# Rust Core IO Part 2 (`pdf/image/imaging/text_encoding/file_version/export_image`) 只读审计报告

## 审计范围
全量通读 18 个目标文件：`pdf/*` (7)、`image/*` (6)、`imaging.rs`、`document_io_probe.rs`、`text_encoding.rs`、`file_version.rs`、`export_image.rs`。

## 发现清单（共 12 条）

### 1. `[高]` `imaging.rs:48,88-100,102-150,166,172-178` — HTML/Word/PDF 导出图片内嵌任意本地文件读取、路径穿越、符号链接逃逸与无界 OOM
- 根因：与 `export_image.rs` 不同，`embed_images` 允许绝对路径、`../`、符号链接逃逸、任意扩展名、不检 `is_file()` 且无大小上限；`find_img_src_range` 误匹配 `data-src="`；漏 `<IMG>`；Windows `\\?\`/UNC `file_url_from_path` 畸形。

### 2. `[高]` `pdf/browser_pool.rs:88-93,113-120` & `pdf/chrome.rs:66,155-245` — 无头 Chrome 全平台禁用沙箱、未落实 CDP 禁用 JS、默认关闭 HTTPS 证书校验
- 根因：`--no-sandbox` 全平台无条件传；注释声称 CDP 禁 JS 但未调 `Emulation.setScriptExecutionDisabled`；CSP 仅 `script-src 'none'` 未限制 `iframe`/`meta refresh`；`headless_chrome 1.0.22` 默认 `ignore_certificate_errors = true`。

### 3. `[高]` `image/picgo.rs:19-38,76-98`（及 `commands.rs:658-673`）— PicGo CLI 任意可执行文件执行、参数注入、Windows 闪黑窗、无超时与 Server SSRF
- 根因：IPC 直传任意 `cli_path`、缺 `--`、Windows 缺 `CREATE_NO_WINDOW`、无 `kill_on_drop`/超时、`server_url` 无主机限制。

### 4. `[高]` `image/s3.rs:10,22-99` — `config.bucket` 校验后完全未使用、未做 SigV4 URI 编码、跨午夜签名错配、SSRF 与明文 HTTP 凭据
- 根因：`bucket` 仅判空从未拼入 URL 或 `CanonicalRequest`；`object_key` 未 RFC 3986 编码；两次 `Utc::now()`；`endpoint` 未用 `Url::parse` 校验；`S3Config` 派生 `Debug` 含 `secret_key`。

### 5. `[高]` `image/cloudinary.rs:6,33-53,77` — 签名串缺少 `&` 分隔符导致签名恒失效（待实测）且 `cloud_name` 路径注入
- 根因：`public_id={}timestamp={}{}` 与 `folder={}public_id={}timestamp={}{}` 均漏 `&`；`cloud_name` 无字符白名单校验。

### 6. `[中]` `pdf/browser_pool.rs:23-81,111-133` & `pdf/chrome.rs:165-178,225,247-268` — Chrome 池 30s 空闲断连致常驻死连接进程、缺 Job Object、退出竞争与临时 HTML 权限过宽
- 根因：未设 `idle_browser_timeout`（默认 30s 断 WS）；缺 Job Object / 进程组；`get_browser` 持锁阻塞 `shutdown_browser`；`get_ephemeral_port` 端口 TOCTOU；共享 temp dir 非 `0600`。

### 7. `[中]` `image/local.rs:12-48`（及 `commands.rs:518-521`）— 本地存储图床无路径/符号链接/大小/类型校验，自拷贝清零、同秒覆盖与 CWD 相对路径失效
- 根因：绕过 50MB 限制和扩展名限制；同文件 `copy` 清空为 0 字节；秒级时间戳批量覆盖；默认 `./assets/images` 相对 CWD（macOS Finder 为只读 `/`）。

### 8. `[中]` `file_version.rs:29-71`（及 `commands.rs:952-1023`）— `save_if_unchanged` 跨进程 TOCTOU、校验期全量读入内存与特殊文件阻塞
- 根因：无 OS 文件锁；`commands.rs:1003` 全量 `tokio::fs::read` 未复用流式哈希；锁外读 `symlink_metadata`；`hash_file_streaming` 未检 `is_file()`。

### 9. `[中]` `text_encoding.rs:11-40,83-90,121-129` — GBK/Big5 解码-编码不对称致已打开文件无法保存，UTF-32 检测拦截显式编码参数
- 根因：`encoding_rs::GBK` 解码等同 GB18030 但编码拒绝 4 字节字；UTF-32 BOM 拦截在消费显式 `encoding` 之前执行。

### 10. `[中]` `pdf/fonts.rs:62-95` & `pdf/converter.rs:15,22-48` — 跨平台中文字体检测按显示名非递归匹配文件名三端大面积失配；非原子写 PDF
- 根因：拿 `"Microsoft YaHei"` / `"PingFang SC"` 匹配 `msyh.ttc` / `PingFang.ttc` 且不递归；硬编码 `"main"` 窗口；非原子 `std::fs::write`。

### 11. `[低]` `image/mod.rs:29-44` — `read_upload_file` 未检验 `is_file()` 且先无界全量读取

### 12. `[低]` `image/custom.rs:1-90` — 未编译接入的孤儿模块潜藏无上限读、无超时、非 POST 分支仍发 POST、SSRF 等缺陷
