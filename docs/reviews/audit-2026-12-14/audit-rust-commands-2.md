# `src-tauri/src/commands.rs`（2401–4983 行）只读代码审计报告

## 1. 审计范围
- 完整通读 `D:\Projects\Zeditor\src-tauri\src\commands.rs` 第 **2401 行至第 4983 行（文件末尾，EOF）**，共 2583 行（其中 2401–2412、4098–4741 为 `#[cfg(test)]` 测试模块，2414–4096 与 4743–4983 为生产代码）。

## 2. 发现清单（共 12 条，按高→中→低排序）

### 1. `[高]` `workspace_search` 与 `update_wiki_references` 完全绕过 `ensure_fs_authorized`，存在任意文件读取与任意文件覆盖风险
- **位置**：`src-tauri/src/commands.rs:2844-2952`、`src-tauri/src/commands.rs:4022-4083`（对比 `1467-1477`）
- **根因**：直接信任前端 IPC 传入的 `roots`（以及 `options.extensions`、`new_path`），全程未调用 `ensure_fs_authorized`。
- **影响**：前端存在注入或异常调用时可绕过工作区授权边界任意读取/覆写文件。

### 2. `[高]` `workspace_search` 批量替换存在并发抢占中途取消、非原子覆写、无回滚与缓存/去重缺陷
- **位置**：`src-tauri/src/commands.rs:2849`、`2898-2902`、`2947-2950`、`2710-2713`、`2761-2776`
- **根因**：`apply_replace == true` 仍检查 `WORKSPACE_SEARCH_GENERATION != generation` 中途取消；第 2948 行用裸 `std::fs::write` 无原子写/无锁/无回滚；`collect_workspace_files` 不去重、超 `WORKSPACE_WALK_LIMIT` 静默 break、复用 10 秒缓存存在漏文件及 TOCTOU 符号链接覆写风险。
- **影响**：批量替换出现半替换损坏状态、崩溃截断清零。

### 3. `[高]` `update_wiki_references` / `rewrite_link_body` 仅按文件名 stem 改写，重命名笔记静默破坏无关同名笔记链接
- **位置**：`src-tauri/src/commands.rs:3780-3837`、`4040-4083`
- **根因**：仅比较小写 `stem == old_note_name`，不验证目标是否实际指向 `old_path`；跳过 `new_identity` 自身导致自引用失效；全量缓存改写全文，且非 CAS 写入无回滚。
- **影响**：`a/Note.md` 重命名会破坏指向 `b/Note.md` 的 `[[b/Note]]` 与 `b/` 下局部 `[[Note]]`。

### 4. `[高]` `resolve_wiki_path` 未拦截绝对路径、UNC 路径与 `..` 穿越，Windows 下扫描反链零点击触发外发 SMB/NTLM 泄露
- **位置**：`src-tauri/src/commands.rs:3403-3420`、`3463-3492`、`3720-3734`
- **根因**：`base.join(variant)` 直接拼接未校验的 `variant` 并 `candidate.is_file()`，未过滤绝对路径/UNC/`..`，且未做 `ensure_fs_authorized`。
- **影响**：越界探测工作区外文件；Windows 打开含 `[[//evil/share/README]]` 仓库时扫描反链可零点击外发 SMB 泄露 NTLMv2（外发 SMB 策略依赖系统，「待验证」）。

### 5. `[高]` `copy_fs_item` / `copy_dir_recursive` 缺少自复制/子目录目标检测与目标符号链接校验
- **位置**：`src-tauri/src/commands.rs:2415-2457`
- **根因**：未校验 `destination` 是否等于或位于 `source` 内部；无递归深度/数量限制；未校验目标侧 `dst_path` 符号链接，Unix 下未防 FIFO 阻塞及同文件 `O_TRUNC` 清零。
- **影响**：目录复制到子目录无限递归耗尽磁盘；macOS/Linux 同文件复制清零（Windows「待验证」）；目标符号链接越权覆写。

### 6. `[高]` 自动更新链路存在 Windows `msiexec` `\\?\` 路径失效、无签名/哈希校验、未绑定下载状态、半成品残留及 CWD 劫持风险
- **位置**：`src-tauri/src/commands.rs:4743-4899`
- **根因**：`canonicalize` 返回 `\\?\` 传给 `msiexec.exe /i`（错误 1619，「待验证」）；无重定向 HTTPS 约束/无哈希或签名校验；`finalize_update_install` 未绑定当次下载；半成品写最终路径且失败不清理；相对 `"msiexec.exe"`；`std::process::exit(0)` 跳过优雅退出。
- **影响**：Windows MSI 更新失败；半成品残留；潜在篡改/劫持执行风险。

### 7. `[高]` `link_preview` 违背注释将整文件读入内存（大文件 OOM），且缺乏路径授权与 UNC/特殊文件防护
- **位置**：`src-tauri/src/commands.rs:4909-4946`
- **根因**：调用 `std::fs::read(&target)` 读全量后再取前 24KB；同步命令无 `ensure_fs_authorized`、无 UNC/FIFO 拦截。
- **影响**：大文件悬停 OOM/卡顿；任意文件存在性及开头内容泄露；Windows UNC 外发 SMB。

### 8. `[中]` `web_search` 对 SearXNG URL 无安全校验，响应体无上限且非 JSON 错误页吞掉状态码
- **位置**：`src-tauri/src/commands.rs:3029-3036`、`3058-3097`
- **根因**：未校验 `searxng_url` 协议与格式（SSRF / 明文 bearer）；先 `response.json()` 再检查 `status.is_success()`。

### 9. `[中]` `workspace_search` 预览匹配与批量替换的正则语义不一致，且静默跳过非 UTF-8 文件
- **位置**：`src-tauri/src/commands.rs:2862-2865`、`2914-2920`、`2937-2941`
- **根因**：未启用 `.multi_line(true)`；预览按行匹配而替换按全文匹配；`read_to_string` 失败静默 `continue` 跳过 GB18030/UTF-16。

### 10. `[中]` Wiki 链接在 macOS 大小写处理及中文全角空格/Tab 缩进判定上存在逻辑与平台缺陷
- **位置**：`src-tauri/src/commands.rs:3434-3438`、`3546-3547`、`3569`、`3894-3895`、`3921`、`4040`
- **根因**：仅 `cfg!(windows)` 忽略大小写（漏 macOS APFS）；`line.len() - line.trim_start().len() >= 4` 按字节差把 2 个中文全角空格（6 字节）误判为缩进代码块，反把 `\t`（1 字节）漏判。

### 11. `[中]` `recent_folders` 持久化使用非原子写 + 静默丢弃损坏配置，且在 async 命令内持同步锁做阻塞 I/O
- **位置**：`src-tauri/src/commands.rs:2473-2558`
- **根因**：裸 `std::fs::write` + `.unwrap_or_default()` 静默清空；async 中持 `std::sync::Mutex` 做阻塞磁盘 I/O。

### 12. `[低]` 更新检查与下载存在 ARM64 资产匹配缺失、Atom 预发布标签解析失败及客户端/进度事件开销
- **位置**：`src-tauri/src/commands.rs:3134-3138`、`3208-3234`、`3275-3295`、`4826-4834`
- **根因**：缺 windows/linux aarch64 匹配、`.exe` 大小写不一致、Atom 仅认纯数字 tag、每次新建 reqwest client、chunk 进度事件无节流。
