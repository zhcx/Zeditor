# `Editor/` & `Toolbar/` 全量只读审计报告

## 审计范围
全量通读 18 个文件：`Editor/` (15 个文件)、`Toolbar/` (3 个文件)。

## 发现清单（共 12 条）

### 1. `[高]` `Editor.tsx:467-469,1538-1581,1648-1666,1705-1743` — `pluginSlashCommands` 进入 Monaco 主初始化 `useEffect` 依赖，插件变更销毁重建 Monaco 却未重置 `editorReady`，打字机/幽灵文本/审阅/校对订阅永久失效
### 2. `[高]` `Editor.tsx:909-933,1831-1845` & `InlinePopup.tsx:55-66` — `<InlinePopup>` 无 `key` 且不响应 `target` 同步表单，批处理/切目标时拿旧字段覆盖正文致数据丢失
### 3. `[高]` `Editor.tsx:1764-1773` & `Toolbar.tsx:756-775` — 浮动工具栏内 4 个模态框未 `createPortal`，被 `.selection-toolbar` `transform`/`backdrop-filter` 裁切且 `onMouseDown(preventDefault)` 阻断 `<input>` 聚焦
### 4. `[高]` `SecondaryEditor.tsx:38,72,132-136` — 主题未解析 `'system'` 且丢弃 `theme_overrides`，打开副分栏会全局污染主/副 Monaco 编辑器切回浅色并抹掉自定义配色
### 5. `[高]` `SecondaryEditor.tsx:32-36,85-87,116-130` — 外部同步直接 `model.setValue()` 不抑制 `onDidChangeContent`，误标 `modified: true`、清空撤销栈且与 `documentHistory` 断联
### 6. `[高]` `Editor.tsx:1204-1229,1232,1297,1325,1352,1812-1820` & `InlinePopup.tsx:101-114` — 多处键盘处理缺 `isComposing` / `keyCode === 229` 守卫，中文 IME 上屏误触发斜杠命令与提交
### 7. `[中]` `Editor.tsx:500-519,564-572,1841` & `InlinePopup.tsx:35,253` — 图片内联弹窗「浏览」返回值被丢弃彻底失效；脚注改名漏更定义行致断链
### 8. `[中]` `Toolbar.tsx:67-112,129-176,352-369,402-405` & `Editor.tsx:599-607` — `ImageOptionsModal` 上传态渲染 `null` 白屏且失败不复位 `mode`；异步上传切标签写错文档；图床必填校验不全
### 9. `[中]` `Editor.tsx:661,1509` & `SecondaryEditor.tsx:48-49`（对照 `wikiCompletionProvider.ts:19-27`）— 主/副模型 URI 与 `wikiCompletionProvider` 不匹配（`authority` vs `path`），Monaco `[[` 补全永远返回空数组
### 10. `[中]` `ToolbarMenu.tsx:82-108` & `TablePicker.tsx:66-127` & `Toolbar.tsx:615-621` & `EditorContextMenu.tsx:414-530` & `ImagePropertiesModal.tsx:38-90` — `ToolbarMenu` 未阻断冒泡、`TablePicker` 键盘失效、溢出菜单关锚点跳位、多模态框缺 Esc/ARIA
### 11. `[中]` `Editor.tsx:1231-1282,1147-1164,1604-1611` — macOS 混用 `ctrlKey||metaKey` 且 `Z/Y` 未避让原生菜单；Windows CRLF 外部更新双压撤销栈
### 12. `[低]` `Editor.tsx:92-97,417,1020,1114,1497` & `Toolbar.tsx:371-394,647-672` & `SplitEditorWorkspace.tsx:64-66` & `monacoLoader.ts:18-26` — `foldingRangeCache` 强引用泄漏、`insertBlock` 少算 `\n` 光标错位、合成 `onWheel` passive、`draggingRef` 缺 `pointercancel`、`monacoLoader` 永久缓存失败 Promise
