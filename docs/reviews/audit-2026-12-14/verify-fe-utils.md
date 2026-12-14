# verify-fe-utils — frontend utils 审计复核

- 复核日期：2026-12-14
- 复核范围：`docs/reviews/audit-2026-12-14/fe-utils-markdown-p1.md`、`fe-utils-markdown-p2.md`、`fe-utils-workflow-knowledge.md`、`fe-utils-misc-infra.md` 的全部 `[高]` 项（共 17 条）
- 复核基线：`D:\Projects\Zeditor` 当前工作区（HEAD `ae90666`，2026-12-08；17 个目标文件相对 HEAD 均为未提交改动）
- 方法：只读检查当前源码并对照 `git diff` / `git show HEAD`；未修改源码，未运行 build / test / npm / cargo。文中的毫秒数是只对正则字面量副本运行的独立 Node 微基准，不是项目测试。行号为当前工作区行号。
- 状态口径：**FIXED**＝原问题已完整消除；**PARTIAL**＝主路径已修但仍有可复现缺口；**OPEN**＝未见修复。

## 逐条核验

| 编号 | 摘要 | 当前 file:line | 状态 | 证据 / 缺口 |
|---|---|---|---|---|
| P1-1 | tableFormula 坐标无上界、范围展开无上限、Math.min/max 栈溢出 | `src/utils/tableFormula.ts:65-68,74,85-92,96-103,135-136,512-522` | FIXED | `CELL_REF_PATTERN = /^([A-Za-z]{1,4})([1-9][0-9]{0,7})$/`、`MAX_COL_INDEX=16_383`、`MAX_ROW_INDEX=1_048_575`、`MAX_RANGE_CELLS=50_000`（`:65-68`）；`colIndexToLetters` 用 `Number.isSafeInteger` 拦截 `Infinity`（`:74`）；`lettersToColIndex` 限 1–4 位和上限（`:85-92`）；`parseCellRef` 检查行上限（`:96-103`）；`rangeCells` 在 `rows*cols > 50000` 返回 `[]`（`:135-136`）；MIN/MAX 改逐元素 for 循环（`:512-522`）。未发现缺口。 |
| P1-2 | renderMath 串行正则命中 data-tex 造成属性逃逸；renderFormula catch 未转义 | `src/utils/markdownPipeline.ts:349-353,367,371-374,388-399` | FIXED | 新增 `escapeAttribute`（`:349-353`，转义 `& " < >`），`:367` 的 `data-tex` 取值和 `:372-373` catch 分支都用它；`renderMath` 先把公式渲染结果放进私有区占位符 `slots`（`:388-399`），最后才还原，后续正则不再回扫 `data-tex`。未发现缺口。 |
| P1-3 | 块级公式正则 Θ(N³) 回溯且不兼容 CRLF | `src/utils/markdownPipeline.ts:393-394`；`src/utils/docxExport.ts:102-105` | FIXED | 两处都改成 `(^\|\n)\$\$([\s\S]*?)\$\$(?=\r?\n\|$)`（及 `\\[...\\]` 同型）：首端改 `^\|\n`、尾端改 `(?=\r?\n\|$)`，去掉 `\s*` 与模糊边界，支持 CRLF。未发现缺口。 |
| P1-4 | markdownLint `SPACED_EMPHASIS` 与 `TABLE_DELIMITER` Θ(N³) 回溯 | `src/utils/markdownLint.ts:177-178,182-185,203` | FIXED | `SPACED_EMPHASIS` 改成 `(?<!\*)(\*{1,3})[ ]+([^\s*](?:[^*\r\n]*?[^\s*])?)[ ]+\1(?!\*)` 并加 `HAS_LETTER` 后验过滤（`:177-178,185`）；`TABLE_DELIMITER` 改为分组限定重复（`:203`）。2000/4000/8000 字输入微基准均 0ms（原为 2000→57.5ms、8000→1015ms 量级）。未发现缺口。 |
| P2-1 | `ALLOW_DATA_ATTR` 未关闭致伪造 `data-zeditor-video-src`；embed URL/sandbox/allow 缺失 | `src/utils/safeHtml.ts:12-18,30-34,61-62` | PARTIAL | 已修：`isAllowedVideoEmbedUrl` 校验 https、无 username/password/port、主机白名单及 pathname（`:12-18`）；iframe 加 `sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"`（`:61`）；`allow` 去掉 `clipboard-write`、`autoplay`（`:62`）。缺口：`sanitizeRenderedHtml` 的配置（`:30-34`）仍未设 `ALLOW_DATA_ATTR: false`（全仓 grep 无 `ALLOW_DATA_ATTR`，DOMPurify 默认放行 data-*），任意 HTML 节点伪造的 `figure[data-zeditor-video-src]` 仍会被 `:52-67` 重建成 iframe（仅剩 URL 白名单兜底）。 |
| P2-2 | 未禁止 `<style>` 与高风险 SVG 资源标签（`<image>`/`<feImage>`） | `src/utils/safeHtml.ts:42-44,32`；`src/utils/svgFigure.ts:93-94` | PARTIAL | 已修：`:42-44` 删除不在 `<svg>` 内的 `<style>`。缺口：`closest('svg')` 的 `<style>` 仍保留（全局 CSS 注入仍可经 SVG 内 style 发生）；`FORBID_TAGS`（`:32`）没有 `image`/`feImage`，也无其他移除逻辑，`svgFigure.ts:93-94` 仅调用同一 `sanitizeRenderedHtml`。 |
| P2-3 | legacyCopyHtml 未净化 HTML 直接 innerHTML；holder.remove 不在 finally | `src/utils/clipboard.ts:14,78,82-96` | FIXED | `:78` 为 `holder.innerHTML = sanitizeRenderedHtml(html)`；`writeClipboardHtml` 两个分支共用；`:82-96` try/catch 改 try/finally，finally 里 `holder.remove()` 并恢复样式。`richTextCopy.ts:46-48` 只经 `writeClipboardHtml`，无第二处直写。未发现缺口。 |
| P2-4 | htmlToMarkdown 链接/图片协议未校验；先去标签后解码实体 | `src/utils/htmlToMarkdown.ts:40-53,148,154,196,199` | PARTIAL | 已修：新增 `sanitizeMarkdownUrl`（`:40-53`，拒 `javascript\|vbscript\|file\|asset`，data 仅允许 `data:image/(png\|jpeg\|jpg\|gif\|webp\|bmp\|avif);`），`:148`/`:154` 已调用。缺口：`:196` 先删 `<[a-zA-Z/!][^>]*>` 标签、`:199` 才 `decodeEntities(md)`，实体解码仍会把 `&lt;img …&gt;` 还原成原始 `<img>` 标记（原报告的“实体还原”问题未改顺序）；另该函数是 denylist 而非白名单。 |
| P2-5 | htmlToMarkdown `nestedListMatch` O(2^N) ReDoS 及行内格式化 O(N³) 回溯 | `src/utils/htmlToMarkdown.ts:126-143,274` | PARTIAL | `nestedListMatch` 已改线性正则（`:274`，8000 字微基准 0ms，原指数项已消）；行内三正则由三捕获组改单捕获组 + JS `wrapInline`（`:126-143`）后仍超线性：8000 字未闭合 `<strong>` 约 131ms、4000 约 35ms、2000 约 8ms（约 4×/倍增，仍 O(N²)）。 |
| WF-1 | Wiki 链接 `[[folder/note]]` / `[[../note]]` 解析必败，suggestWikiTargets 反斜杠未规范化 | `src/utils/metadataIndex.ts:125-143,145-166,175-190` | FIXED | 新增 `collapseDotSegments`（`:125-143`）；resolve 候选改去 `.md` 的 combined 与 direct 两种，并对 `link.target` 剥 `.md` 后再查（`:145-166`）；索引键按小写比较。`suggestWikiTargets` 的 query 先 `replace(/\\/g,'/')`（`:175-190`）。未发现缺口。 |
| WF-2 | resolveLocalHref 放行 UNC/协议相对路径、decodeURIComponent 无 try、file:/// 与 ../ 解析错、catch 缺 pending 校验 | `src/utils/linkPreview.ts:62-77,164-166` | PARTIAL | 已修：`:62` 拦 `//`、`\\\\`；`:69-73` decode 加 try/catch；`:64-65` file:/// 与 `/:` 前缀处理；`:78-79` 加 normalizePosix。缺口：`/^\/server...` 形式（反斜杠+正斜杠）在 `:74` 检查后被 `:75` 的 `clean.replace(/\\/g,'/')` 变成 `//server/share`，`:77` 的 `startsWith('/')` 直接返回它（未重查 UNC）；`:164-166` 的 `catch` 仍未检查 `pending !== localPath`（`pending` 校验只成功路径 `:157`）。 |
| WF-3 | workflowEdits coerceWithValue 破坏 `3.10`/`0123` 等 with: 值 | `src/utils/workflowEdits.ts:92-99,215` | FIXED | `coerceWithValue` 现在仅对整串 `^-?(0\|[1-9]\d*)(\.\d+)?$` 转为 number，带前导 0（如 `0123`）、`3.10` 等按原字符串保留；`:215` 仍调用该函数。微基准 `3.10`/`0123` 保留。未发现缺口。 |
| WF-4 | extractGenieTarget 只按 `\n\n` 切段，CRLF 下膨胀为全文替换 | `src/utils/aiGenies.ts:114-130` | PARTIAL | 已改：`:117` 新 `blankRe = /\r?\n[ \t]*\r?\n/g`，`:121-130` while 扫描所有空行并据 `head` 取前后边界（`:124-129`）；测试 `First paragraph\r\n\r\nSecond...` 通过。缺口：当 `head` 正落在空行分隔符中段时，`sepStart < head < sepEnd` 两个分支都不命中（`:124-129`），`start=0`/`end=docLength` → 返回整篇非段落（如 `'a\n\nb'` 在 head=2 时返回全文）。 |
| WF-5 | decideReviewHunk 未固化 reviewBase，二次决策 hunk ID/偏移错乱 | `src/utils/reviewModel.ts:18,103,121,193-194` | FIXED | 类型加可选 `reviewBase`（`:18`）；`decideReviewHunk` `:193-194` 把 `reviewBase = proposal.reviewBase ?? {before,after,from}` 写入 next 的 `reviewBase` 并透传 decisions；`:103,121` 读取 `proposal.reviewBase ?? ...` 作为基准；`aiStore.ts:240` 建 proposal 即带 `reviewBase` 并在 `:564` 传递。未发现缺口。 |
| MI-1 | mcpTools 路径校验可被 Windows 驱动器相对路径、首尾空白、web:// 等绕过 | `src/utils/mcpTools.ts:16-52,55-58` | FIXED | 重写 `normalizePath`（`:16-52`）：拒绝 `/^[a-z]:/i` 但无斜杠的驱动器相对路径、`trim()` 校验、`web://` 伪协议、POSIX 大小写折叠（lower-case 全部）；`isPathWithinScope` 改为 `target===root \|\| startsWith(root+'/')` 前缀式（`:55-58`）。测试 `tests/auditHardening.test.ts:17-24` 覆盖。未发现缺口。 |
| MI-2 | fileIcon 映射表直接索引 Object.prototype，`constructor`/`.constructor` 文件名导致 React 崩溃 | `src/utils/fileIcon.ts:91-93,97,105-106`；`src/utils/codeLanguages.ts:132` | FIXED | `fileIcon.ts:92` 加 `Object.prototype.hasOwnProperty.call(record,key) ? record[key] : undefined`，`:95-97` 用 `Object.prototype.hasOwnProperty.call`；`codeLanguages.ts:132` 同样加 hasOwnProperty。`tests/auditHardening.test.ts:26-34` 列 `constructor` 等 5 个文件名并断言 `kind`/`shape` 为 string。未发现缺口。 |
| MI-3 | YAML 别名炸弹 parseFrontmatter 未捕获；循环锚点 knowledgeSearch 无限递归 | `src/utils/frontmatter.ts:44-51,76-98`；`src/utils/knowledgeSearch.ts:3-10` | FIXED | `parseFrontmatter` 的 YAML `parse` 调用在 try/catch 内，错误推入 `errors` 不抛（`:44-51`），`:76-98` 对 `updateFrontmatter` 同样保 BOM 只留一个；`knowledgeSearch.ts:3-10` 新增 `normalizeSearchValue` 的 WeakSet 环检测 + 深度/长度上限。测试 `tests/auditHardening.test.ts:36-70` 覆盖 alias bomb 与 circular。未发现缺口。 |

