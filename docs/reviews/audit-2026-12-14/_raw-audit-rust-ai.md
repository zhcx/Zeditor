# Rust ai 模块只读审计报告

## 审计范围与方式

- 全文逐行通读：`src-tauri/src/ai/client.rs`（2260 行）、`src-tauri/src/ai/mod.rs`（268 行）、`src-tauri/src/ai/prompts.rs`（280 行）、`src-tauri/src/ai/genies.rs`（239 行）、`src-tauri/src/ai/cancel.rs`（116 行）。
- 只读对照（grep + 局部读取，未逐行）：`src/stores/aiStore.ts`（invokeWithTimeout / requestId / 事件监听 / 非流式 ai_request 调用点）、`src/components/Settings/SettingsPanel.tsx`（fetch_ai_models 调用点）、`src-tauri/src/commands.rs`（仅 AISettings 定义与 log_to_file 实现）。
- 方式：静态阅读 + 调用侧契约核对；未运行任何 build/test/lint；运行期行为结论标注「待验证」。

## 发现清单

### [高] 1. 短文档校对的瞬时失败被静默吞掉，返回空数组伪装成「校对完成，未发现问题」

- 位置：`src-tauri/src/ai/client.rs:677-688`
- 证据：
  ```rust
  let data: serde_json::Value = if chunks.len() <= 1 {
      // 单块（短文档）没有分块可回退：瞬时故障按「无结果」处理，不打扰用户；
      // 确定性失败则如实上报。
      let result = match proofread_chunk(content, settings).await {
          ChunkOutcome::Items(items) => items,
          ChunkOutcome::Transient(error) => {
              eprintln!("proofread: transient error, returning empty array: {error}");
              Vec::new()
          }
          ChunkOutcome::Fatal(error) => return Err(error),
      };
      serde_json::Value::Array(result)
  ```
  而多块路径的注释（`client.rs:699-701`）明确写着相反的原则：
  ```rust
  // 顺序回退也全灭时必须报错：返回空数组会让前端显示
  // 「校对完成，未发现问题」，把彻底失败伪装成没有问题。
  ```
- 根因：单块分支把 `ChunkOutcome::Transient`（限流 429 / 超时 / 网络抖动 / 输出截断解析失败）映射为 `Vec::new()` 并以 `success: true` 返回；多块路径已修复的「失败伪装成无问题」问题在单块路径被保留为有意行为（有注释），两条路径对同一类失败的语义互相矛盾。
- 影响：最常见的使用场景——校对短文档（≤3200 UTF-16 字符）——在 429/断网/超时时，前端收到 `success:true, data:[]`，用户看到「未发现问题」，实际是校对根本没跑成。属于把彻底失败伪装成阴性结果的正确性缺陷，且仅 `eprintln` 到 stderr，用户完全无感知。
- 状态：代码静态可确认；具体前端文案表现待验证（依赖 `src/stores/aiStore.ts` proofread 调用点的空数组处理）。

### [中] 2. fetch_ai_models 忽略 provider 参数，Anthropic 服务商拉取模型列表必然鉴权失败

- 位置：`src-tauri/src/ai/mod.rs:215-229`、`src-tauri/src/ai/client.rs:1950-1972`
- 证据：命令层接收并只把 `provider` 用于 ollama 空密钥豁免，转发时丢弃：
  ```rust
  // mod.rs:215-229
  pub async fn fetch_ai_models(
      api_key: String,
      api_endpoint: String,
      provider: Option<String>,
  ) -> Result<Vec<String>, String> {
      ...
      client::fetch_models(&api_key, &api_endpoint).await
  ```
  实现层对所有服务商统一用 OpenAI 风格 Bearer 认证：
  ```rust
  // client.rs:1968-1972
  match client
      .get(&url)
      .header("Authorization", format!("Bearer {}", api_key))
      .header("Content-Type", "application/json")
      .send()
  ```
  对比 `post_json`（`client.rs:262-265`）对 Anthropic 正确使用 `x-api-key` + `anthropic-version` 头。
- 根因：`fetch_models` 未按 provider 区分鉴权方式与模型列表端点格式；`post_json` 里已有的 Anthropic 分支逻辑未被复用。调用侧 `src/components/Settings/SettingsPanel.tsx:203-205` 对所有 provider（含 anthropic）统一走该命令。
- 影响：Anthropic 用户在设置页点「拉取模型列表」会收到 401（missing x-api-key header），功能对 Anthropic 不可用；错误还会被用户误读为「API 密钥无效」。非致命（模型名可手填）。
- 状态：静态可确认（Anthropic `/v1/models` 要求 `x-api-key` 为公开 API 契约）；实际 401 响应待验证。

