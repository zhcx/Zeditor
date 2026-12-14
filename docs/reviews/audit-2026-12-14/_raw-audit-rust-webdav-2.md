# Rust webdav 第二段（manager/path/s3/assets/mod/queue）只读审计报告

## 审计范围与方式

- 逐行通读（全文）：`src-tauri/src/webdav/manager.rs`（1190 行）、`path.rs`（782 行）、`s3.rs`（718 行）、`assets.rs`（618 行）、`mod.rs`（567 行）、`queue.rs`（209 行）。
- 交叉验证（只读、未逐行）：`client.rs`、`manifest.rs`、`model.rs`、`sigv4.rs`、`main.rs`（管理器初始化）、`live_tests.rs`（略读佐证）、前端 `src/stores/webdavStore.ts`、`src/stores/s3Store.ts`、`src/components/WebDav/WebDavHistoryDialog.tsx`。
- 严格只读审计：未修改任何源码，未运行 build/test，结论均为静态代码推理；依赖运行期服务器行为的结论标注「待验证」。
- 行号与代码摘录均以当前工作区文件内容为准（正斜杠相对仓库根）。

## 发现清单

### [高] 1. S3 独立读命令对远端根「双重前缀」，读不到同步管理器写入的对象

- 位置：`src-tauri/src/webdav/mod.rs:290`、`mod.rs:316`、`mod.rs:340`（对照 `mod.rs:199`、`src-tauri/src/webdav/s3.rs:81-99`、`src-tauri/src/webdav/manager.rs:169-171`）
- 证据：
  ```rust
  // mod.rs:289-292（s3_list_documents；s3_list_versions / s3_download_version 同构）
  pub async fn s3_list_documents(settings: S3Settings) -> Result<Vec<WebDavDocumentSummary>, String> {
      let client = S3Client::new(&settings)?;
      let remote_root = normalize_remote_root(&settings.remote_root)?;
      let index_path = history_index_path(&remote_root);
  ```
  ```rust
  // s3.rs:81-85（S3Client::new 前缀模式）
  remote_root: if prefix_remote_root {
      settings.remote_root.trim_matches('/').to_string()
  } else {
      String::new()
  },
  ```
  ```rust
  // s3.rs:90-99
  fn object_key(&self, path: &str) -> String {
      let relative = path.trim_start_matches('/');
      if self.remote_root.is_empty() {
          relative.to_string()
      } else if relative.is_empty() {
          self.remote_root.clone()
      } else {
          format!("{}/{relative}", self.remote_root)
      }
  }
  ```
  而同步写入侧用的是无前缀客户端：`manager.rs:169-171` `Ok(RemoteClient::S3(super::S3Client::new_for_mapped_paths(settings)?))`；恢复命令也用无前缀客户端：`mod.rs:199` `let client = RemoteClient::S3(S3Client::new_for_mapped_paths(&settings)?);`。
- 根因：`S3Client::new`（前缀模式）的契约是「对根相对路径补前缀」，但 `s3_list_documents` / `s3_list_versions` / `s3_download_version` 传入的是 `history_index_path(&remote_root)` 等**已含远端根的绝对路径**，`object_key` 无条件再拼一次根。以 `remote_root="/Zeditor"` 为例：同步写入的 key 是 `Zeditor/.zeditor-history/index.json`，而这三个命令读取的 key 是 `Zeditor/Zeditor/.zeditor-history/index.json`。
- 影响：S3 后端的「云端历史浏览 / 版本列表 / 版本下载」功能整体失效——列表恒为空（get_optional 对错误 key 返回 404 → `Ok(Vec::new())`），下载报「云端文档清单不存在」。前端确实在调用这三个命令（`src/stores/s3Store.ts:123/137/150`）。写路径（`s3_enqueue_backup` → 管理器无前缀客户端）与 `s3_restore_version`（`mod.rs:199`，无前缀）均正确，因此无数据丢失，但读路径契约被破坏。WebDAV 侧无此问题（WebDavClient 无前缀概念，绝对路径直接拼接 URL）。
- 级别：[高]（功能正确性缺陷，S3 历史读取功能不可用）
- 状态：代码级确认（对象 key 拼接逻辑无歧义；唯一未验证项是是否有运行期其他层补偿——已检查 mod.rs/manager.rs/前端 store，均无补偿）。

