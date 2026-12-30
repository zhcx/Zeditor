import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRagPromptContext,
  chunkMarkdownByHeadings,
  rankCandidateNotes,
  rankRagPassages,
  tokenizeForRag,
} from '../src/utils/knowledgeRag.ts';
import { parseNoteMetadata } from '../src/utils/metadataIndex.ts';

test('tokenizeForRag 同时切分中文 bigram 与英文词元', () => {
  const tokens = tokenizeForRag('Zeditor 支持本地知识库 RAG 检索');
  assert.ok(tokens.includes('zeditor'));
  assert.ok(tokens.includes('rag'));
  assert.ok(tokens.includes('知识'));
  assert.ok(tokens.includes('识库'));
  assert.ok(tokens.includes('检索'));
});

test('chunkMarkdownByHeadings 按标题切块并准确保留 Frontmatter 后的绝对行号', () => {
  const src = [
    '---',
    'title: 架构手册',
    'tags: [架构]',
    '---',
    '# 概览',
    '系统采用 Tauri 与 Rust 构建。',
    '',
    '## 增量同步',
    '通过 SHA-256 校验与 mtime 实现秒级增量扫描。',
  ].join('\n');

  const chunks = chunkMarkdownByHeadings('/vault/arch.md', '架构手册', src, ['架构']);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].heading, '概览');
  assert.equal(chunks[0].startLine, 5);
  assert.equal(chunks[1].heading, '增量同步');
  assert.equal(chunks[1].startLine, 8);
});

test('BM25 检索精准召回匹配段落并生成带行号引用的提示词', () => {
  const doc1 = '# 同步设计\n\n## WebDAV 与 S3\n支持 SHA-256 去重与增量拉取。';
  const doc2 = '# 食谱记录\n\n## 番茄炒蛋\n放两个鸡蛋和一颗番茄。';
  const meta1 = parseNoteMetadata('/vault/sync.md', doc1);
  const meta2 = parseNoteMetadata('/vault/food.md', doc2);

  const candidates = rankCandidateNotes('SHA-256 增量拉取 WebDAV', [meta1, meta2]);
  assert.equal(candidates[0].path, '/vault/sync.md');

  const passages = [
    ...chunkMarkdownByHeadings(meta1.path, meta1.title, doc1, meta1.tags),
    ...chunkMarkdownByHeadings(meta2.path, meta2.title, doc2, meta2.tags),
  ];
  const citations = rankRagPassages('WebDAV 增量拉取', passages, 3);
  assert.equal(citations.length, 1);
  assert.equal(citations[0].path, '/vault/sync.md');
  assert.equal(citations[0].index, 1);
  const prompt = buildRagPromptContext(citations);
  assert.match(prompt, /\[1\] 《同步设计》/);
  assert.match(prompt, /第 3-4 行/);
});