### [中] 3. rewrite/translate 及 run_text_action 系列的 max_tokens 按字符数减半估算，中文长文输出必然被静默截断

- 位置：`src-tauri/src/ai/client.rs:1344`、`client.rs:1360`、`client.rs:1406-1411`
- 证据：
  ```rust
  // rewrite (1344) / translate (1360)
  let max_tokens = Some(((content.chars().count() / 2) as u32).clamp(400, 1800));
  // run_text_action (1406-1411)，polish/condense/simplify/expand/vivid/title/transform 共用
  let max_tokens = Some((((content.chars().count() * scale) as u32) / 2).clamp(400, 4000));
  ```
  而校对路径的估算函数已明确修复过同类问题（`client.rs:886-889`）：
  ```rust
  /// 中日韩字符大致 1 字 1 token，而原实现按 `字符数 / 6` 估算，对中文严重偏低：
  /// 长分块的 JSON 会被 max_tokens 截断，既白跑一整轮生成，又解析不出任何结果。
  ```
- 根因：中文 1 字符 ≈ 1~2 token，`chars/2` 的估算是为拉丁文设计的；1800/4000 的封顶对 4000+ 字中文重写（需 4000+ token）严重不足。作者在 `estimate_proofread_max_tokens` 中已认识到该问题并做了 CJK-aware 修复，但 rewrite/translate/run_text_action 未同步。
- 影响：对约 3600 字以上的中文文档执行「重写/翻译/润色/扩展」时，输出在半途被 `max_tokens` 截断；代码不检查 `finish_reason == "length"`，截断结果被当作成功结果直接返回给用户，静默丢失后半段内容。长文场景属数据完整性问题。
- 状态：静态可确认（估算逻辑与封顶值）；具体截断位置取决于服务商 tokenizer，待验证。

### [中] 4. 全局 reqwest 客户端的 120 秒总超时会切断长流式回复（深度思考模型场景）

- 位置：`src-tauri/src/ai/client.rs:43`、`client.rs:1624`、`client.rs:1641-1647`
- 证据：
  ```rust
  // build_client (43)：所有客户端（含流式 chat_streaming 使用的 get_client()）共用
  .timeout(Duration::from_secs(120))
  // chat_streaming (1624)
  let client = get_client()?;
  ```
  流式读取中途超时后直接上抛（`client.rs:1690`）：
  ```rust
  chunk = response.chunk() => {
      match chunk.map_err(|e| format!("流读取失败: {}", e))? {
  ```
- 根因：reqwest 的 `Client::builder().timeout()` 是从连接开始到响应体读完的总超时，对流式响应同样生效；前端 `aiStore.ts:1435-1439` 的 `deep` 档明确配置 `max_tokens: 4000` 并鼓励深思考（`enable_thinking`），深度思考模型（reasoning 模型先输出长 reasoning_content 再输出正文）总耗时经常超过 120 秒。
- 影响：长回复/深思考对话在 120 秒整点被硬切断，报「流读取失败: operation timed out」，已生成的部分内容保留但用户明确感知中断；对慢模型该问题可复现。与 `connect_timeout(10s)` 的本意（仅限制建连）不符。
- 状态：reqwest timeout 语义为文档化行为（total request timeout）；具体触发频率取决于模型速度，待验证。

### [中] 5. PREFER_DIRECT 直连固化是进程级、跨服务商、不可逆的，固化后无任何回退路径

- 位置：`src-tauri/src/ai/client.rs:23`、`client.rs:296-305`、`client.rs:336`、`client.rs:62-63`
- 证据：
  ```rust
  static PREFER_DIRECT: AtomicBool = AtomicBool::new(false);
  // try_direct_fallback (336)：仅传输层失败一次且直连成功即固化
  Ok(response) => {
      PREFER_DIRECT.store(true, Ordering::Relaxed);
  // get_client (62-63)：固化后所有请求永久直连
  if PREFER_DIRECT.load(Ordering::Relaxed) {
      return direct_client();
  }
  ```
- 根因：一次代理抖动 + 直连恰好可达即可触发全局固化；此后 `send_request` 中 `PREFER_DIRECT == true` 时不再有任何「直连失败则恢复代理」的回退分支（`client.rs:299` 的 `if !PREFER_DIRECT` 把回退入口也关死了）。固化状态跨所有 provider、所有 AI 功能共享（静态全局），且无 TTL/探活/重置机制。
- 影响：在「直连临时可达但平时必须经代理出网」的环境（如服务商在国内有直连 POP 但长连接不稳、或企业网策略变化），一次成功固化后若直连劣化，所有 AI 请求将永久失败，用户必须重启应用才能恢复。注释（`client.rs:18-22`）表明这是针对「残留失效代理」的有意设计，但缺少反向兜底使该设计在另一半场景下自锁。
- 状态：静态可确认；实际触发依赖网络拓扑，待验证。

