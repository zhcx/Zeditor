import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(path, 'utf8');

// 2026-12-14 审计修复的回归护栏：这些断言锁住关键行为，防止后续重构悄悄回退。
// 均为源码级断言（本仓库无 jsdom），与 securityHardening.test.ts 等保持一致。

test('② DocumentSwitcher 用真实替换处数提示，并在替换后同步已打开标签页', () => {
  const src = read('src/components/DocumentSwitcher/DocumentSwitcher.tsx');
  // 真实处数来自 Diff 预览的 replacements 汇总，而不是受 2000 条上限影响的 matches.length。
  assert.match(src, /activeDiffs\.reduce\(\(sum, diff\) => sum \+ diff\.replacements, 0\)/);
  // 未保存修改的标签页不静默覆盖，其余从磁盘重载。
  assert.match(src, /tab\.modified \|\| !tab\.encoding/);
  assert.match(src, /reopenTabWithEncoding\(tab\.id, tab\.encoding\)/);
  // 已应用替换后依据响应中的 diffs 计算受影响文件。
  assert.match(src, /new Set\(response\.diffs\.map/);
});

test('③ WebDavHistoryDialog 防双击竞态、Esc 关闭、打开时清状态、校验版本归属', () => {
  const src = read('src/components/WebDav/WebDavHistoryDialog.tsx');
  assert.match(src, /openingRef/);
  assert.match(src, /previousOpen/);
  assert.match(src, /event\.key !== 'Escape'/);
  // 读最新版本前确认版本列表确实属于目标文档，避免切列表后的竞态。
  assert.match(src, /versionsDocumentId === /);
});

test('④ AIChatbotPanel 工作区根目录响应式更新，联网搜索可取消且切会话丢弃结果', () => {
  const panel = read('src/components/Chatbot/AIChatbotPanel.tsx');
  assert.match(panel, /WORKSPACE_ROOTS_CHANGED_EVENT/);
  assert.match(panel, /window\.addEventListener\('storage', syncWorkspaceRoot\)/);
  assert.match(panel, /new AbortController\(\)/);
  assert.match(panel, /abortWebSearch/);
  assert.match(panel, /performWebSearch\(text, settings\.web_search, controller\.signal\)/);
  assert.match(panel, /activeChatConversationId !== conversationAtSend/);

  // 写入工作区根目录时派发自定义事件（同标签页 storage 事件不触发）。
  const storage = read('src/utils/storage.ts');
  assert.match(storage, /WORKSPACE_ROOTS_CHANGED_EVENT/);
  assert.match(storage, /window\.dispatchEvent\(new CustomEvent\(WORKSPACE_ROOTS_CHANGED_EVENT\)\)/);
});

test('⑤ safeHtml 关闭 data-* 全放行并默认移除 <style>，仅 Mermaid 显式放行 SVG 内样式', () => {
  const src = read('src/utils/safeHtml.ts');
  assert.match(src, /ALLOW_DATA_ATTR: false/);
  assert.match(src, /ADD_ATTR: ALLOWED_DATA_ATTRIBUTES/);
  assert.match(src, /'data-source-line'/);
  assert.match(src, /'data-zeditor-video-src'/);
  assert.match(src, /'image', 'feImage'/);
  assert.match(src, /if \(!options\.allowSvgStyle \|\| !style\.closest\('svg'\)\) style\.remove\(\)/);
  const enhancers = read('src/utils/markdownEnhancers.tsx');
  assert.match(enhancers, /sanitizeRenderedHtml\([^;]*allowSvgStyle: true/);
});

test('C-A 安全批：htmlToMarkdown 先解码后去标签、行内标签线性化；linkPreview 归一化后复拦 UNC', async () => {
  const mdSrc = read('src/utils/htmlToMarkdown.ts');
  assert.ok(mdSrc.indexOf('md = decodeEntities(md);') < mdSrc.indexOf("md = md.replace(/<[a-zA-Z/!][^>]*>/g, '');"));
  assert.match(mdSrc, /convertInlineFormat\(md, 'strong\|b', '\*\*'\)/);
  assert.ok(!mdSrc.includes('md = md.replace(/<(?:strong|b)'));

  const { htmlToMarkdown } = await import('../src/utils/htmlToMarkdown.ts');
  assert.ok(!htmlToMarkdown('<p>&lt;img src=x onerror=alert(1)&gt;</p>').includes('<img'));
  const started = performance.now();
  htmlToMarkdown('<strong>' + 'a'.repeat(8000));
  assert.ok(performance.now() - started < 200, 'unclosed inline tag must be linear');

  const lp = read('src/utils/linkPreview.ts');
  assert.match(lp, /if \(normalizedClean\.startsWith\('\/\/'\)\) return null;/);
  assert.match(lp, /catch \{\s*if \(pending !== localPath\) return;/);

  const { resolveLocalHref } = await import('../src/utils/linkPreview.ts');
  assert.equal(resolveLocalHref('/\\server/share', 'C:/vault/a.md'), null);
});

test('⑥ 远程图片 SSRF 已下沉 Rust 出口并在前端接线、注册', () => {
  const docxImages = read('src/utils/docxImages.ts');
  assert.match(docxImages, /invoke<string>\('fetch_remote_image', \{ url: source \}\)/);
  assert.match(docxImages, /assertSafeRemoteImageUrl/);

  const mainRs = read('src-tauri/src/main.rs');
  assert.match(mainRs, /commands::fetch_remote_image,/);

  const commands = read('src-tauri/src/commands.rs');
  assert.match(commands, /fn is_blocked_remote_ip/);
  assert.match(commands, /fn fetch_remote_image/);
  // 禁止自动跟随重定向，改为手动逐跳校验；并把连接钉到已校验 IP 防 DNS rebinding。
  assert.match(commands, /redirect\(reqwest::redirect::Policy::none\(\)\)/);
  assert.match(commands, /\.resolve\(&host, std::net::SocketAddr::new\(ip, port\)\)/);
});

test('C-C 编辑器批：选区工具条只拦自身 mousedown，斜杠菜单补 IME 守卫', () => {
  const editor = read('src/components/Editor/Editor.tsx');
  assert.match(editor, /event\.target instanceof Node && event\.currentTarget\.contains\(event\.target\)/);
  assert.match(editor, /browserEvent\.isComposing \|\| browserEvent\.keyCode === 229/);
});

test('C-C WYSIWYG 批：图片尺寸透传、脚注 content 写回、表格 <br> 序列化、点击前 flush', () => {
  const editor = read('src/components/Wysiwyg/WysiwygEditor.tsx');
  assert.match(editor, /\.\.\.parseImageAttributes\(target\.attrs\)/);
  assert.match(editor, /footnoteTargetEdits\(inlineTarget\.target, fields, session\.getSource\(\)\)/);
  assert.match(editor, /session\.flushWriteBack\(\);/);

  const editing = read('src/components/Wysiwyg/inlineEditing.ts');
  assert.match(editing, /export function footnoteTargetEdits/);
  assert.match(editing, /parseImageAttributes\(target\.attrs\)/);

  const blockSerialize = read('src/utils/wysiwyg/blockSerialize.ts');
  assert.ok(blockSerialize.includes(".replace(/\\n/g, '<br>')"));

  const genies = read('src/utils/aiGenies.ts');
  assert.ok(!genies.includes('sepStart >= head'));
});

test('C-C 主题批：mixColors 告警、文档/项数同步、export 字段清理、alias 评估记录', () => {
  const colorTokens = read('src/themes/colorTokens.ts');
  assert.match(colorTokens, /console\.warn\(`\[theme\] mixColors /);

  const docTokens = read('docs/design/DESIGN_TOKENS.md');
  assert.ok(docTokens.includes('#2563EB'));
  assert.ok(!docTokens.includes('#356AE6'));

  const verify = read('scripts/verify-theme-engine.mjs');
  assert.ok(verify.includes("'overlay-bg', 'font-reading'"));

  const themeDoc = read('docs/design/THEME_SYSTEM_DESIGN.md');
  assert.ok(themeDoc.includes('（11 项'));

  const manifest = JSON.parse(read('themes/builtin/light/manifest.json'));
  assert.equal(manifest.export, undefined);

  const evaluation = read('docs/reviews/audit-2026-12-14/theme-alias-evaluation.md');
  assert.ok(evaluation.includes('accepted, deferred'));
});
