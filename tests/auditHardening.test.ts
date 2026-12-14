import test from 'node:test';
import assert from 'node:assert/strict';
import { isPathWithinScope } from '../src/utils/mcpTools.ts';
import { resolveFileIcon } from '../src/utils/fileIcon.ts';
import { resolveCodeLanguage, codeLanguageLabel } from '../src/utils/codeLanguages.ts';
import { parseFrontmatter, updateFrontmatter } from '../src/utils/frontmatter.ts';
import { filterKnowledgeNotes } from '../src/utils/knowledgeSearch.ts';
import { resolveLocalHref } from '../src/utils/linkPreview.ts';
import { applyWorkflowPatches } from '../src/utils/workflowEdits.ts';
import { colIndexToLetters, lettersToColIndex, parseCellRef, rangeCells } from '../src/utils/tableFormula.ts';
import { htmlToMarkdown } from '../src/utils/htmlToMarkdown.ts';
import { isRemoteMediaSource, videoPlatformEmbed, isPlatformPageUrl } from '../src/utils/media.ts';
import { isAllowedVideoEmbedUrl } from '../src/utils/safeHtml.ts';
import { extractGenieTarget } from '../src/utils/aiGenies.ts';
import { MetadataIndex, parseNoteMetadata } from '../src/utils/metadataIndex.ts';

test('mcpTools rejects drive-relative, untrimmed, web://, and case-mismatched POSIX paths', () => {
  assert.equal(isPathWithinScope('C:workspace\\file.md', ['C:\\workspace']), false);
  assert.equal(isPathWithinScope(' C:\\workspace\\file.md', ['C:\\workspace']), false);
  assert.equal(isPathWithinScope('web://C:\\workspace\\file.md', ['C:\\workspace']), false);
  assert.equal(isPathWithinScope('/home/user/VAULT/secret.md', ['/home/user/vault']), false);
  assert.equal(isPathWithinScope('/home/user/vault/note.md', ['/home/user/vault']), true);
  assert.equal(isPathWithinScope('C:\\WORKSPACE\\note.md', ['c:\\workspace']), true);
});

test('fileIcon and codeLanguages are immune to Object.prototype filenames', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'foo.constructor', 'bar.toString']) {
    const icon = resolveFileIcon(name);
    assert.equal(typeof icon.kind, 'string');
    assert.equal(typeof icon.shape, 'string');
    assert.equal(resolveCodeLanguage(name), 'markdown');
    assert.equal(codeLanguageLabel(name), null);
  }
});

test('frontmatter catches YAML alias bomb and preserves single BOM on update', () => {
  const bomb = [
    '---',
    'a: &a [1,2,3,4,5,6,7,8,9,10]',
    'b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a]',
    'c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b]',
    '---',
    'body',
  ].join('\n');
  const parsed = parseFrontmatter(bomb);
  assert.ok(parsed.errors.length > 0, 'alias bomb should report error instead of throwing');

  const withBom = '\uFEFF# Hello\n';
  const updated = updateFrontmatter(withBom, { title: 'Test' });
  assert.equal(updated.startsWith('\uFEFF---\n'), true);
  assert.equal((updated.match(/\uFEFF/g) || []).length, 1, 'should not duplicate BOM');
});

test('knowledgeSearch survives circular frontmatter objects without stack overflow', () => {
  const circular: Record<string, unknown> = { name: 'alpha' };
  circular.self = circular;
  const result = filterKnowledgeNotes([{
    path: '/vault/a.md',
    title: 'Alpha',
    aliases: [],
    tags: [],
    properties: circular,
    links: [],
    tasks: [],
    dates: [],
    searchText: '',
    modifiedAt: 0,
  }], 'alpha');
  assert.equal(result.length, 1);
});

test('linkPreview blocks UNC and protocol-relative URLs and handles invalid percent encoding', () => {
  assert.equal(resolveLocalHref('\\\\evil\\share\\doc.md', 'C:/vault/a.md'), null);
  assert.equal(resolveLocalHref('//evil/share/doc.md', 'C:/vault/a.md'), null);
  assert.equal(resolveLocalHref('file:///C:/vault/b.md'), 'C:/vault/b.md');
  assert.equal(resolveLocalHref('100%_report.md', 'C:/vault/a.md'), 'C:/vault/100%_report.md');
});

