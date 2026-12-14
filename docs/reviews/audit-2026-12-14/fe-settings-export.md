# Frontend Settings, WebDAV, Export & ConverterDialog Audit

> Audited by subagent `0473d73d-65ea-434e-a635-05366481c634` (19 files, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `SettingsPanel.tsx` 数字设置输入未校验产生 `NaN`/负值导致 `save_settings` 整包失败；`auto_number_headings`、`link_preview`、`typewriter`、`reading_progress` 4 项编辑器开关在 Rust `EditorSettings` 缺失导致重启丢失。
2. `[高]` `SettingsPanel.tsx` 切换语言直接持久化未保存的 `localSettings` 草稿，且 `read_ai_env_key` / `fetchModelsFromApi` 异步回调使用陈旧闭包覆写 `localSettings`。
3. `[高]` `exportTemplates.ts:69` `template.font` 未转义直接拼入 `<style>`，存在 CSS / HTML 注入（XSS）。
4. `[高]` `ImageExportDialog.tsx:78-117` 2x `<svg>` 缺少 `viewBox` 导致比例错位，文件名含 Windows 非法字符 `:`（如 `zeditor-1:1.png`），`!context` / `drawImage` / `toBlob(null)` 异常会卡死导出态或静默失败。
5. `[高]` `ConverterDialog.tsx:35-44` `Escape` 监听挂在 `window`，晚于 `SettingsPanel` 的 `document` `useModalFocus`，按 Esc 取消卸载会直接关掉整个设置面板；且 `onConfirm`/`onCancel` 后无条件 `onClose()` 会覆盖链式弹窗。
6. `[中]` `buildThemeExportCss` 忽略 `theme_overrides`；`PdfExportDialog` 忽略 `settings.export.pdf_margin` 且模板边距与弹窗边距冲突；`ImageExportDialog` 预览未联动模板；`saveExportTemplate` 缺少 `try/catch`。
7. `[中]` `WebDavHistoryDialog.tsx` 双击竞态与 `versionsDocumentId` 未校验导致版本错配、重开残留陈旧状态、全局模式默认不加载首文档版本。
8. `[中]` `PdfExportDialog.tsx:61-77,130,149` 异步 `listen()` 卸载竞态泄漏、`setTimeout` 未清理、导出中点击遮罩绕过禁用强制关闭。
9. `[中]` `WeChatExportDialog.tsx` 复制/保存无 `try/catch` 及剪贴板降级，`wrapTextLeaves` 未跳过 SVG/MathML 子树。
10. `[中]` `WebDavStatusItem.tsx` 未按启用状态过滤 `anyError`/`anySyncing` 且全部停用时未重置 `panelOpen`。
11. `[中]` `ThemeTokenRow` 按 `Escape` 未 `preventDefault()` 误关设置面板；`WebDavHistoryDialog` 缺 `Escape`；导出弹窗缺 `role="dialog"` / `Escape`。
12. `[低]` `ProjectContextPanel` 吞错、`KnowledgeSettingsPanel` 空 `onCreateNote`、连接测试修改后不清空旧结果、明文凭据同步至 `localStorage`。
