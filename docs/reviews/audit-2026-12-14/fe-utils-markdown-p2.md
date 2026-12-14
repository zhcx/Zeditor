# Frontend Utils Markdown Part 2 Audit

> Audited by subagent `389104a3-4dcf-4773-ab91-b320d33a8186` (24 files, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `safeHtml.ts:9-16,24-28,37-51` `ALLOW_DATA_ATTR` 未关闭致伪造 `data-zeditor-video-src` 绕过 `iframe` 禁令；`isAllowedVideoEmbedUrl` 缺路径/端口/认证校验；重建 `<iframe>` 缺 `sandbox` 且授予 `clipboard-write` 与 `autoplay`。
2. `[高]` `safeHtml.ts:24-28` & `svgFigure.ts:93-98` 未禁止 `<style>` 与高风险 SVG 资源标签（`<image>`/`<feImage>`），在无 Shadow DOM 隔离的宿主 DOM 中存在全局 CSS 注入与外部请求风险。
3. `[高]` `clipboard.ts:70-93` & `richTextCopy.ts:46-48` `legacyCopyHtml` 降级路径把未净化 HTML 直接赋给 `holder.innerHTML` 挂载宿主 `document.body`（DOM XSS），且 `holder.remove()` 未放入 `finally`。
4. `[高]` `htmlToMarkdown.ts:59-60,109-120,159-162` `<a href>`/`<img src>` 未做协议白名单校验（放行 `javascript:`/`vbscript:`/`data:text/html`），且“先去标签后解码实体”导致转义实体被还原为原始 HTML 标签。
5. `[高]` `htmlToMarkdown.ts:237,97,101,105` `nestedListMatch` 存在 `O(2^N)` 指数 ReDoS，行内加粗/斜体/删除线正则存在 `O(N³)` 回溯。
6. `[中]` `media.ts:58-61,75-88,115-149` `isRemoteMediaSource` 放行 `asset:` 等协议绕过本地路径解析；`videoPlatformEmbed`/`isPlatformPageUrl` 未校验 `http:`/`https:` 协议。
7. `[中]` `docxImages.ts:8-17,33-56` 远程图片导出缺内网/回环拦截（SSRF），且先读满 20 MiB 并全量 `image.decode()` 后再校类型与 4000 万像素上限。
8. `[中]` `svgFigure.ts:164-166,170-217` `exportSvgFigureAsPng` 缺少最大画布尺寸/正数校验，且 `void` 调用丢失异步异常。
9. `[中]` `tableExport.ts:26-30` `tableToTSV` 未对 `=`/`+`/`-`/`@` 开头单元格做公式注入防护。
10. `[中]` `safeHtml.ts:24-35` & `headingAnchors.ts:63-79` 未启用 `SANITIZE_NAMED_PROPS`（DOM Clobbering）；`a[target="_blank"]` 大小写敏感且漏非 `_blank` 命名窗口。
11. `[中]` `chineseTypography.ts:179-184,233` 闭合标签（如 `</a>`）误触发代码容器扫描至 EOF；中文引号正则存在 `O(N²)` 回溯。
12. `[低]` `richTextCopy.ts` `</section>` 提前闭合截断、`imageSyntax.ts` 反斜杠转义缺漏、`htmlToMarkdown.ts` `getAttr` 未转义正则元字符及 `Math.max(...arr)` 潜在栈溢出。
