# Rust `agent/` 未通读区间只读审计报告

## 审计范围
全量通读 `adapters.rs` (1-1240)、`mod.rs` (1-2322)、`models.rs` (1-599)、`git.rs` (1-636)、`process.rs` (1-607)、`types.rs` (1-233)，交叉核对 `bridge.rs` 与 `main.rs`。

## 发现清单（共 12 条，接续上轮 3 条）

### 1. `[高]` Windows `.cmd`/`.bat` 经 `cmd.exe /D /S /C call` 存在命令注入、环境变量泄露与 `ComSpec` 不可信
- 位置：`process.rs:297-302`、`adapters.rs:119,134,199`、`mod.rs:293-303`、`bridge.rs:290,312,353`
- 根因：直接调 `cmd.exe` 绕过 Rust BatBadBut 转义，`call` 二次展开 `%VAR%`，且 `prompt_with_editor_context` 将不可信文档内容拼入 argv；`ComSpec` 无校验。

### 2. `[高]` Windows `direct_write` 将 `\\?\` 传入 `current_dir` 与 `is_hard_denied`，导致 `cmd.exe` 退回 `C:\Windows` 及路径边界失配/绕过
- 位置：`mod.rs:518,576-577,780,994,1400-1444`、`process.rs:297-302`
- 根因：`\\?\` 不被 `cmd.exe` 支持（「待验证」）；`is_hard_denied` 存在无尾 `/` 前缀绕过、先小写再 `canonicalize` 破坏 Linux/APFS、漏判 Windows UNC/根相对路径、`git push` 字符串绕过等问题。

### 3. `[高]` 缺少进程树清理（无 Windows Job Object / Unix 进程组）+ 子进程监控协程无限泄漏
- 位置：`mod.rs:909-947,738-740,1661-1663,1736-1738,1838-1841`、`models.rs:81-82,214-215`
- 根因：`child.take()` 后监控循环永不 break 每 200ms 空转并强持有 `Arc<SessionRuntime>`；`.cmd` shim 孙进程成孤儿；`finish_session` `start_kill` 未 `wait`；`models.rs` 超时提前 `?` 跳过 kill。

### 4. `[高]` `git::apply_changes` 缺少 `selected` 路径校验、重命名漏检冲突与旧文件残留、符号链接策略缺口及无锁覆盖会话状态
- 位置：`git.rs:82-94,221-227,343-413`、`mod.rs:1693-1728`
- 根因：`selected` 未校验位于 `changes.files` 与 `root` 内；`parse_porcelain_z` 丢弃 `ORIG_PATH`；未拒 `120000` 符号链接补丁；`agent_apply_changes` 锁外执行后整份覆盖 `runtime.session`。

### 5. `[高]` `adapters.rs` 参数与配置构造边界缺口：位置参数缺 `--`、Claude Hook 壳命令未转义、`dsh_overlay` 用 `{:?}` 产出非法 YAML、附件路径未对 worktree 二次校验
- 位置：`adapters.rs:83-100,119,134,146,153,196,199,207-218,223-238`、`mod.rs:258-275,731,755,862`

### 6. `[高]` Claude 权限桥 `.request` 非原子写 + `seen` 先插后读导致审批永久卡死，多轮并发 watcher 竞态
- 位置：`mod.rs:902-904,1448-1503,1533-1535,1877-1904`（关联 `main.rs:242-245`）

### 7. `[高]` `agent_start_turn` 提前置 `Running` 遇早退导致工作区永久死锁，叠加同工作区并发竞态与 OpenCode 缺少退出监控
- 位置：`mod.rs:545-660,960-1162`

### 8. `[中]` `git.rs` 存在 `get_changes` 写索引竞态、worktree 内 `.patch` 残留污染、中文/重命名文件 diff 与统计彻底失效（缺 `-c core.quotepath=false`）及非 UTF-8 补丁损坏
- 位置：`git.rs:19,156-186,264-335,375-390`

### 9. `[中]` 可预测共享临时目录（`zeditor-agent-bridge` / `zeditor-dsh*-{pid}`）存在多用户劫持、并发竞态与永不清理
- 位置：`adapters.rs:169-178`、`bridge.rs:32-36,337-343`

### 10. `[中]` 流式事件解析多处静默吞错与数据损坏：坏 JSON 静默跳过、OpenCode SSE 截断中文 UTF-8、Pi RPC 报错挂死、Claude 回答重复/思考误分类
- 位置：`mod.rs:309-311,842-845,1094-1115,1227-1230`、`adapters.rs:507-561,860,932-949,1099-1109`、`models.rs:61-63,188-191`

### 11. `[中]` Pi 热进程复用忽略新配置且常驻无上限、`agent_respond_approval` 失败丢失待审批项、`agent_discard_session` 遇 worktree 异常无法清理会话
- 位置：`mod.rs:710-737,1584-1601,1731-1754`

### 12. `[低]` 跨平台发现与输出清理缺口：macOS nvm 字典序选错版本、Unix 缺可执行权限位校验、Linux 缺路径补齐、`strip_ansi` 漏清 OSC 序列
- 位置：`process.rs:72-105,131-140,348-357`、`models.rs:481-501`