### [低] 6. ai_streaming / streaming_request 是无前端消费者的死代码，且实现语义错误（把原始 SSE 文本当「结果」发出）

- 位置：`src-tauri/src/ai/mod.rs:196-212`、`src-tauri/src/ai/client.rs:1870-1938`
- 证据：
  ```rust
  // client.rs:1907 stream: true 发起流式请求，却用 text() 收集全部原始字节：
  stream: true,
  ...
  // client.rs:1926-1935
  // For simplicity, collect all chunks and emit final result
  // In production, this would process SSE stream properly
  let full_text = response
      .text()
      .await
      .map_err(|e| format!("读取响应失败: {}", e))?;
  window
      .emit("ai-stream-complete", &full_text)
  ```
- 根因：`full_text` 是未解析的 `data: {...}\n\n...` 原始 SSE 文本而非模型输出；全前端 grep 无 `ai_streaming` 调用、无 `ai-stream-complete` 监听，路径不可达。
- 影响：当前无用户可见影响；但它是带 `#[tauri::command]` 的公开命令，一旦未来被接线会把原始 SSE 文本当正文渲染。属维护性地雷 + 代码卫生。
- 状态：前端无消费已 grep 确认；建议删除或补全。

### [低] 7. 聊天历史 context 反序列化失败被静默吞掉，对话上下文无提示丢失

- 位置：`src-tauri/src/ai/client.rs:1506-1510`、`client.rs:1561-1565`
- 证据（两处相同模式）：
  ```rust
  if let Some(ctx) = context {
      if let Ok(history) = serde_json::from_str::<Vec<ChatMessage>>(ctx) {
          messages.extend(history);
      }
  }
  ```
- 根因：`if let Ok` 把解析失败（截断、损坏、超长被裁剪的 history 字符串）静默丢弃，无日志、无错误、无降级提示；同时 `ChatMessage.role: String`（`client.rs:161`）不做白名单校验，任意 role 字符串都会原样发给服务商。
- 影响：历史损坏时模型只看到当前一条消息，用户以为模型「失忆」却得不到任何报错，难以定位。当前调用侧 `aiStore.ts:1449-1452` 用 `JSON.stringify` 生成 history，正常路径合法，故实际触发概率低。
- 状态：静态可确认；实际触发需要 history 字符串异常。

### [低] 8. 前端 invokeWithTimeout 超时后，后端非流式命令没有任何取消通道，形成幽灵请求叠加

- 位置：`src/stores/aiStore.ts:78-94`（调用侧）+ `src-tauri/src/ai/client.rs:281-314`（send_request 3 次重试）+ `src-tauri/src/ai/mod.rs:96-124`（ai_request 无 request_id）
- 证据：
  ```ts
  // aiStore.ts:78-82：超时只是前端 reject，后端 command 继续执行
  const timeoutId = setTimeout(() => {
    reject(new Error('请求超时，请检查网络连接或稍后重试'));
  }, timeoutMs);
  ```
  ```rust
  // client.rs:281：后端固定重试 3 次，每次受 120s 总超时约束，还有直连回退
  for attempt in 0..3 {
  ```
- 根因：Tauri invoke 的 promise reject 不会终止后端 async command；`ai_request` 系列没有像 `ai_chat_streaming` 那样的 requestId/取消注册表，`send_request` 内部还带 3 次重试 + 直连回退，最坏总时长可达约 6 分钟。
- 影响：前端 60s（或 300s）超时后用户重试，旧请求仍在后台跑（3 次重试 × 8 并发校对时最多 24 个在途请求），对小限额服务商造成不必要的限流放大与配额消耗。属前后端契约缺口，单用户桌面场景影响有限。
- 状态：静态可确认；重试叠加的实际限流影响待验证。

### [低] 9. SSE 解析健壮性缺口：仅以 "\n\n" 切分事件、仅认 "data: " 单空格前缀、坏 JSON 行静默丢弃

- 位置：`src-tauri/src/ai/client.rs:1699`、`client.rs:1705`、`client.rs:1713`
- 证据：
  ```rust
  while let Some(relative) = buffer[start..].find("\n\n") {   // 1699
      ...
      if let Some(data) = line.strip_prefix("data: ") {        // 1705
          ...
          if let Ok(chunk_data) = serde_json::from_str::<serde_json::Value>(data) // 1713
  ```
