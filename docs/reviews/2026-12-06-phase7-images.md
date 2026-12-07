# 阶段 7 报告：图片资源管理（P1）

> 日期：2026-12-06 ｜ 分支：`fix/code-file-highlighting` ｜ 基线 HEAD：`10a04d9`（v0.7.2）
> 路线图：`docs/implementation/IMPLEMENTATION_ROADMAP.md` 阶段 7（:142-144）
> 前置：阶段 0-6 已完成（见 `docs/reviews/2026-12-06-phase{0..6}-*.md`）

## §0 范围口径

阶段 7 = 图片资源管理，含三个子项：

| 子项 | 内容 | 状态 |
|---|---|---|
| 7a | 拖拽导入图片/媒体/文件夹 | **既有功能**（审计误报，见 §1） |
| 7b | 资源面板（列表/缩略图/插入/删除 + 引用清理） | 本轮新增 |
| 7c | WebP 优化（无损，另存保留原图） | 本轮新增 |

**范围裁定（用户确认）**：
- **WebP 依赖**：用户选 **A · 无损 WebP · `image` crate**（纯 Rust、零跨平台构建风险、截图类比 PNG 小约 25-40%、无画质损失）。有损 WebP 需 `webp` crate（libwebp C 依赖→Win/mac/Linux CI 构建风险），**延后为后续**。
- **资源面板范围**：本轮做列表 + 缩略图预览 + 插入 + 删除（含图片引用清理）；**重命名/替换延后为后续**。
- **拖拽视觉反馈**（enter/over 高亮）未做，延后为可选。
- P2（主题市场/完整 Dataview 兼容/插件生态）未实施。

## §1 完成内容

### 7a — 拖拽导入（既有功能，审计纠偏）

**审计误报澄清**：前序审计仅 grep HTML5 `onDrop`/`dataTransfer`（零命中）误判拖拽导入为 D 级缺失。**实际 Zeditor 已实现拖拽导入**——`src/App.tsx:903-944` 经 Tauri `webview.listen('tauri://drag-drop')`（非 HTML5 drag 事件）处理：逐路径分流——目录 → 派发 `zeditor-open-folder` 作为工作区根打开；`isMediaFilePath` → `insertMediaFromPath`；`isImageFilePath` → `insertImageFromPath`（复制到文档同级 `.assets` + 插入图片语法）；其余 → `openFile`。本轮**未改动**此既有逻辑，仅纠偏审计结论。拖拽 enter/over 视觉反馈未实现（延后）。

### 7b — 资源面板

**Rust 端（`src-tauri/src/commands.rs`）**：
- `ImageAssetInfo{fileName, relativePath, absolutePath, size, modifiedAt}`（`#[serde(rename_all="camelCase")]`）。
- `list_image_assets(document_path, assets_dir) -> Result<Vec<ImageAssetInfo>>`：`ensure_fs_authorized`（「读取」）→ `assets_target_dir`（默认 `.assets`，拒 `..`/绝对路径）→ `tokio::fs::read_dir`（`NotFound`→空列表）→ `is_file` + `is_image_extension` 过滤 → `modified_at`（UNIX_EPOCH 毫秒）→ 按 `file_name` 排序。
- `delete_image_asset(document_path, asset_name, assets_dir) -> Result<()>`：`ensure_fs_authorized`（「删除」）→ `sanitize_media_file_name`（拒空）→ canonicalize `target_dir` + `target_path`（不存在→「图片资源不存在或无法访问」）→ `starts_with(canonical_dir)` 越界校验（→「图片资源路径越界，已拒绝删除」）→ `remove_file`。
- 注册于 `src-tauri/src/main.rs`（`import_image_bytes` 后）。
- 5 个单元测试（`image_asset_tests`）：仅列 `.assets` 内图片 / 缺目录空列表 / 删除存在文件 / 拒绝 `..` 穿越（越界拒绝且目录保留）/ 缺失文件报错。

**前端**：
- `src/utils/imageSyntax.ts` 增 `removeImageReferences(content, shouldRemove)`：`findImages` 过滤后**倒序 splice**（避免偏移漂移），仅移除图片语法本身、不整理空行；`findImages` 已跳代码围栏故代码块内不误删。
- `src/services/imageAssets.ts` 增 `ImageAssetInfo` 接口 + `listImageAssets(documentPath)`（浏览器返 `[]`）+ `deleteImageAsset(documentPath, assetName)`（浏览器抛错）。
- **新增 `src/components/Library/AssetManagerDialog.tsx`（~180 行）**：监听 `zeditor-open-assets` 事件开弹窗；`useModalFocus` focus trap；`listImageAssets` 加载（`reloadTick` 强制重载）；`referenceCounts`（`findImages` 按 `referencesAsset` 计数）；`referencesAsset(src, asset)` 匹配 `relativePath` 或 basename+`.assets/`（避免误删同名外部图片）；`handleInsert`（`insertImportedText` + `imageMarkdownForAsset`）；`cleanupReferences`（镜像 `PropertiesView` 身份三重校验链）；`handleDelete`（引用 >0 时 `confirmDialog` 警告→`deleteImageAsset`→`cleanupReferences`→重载）；UI（`.modal-overlay`/`.modal-content` + 缩略图 `convertFileSrc(absolutePath,'asset')` + 插入/删除文字按钮）。
- **新增 `src/components/Library/asset-manager.css`**：仅内容样式，全主题 token（`--text-muted`/`--danger-color`/`--border-soft`/`--bg-hover`/`--accent-color`），无硬编码色。
- `src/App.tsx`：import + 无条件渲染 `AssetManagerDialog`（`ChineseTypographyDialog` 旁）。
- `src/components/MenuBar/MenuBar.tsx`：「文档与 AI」组「本地版本历史」后加「资源管理」菜单项（派发 `zeditor-open-assets`）。
- `tests/imageSyntax.test.ts` 增 `removeImageReferences` 5 测试（仅删匹配 / 多删无偏移漂移 / 代码围栏内不动 / 无匹配原样 / 含尺寸语法完整删）。

