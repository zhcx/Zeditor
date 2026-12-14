# Rust 批次 A（安全高危）进度 — 2026-12-14

状态：**进行中**（本轮开始批次 A，完成 4 条的部分/全部缺口）。

## 本轮改动

| 编号 | 状态 | 改动 |
| --- | --- | --- |
| `R9-H1` | 缺口补齐（→FIXED） | `read_text_document`、`save_file_content_checked` 入口加 `ensure_fs_authorized` |
| `R2-H4` | 缺口补齐（→FIXED） | `resolve_wiki_link` / `find_wiki_backlinks` 入口对 document_path 和每个 root 做 `ensure_fs_authorized`；`resolve_wiki_path` 的 canonicalize 失败/越根改为 fail-closed `continue` |
| `R2-H1` | 缺口补齐（→FIXED） | `update_wiki_references` 入口校验 old_path/new_path/roots，写入前逐个校验目标 |
| `R1-H3` | 部分补齐（仍 PARTIAL） | `delete_image_asset` / `optimize_image_asset` 在 sanitize 前拒空 `asset_name`（原 `safe_name.is_empty()` 是死代码，`sanitize_media_file_name("")` 会回退成 `media`）；`optimize_image_asset` 补 `is_image_extension` 与 canonical target 的 `ensure_fs_authorized`。**未做**：`webp_path` 符号链接检查、原子写 |

## 测试与门禁

- 新增 `commands::wiki_link_tests::wiki_commands_reject_paths_outside_authorized_roots`（未授权路径必须报「出于安全考虑」）。
- 受 `ensure_fs_authorized` 影响的既有测试夹具补 `register_authorized_root`：`wiki_link_tests` 的 4 个 tokio 测试、`document_io_probe::Fixtures::new` 及 `checked_save_preserves_exact_encoding_bytes_and_unicode_paths`、`update_tests::encoded_file_commands_round_trip_and_failed_conversion_preserves_file`。
- `cargo test --manifest-path src-tauri/Cargo.toml --locked`：**311 passed / 0 failed / 10 ignored**（zeditor 308 + mcp 3）。
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked`：exit 0。
- `cargo fmt --check` 仍有仓库既存格式差异（非本批引入），未做全仓格式化。

## 批次 A 剩余（尚未动）

`R1-H2`、`R1-H5`、`R2-H6`、`R2-H7`、`R4-H2`、`R4-H3`、`R4-H4`、`R5-H3`、`R7-H1`、`R7-H2`、`R7-H4`、`R7-H5`、`§4.2-H1`。
