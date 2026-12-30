import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptTyporaCssToZeditor,
  buildCombinedSnippetsCss,
  sanitizeCssSnippet,
} from '../src/utils/cssSnippets.ts';

test('sanitizeCssSnippet 阻断 @import、外链 URL、</style> 与遗留脚本属性', () => {
  const dirty = [
    '@import url("https://evil.example/a.css");',
    'body { background: url(https://evil.example/track.png); }',
    '.a { width: expression(alert(1)); }',
    '</style><script>alert(1)</script>',
    '.preview-document h1 { font-weight: 700; }',
  ].join('\n');

  const { css, warnings } = sanitizeCssSnippet(dirty);
  assert.ok(warnings.length >= 3);
  assert.doesNotMatch(css, /@import\s+url/i);
  assert.doesNotMatch(css, /evil\.example/i);
  assert.doesNotMatch(css, /expression\s*\(/i);
  assert.doesNotMatch(css, /<\/style/i);
  assert.match(css, /\.preview-document h1 \{ font-weight: 700; \}/);
});

test('adaptTyporaCssToZeditor 自动把 Typora #write 选择器映射为 Zeditor 画布', () => {
  const typora = '#write { max-width: 860px; }\n#write h1 { font-size: 2.2em; }';
  const res = adaptTyporaCssToZeditor(typora);
  assert.equal(res.adapted, true);
  assert.doesNotMatch(res.css, /#write\b/);
  assert.match(res.css, /:is\(\.preview-document\.markdown-body, \.wysiwyg-document\)/);
});

test('buildCombinedSnippetsCss 仅合并已启用片段', () => {
  const combined = buildCombinedSnippetsCss([
    { id: '1', name: '启用项', enabled: true, css: 'p { line-height: 1.8; }', updatedAt: 1 },
    { id: '2', name: '停用项', enabled: false, css: 'p { color: red; }', updatedAt: 2 },
  ]);
  assert.match(combined, /line-height: 1\.8/);
  assert.doesNotMatch(combined, /color: red/);
});
