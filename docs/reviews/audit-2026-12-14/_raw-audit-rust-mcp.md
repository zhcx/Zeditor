# Rust mcp 模块只读审计报告

## 审计范围与方式

- 只读逐行审计（git 不可用于本机 PATH，提交 ae90666 的历史 diff 未能直接复核，以下均以工作区当前代码为准）：
  - `src-tauri/src/mcp/clients.rs`（793 行，全文）
  - `src-tauri/src/mcp/mod.rs`（362 行，全文）
  - `src-tauri/src/mcp/protocol.rs`（158 行，全文）
  - `src-tauri/src/mcp/paths.rs`（112 行，全文）
  - `src-tauri/src/bin/mcp_server.rs`（382 行，全文）
- 交叉核对（全文）：`src/utils/pluginManifest.ts`、`src/services/mcpDispatcher.ts`；补充上下文（全文或相关片段）：`src/utils/mcpTools.ts`、`src-tauri/src/main.rs`、`src-tauri/tauri.conf.json`、`src-tauri/src/commands.rs`（read_text_document / save_file_content_checked 片段）、`src/stores/appStore.ts`（openFile / saveTab 片段）。
- 重点复核 ae90666（sidecar 握手写出任务顺序导致静默挂起）：已确认修复点在位（见发现 2 与正面结论），并发现同类的一个残留缺陷（发现 2）。

## 发现清单

### [高] 1. MCP 路径范围校验可被 `..` 词法穿越，导致工作区外任意读/写

- 位置：
  - `src/utils/mcpTools.ts:16-35`（核心缺陷）
  - `src/services/mcpDispatcher.ts:74-82`、`src/services/mcpDispatcher.ts:89-97`（调用点）
  - `src-tauri/src/commands.rs:1035-1045`、`src-tauri/src/commands.rs:1126-1167`（最终执行无二次校验）
- 证据：
  ```ts
  // src/utils/mcpTools.ts:16-19
  const normalizePath = (path: string): string => {
    const unified = path.replace(/\//g, '\\');
    const trimmed = unified.endsWith('\\') && unified.length > 3 ? unified.slice(0, -1) : unified;
    return trimmed.toLowerCase();
  };
  // src/utils/mcpTools.ts:33-34
  const prefix = normalizedRoot.endsWith('\\') ? normalizedRoot : `${normalizedRoot}\\`;
  return target === normalizedRoot || target.startsWith(prefix);
  ```
  ```ts
  // src/services/mcpDispatcher.ts:75-79
  const filePath = String(params.filePath || '');
  if (!isPathWithinScope(filePath, scopeRoots())) {
    throw mcpError('INVALID_PATH', '路径位于已打开的工作区 / 文档范围之外');
  }
  await useAppStore.getState().openFile(filePath);
  ```
  ```rust
  // src-tauri/src/commands.rs:1039-1041 —— openFile 最终落到这里，直接读盘
  let bytes = tokio::fs::read(&path)
      .await
      .map_err(|error| error.to_string())?;
  ```