### [中] 2. 锁等待上限（5 分钟）小于单次同步时长上限（10 分钟），`retry_pending` 一次性并发 spawn 全部任务，长队列/大附件时排队 worker 批量超时失败且 `retried` 计数虚高

- 位置：`src-tauri/src/webdav/manager.rs:24-26`、`manager.rs:261-277`、`manager.rs:28-38`、`manager.rs:290-307`、`manager.rs:325-336`
- 证据：
  ```rust
  // manager.rs:24-26
  const SYNC_LOCK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5 * 60);
  /// Hard ceiling for one whole transaction, including conflict retries.
  const SYNC_OPERATION_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);
  ```
  ```rust
  // manager.rs:266-276（retry_impl：全部任务同时 spawn，各自竞争同一把锁）
  let tasks = inner.queue.load()?;
  let count = tasks.len();
  for task in tasks {
      let worker = inner.clone();
      let client = client.clone();
      let remote_root = remote_root.clone();
      tauri::async_runtime::spawn(async move {
          let _ = process_impl(&worker, task, remote_root, client).await;
      });
  }
  Ok(WebDavRetryResult { retried: count })
  ```
  ```rust
  // manager.rs:32-37（等待锁有 5 分钟硬上限）
  tokio::time::timeout(timeout, lock.lock())
      .await
      .map_err(|_| {
          "Another backup sync is still running. This document remains queued; retry shortly."
  ```
- 根因：tokio Mutex 唤醒近似 FIFO，第 N 个 worker 需等待前 N-1 次同步的累计时长；等待被 5 分钟上限截断，而单次同步（含冲突重试）允许跑 10 分钟。`retry_impl` 不做串行化（例如循环逐个 `process`），而是一次性把全部持久化任务塞进锁竞争。
- 影响：积压任务较多（每次同步 > 数十秒）或首个任务为大型附件捆包时，靠后的任务会在等锁 5 分钟后报「Another backup sync is still running」失败；任务仍持久化（不丢数据），但需要用户反复手动重试，且返回值 `retried` 统计的是 spawn 数而非成功数，UI 侧计数失真。`enqueue` 在一次 >5 分钟的长同步期间保存文档也会同样等锁超时。
- 级别：[中]（可用性退化，无数据丢失）
- 状态：确认（常量与调度结构静态可见）；具体失败阈值取决于网络与任务数，待验证。

### [中] 3. 客户端总超时 45 秒与 128 MiB 单附件 / 512 MiB 捆包上限冲突，慢上行链路系统性失败且 `Failed` 错误无自动重试

- 位置：`src-tauri/src/webdav/s3.rs:66-69`（WebDAV 同值见 `src-tauri/src/webdav/client.rs:94-97`）、`src-tauri/src/webdav/assets.rs:16-17`、`src-tauri/src/webdav/manager.rs:396-399`
- 证据：
  ```rust
  // s3.rs:66-69（reqwest 的 timeout 覆盖整个请求，含请求体上传）
  let client = reqwest::Client::builder()
      .connect_timeout(std::time::Duration::from_secs(10))
      .timeout(std::time::Duration::from_secs(45))
  ```
  ```rust
  // assets.rs:15-17
  const MAX_ASSETS: usize = 1024;
  const MAX_ASSET_BYTES: u64 = 128 * 1024 * 1024;
  const MAX_BUNDLE_BYTES: u64 = 512 * 1024 * 1024;
  ```
  ```rust
  // manager.rs:396-399（仅 Conflict 自动重试；Failed 直接终止整个事务）
  match sync_task(client, task, remote_root).await {
      Ok(()) => return Ok(()),
      Err(SyncAttemptError::Failed(error)) => return Err(error),
  ```
- 根因：reqwest 的 `timeout` 是「整个请求完成」的期限。允许上传 128 MiB 的附件却在 45 秒内要求完成，意味着需要持续 ≥ 3 MB/s（约 24 Mbps）的上行带宽；家庭宽带上行（5-20 Mbps）对大附件必然超时。超时映射为 `Failed`（`classify_s3_error` 的 is_timeout 分支），`sync_with_retries` 只对 `Conflict` 重试。
- 影响：大附件文档在慢速网络下的备份每次都在同一步失败；任务保持排队但无自动重试，形成「永久失败循环」，仅下次保存或手动重试可再触发。上传中途超时还会在远端留下已成功上传的部分对象（无断点续传，见发现 11 的内存模型）。
- 级别：[中]（正确性在边界条件下系统性退化；无本地数据丢失）
- 状态：确认（超时语义与大小上限的直接矛盾）；实际上限随网络而异，待验证。

