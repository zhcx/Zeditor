import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdownSource } from '../src/utils/markdownPipeline.ts';
import {
  extractWikiEmbedSection,
  hasEmbedCycle,
  isImageEmbedTarget,
  normalizeEmbedPathKey,
} from '../src/utils/wikiEmbeds.ts';
import { elementNode, textNode } from '../src/utils/wysiwyg/inlineNodes.ts';
import { serializeInlineNodes } from '../src/utils/wysiwyg/inlineSerialize.ts';
import { splitMarkdownDocument } from '../src/utils/wysiwyg/blocks.ts';

test('![[...]] 渲染为 wiki-embed 占位节点且不再残留前置感叹号', () => {
  const html = renderMarkdownSource('引用：![[架构设计#核心模块]] 与普通链接 [[架构设计]]');
  assert.doesNotMatch(html, /!<span/);
  assert.match(html, /class="wiki-embed" data-wiki-embed="true" data-wiki-target="架构设计" data-wiki-anchor="核心模块"/);
  assert.match(html, /class="wiki-link"[^>]*data-wiki-target="架构设计"/);
});

test('extractWikiEmbedSection 支持整篇、标题章节与 ^块id 抽取', () => {
  const doc = [
    '---',
    'title: 笔记 A',
    '---',
    '# 一级标题',
    '导语',
    '',
    '## 架构设计',
    '架构正文段落 ^arch-1',
    '',
    '### 子模块',
    '子模块说明',
    '',
    '## 下一个同级章节',
    '不应被包含',
  ].join('\n');

  const full = extractWikiEmbedSection(doc, null);
  assert.equal(full.found, true);
  assert.doesNotMatch(full.markdown, /title: 笔记 A/);
  assert.match(full.markdown, /# 一级标题/);

  const section = extractWikiEmbedSection(doc, '架构设计');
  assert.equal(section.found, true);
  assert.match(section.markdown, /## 架构设计/);
  assert.match(section.markdown, /### 子模块/);
  assert.doesNotMatch(section.markdown, /下一个同级章节/);

  const block = extractWikiEmbedSection(doc, '^arch-1');
  assert.equal(block.found, true);
  assert.equal(block.markdown, '架构正文段落');

  const missing = extractWikiEmbedSection(doc, '不存在的标题');
  assert.equal(missing.found, false);
});

test('图片嵌入识别与循环引用路径守卫正常工作', () => {
  assert.equal(isImageEmbedTarget('diagram.png'), true);
  assert.equal(isImageEmbedTarget('photo.WEBP'), true);
  assert.equal(isImageEmbedTarget('笔记名称'), false);

  const ancestors = new Set([normalizeEmbedPathKey('D:\\Vault\\A.md')]);
  assert.equal(hasEmbedCycle(ancestors, 'd:/vault/a.md'), true);
  assert.equal(hasEmbedCycle(ancestors, 'd:/vault/b.md'), false);
});

test('WYSIWYG 正确保护含 ![[...]] 的块并支持行内节点无损回写', () => {
  const doc = splitMarkdownDocument('![[目标笔记#章节]]\n\n普通段落');
  assert.equal(doc.blocks[0].editable, false);
  assert.equal(doc.blocks[1].editable, true);

  const serialized = serializeInlineNodes([
    elementNode('span', {
      class: 'wiki-embed',
      'data-wiki-embed': 'true',
      'data-wiki-target': '目标笔记',
      'data-wiki-anchor': '章节',
    }, [textNode('目标笔记 > 章节')]),
  ]);
  assert.equal(serialized, '![[目标笔记#章节]]');
});