- 根因：`normalizePath` 只做斜杠统一、去尾分隔符与小写化，**不解析 `..`/`.` 段**；`isPathWithinScope` 是纯字符串前缀比较。`D:\ws\..\..\Users\x\secret.txt` 字符串上以 `d:\ws\` 开头即通过校验，而文件系统解析后位于工作区之外。后端 `read_text_document` / `save_file_content_checked` 对任意路径直接读写，无 MCP 范围二次校验。
- 影响：持有桥接令牌的 AI 助手（或读到 `mcp_bridge.json` 的本地进程）可用 `workspace_open` + `document_read` 读取磁盘上任意文本文件进入 AI 上下文；用 `document_write`（先写入恶意内容）+ `workspace_save_as` 把当前标签页内容覆盖写到任意路径。这正是 protocol.rs:75 声称「路径必须位于已打开的工作区根目录……否则返回 INVALID_PATH」要防的场景，防护被完全绕过。同层未做符号链接解析（symlink 指向范围外同样可穿越，Windows 上相对次要）。
- 状态：静态确证（调用链完整核实）；运行期利用「待验证」但代码路径无任何拦截。

### [中] 2. 桥接认证失败的 Error 帧永远发不出去（与 ae90666 同类的握手顺序缺陷）

- 位置：`src-tauri/src/mcp/mod.rs:180-212`（认证分支）与 `src-tauri/src/mcp/mod.rs:218-225`（写出任务在认证之后才启动）。
- 证据：
  ```rust
  // mod.rs:176 —— 通道先建立
  let (write_tx, mut write_rx) = mpsc::unbounded_channel::<Message>();
  // mod.rs:186-192（令牌错误分支）
  if got != token {
      let err = serde_json::to_string(&BridgeFrame::Error {
          message: "认证失败：桥接令牌不匹配".to_string(),
      })
      .unwrap_or_default();
      let _ = write_tx.send(Message::Text(err));
      return;                       // ← 此时写出任务尚未 spawn
  }
  // mod.rs:218 —— 写出任务在认证成功后才启动
  let write_task = tauri::async_runtime::spawn(async move {
      while let Some(message) = write_rx.recv().await { ... }
  });
  ```
- 根因：`write_tx.send()` 只是把帧塞进内存通道；真正的 socket 写出依赖 218 行 spawn 的写出任务。两个失败分支（令牌不匹配 / 首帧非 Hello）在写出任务存在之前 `return`，通道两端随作用域结束被 drop，排队的 Error 帧 与 `ws` 半连接一起被丢弃，socket 直接关闭。成功路径因 198→218 之间无 `await` 而侥幸正确（HelloOk 能被随后启动的任务写出）。
- 影响：sidecar 侧 `mcp_server.rs:91-104` 的握手 `reader.next().await` 收到 `None`，只能报笼统的「桥接连接在握手期间断开」，精心构造的「认证失败：桥接令牌不匹配」诊断信息实际是死代码；注释宣称的「单帧应答，失败即断开」（mod.rs:179）未实现。诊断契约受损，失败仍是 fail-closed（不放大安全面），故定级 [中] 而非 [高]。
- 状态：静态确证。这是 ae90666（「写出任务顺序导致静默挂起」）修复后残留的同类顺序问题，恰在本任务要求重点复核的握手序列上。

### [中] 3. sidecar 握手等待 HelloOk 无超时，可能永久挂起在 8 秒重试预算之外

- 位置：`src-tauri/src/bin/mcp_server.rs:91-104`；对照 `src-tauri/src/bin/mcp_server.rs:56-61`（connect_async 有 3 秒超时）、`src-tauri/src/bin/mcp_server.rs:312-334`（外层 8 秒 deadline）。
- 证据：
  ```rust
  // mcp_server.rs:91 —— 无 timeout 包裹
  match reader.next().await {
      Some(Ok(Message::Text(text))) => { ... }
      _ => return Err("桥接连接在握手期间断开".to_string()),
  }
  ```
- 根因：TCP/WS 建连有 3 秒超时，但握手应答读取没有。若桥接文件指向的端口被其它进程复用（编辑器重启、端口漂移后残留旧 `mcp_bridge.json`），且对端是「能完成 WS 握手但不回 HelloOk」的服务，`connect()` 永不返回，外层 `for attempt in 0..20` + 8 秒 deadline 形同虚设。
- 影响：sidecar 进程在握手阶段无限挂起，stdio 主循环不启动，MCP 客户端的 `initialize` 无任何响应——表现与 ae90666 修复前的「静默挂起」一致。AI 客户端通常按无响应 server 处理（挂起或超时杀进程）。
- 状态：待验证（需构造对端复现）；代码路径上确实存在无界等待。

### [中] 4. accept 循环遇到一次 accept 错误即整体退出，桥接假死但状态仍显示运行中

- 位置：`src-tauri/src/mcp/mod.rs:125-126`。
- 证据：
  ```rust
  accepted = listener.accept() => {
      let Ok((stream, _)) = accepted else { break };
  ```
- 根因：`listener.accept()` 的瞬时错误（EMFILE、ECONNABORTED 等）会 `break` 掉整个 accept 循环；而 `running` 仍为 true、`mcp_bridge.json` 仍在磁盘上。
- 影响：桥接永久停止接受连接，监听 socket 随循环结束被 drop → sidecar 连接得到 ECONNREFUSED，重试 8 秒后以误导性错误退出；UI `mcp_bridge_status` 仍返回 `running: true`，用户无从得知桥接已死。正确做法是对可恢复的 accept 错误 `continue`。
- 状态：静态确证；触发依赖运行期 accept 错误（低频但真实）。

### [中] 5. start/stop 生命周期无互斥保护，快速开关可泄漏监听器并造成状态不一致

- 位置：`src-tauri/src/mcp/mod.rs:85-160`（start/stop）、`src-tauri/src/mcp/mod.rs:300-311`（`mcp_bridge_set_enabled` 直接并发调用二者）。
- 证据：
  ```rust
  // mod.rs:86-88 —— 仅靠原子布尔防重入，整个启动流程无锁
  if self.running.swap(true, Ordering::SeqCst) { return Ok(()); }
  ...
  // mod.rs:113-114 —— shutdown sender 在 bind、写文件之后才存入
  let (shutdown_tx, _) = broadcast::channel::<()>(1);
  *self.shutdown.lock().await = Some(shutdown_tx.clone());
  ```
- 根因：`start()` 的 bind→写 info 文件→存 shutdown sender→spawn accept loop 序列跨越多个 `await`，仅以 `running` 原子布尔做幂等；`stop()` 只 swap 布尔 + take 并发送 shutdown。并发交错（如 stop 发生在 start 已 swap 为 true、尚未存入新 sender 之间）时，stop 取走的是旧 sender 或 `None`，随后 start 存入新 sender 并 spawn 新 accept loop——最终 `running=false`、info 文件已删，但 TCP 监听与 accept loop 存活；再次 start 会 bind 第二个监听并**覆盖** shutdown sender，第一个 accept loop 从此无法关闭（直至进程退出）。
- 影响：端口与任务泄漏、`status()` 与实际不符、磁盘上桥接文件与真实监听端口漂移。设置页快速连续切换开关（`mcp_bridge_set_enabled` 为 async 命令，Tauri 并发执行）即可触发。
- 状态：待验证（依赖具体交错时序）；代码层面确认无任何互斥/代际（generation）保护。

### [中] 6. stdio 主循环串行 await，慢 tools/call 阻塞 ping 与 notifications/cancelled

- 位置：`src-tauri/src/bin/mcp_server.rs:366-381`；对照 `src-tauri/src/mcp/mod.rs:27` 与 `mcp_server.rs:29`（单次调用最长 120 秒）。
- 证据：
  ```rust
  // mcp_server.rs:374 —— 读循环内串行等待
  if let Some(response) = handle_message(&client, &request).await {
  ```
- 根因：`handle_message` 对 `tools/call` 会 `client.call(...).await`（最长 120 秒），整个读循环被单个请求占住；期间到达的 `ping`（客户端常用作 keepalive/健康探测）与 `notifications/cancelled`（MCP 规范的取消通知，语义上必须在调用进行中送达）只能排队。
- 影响：客户端 keepalive ping 超时可能误判 server 无响应并杀进程；取消通知永远晚于被取消的调用完成，实际上不可用。MCP/JSON-RPC 允许并发请求与乱序响应，此处应按请求 spawn 任务并发处理（写 stdout 时加锁保序）。
- 状态：静态确证；实际触发依赖客户端在长调用期间发送 ping/取消（规范允许且常见）。

### [低] 7. 桥接信息文件非原子写入，且 sidecar 对首个损坏候选文件不回退

- 位置：`src-tauri/src/mcp/mod.rs:104-108`（`std::fs::write` 直接截断写）；`src-tauri/src/bin/mcp_server.rs:254-266`（读候选列表）。
- 证据：
  ```rust
  // mod.rs:104-108
  std::fs::write(
      &info_path,
      serde_json::to_string_pretty(&info).map_err(|e| e.to_string())?,
  )
  .map_err(|e| e.to_string())?;
  ```
  ```rust
  // mcp_server.rs:258-261 —— 首个存在文件的读取/解析失败直接 return Err，不尝试下一候选
  let text = std::fs::read_to_string(path)
      .map_err(|error| format!("桥接信息文件 {} 读取失败：{error}", path.display()))?;
  let info: protocol::BridgeInfo = serde_json::from_str(&text)
      .map_err(|error| format!("桥接信息文件 {} 解析失败：{error}", path.display()))?;
  ```
- 根因：写侧非原子（truncate+write），读侧恰好在重写窗口读到半截文件时，`load_bridge_info` 立即返回 Err 而不是跳到下一候选或本轮重试。sidecar 的 300ms×20 重试（mcp_server.rs:313-334）会掩盖瞬时半截读；但若规范目录下的文件**持久性**损坏（崩溃残留），legacy 目录即使有有效文件也永远不会被使用。
- 影响：低概率自愈；持久损坏场景下诊断路径变窄。建议写侧 temp+rename（与 clients.rs `write_config_atomic` 同模式），读侧解析失败时 continue 到下一候选。
- 状态：待验证（需构造写读竞态复现瞬时场景）。

### [低] 8. 桥接与 sidecar 双端同为 120 秒超时，边界竞态可产生「已执行但报超时」

- 位置：`src-tauri/src/mcp/mod.rs:27`、`src-tauri/src/bin/mcp_server.rs:29`；`src/services/mcpDispatcher.ts:132-146`（document_write 无条件重试面）。
- 证据：
  ```rust
  const CALL_TIMEOUT: Duration = Duration::from_secs(120);  // 两处相同
  ```
- 根因：桥接等前端 120s、sidecar 等桥接 120s，两个计时器几乎同时到期。前端在 ~119.9s 完成应答时，sidecar 可能先一步超时并向前端 AI 返回 `TIMEOUT`，而写操作（如 `document_write` 已应用、`workspace_save` 已落盘）实际已经发生。
- 影响：AI 收到超时后重试同一工具调用：`document_write` 不带 `expected_revision` 时无防重保护，会造成重复写入/重复保存。内层超时应显著小于外层（如 110s vs 120s）。同因：mod.rs:259-269 超时分支与 `mcp_bridge_respond` 之间也存在该固有竞态。
- 状态：待验证（边界时序）。

### [低] 9. 坏行 JSON 静默丢弃，无 -32700 应答；请求/通知不做区分

- 位置：`src-tauri/src/bin/mcp_server.rs:366-373`、`src-tauri/src/bin/mcp_server.rs:164-226`。
- 证据：
  ```rust
  // mcp_server.rs:371-373 —— 解析失败的行直接 continue，不回错误
  let Ok(request) = serde_json::from_str::<JsonRpcMessage>(line) else {
      continue;
  };
  ```
- 根因：NDJSON 解析失败被无声吞掉；JSON-RPC 规范要求回 `{"jsonrpc":"2.0","id":null,"error":{"code":-32700}}`。同时 `handle_message` 不区分 request/notification：对无 `id` 的 `ping` 或未知方法也会生成（无 id 的）响应/错误体，靠 `skip_serializing_if` 碰巧不会崩，但对带 id 的坏请求，严格客户端会一直等待永远不会来的响应。
- 影响：协议健壮性缺口；正常客户端只发完整行，实际触发面窄。
- 状态：静态确证。

### [低] 10. WebSocket 读循环对非 Text 帧的处理是「退出/断开」，潜在 keepalive 陷阱

- 位置：`src-tauri/src/bin/mcp_server.rs:109`、`src-tauri/src/mcp/mod.rs:232`。
- 证据：
  ```rust
  // mcp_server.rs:109 —— while-let 模式不匹配即退出读任务
  while let Some(Ok(Message::Text(text))) = reader.next().await {
  ```
  ```rust
  // mod.rs:232 —— 非 Text 帧直接 break 断开连接
  let Some(Ok(Message::Text(text))) = frame else { break };
  ```
- 根因：tungstenite 会把 Ping/Pong 等控制帧上交给应用层；两处循环把「非 Text」当作终止条件而不是 `continue`。当前两端只发 Text 且未配置 keepalive，故未触发。
- 影响：一旦任何一端引入 WS keepalive ping（长连接常见演进方向）或对端发送 Binary，sidecar 读任务静默退出（所有 pending 调用等满 120s 超时）或桥接直接断连。属埋雷式脆弱性。
- 状态：静态确证（当前行为无害，触发条件未出现）。

### [低] 11. Windows 下设置页自检会闪现控制台窗口

- 位置：`src-tauri/src/mcp/clients.rs:579-584`（`Command::new(...).spawn()` 未设 CREATE_NO_WINDOW）；`src-tauri/src/bin/mcp_server.rs:1-15`（无 `#![cfg_attr(windows, windows_subsystem = "windows")]`，构建为 console 子系统二进制）。
- 证据：
  ```rust
  let mut child = Command::new(binary)
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .stderr(Stdio::piped())
      .spawn()
  ```
- 根因：主程序是 GUI 子系统，`std::process::Command` 默认不传 `CREATE_NO_WINDOW`；sidecar 是 console 子系统 exe。Windows 从 GUI 进程 spawn console 子进程且未抑制时，会为子进程创建新的控制台窗口。
- 影响：设置页「连接自检」（`mcp_probe_server`）在 Windows 上每次会弹出并随 kill 消失一个控制台窗口，观感为异常闪屏；不影响功能。AI 客户端侧同样 spawn 该 exe 时是否闪窗取决于客户端的创建标志（客户端行为，不计入本缺陷）。
- 状态：待验证（取决于最终打包产物子系统属性；源码层面未见任何一端设置创建标志）。

### [低] 12. probe 的 receive_json 每行重置 8 秒窗口，整体等待无上限

- 位置：`src-tauri/src/mcp/clients.rs:526-547`；调用点 `src-tauri/src/mcp/clients.rs:622-632`。
- 证据：
  ```rust
  // clients.rs:530-534
  let deadline = Duration::from_secs(8);
  loop {
      let line = receiver
          .recv_timeout(deadline)   // ← 每收到一行即重置
  ```
- 根因：8 秒超时作用于「单行等待」而非「整个握手」。若被探测的二进制持续向 stdout 输出行（错误版本的 sidecar、异常日志刷屏）但始终不回匹配 id 的响应，`receive_json` 无限循环，`probe_server_sync` 永不返回，子进程被无限持有，`mcp_probe_server` 命令的 Promise 永远 pending。
- 影响：当前自带的 sidecar 行为良好（响应后即静默），实际触发面窄；属健壮性缺口（应改为整体 deadline）。
- 状态：待验证。

## 正面结论

1. **ae90666 的核心修复在位且正确**：`src-tauri/src/bin/mcp_server.rs:72-81` 在发送 Hello 之前先 spawn 写出任务，并留有解释性注释；编辑器侧成功路径（`mod.rs:198` 入队 HelloOk → `mod.rs:218` spawn 写出任务）之间无 `await`，帧能被及时刷出。握手主路径不再有「写入滞留通道」类挂起（残留的失败分支问题见发现 2）。
2. **sidecar 启动竞态处理成熟**：`mcp_server.rs:307-334` 的重试循环每轮重新读取桥接文件（可拿到最新端口/token），配合主程序启动/退出清场（`main.rs:445`、`main.rs:475-478`）与 `stop()` 清理（`mod.rs:154`），系统性规避陈旧 `mcp_bridge.json` 导致的 ECONNREFUSED。
3. **clients.rs 的用户配置保护到位**：损坏的 JSON/TOML/YAML 一律拒绝覆盖而非重写（`clients.rs:286`、`322-323`、`353-354` 及对应测试 `707-746`）；写入走 temp 文件 + 备份 + 失败回滚（`write_config_atomic`，`clients.rs:402-435`），unrelated 条目与 TOML 注释保留（测试 `691-724`）。
4. **probe 无管道死锁、无僵尸进程**：`clients.rs:597-609` 以独立线程排空 stderr（有界 8192 字符尾部，`549-567`，含 Unicode 测试），独立线程读 stdout，主流程 stdin 写握手；结束后 `kill()`+`wait()`（`641-642`）成对出现，且跑在 `spawn_blocking` 上不阻塞异步运行时（`655-659`）。
5. **安全基线总体良好**：桥接仅监听 `127.0.0.1`（`mod.rs:89`），令牌文件 Unix 0600（`mod.rs:109-111`），sidecar 连接与 Hello 认证失败即断开（fail-closed）；`paths.rs` 自包含（仅依赖 std）、双端 `#[path]` 共享编译（`mcp_server.rs:12-15`），目录名全部为编译期常量，无用户输入拼接，不存在路径穿越面。
6. **前端插件面严格声明式**：`pluginManifest.ts:47-49` 显式拒绝 `code/script/entrypoint/module/url` 键，动作白名单（`24`、`35-40`）+ 长度上限（20k/50k），无任何可执行入口——与任务关注点核对无异常。
7. **工具面纵深防御**（除发现 1 外）：`mcpDispatcher.ts` 写操作默认走「AI 修改建议」审阅流（`136-146`），`auto_approve` 显式开启才直接应用；ask 模式拒绝写入（`137`、`181`）；revision 令牌做乐观并发（`128-131`）；未知方法抛 `UNKNOWN_METHOD`（`192-194`），工具清单与 `TOOL_COUNT=11`、前端实现一一对应（`protocol.rs:57-153`）。
8. **协议定义自洽**：`BridgeFrame` 内部标签 `kind` + snake_case，`Option` 字段可缺省，`Call.params` 有 `#[serde(default)]`；双端共用同一 `protocol.rs` 编译，帧格式无漂移风险。

## 未通读区间

- 审计范围内 5 个文件均全文逐行读完，无未通读行段。
- 交叉/上下文文件中**未逐行读**的部分：
  - `src-tauri/src/commands.rs`：仅读 1035-1089、1126-1170 两段，其余约 4900 行未读（`save_file_bytes_atomic`、`write_file_bytes_atomic` 等实现未核实）。
  - `src/stores/appStore.ts`：仅读 920-979、1291-1350 两段，其余未读。
  - `src-tauri/src/main.rs`、`src-tauri/tauri.conf.json`、`src/utils/mcpTools.ts`、`src/utils/pluginManifest.ts`、`src/services/mcpDispatcher.ts`：已全文读完。
  - 仓库其余模块（`agent`、`ai`、`webdav`、`converter`、`recovery` 等）与前端其余代码不在本次范围，未读。
- 因本机 PATH 无 git，`ae90666` 的提交 diff 与分支状态未能核对，结论全部基于工作区当前代码。

## 总体评价

mcp 模块整体设计清晰（stdio→WebSocket 桥接 + 令牌认证 + 前端执行白名单），ae90666 修复后的握手主路径正确，配置写入与子进程管理有大量防御性细节和测试覆盖，代码卫生高于平均水平。

主要风险集中在两处：**(1) 安全边界的前端实现存在一个高危词法穿越（发现 1）**——`isPathWithinScope` 不解析 `..`，使「工作区范围」这一核心安全承诺形同虚设，建议立即在后端（Rust 侧 `workspace_open`/`save_as` 落盘前）或 `normalizePath` 中做规范路径解析后复核；**(2) 握手/生命周期仍残留 ae90666 同类问题**——认证失败帧发不出（发现 2）、HelloOk 等待无超时（发现 3）、accept 循环一次错误即假死（发现 4）、start/stop 竞态（发现 5），四者都属于「错误路径上的顺序/无界等待」这一共同根因，建议以一次专项重构统一收口：握手全程限时、写出任务先行、accept 容错 continue、生命周期加互斥锁。其余为低危健壮性项，可随常规迭代处理。