### 7c — WebP 优化（无损）

**依赖决策**：`src-tauri/Cargo.toml` 加 `image = { version = "0.25", default-features = false, features = ["png", "jpeg", "gif", "webp", "bmp"] }`（仅轻量编解码器，避免 `avif-native`/`exr`/`tiff` 重型依赖拖慢构建/撑大二进制）。`image` crate 纯 Rust（libwebp 已移除），`WebPEncoder::new_lossless` 仅无损（VP8L）；有损需 libwebp（延后）。

**Rust 端（`src-tauri/src/commands.rs`）**：
- `encode_webp_lossless(source: &::image::DynamicImage) -> Result<Vec<u8>>`：`to_rgba8()` → `WebPEncoder::new_lossless` → `encode`（`ExtendedColorType::Rgba8`）。
- `ImageOptimizeResult{originalFileName, webpFileName, originalSize, webpSize, savedBytes}`（camelCase）。
- `optimize_image_asset(document_path, asset_name, assets_dir) -> Result<ImageOptimizeResult>`：`ensure_fs_authorized`（「优化」）→ `assets_target_dir` → `sanitize_media_file_name`（拒空）→ **`.webp` 检查在解码前**（已是 WebP→「图片已是 WebP 格式，无需优化」）→ canonicalize + `starts_with` 越界校验 → `spawn_blocking`（`image::open` 解码→`encode_webp_lossless`→`metadata` 原 size→`fs::write` 另存 `<stem>.webp` **保留原图**）→ `saved_bytes`。
- 注册于 `src-tauri/src/main.rs`（`delete_image_asset` 后）。
- 3 个单元测试：`encode_webp_lossless_roundtrips`（RIFF/WEBP magic + 解码回 32×24）/ `optimize_image_asset_creates_webp_and_preserves_original`（生成 `.webp` + 原 PNG 保留）/ `optimize_image_asset_rejects_already_webp`（`.webp` 拒绝）。

**命名冲突修复**：zeditor crate 已有本地 `image` 模块（`src/image/`，云上传 Cloudinary/S3/PicGo/local），`commands.rs:1` 的 `use crate::image::{self, ...}` 把 `image` 绑定为本地模块、遮蔽外部 crate。修复：7c 代码 6 处外部 crate 引用改用 `::image::` 前缀（前导 `::` 强制解析到 extern crate），本地 `image::upload`（:670）与导入（:1）不动。

**前端**：
- `src/services/imageAssets.ts` 增 `ImageOptimizeResult` 接口 + `optimizeImageAsset(documentPath, assetName)`（浏览器抛错）。
- `AssetManagerDialog.tsx`：import `optimizeImageAsset`；`optimizeMessage` 状态；`handleOptimize`（`currentFile` 空抛「请先保存文档」→`optimizeImageAsset`→计算节省百分比→提示「已转为 X.webp，节省 N（P%），原图保留」→重载）；成功消息 `role="status"` 展示；「优化」按钮（`.webp` 资源不显示）。
- `asset-manager.css` 增 `.asset-manager-success` + `.asset-manager-optimize` 样式（主题 token）。

## §2 文件清单

**新增（阶段 7）**：
- `src/components/Library/AssetManagerDialog.tsx`（7b/7c 资源面板）
- `src/components/Library/asset-manager.css`（面板样式）

**修改（阶段 7）**：
- `src-tauri/Cargo.toml`（+3：`image` crate，limited features）/ `src-tauri/Cargo.lock`（+94：image 依赖树）
- `src-tauri/src/commands.rs`（`list_image_assets`/`delete_image_asset`/`optimize_image_asset`/`encode_webp_lossless`/`ImageAssetInfo`/`ImageOptimizeResult` + 8 测试；累计 +766 含前序阶段）
- `src-tauri/src/main.rs`（3 命令注册；累计 +91）
- `src/App.tsx`（`AssetManagerDialog` import + 渲染；累计 +9）
- `src/components/MenuBar/MenuBar.tsx`（「资源管理」菜单项，+1）
- `src/services/imageAssets.ts`（`listImageAssets`/`deleteImageAsset`/`optimizeImageAsset`，+43）
- `src/utils/imageSyntax.ts`（`removeImageReferences`，+15）
- `tests/imageSyntax.test.ts`（`removeImageReferences` 5 测试，+31）

