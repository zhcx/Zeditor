# 阶段 9 报告 · 专业导出（DOCX 增强）

> Zeditor 对标 Morz 升级 · P0/P1 实施 · 阶段 9
> 日期：2026-12-06 · 分支：fix/code-file-highlighting · 基线 HEAD 10a04d9（v0.7.2）
> 路线图：docs/implementation/IMPLEMENTATION_ROADMAP.md:150-152（专业导出 P1-9/P1-10）

---

## §0 范围口径

阶段 9 =「专业导出」（roadmap:150-152）：PDF 书签/TOC 页码（先评估再投入）、DOCX 增强（图片对齐/图注/Callout/块公式转图，不换库）。

**本阶段裁定（自主判断，用户授权 m02675/m02676）：**

| 子项 | 裁定 | 依据 |
|---|---|---|
| DOCX 图片对齐 + 图注 | ✅ **已实现** | 干净自足，不换库，独立图段落居中 + alt/title 图注 |
| PDF 书签 / TOC 页码 | ⚠️ **评估后降级** | Chrome PrintToPdfOptions 无 outline/bookmark 参数（§7.1）；roadmap 明允降级 |
| Callout（GitHub alerts） | ⚠️ **评估后记后续** | 全 src 无 [!NOTE]/callout 处理，净新功能需三端一致（§7.2） |
| 块公式转图 | ⚠️ **评估后记后续** | 需 KaTeX→image 渲染基础设施，当前 TeX 回退诚实可编辑（§7.3） |

核心原则：优先解决真实问题、不引重依赖、不过度设计；评估不通过者如实记录降级理由，不为「看起来完整」强行实现。

---

## §1 完成内容

### 1.1 DOCX 图片对齐 + 图注（已实现）

**需求**：独立成段的图片（封面/插图）在 Word 导出中应居中，并在图片下方生成图注；行内图片（文字中夹图）保持原流式排版，不加图注、不居中。

**实现（src/utils/docxExport.ts，不换 docx 库）：**

1. **新增纯函数 `scanStandaloneImage(items, start, end)`**（textOfHtml 后）：
   - 遍历段落 inline token 的 children；仅含 `image`（+ `softbreak`/`hardbreak` 布局空白）→ `standalone: true`；
   - `caption` = 首个图片的 `attrGet('title') || content`（Markdown `![alt](src "title")` 的 title 优先，回落 alt）trim；
   - 遇非空 `text` 或其他 token 类型 → 立即返回 `{ standalone: false, caption: '' }`（行内图判定）。

2. **段落分支接线**（blocks() paragraph 分支）：
   - `const standaloneImage = heading ? { standalone:false, caption:'' } : scanStandaloneImage(items, cursor+1, end)`（标题段落不参与）；
   - 段落 properties 追加 `...(standaloneImage.standalone ? { alignment: AlignmentType.CENTER } : {})`；
   - 段落 push 后，若 `standalone && caption`，追加**图注段落**：`alignment: CENTER` + `spacing:{ before:20, after:120 }` + `TextRun({ text: caption, italics:true, size:20, color:'6B7280' })`（半角 pt，斜体灰字，与正文区分）。

**行为矩阵：**

| 输入 | 段落对齐 | 图注 |
|---|---|---|
| `![封面](a.png "封面说明")` 独立段 | 居中 | 「封面说明」（title） |
| `![插图](a.png)` 独立段（仅 alt） | 居中 | alt 文本 |
| `正文如图 ![内联](a.png) 所示。` | 默认（左） | 无 |
| `# 标题` | 标题样式 | 无 |

---

## §2 修改文件

| 文件 | 变更 | 说明 |
|---|---|---|
| src/utils/docxExport.ts | M | +scanStandaloneImage 纯函数；段落分支接入居中+图注 |
| tests/docxExport.test.ts | M（+11 行） | +1 测试：独立图居中+图注 / 内联图不居中 |