- 根因：SSE 规范允许 `data:` 后无空格或多个空格，也允许 `\r\n` 行尾；CRLF 行尾的服务端（`\r\n\r\n` 分隔）不含 `"\n\n"` 子串，事件永远不被切分，buffer 持续累积直到 120s 总超时整流失败；`data:` 无空格的行被 `strip_prefix("data: ")` 漏掉；单行 JSON 解析失败无任何日志直接跳过。
- 影响：主流 OpenAI 兼容端点均用 LF + "data: "，常见路径不受影响；自建网关/代理若使用 CRLF 或无空格前缀，流式对话表现为「一直转圈直到超时」。buffer 也无长度上限（异常服务器可无限注入无分隔数据直到超时）。
- 状态：解析逻辑静态可确认；具体服务端行为待验证。

### [低] 10. extract_json_array 尾部 rfind 分支为不可达死代码

- 位置：`src-tauri/src/ai/client.rs:1198-1213`
- 证据：
  ```rust
  // Try to find [ anywhere in the text
  if let Some(start) = text.find('[') {
      let remaining = &text[start..];
      return extract_json_array(remaining);
  }

  // 如果文本中包含中文提示但无JSON，尝试从最后的 [ 开始提取
  if let Some(last_bracket) = text.rfind('[') {
      let remaining = &text[last_bracket..];
      return extract_json_array(remaining);
  }
  ```