## §3 调用链 / 数据流

- **7a**：Tauri `tauri://drag-drop` 事件 → `App.tsx` 逐路径分流（目录→`zeditor-open-folder`；图片→`insertImageFromPath`；媒体→`insertMediaFromPath`；其余→`openFile`）。
- **7b 列表**：`AssetManagerDialog`（`zeditor-open-assets` 事件）→`listImageAssets(currentFile)`→`invoke(list_image_assets)`→Rust `assets_target_dir`+`read_dir`+`is_image_extension` 过滤→`Vec<ImageAssetInfo>`→缩略图 `convertFileSrc(absolutePath,'asset')`。
- **7b 删除**：`handleDelete`→引用 >0? `confirmDialog` 警告→`deleteImageAsset`→`invoke(delete_image_asset)`→Rust 越界校验+`remove_file`→`cleanupReferences`（`removeImageReferences` 身份校验内容编辑→`replaceRange`/`updateTabContent`→`upsertCurrentContent`）→`reloadTick++`。
- **7b 插入**：`handleInsert`→`insertImportedText(captureImportTarget(), imageMarkdownForAsset(asset))`。
- **7c**：`handleOptimize`→`optimizeImageAsset(documentPath, fileName)`→`invoke(optimize_image_asset)`→Rust `spawn_blocking`（`image::open` 解码→`encode_webp_lossless`（VP8L）→`fs::write` `<stem>.webp` 保留原图）→`ImageOptimizeResult`→前端提示节省字节/百分比→`reloadTick++`（新 `.webp` 入列）。

## §4 测试验收

| 关卡 | 结果 |
|---|---|
| 前端 `npm test` | **1148/1148 通过**（阶段 6 基线 1143 + `removeImageReferences` 5） |
| Rust `cargo test` | **297 passed / 0 failed / 10 ignored**（基线 289 + `image_asset_tests` 8：7b 5 + 7c 3） |
| `npm run build`（tsc -b + vite） | ✓ 2.05s |
| `npm run lint`（eslint） | exit 0 |
| `cargo fmt --check` | CLEAN |
| `cargo clippy --all-targets -D warnings` | exit 0 |

## §5 剩余风险 / 已知限制

1. **交互 NOT RUN**：资源面板（列表/缩略图/插入/删除/优化）、拖拽导入、WebP 优化结果均**未在运行应用手工演练**；单元/结构测试仅覆盖逻辑。需真机冒烟。
2. **macOS / Linux NOT RUN**（Windows 开发机）。`image` crate 纯 Rust，预期跨平台编译无碍，但未在对应平台实机构建验证。
3. **拖拽视觉反馈**（enter/over 高亮）未实现（延后为可选）。
4. **WebP 仅无损**（VP8L）；有损 WebP（`webp` crate/libwebp）因跨平台 C 构建风险延后为后续。
5. **`optimize_image_asset` 另存 `<stem>.webp` 保留原图**，不自动替换文档中的图片引用（用户手动插入 `.webp`）；资源重命名/替换延后为后续。
6. **`image` crate 构建耗时**：`default-features=false` 后增量全量构建约 38s；首次构建需下载 image/png/jpeg/gif/webp/bmp 及依赖（本轮曾遇 crates.io 索引更新瞬时网络故障，非编译问题）。
7. **LF/CRLF**：新/改文件以 LF 写入，Windows 下 git 提示将转 CRLF（无害）。

## §6 Git 状态

分支 `fix/code-file-highlighting`，HEAD `10a04d9`（v0.7.2）。**阶段 0-7 改动全部未提交**：31 个已跟踪文件变更（累计 +1871/-106，含前序阶段）；未跟踪新增含 `docs/`、`scripts/`、`themes/`、新组件与测试。阶段 7 净增 2 文件（`AssetManagerDialog.tsx`、`asset-manager.css`）+ 修改约 9 文件（`Cargo.toml`/`Cargo.lock`/`commands.rs`/`main.rs`/`App.tsx`/`MenuBar.tsx`/`imageAssets.ts`/`imageSyntax.ts`/`tests/imageSyntax.test.ts`，部分含前序阶段变更）。

## §7 停止门禁

1. **阶段 7 目标是否达成？** 是——7a（既有，审计纠偏）/7b（资源面板）/7c（WebP 无损优化）全部完成，全质量门绿（前端 1148/0、Rust 297/0、build/lint/fmt/clippy 全过）。
2. **有无未解决风险？** 有——交互真机冒烟 NOT RUN（需运行应用手工验证）；macOS/Linux NOT RUN；拖拽视觉反馈/有损 WebP/资源重命名替换延后为后续。
3. **是否进入阶段 8（写作体验：专注/打字机/阅读进度/大纲 scrollspy）？** 待用户确认。