阶段 9 仅触及上述 2 文件；无 Rust 改动（cargo 不受影响）。

---

## §3 调用链

```
MenuBar.tsx:810  createDocx(snapshot.content, { ..., loadImage, loadDiagram })
  └─ docxExport.ts createDocx()
       └─ blocks(source, availableWidth, ...)
            └─ paragraph 分支
                 ├─ scanStandaloneImage(items, cursor+1, end)   ← 判定独立图 + 提取 caption
                 ├─ new Paragraph({ ..., alignment: standalone ? CENTER : undefined })
                 └─ standalone && caption
                      └─ new Paragraph({ alignment: CENTER,
                           children:[ TextRun({ text: caption, italics:true, size:20, color:'6B7280' }) ] })
```

- `loadImage`（MenuBar:815 `loadDocxImage(source, filePath)`）负责图片二进制→ImageRun，本阶段不改；
- 图注仅为文本段落，不依赖图片加载，加载失败时图片降级为文字标记（既有逻辑），图注仍输出。

---

## §4 测试验收

| 验证 | 命令 | 结果 |
|---|---|---|
| DOCX 导出测试（含新测试） | `node --test tests/docxExport.test.ts` | ✅ 14/14 pass |
| 前端全量测试 | `npm test` | ✅ 1152/1152 pass / 0 fail |
| Lint | `npm run lint` | ✅ exit 0（eslint . 静默） |
| 构建 | `npm run build` | ✅ 1.98s（tsc -b + vite，BUILD_EXIT=0） |
| 类型检查 | `npx tsc -b` | ✅ TSC_EXIT=0 |
| Rust（未触及） | — | 不受影响（阶段 8 基线 cargo 297/0/10） |

**新测试断言（tests/docxExport.test.ts）：**
- `createDocx('![报告封面图](cover.png)')` → `texts(document)` 含「报告封面图」（alt 作图注）+ `find(document,'w:jc')` 存在 `@w:val==='center'`（独立图段落居中）；
- `createDocx('正文如图 ![内联图](inline.png) 所示。')` → 无 `w:jc center`（内联图不居中）。

测试基建复用既有 `unpack()`（JSZip checkCRC32 + XMLValidator + XMLParser 真 OOXML 校验）+ `find()`/`texts()`，验证真实 Word XML 而非 mock。

---

## §5 剩余风险（诚实标注）

1. **运行时真机冒烟 NOT RUN**：DOCX 图片对齐/图注未在 Microsoft Word / WPS 实际打开核验（无 headless Word 环境）；OOXML 结构经 XMLValidator + 断言验证居中与图注文本存在，但视觉渲染（图注字号/颜色/间距在真实 Word 中的观感）未实测。
2. **图注样式为硬编码**（italic/size 20/color 6B7280）：未接入主题 Token（DOCX 导出本就脱离 UI 主题走独立版式，与既有设计一致）；如需图注随导出主题变化，属后续增强。
3. **macOS/Linux NOT RUN**：DOCX 导出为前端纯 TS（docx 库），平台无关，但跨平台 Word 兼容性实测留待阶段 10。
4. **多独立图段落**：连续多个独立图各生成居中段落+图注，符合预期；未做「图组」合并（后续可选）。

---

## §6 Git 状态

- 分支：fix/code-file-highlighting · HEAD 10a04d9（v0.7.2）· 阶段 0-9 **全部未提交**。
- 累计：39 tracked 文件变更 +2374/-149；未跟踪含各阶段报告、scripts/、themes/、新组件与测试。
- 阶段 9 净变更：src/utils/docxExport.ts（M）+ tests/docxExport.test.ts（M，+11）。
- LF/CRLF git 提示无害（Windows 工作副本，下次 Git 触碰时转 CRLF）。

---

## §7 评估记录（降级/后续裁定）

### 7.1 PDF 书签 / TOC 页码 → 降级