### [中] 4. 条件写保护存在两条静默降级路径（无强 ETag → Unconditional；条件头被 400/501 拒绝 → 无条件重写），叠加历史清理的远程删除，可删除其他设备清单仍引用的快照

- 位置：`src-tauri/src/webdav/manager.rs:444-451`、`manager.rs:550-564`（降级触发点见 `src-tauri/src/webdav/s3.rs:298-307`、`client.rs:223-231`）
- 证据：
  ```rust
  // manager.rs:445-451（服务器不给强 ETag 时退化为无条件写）
  let manifest_precondition = match &manifest_object {
      Some(object) => match object.etag.as_deref() {
          Some(etag) => WritePrecondition::Match(etag),
          None => WritePrecondition::Unconditional,
      },
      None => WritePrecondition::MustNotExist,
  };
  ```
  ```rust
  // manager.rs:557-564（新清单发布后，删除被裁剪版本的快照）
  for version in &pruned {
      let _ = client.delete_optional(&version.snapshot_path).await;
      for asset in version.assets.as_deref().unwrap_or_default() {
          if !retained_assets.contains(asset.snapshot_path.as_str()) {
              let _ = client.delete_optional(&asset.snapshot_path).await;
          }
      }
  }
  ```
  ```rust
  // s3.rs:298-307（条件头被 400/501 拒绝时，静默改为无条件 PUT；client.rs:226-231 同构）
  if matches!(status.as_u16(), 400 | 501) && precondition != WritePrecondition::Unconditional
  {
      status = self
          .send_signed(reqwest::Method::PUT, &url, Some(bytes.to_vec()))
          .await?
          .status();
  }
  ```
- 根因：在「无强 ETag 的 WebDAV 服务器」或「拒绝条件头的网关（400/501 回退）」上，清单/索引的乐观并发保护实际不存在（last-write-wins）。此时设备 A 基于旧清单发布新清单后，第 9 步会按 A 视角删除被裁剪（pruned）的快照；若设备 B 的并发清单写未被 412 拦截（降级模式下拦不住）且仍引用这些快照，A 的删除会使 B 清单中的版本指向不存在的对象。
- 影响：仅在降级服务器上发生：多设备并发时清单更新可被静默覆盖（丢失对方刚写入的版本记录），极端情况下历史版本的快照/附件被删除，恢复时报「云端文档快照不存在 / 云端附件缺失」。强 ETag 服务器（If-Match 生效）不受影响——冲突方会 412 后重读合并，已由 `manager.rs:698-759` 测试覆盖。
- 级别：[中]（条件性数据完整性风险，取决于服务器能力）
- 状态：降级路径代码级确认；「删除他端仍引用的快照」需要并发窗口配合，运行期组合行为待验证。代码注释已自认「the lost race window is limited to those servers」。

### [中] 5. 在 async 上下文中执行同步阻塞 I/O（全量读文件、读取全部附件字节、SHA-256 计算），阻塞 tokio runtime 工作线程

- 位置：`src-tauri/src/webdav/manager.rs:205-211`、`manager.rs:415-429`（附件读取见 `src-tauri/src/webdav/assets.rs:220-227`）
- 证据：
  ```rust
  // manager.rs:205-211（enqueue 在 async fn 中同步读整个文件，读完只算哈希即丢弃）
  let bytes = std::fs::read(&request.local_path).map_err(|error| {
      format!(
          "Failed to read local file '{}': {error}",
          request.local_path
      )
  })?;
  let sha256 = sha256_hex(&bytes);
  ```
  ```rust
  // manager.rs:416-426（sync_task 同样阻塞读文件，随后 collect_assets 再把全部附件字节读入内存）
  let bytes = std::fs::read(&task.local_path)
      .map_err(|error| format!("Failed to read local file '{}': {error}", task.local_path))?;
  ...
  task.refresh_for_bytes(&bytes, &queued_at);
  ...
  let local_assets =
      super::assets::collect_assets(&task.local_path, &bytes, task.encoding.as_deref())?;
  ```