- 根因：`find('[')` 找到时前一分支已 `return`；`find` 失败时 `rfind` 必然也失败，第二个分支永远不可执行。
- 影响：纯代码卫生，无行为影响；注释描述的「从最后的 [ 提取」策略实际从未生效。
- 状态：静态可确认。

### [低] 11. call_api_with_messages 与 call_chat_api 约 80 行近乎复制，错误处理行为已经漂移

- 位置：`src-tauri/src/ai/client.rs:400-498`、`client.rs:501-583`
- 证据：两函数的请求构造、发送、状态检查、JSON 解析逐行重复；但空内容处理已不一致：
  ```rust
  // call_api_with_messages (487-495)：空 content 时回退 reasoning_content
  if content.is_empty() {
      if let Some(reasoning) = &chat_response.choices[0].message.reasoning_content {
          ...
      }
      return Err("API返回空内容，请尝试更换模型或检查API配置".to_string());
  }
  // call_chat_api (575-577)：直接报错，无回退
  if content.is_empty() {
      return Err("API返回空内容".to_string());
  }
  ```
- 根因：复制粘贴式演化，前者（伴写/校对/改写等）与后者（chat）分别修改。
- 影响：同样的「reasoning-only 模型」在编辑类功能可用、在 chat 功能报「API返回空内容」的不一致体验；后续修复（如 finish_reason 检查）极易只改一处。
- 状态：静态可确认。

### [低] 12. chat_streaming 流中途错误直接上抛，不 emit ai-chat-error/ai-chat-done，错误事件契约与 HTTP 错误路径不一致

- 位置：`src-tauri/src/ai/client.rs:1690`（对比 `client.rs:1665-1676`）
- 证据：HTTP 非 2xx 时 emit 事件并返回 Err：
  ```rust
  window
      .emit(
          "ai-chat-error",
          serde_json::json!({ "message": &err_msg, "requestId": &request_id }),
      )
      .ok();
  return Err(err_msg);
  ```
  而流读取失败（超时/断连）直接 `?` 上抛，无任何事件：
  ```rust
  chunk = response.chunk() => {
      match chunk.map_err(|e| format!("流读取失败: {}", e))? {
  ```
- 根因：两处失败路径由不同时期代码写入，未统一走「emit error → return Err」的契约；Anthropic 回退路径（`client.rs:1826-1846`）的 API 错误同样只经 `result?` 上抛。
- 影响：前端两类错误恢复路径不同（事件监听 vs invoke reject catch），目前均有兜底（`aiStore.ts:1506-1518` 监听 + `aiStore.ts:1532-1542` catch），UI 可恢复，但 `chatbotStreamingPhase` 等仅靠事件的中间状态在中途失败时依赖 catch 间接重置，契约脆弱。
- 状态：静态可确认；UI 实际表现待验证。

## 正面结论

1. **取消机制设计扎实**：`cancel.rs` 用递增 token 区分同 id 的新旧注册，Drop 守卫只清理自己的注册项（`cancel.rs:43-48`）；重复 requestId 注册时新 sender 替换旧 sender，旧流经 watch 关闭感知停止；三个单元测试覆盖核心场景（`cancel.rs:85-115`）。前端 `cancelActiveChatRequest`（`aiStore.ts:192-198`）与 `cancel_ai_chat` 契约吻合。
2. **panic 隔离正确**：`run_ai_action_safely`（`mod.rs:32-93`）把 AI 调用 spawn 到独立 task，JoinError downcast 提取 panic payload，hyper/reqwest 内部 panic 不会击穿进程；流式路径同样隔离（`mod.rs:157-172`）。
3. **无 API 密钥日志泄漏**：`log_to_file` 仅写入传入消息（`commands.rs:583-598`）；ai 模块所有 `eprintln!`/`log_to_file` 调用点（`mod.rs:89-90`、`client.rs:337-340` 等）均只含 action 名与错误描述；错误响应体经 `trim_error_body` 600 字符截断（`client.rs:142-150`），且服务器响应体不含用户密钥。
4. **传输错误可诊断化**：`describe_transport_error`（`client.rs:118-134`）逐层展开 reqwest source 链并标注当前系统代理，配套两个真实网络测试（`client.rs:2152-2177`），解决了「error sending request」无信息量问题。
5. **校对批处理工程质量高**：瞬时/确定性失败二分（`ChunkOutcome`，`client.rs:879-883`）、并发→顺序回退、部分成功不丢弃、CJK-aware 的 token 预算修复（`client.rs:890-902`）、UTF-16 偏移分块与回调偏移换算（`client.rs:1115-1131`）均有测试锁定。
6. **SSE 缓冲解析效率**：移动偏移就地切分 + `split_off` 复用（`client.rs:1696-1755`），避免了每个事件全量复制；`[DONE]` 终止与 keep-alive 场景处理正确（`client.rs:1706-1711`）。
7. **prompt 注入面有边界**：`project_context` 截断至 24 000 字符（`prompts.rs:48`）；`filename` 仅取前 600 字符（`client.rs:1464-1469`）；`prompts.rs:71` 的 format 字面量中 JSON 花括号已正确双写转义。
8. **genies 扫描防御到位**：深度 8 层 + 10000 条目预算 + 符号链接跳过（`genies.rs:26-27`、`genies.rs:161-163`），防目录环与超大目录；frontmatter 解析器零依赖且对 BOM/引号容错。
9. **OnceLock 客户端初始化竞态有防护**：`get_client`/`direct_client` 对 `set()` 竞态显式忽略结果并回读（`client.rs:70-78`、`client.rs:87-92`）。

## 未通读区间

- `src-tauri/src/commands.rs`（4983 行）：仅读取 AISettings 定义（389-422）、log_to_file（582-598）与 default 片段；settings.json 的 API key 落盘是否加密、其余命令未审。
- `crate::agent::bridge::complete`：仅确认调用点（`client.rs:418`、`client.rs:662`、`client.rs:1224`），bridge 实现文件未读。
- `src/stores/aiStore.ts`（1770 行）：仅逐段读取 20-220、1075-1174、1370-1620；其余（proofread/companion 调用点的错误与空数组处理、`resolveAIRequestSettings`/`withProjectContext` 实现）未逐行。
- `src/components/Settings/SettingsPanel.tsx`：仅读取 185-224 行 fetch_models 调用段；ollama 是否强制手填 endpoint 未验证（对应发现 2 之外 `get_api_endpoint` 无 ollama 默认分支的行为，`client.rs:222-248`）。
- `src-tauri/src/ai/` 之外的 HTTP/代理相关依赖（reqwest 版本与特性配置，Cargo.toml 未读）。

## 总体评价

ai 模块整体工程质量高于社区平均：取消注册表、panic 隔离、瞬时/确定性失败二分、CJK token 估算、代理故障直连兜底等设计均体现了对真实故障模式的深入思考，且关键逻辑有单元测试锁定。主要风险集中在三类：其一，**失败被伪装成成功**（发现 1 短文档校对、发现 3 长文截断均无 finish_reason 检查），这是对用户最不诚实的错误形态，且代码内部已存在与之矛盾的修复注释，属修复未同步；其二，**全局单点状态 PREFER_DIRECT 不可逆固化**（发现 5），设计针对的场景与引入的场景各占一半，缺反向兜底；其三，**死代码与重复实现**（发现 6、10、11）在 2260 行的 client.rs 中占比不大但持续增加漂移风险。建议优先级：先修发现 1、3（用户数据正确性），再补发现 2（Anthropic 功能完整性）与发现 4（流式超时），随后处理 5 的回退机制，其余清理项可随迭代进行。