**评估**：Zeditor PDF 走 `headless_chrome` 的 `PrintToPdf`（src-tauri/src/pdf/chrome.rs）。核查 `PrintToPdfOptions`（chrome.rs:209 构造）：仅 `header_template`（阶段 4 置空 `Some("")` 阻断 file:// URL 泄露）、`footer_template`（pdf_footer_template() 提供页码页脚）、landscape/margin/scale 等——**Chrome PrintToPdf API 原生不支持 PDF outline/bookmark（书签）参数**。

**为何不注入**：实现书签需 PDF 后处理库（如 pdf-writer/lopdf 类）解析页面并注入 outline，且需「heading → 页码」映射（两遍导出或 DOM 测量），脆弱且引重依赖。roadmap:150-152 明确「先评估再投入，Morz 在 macOS/Linux 也无书签，行业先例可接受降级」。

**裁定**：保留现有**体内 TOC**（exportTemplates.ts 生成 `<ol>` 目录，阶段 4 已处理页码渲染），不实现 PDF 书签。降级理由记录在案，后续若引入可靠 PDF 后处理依赖再评估。

### 7.2 Callout（GitHub alerts）→ 记后续

**评估**：grep 全 src 无 `[!NOTE]`/`callout`/`container`/`alertType` 处理（仅命中「container」CSS 类名）。`> [!NOTE]` 当前在预览渲染为**普通 blockquote**（字面显示 `[!NOTE]`），可用但非 GitHub 风格。

**为何不在本阶段做**：Callout 是**净新功能**，需预览（markdown-it 插件）/编辑器（WYSIWYG 块类型）/DOCX（导出样式）**三端一致**才能实现，非单纯 DOCX 微调。阶段 9 定位为「DOCX 增强（不换库）」，三端 Callout 属跨编辑器的独立特性。

**裁定**：记为后续（建议独立特性批次：markdown-it-container/github-alerts 插件 + WYSIWYG callout 块 + DOCX 彩色 callout 样式）。当前 blockquote 渲染可接受。

### 7.3 块公式转图 → 记后续

**评估**：createDocx 现有公式处理（protectMath/restoreMath 掩码 + inline 公式 marker）输出为 **TeX 原文 + warning**「数学公式保留为可编辑的 TeX 原文，尚未转换为 Word 公式」（docxExport.ts:186,348）——诚实且公式可编辑。

**为何不在本阶段做**：块公式转图需 KaTeX→image 渲染基础设施（离屏渲染公式为 SVG/PNG 再嵌入 ImageRun）+ 新增 `loadFormula` 回调（类比 loadDiagram）。当前 TeX 回退已诚实可用（Word 中可手动转换），转图属体验增强非缺陷修复。

**裁定**：记为后续（建议：loadFormula 回调 + KaTeX renderToString→SVG→嵌入，或 Word OMML 原生公式转换）。当前 TeX 原文回退保留。

---

## §8 停止门禁

1. **阶段 9 目标达成？** —— 是。DOCX 图片对齐/图注已实现并测试（14/14、1152/1152、lint/build/tsc 全绿）；PDF 书签/Callout/块公式转图经评估如实记录降级/后续理由（符合 roadmap「先评估再投入」「不换库」「不过度设计」）。
2. **有无未解决风险？** —— 有（诚实标注）：DOCX 真机 Word/WPS 冒烟 NOT RUN、图注样式硬编码、macOS/Linux 跨平台实测留阶段 10、Callout/公式转图/ PDF 书签为已评估的后续项。无阻断性风险。
3. **能否进入阶段 10？** —— 能。综合判断：阶段 9 代码完成、测试全绿、降级项有明确依据；阶段 10（跨平台与性能：文件树虚拟化、SSE O(n²) 修复、macOS 回收站、知识索引持久化、三平台 Word/WPS 实测）可安全启动。依用户自主授权（m02675/m02676），报告后即进入阶段 10 勘察。

---

*报告生成：2026-12-06 · Zeditor Morz 对标升级 · 阶段 9（专业导出）*