- 根因：`enqueue_impl`/`process_impl` 运行在 `tauri::async_runtime`（tokio）上，但所有文件 I/O 用 `std::fs` 同步 API 且未包 `spawn_blocking`。文档上限 512 MiB（`assets.rs:17`），读盘 + SHA-256 + 逐个附件读取可在工作线程上阻塞数秒。
- 影响：大文档/大捆包同步期间会占死一个 runtime 工作线程，同池的其他 async 命令（文件保存、其他 IPC）延迟上升；在核数少的机器上放大发现 2 的等锁超时问题。enqueue 路径还存在重复读盘（enqueue 读一次仅用于哈希，sync 再读一次）。
- 级别：[中]（性能/健壮性，非正确性）
- 状态：确认（阻塞调用点静态可见）；对 UI 卡顿的实际幅度取决于运行时线程数与文件大小，待验证。

### [低] 6. SigV4 的 `timestamp` 与 `date` 取自两次 `Utc::now()`，跨 UTC 午夜的请求会产生签名日期不匹配

- 位置：`src-tauri/src/webdav/s3.rs:140-141`
- 证据：
  ```rust
  let timestamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
  let date = Utc::now().format("%Y%m%d").to_string();
  ```
- 根因：两次独立取时。若第一次取在 23:59:59.x、第二次跨过 0 点，`x-amz-date` 的日期与凭证范围（credential scope）里的 `date` 不一致（如 `20261212T235959Z` 配 `20261213/...`），SigV4 校验失败。对照同文件测试的正确做法：`s3.rs:562` `date: &timestamp[..8]`。
- 影响：仅在 UTC 午夜边界的极小窗口内产生一次 403 SignatureDoesNotMatch；该次同步失败（任务保持排队），下次保存或重试自愈。概率极低、可自愈。
- 级别：[低]
- 状态：确认（逻辑缺陷明确）；实际触发频率极低，运行期复现待验证。

### [低] 7. `S3Client::head_exists` 为死代码

- 位置：`src-tauri/src/webdav/s3.rs:221-233`
- 证据：
  ```rust
  /// Check whether an object exists via HEAD.
  pub async fn head_exists(&self, path: &str) -> Result<bool, String> {
      let key = self.object_key(path);
      let url = self.url_for(&key);
      let response = self.send_signed(reqwest::Method::HEAD, &url, None).await?;
  ```
  全仓库（含 `live_tests.rs`、前端）仅此一处定义，无任何调用点。
- 根因：HEAD 探测能力在重构中失去调用方（存在性检查统一走了 `get_optional` 的 404 分支）。
- 影响：无功能影响；二进制 crate 中未使用的 `pub` 函数增加维护噪音（可能不触发 dead_code 警告因 `pub` 可见性）。
- 级别：[低]
- 状态：确认。

### [低] 8. `PendingTaskStore` 写失败或进程崩溃时 `*.tmp-<uuid>` 临时文件永久残留；rename 后未 fsync 父目录

- 位置：`src-tauri/src/webdav/queue.rs:93-116`、`queue.rs:122-129`
- 证据：
  ```rust
  // queue.rs:93-116：临时文件创建→写入→sync_all→rename；任一步失败直接返回 Err，未删除 temporary
  let temporary = sibling_temporary_path(&self.path);
  { ... }
  fs::rename(&temporary, &self.path).map_err(|error| { ... })
  ```
- 根因：错误路径没有 `let _ = fs::remove_file(&temporary)` 兜底；崩溃窗口（create 之后 rename 之前）同样残留。`sync_all` 只保证临时文件内容落盘，rename 的目录项未 fsync（Windows 无对应 API，Unix 上漏 dir fsync）。
- 影响：应用数据目录（`app_data_dir`）随故障次数累积 `webdav-pending.json.tmp-<uuid>` / `s3-pending.json.tmp-<uuid>` 垃圾文件；掉电时 rename 可能未持久（重启后看到旧队列，任务重复执行一次——幂等设计下无害）。无正确性风险。
- 级别：[低]
- 状态：确认（残留路径静态可见）；掉电场景的实际表现待验证。