test('workflowEdits preserves version strings like 3.10 and leading zeros in with:', () => {
  const yaml = [
    'name: CI',
    'on: push',
    'jobs:',
    '  build:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/setup-python@v5',
    '        with:',
    '          python-version: "3.9"',
  ].join('\n');
  const res = applyWorkflowPatches(yaml, [
    { kind: 'with.set', jobId: 'build', stepIndex: 0, key: 'python-version', value: '3.10' },
    { kind: 'with.set', jobId: 'build', stepIndex: 0, key: 'code', value: '0123' },
  ]);
  assert.ok(res.source.includes('3.10'), '3.10 must not be coerced to 3.1');
  assert.ok(res.source.includes('0123'), '0123 must not lose leading zero');
});

test('tableFormula bounds huge cell references and avoids infinite loops', () => {
  assert.equal(colIndexToLetters(Number.POSITIVE_INFINITY), '');
  assert.equal(colIndexToLetters(-1), '');
  assert.equal(lettersToColIndex('A'.repeat(250)), null);
  assert.equal(parseCellRef('A999999999999'), null);
  assert.deepEqual(rangeCells({ from: { col: 0, row: 0 }, to: { col: 1000, row: 1000 } }), []);
});

test('htmlToMarkdown strips dangerous URL schemes and resists nested list ReDoS', () => {
  const md = htmlToMarkdown('<a href="javascript:alert(1)">click</a><img src="data:text/html,<script>1</script>" alt="pic">');
  assert.ok(!md.includes('javascript:'), 'javascript: href must be stripped');
  assert.ok(!md.includes('data:text/html'), 'data:text/html img must be stripped');

  const start = Date.now();
  const nasty = `<ul><li>${'- a '.repeat(40)}\nx</li></ul>`;
  htmlToMarkdown(nasty);
  assert.ok(Date.now() - start < 500, 'nested list conversion must run in linear time');
});

test('media and safeHtml enforce strict protocol and embed path allowlists', () => {
  assert.equal(isRemoteMediaSource('asset://localhost/etc/passwd'), false);
  assert.equal(videoPlatformEmbed('ftp://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(isPlatformPageUrl('javascript://www.bilibili.com/video/BV1xx411c7mD'), false);
  assert.equal(isAllowedVideoEmbedUrl('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), true);
  assert.equal(isAllowedVideoEmbedUrl('https://www.youtube-nocookie.com/redirect?q=https://evil.test'), false);
  assert.equal(isAllowedVideoEmbedUrl('https://user:pass@www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), false);
  assert.equal(isAllowedVideoEmbedUrl('https://player.bilibili.com/player.html?bvid=BV1xx411c7mD'), true);
  assert.equal(isAllowedVideoEmbedUrl('https://player.vimeo.com/video/123456'), true);
});

test('aiGenies splits paragraphs on Windows CRLF blank lines', () => {
  const doc = 'First paragraph\r\n\r\nSecond paragraph\r\n\r\nThird paragraph';
  const head = doc.indexOf('Second') + 2;
  const fakeView = {
    state: {
      doc: { length: doc.length, toString: () => doc },
      selection: { main: { from: head, to: head, empty: true } },
      sliceDoc: (from: number, to: number) => doc.slice(from, to),
    },
  };
  const target = extractGenieTarget(fakeView as never, 'block');
  assert.equal(target?.text, 'Second paragraph');
});

test('metadataIndex resolves slash and relative wiki links to .md notes', () => {
  const index = new MetadataIndex();
  index.upsert(parseNoteMetadata('/vault/sub/a.md', 'See [[../root-note]] and [[sub/b]]'));
  index.upsert(parseNoteMetadata('/vault/sub/b.md', '# B'));
  index.upsert(parseNoteMetadata('/vault/root-note.md', '# Root'));
  const unresolved = index.unresolvedLinks();
  assert.equal(unresolved.length, 0, 'both ../root-note and sub/b should resolve');
});
