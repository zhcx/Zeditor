# Dialogs & Views (18 目录 26 文件) 全量只读审计报告

## 审计范围
全量通读 26 个文件：`StatusBar`、`TabsBar`、`Layout`、`TitleBar`、`ActivityBar`、`FileConflict`、`Encoding`、`UnsavedChangesDialog`、`Recovery`、`Recycle`、`Outline`、`Review`、`Help`、`Onboarding`、`Icons`、`Immersive`、`Presentation`、`MarkmapViewer`。

## 发现清单（共 12 条）

### 1. `[高]` `MarkmapViewer.tsx:106-127,226-241` — 进入错误态后卸载 `<svg>`，后续 `source` 修正时 `if (!svg) return` 导致永久卡死
### 2. `[高]` `FileConflictDialog.tsx:19,24-37,47,64,67-78` — 覆盖写盘期间未禁用其余按钮/Esc，单点「重新载入磁盘版本」无确认即清撤销与恢复快照，重载/另存报错被遮罩隐藏
### 3. `[高]` `PresentationView.tsx:103-141,217-226` — 未就绪前卸载或 `content` 变更致 `Reveal.destroy()` 跳过清理，残留 `html.reveal-full-page`/`body.reveal-viewport` 与 `load` 监听（待验证）
### 4. `[中]` `UnsavedChangesDialog.tsx:16-25` & `TabsBar.tsx:79` — 缺焦点陷阱/恢复，内联 `onAction` 在父重渲染时将焦点抢回「保存」按钮
### 5. `[中]` `ModeChooserDialog.tsx:13-35` — 缺焦点管理、焦点陷阱与防重入 Esc 保护，底层编辑器仍接收敲键
### 6. `[中]` `EncodingDialog.tsx:44-65` & `RecycleDialog.tsx:64-82,109,126,134` — 手写模态键盘拦截存在焦点逃逸与 Esc 失效；`RecycleDialog` 无请求序防乱序
### 7. `[中]` `RecoveryDialog.tsx:62-67` — 「丢弃此快照」无二次确认，无 `busy` 防重入，失败反馈被遮罩隐藏
### 8. `[中]` `ActivityBar.tsx:39-41,123-125` & `PresentationView.tsx:109-112,174-180,226` — 系统主题动态切换时 UI/Mermaid 脱同步
### 9. `[中]` `MarkmapViewer.tsx:200-221` — 导出 PNG 未捕获 `<foreignObject>` 污染 Canvas 的 `SecurityError`，`blob === null` 静默无反馈（待验证）
### 10. `[中]` `ImmersiveOutline.tsx:31,102-106` & `OutlinePanel.tsx:23,59-63` — 搜索后叠加折叠过滤误藏其他章节匹配项，跨标签残留行号折叠态
### 11. `[低]` `ReviewPanel.tsx:16,21-23,47-57,67-76` — 导出 JSON 同步吊销 Blob URL 且桌面端不走保存对话框（待验证）；切标签未清草稿
### 12. `[低]` `TitleBar.tsx` / `PresentationView.tsx` / `MarkdownSyntaxGuide.tsx` / `StatusBar.tsx` / `ReadingProgress.tsx` — 多处未捕获 rejection、`StatusBar` rAF 调 `getSelection()` 意外提交 WYSIWYG 挂起输入、`result.split('|||')` 截断、阅读进度缺 ResizeObserver