### [低] 9. 每个附件上传前对完整父路径重复执行 `ensure_collection`，WebDAV 下产生 O(附件数 × 路径深度) 次冗余 MKCOL/PROPFIND

- 位置：`src-tauri/src/webdav/manager.rs:481-486`（实现见 `src-tauri/src/webdav/client.rs:136-150`）
- 证据：
  ```rust
  // manager.rs:481-486：同一父目录（versions/{version_id}/assets）对每个附件重复 ensure
  for (asset, local) in assets.iter().zip(&local_assets) {
      client
          .ensure_collection(&parent_path(&asset.snapshot_path))
          .await?;
      client.put(&asset.snapshot_path, &local.bytes).await?;
  }
  ```
  `WebDavClient::ensure_collection`（client.rs:136-150）每次都从第一段开始逐段 MKCOL（405 时再补一次 PROPFIND）。
- 根因：未按父目录去重/缓存；每个附件的 `snapshot_path` 父目录相同（`assets.rs:243` `{versions_dir}/{version_id}/assets/{sha256}`），N 个附件 ≈ N×6-7 次 MKCOL（每目录深度），全部命中「已存在」分支。
- 影响：图片密集型笔记（数十上百附件）同步耗时与请求数显著放大（100 附件 ≈ 600+ 次冗余 MKCOL），并加剧发现 2/3 的超时压力。功能正确（幂等）。
- 级别：[低]（性能）
- 状态：确认。

### [低] 10. pending 队列 JSON 损坏时 `load`/`retry_pending` 永久失败，无备份文件或自愈路径

- 位置：`src-tauri/src/webdav/queue.rs:67-77`（调用点 `src-tauri/src/webdav/manager.rs:266`）
- 证据：
  ```rust
  // queue.rs:68-70
  match fs::read(&self.path) {
      Ok(bytes) => serde_json::from_slice(&bytes)
          .map_err(|error| format!("Invalid WebDAV pending tasks file: {error}")),
  ```
  `retry_impl`（manager.rs:266）`let tasks = inner.queue.load()?;` 直接向上传播该错误。
- 根因：反序列化失败没有降级策略（如隔离损坏文件 + 空队列起步，或保留 `.bak`）。原子写（temp+rename+fsync）使本代码自身极难写出损坏文件，但外部因素（磁盘故障、用户手改、旧版本残留的半截文件）一旦发生即不可恢复。
- 影响：队列文件损坏后，所有 pending 任务的重试链路（含启动时自动 `webdav_retry_pending`，前端 `webdavStore.ts:96`）持续报错，需用户手动删除 `app_data_dir` 下的 JSON 才能恢复。
- 级别：[低]（故障恢复能力缺失；正常路径不触发）
- 状态：确认（错误传播路径明确）；触发前提依赖外部损坏，待验证。

### [低] 11. 上传/恢复全链路内存驻留：捆包字节全量驻留内存，且每次 PUT 再克隆一份 payload

- 位置：`src-tauri/src/webdav/s3.rs:327-339`（`put` 克隆见 s3.rs:292/304/331）、`src-tauri/src/webdav/assets.rs:220-227`、`assets.rs:355-365`
- 证据：
  ```rust
  // s3.rs:330-332（RemoteSyncClient::put，body 整体克隆）
  let response = self
      .send_signed(reqwest::Method::PUT, &url, Some(bytes.to_vec()))
      .await?;
  ```
  ```rust
  // assets.rs:220-227（collect_assets 把每个附件完整读进 Vec）
  let bytes = fs::read(&actual).map_err(|e| format!("无法读取附件 {relative_path}：{e}"))?;
  ...
  assets.push(LocalAsset { relative_path, bytes });
  ```
  `restore`（assets.rs:355-365）同样先把全部附件下载进 `downloaded: Vec<(String, Vec<u8>)>` 再写盘。
