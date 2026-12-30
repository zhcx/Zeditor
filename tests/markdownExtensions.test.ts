import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderMarkdownSource } from '../src/utils/markdownPipeline.ts';
import { buildTocItems, parseCalloutHeader } from '../src/utils/markdownExtensions.ts';
import { splitMarkdownDocument } from '../src/utils/wysiwyg/blocks.ts';

test('parseCalloutHeader 解析类型、别名、折叠标记与自定义标题', () => {
  assert.deepEqual(parseCalloutHeader('[!NOTE]'), {
    rawType: 'note',
    tone: 'note',
    fold: null,
    title: 'Note',
  });
  assert.deepEqual(parseCalloutHeader('[!TIP]+ 写作技巧'), {
    rawType: 'tip',
    tone: 'tip',
    fold: 'open',
    title: '写作技巧',
  });
  assert.deepEqual(parseCalloutHeader('[!warning]- 隐藏细节'), {
    rawType: 'warning',
    tone: 'warning',
    fold: 'closed',
    title: '隐藏细节',
  });
  assert.equal(parseCalloutHeader('普通引用文本'), null);
});

test('[TOC] 渲染为可点击目录且自动去重重复标题锚点', () => {
  const source = '[TOC]\n\n# 概览\n\n## 安装\n\n## 安装\n\n### 验证\n';
  const html = renderMarkdownSource(source);
  assert.match(html, /<nav class="zeditor-toc" data-zeditor-toc="true"/);
  assert.match(html, /href="#%E6%A6%82%E8%A7%88"/);
  assert.match(html, /href="#%E5%AE%89%E8%A3%85"/);
  assert.match(html, /href="#%E5%AE%89%E8%A3%85-2"/);

  const numbered = buildTocItems(source, true);
  assert.deepEqual(
    numbered.map((item) => item.numberLabel),
    ['1', '1.1', '1.2', '1.2.1'],
  );
});

test('Callout 支持静态与可折叠渲染，不影响普通引用', () => {
  const md = [
    '> [!NOTE] 提示标题',
    '> 第一段内容',
    '',
    '> [!WARNING]- 折叠警告',
    '> 默认收起内容',
    '',
    '> [!TIP]+ 默认展开',
    '> 展开内容',
    '',
    '> 普通引用',
  ].join('\n');
  const html = renderMarkdownSource(md);
  assert.match(html, /<div[^>]*class="zeditor-callout zeditor-callout-note"[^>]*data-callout="note"/);
  assert.match(html, /<div class="zeditor-callout-title">提示标题<\/div>/);
  assert.match(html, /<details[^>]*class="zeditor-callout zeditor-callout-warning"[^>]*data-callout="warning"[^>]*data-callout-fold="closed"/);
  assert.match(html, /<summary class="zeditor-callout-title">折叠警告<\/summary>/);
  assert.match(html, /<details[^>]*class="zeditor-callout zeditor-callout-tip"[^>]*data-callout="tip"[^>]*data-callout-fold="open"[^>]*open=""/);
  assert.match(html, /<blockquote[^>]*>\s*<p[^>]*>普通引用<\/p>\s*<\/blockquote>/);
});

test('行内高亮 ==text== 与上下标 ~sub~ / ^sup^ 互不误伤删除线和脚注', () => {
  const html = renderMarkdownSource('这是 ==重点高亮==、~~删除线~~、H~2~O、X^2^ 与脚注[^1]。\n\n[^1]: 说明');
  assert.match(html, /<mark>重点高亮<\/mark>/);
  assert.match(html, /<s>删除线<\/s>/);
  assert.match(html, /H<sub>2<\/sub>O/);
  assert.match(html, /X<sup>2<\/sup>/);
  assert.match(html, /data-footnote-name="1"/);
});

test('定义列表渲染为标准 dl/dt/dd 且不误伤普通段落与标题', () => {
  const html = renderMarkdownSource('Markdown\n: 轻量级标记语言\n: 支持纯文本写作\n\n# 标题\n: 不是定义');
  assert.match(html, /<dl[^>]*>\s*<dt>Markdown<\/dt>\s*<dd>轻量级标记语言<\/dd>\s*<dd>支持纯文本写作<\/dd>\s*<\/dl>/);
  assert.match(html, /<h1[^>]*>标题<\/h1>/);
});

test('YAML Frontmatter 渲染为折叠属性卡片且不破坏后续行号，大纲不误判闭合 --- 为 H2', () => {
  const source = '---\ntitle: 知识笔记\ntags:\n  - PKM\n  - 写作\n---\n\n# 正文标题\n';
  const html = renderMarkdownSource(source);
  assert.match(html, /<details class="zeditor-frontmatter" data-frontmatter-count="2" data-source-line="1"/);
  assert.match(html, /<span class="zeditor-fm-chip">PKM<\/span>/);
  assert.match(html, /<h1 data-source-line="8">正文标题<\/h1>/);
  const tocItems = buildTocItems(source);
  assert.deepEqual(tocItems.map((i) => ({ text: i.text, line: i.line })), [{ text: '正文标题', line: 8 }]);
});

test('非 Frontmatter 的顶部水平线不被误判为属性卡片', () => {
  const html = renderMarkdownSource('---\n\n# 正文\n');
  assert.doesNotMatch(html, /zeditor-frontmatter/);
  assert.match(html, /<hr/);
});

test('WYSIWYG 对 Frontmatter、[TOC]、Callout 与定义列表使用受控非原地编辑保护', () => {
  const source = '---\ntitle: Demo\n---\n\n[TOC]\n\n> [!NOTE]\n> 提示\n\n术语\n: 解释\n\n普通段落\n';
  const doc = splitMarkdownDocument(source);
  const editableBlocks = doc.blocks.filter((b) => b.editable);
  const protectedBlocks = doc.blocks.filter((b) => !b.editable);
  assert.equal(protectedBlocks.length, 4);
  assert.ok(editableBlocks.some((b) => b.source.includes('普通段落')));
});

test('safeHtml 白名单严格放行新增扩展属性且未重新开启 ALLOW_DATA_ATTR', () => {
  const safeHtmlSource = readFileSync(new URL('../src/utils/safeHtml.ts', import.meta.url), 'utf8');
  assert.match(safeHtmlSource, /ALLOW_DATA_ATTR:\s*false/);
  for (const attr of ['data-callout', 'data-callout-fold', 'data-frontmatter-count', 'data-wiki-embed', 'data-zeditor-toc']) {
    assert.ok(safeHtmlSource.includes(`'${attr}'`), `missing allowlisted attr ${attr}`);
  }
});