## 本组 OPEN/PARTIAL 汇总

17 条中：**FIXED 11 条（P1-1、P1-2、P1-3、P1-4、P2-3、WF-1、WF-3、WF-5、MI-1、MI-2、MI-3） / PARTIAL 6 条（P2-1、P2-2、P2-4、P2-5、WF-2、WF-4） / OPEN 0 条**。

| 编号 | 状态 | 未关闭缺口 |
|---|---|---|
| P2-1 | PARTIAL | `safeHtml.ts:30-34` 未设 `ALLOW_DATA_ATTR:false`；任意 `figure[data-zeditor-video-src]` 仍可触发 iframe 重建（仅 URL 白名单兜底）。 |
| P2-2 | PARTIAL | `<svg>` 内的 `<style>` 仍保留（`closest('svg')` 放行）；`FORBID_TAGS` 未含 `image`/`feImage`。 |
| P2-4 | PARTIAL | `htmlToMarkdown.ts:196` 删标签在 `:199` `decodeEntities` 之前，`&lt;img …&gt;` 仍会还原为原始 HTML 标签。 |
| P2-5 | PARTIAL | 行内 strong/em/del 正则改单捕获组后仍 O(N²)：2000/4000/8000 → ~8/35/131ms；`nestedListMatch` 项已修。 |
| WF-2 | PARTIAL | 反斜杠+正斜杠的 `/\\server/share` 在 `linkPreview.ts:75` 被换成 `//server/share` 后 `:77` 当绝对路径返回；`:164-166` catch 缺 `pending !== localPath`。 |
| WF-4 | PARTIAL | `aiGenies.ts` 的 CRLF 段落切分在 head 落于 `\n\n` 分隔符中段时 `start=0`/`end=doc.length`，仍返回全文（边界）。 |