- 根因：无流式/分块上传（S3 未实现 multipart，见审计重点「分块/断点」项），文档 + 全部附件（上限 512 MiB）常驻内存，PUT 时 `bytes.to_vec()` 再翻倍；`sha256_hex` 对每个附件另算一遍（`bundle_hash` 在 assets.rs:254 与 `describe_assets` 在 assets.rs:240 重复计算附件 SHA-256）。
- 影响：最大捆包场景单次同步峰值 RSS 可接近 1 GiB，弱内存环境（旧设备/虚拟机）有 OOM 风险；附件 SHA-256 重复计算是小的 CPU 浪费。常规 Markdown 文档（几 MB）无感。
- 级别：[低]（资源占用，限额兜底存在）
- 状态：确认（数据流静态可见）；实际峰值待验证。

## 正面结论

1. **持久化队列的顺序与身份语义正确**：先落盘再发起网络工作（`manager.rs:229-230` "Persist before spawning any network work"）；`complete` 只移除与本次启动时完全相等的任务（`queue.rs:55-64` `tasks.retain(|task| task != completed)`），配合 `manager.rs:310` 在同步前克隆 `queued_task`，旧 worker 成功不会误删同步期间新入队任务——有专门测试（`manager.rs:762-796` `older_success_never_removes_a_newer_durable_pending_task`）。`PendingBackupTask` 派生 `PartialEq`（`model.rs:147-148`），字段级相等成立。
2. **队列文件写入是原子的**：临时文件 + `write_all/flush/sync_all` + rename（`queue.rs:81-117`），临时文件名带 UUID 避免并发碰撞（`queue.rs:122-129`）；进程任意时刻被杀，磁盘上要么是旧队列要么是新队列，不会出现半截 JSON。
3. **ETag 乐观并发设计完整**：强 ETag 才作前置条件、弱验证符（`W/`）显式丢弃（`client.rs:34-46`）；清单写用 `If-Match`/`If-None-Match: *`，412 与部分服务器的 409 均归类为可重试冲突（`client.rs:233-243`、`s3.rs:309-317`）；冲突后整事务重跑并重读合并而非覆盖（`manager.rs:386-408`），测试覆盖双设备合并（`manager.rs:698-759`）。
4. **远端命名空间/穿越防护成体系**：`normalize_remote_root` 解码-再编码强制规范化，拒绝 `?/#/\`、`.`/`..`、控制字符、非法百分号转义（`path.rs:28-58`）；`validate_canonical_resource_path` 要求路径逐段规范编码（`path.rs:60-98`）；清单校验强制快照必须是 versions 目录**直接子级**且文件名以 version_id 为前缀（`manifest.rs:239-258`），附件清单强制绑定 `{versions_dir}/{version_id}/assets/{sha256}` 命名空间（`assets.rs:262-292`）——被篡改的远端清单无法把下载/恢复指向任意远端路径。`expected_for_download` 虽从清单自取 display_name/current_path，但真正约束文件操作的 manifest/versions/snapshot 路径全部由 `document_id` + `remote_root` 重新推导校验。
5. **本地路径映射平台细节扎实**：Windows 扩展路径（`\\?\`）与 UNC 归一化、设备路径拒绝（`path.rs:420-443`）、大小写按平台语义归一（Windows 小写比较，POSIX 严格，`path.rs:359-364`）、96 位哈希消除工作区名碰撞（`path.rs:744-769` 专门测试 32 位碰撞用例）、保留名（CON/COM1）通过后缀判别式规避（`path.rs:716-722`）。
6. **附件与恢复安全防线多层**：解码前剥离 query/fragment、百分号解码后仍拒绝穿越与保留设备名（`assets.rs:27-49`、测试 `assets.rs:486-498`）；逐组件符号链接/junction 检查（`assets.rs:164-182`、`assets.rs:201-206`）；恢复时哈希 + 大小 + 引用集三方一致才落盘（`assets.rs:317-354`），目标用 `create_new` 防覆盖（`assets.rs:396-411`），失败目录保留供诊断且明确不递归删除（`assets.rs:386-393`）。
7. **错误信息安全卫生良好**：事件错误过滤控制字符并截断 240 字符（`manager.rs:584-591`）；服务器响应体从不回显进用户消息，防凭据/内容回显（`client.rs:561-582` 注释明示动机）；401 错误消息不含密码（测试 `client.rs:1094-1102`）。
8. **SigV4 实现要点正确**：条件头先纳入签名再附加（`s3.rs:128-176`，注释解释 SignedHeaders 约束）；host 按实际 URL（含 bucket 子域/自定义端口）签名（`s3.rs:147-160`），有逐字节签名比对测试（`s3.rs:539-565`）。
9. **非 UTF-8 文档不会因下载丢内容**：`webdav_download_version`/`s3_download_version` 恒提供 `data_base64`（`mod.rs:161`、`mod.rs:367`），`String::from_utf8(...).unwrap_or_default()`（`mod.rs:162`、`mod.rs:368`）产生的空文本在前端有 base64 通道兜底——前端确实优先消费 `data_base64`（`WebDavHistoryDialog.tsx:112`、`:132-133` 走 `save_file_bytes`/`openBase64Document`）。
10. **删除操作有保护**：远程删除仅发生在新清单成功发布之后（`manager.rs:550-564`），且只删 `pruned`（超出 HISTORY_LIMIT=20 或重复内容）且未被任何保留版本引用的快照（`retained_assets` 集合过滤）；失败忽略（`let _ =`）不阻塞主流程。本地恢复全程 `create_new`，绝不覆盖既有文件。

## 未通读区间

以下区间未逐行阅读（结论未依赖其内容，或仅以 grep/局部阅读佐证）：

- `src-tauri/src/webdav/live_tests.rs:121-343`：`run_multi_device_scenario` 主体与 `live_document_paths` 等辅助未逐行读（本文件按任务要求只略读佐证）。
- `src-tauri/src/webdav/client.rs:1361-1367`（文件尾）：仅剩测试收尾，未读；`client.rs` 整体不属于本次六文件范围，1-1360 行为交叉验证而读。
- `src-tauri/src/webdav/manifest.rs:1-29`、`manifest.rs:280-1041`：`validate_canonical_remote_path`、`is_strict_descendant`、`append_namespace_path` 等辅助函数及全部测试未逐行读；本报告对清单校验的引用基于 140-279 行正文与 grep 证据。
- `src-tauri/src/webdav/model.rs:1-99`、`model.rs:200-268`：各 Settings/事件结构体定义未逐行读（`PendingBackupTask` 段 100-199 已读）。
- `src-tauri/src/webdav/sigv4.rs:121-141`：测试段未读（签名算法主体 1-120 已读）。
- `src-tauri/src/main.rs`：仅 grep 确认管理器初始化（426-433 行附近，webdav/s3 队列文件分离），其余未读。
- 前端 `src/stores/webdavStore.ts`、`src/stores/s3Store.ts`、`src/components/WebDav/WebDavHistoryDialog.tsx`：仅局部读取与 grep，用于验证命令调用与 `data_base64` 消费。
- 六个主文件（manager.rs / path.rs / s3.rs / assets.rs / mod.rs / queue.rs）及其内嵌测试均已全文逐行读完，无未通读区间。

## 总体评价

这一段代码的工程质量明显高于常见桌面应用后端：持久化队列的「先落盘、后网络、按身份完成」纪律，清单/索引/快照/附件四层命名空间校验，以及符号链接、保留设备名、编码提示等平台细节处理，都体现了对「备份不能丢数据、远端不可信」的系统性防御，且关键不变量几乎都有针对性测试（含双设备冲突合并、篡改清单拒绝、旧 worker 不误删新任务）。

主要问题集中在两处：其一，**S3 读路径的双重前缀缺陷（发现 1）**——`S3Client::new` 的前缀契约与「已含根的绝对路径」在三个独立读命令里组合错误，且恰好没有测试覆盖「同步写入 + 独立命令读回」的端到端闭环（live 测试只验证了 mapped 客户端路径），是典型的移植 WebDAV 命令时遗漏客户端语义差异的产物，属必须修复的功能失效。其二，**超时与资源参数彼此矛盾（发现 2/3/5/11）**：45 秒请求超时、5 分钟锁等待、10 分钟操作上限、512 MiB 捆包、全量内存缓冲这几组限制互相不兼容，大附件 + 慢网络 + 多任务积压的组合下备份会进入「持久排队但反复失败」的状态；单看每个参数都有注释自洽，但缺少端到端的容量推演。

建议修复优先级：发现 1（功能失效，改动小）→ 发现 3/2（超时与调度策略）→ 发现 4（降级路径至少应在事件流中显式提示「当前服务器不支持并发保护」）→ 其余低级别项按维护节奏处理。
