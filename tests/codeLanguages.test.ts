import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CODE_LANGUAGE_IDS, codeLanguageLabel, isCodeFile, resolveCodeLanguage } from '../src/utils/codeLanguages.ts';
import { DIRECTLY_EDITABLE_EXTENSIONS } from '../src/utils/documentFormats.ts';

function read(path: string): string {
  return fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

test('maps common source extensions to Monaco language ids', () => {
  const cases: Array<[string, string]> = [
    ['src/main.ts', 'typescript'],
    ['Component.tsx', 'typescript'],
    ['api.mjs', 'javascript'],
    ['index.jsx', 'javascript'],
    ['app.py', 'python'],
    ['main.rs', 'rust'],
    ['server.go', 'go'],
    ['Main.java', 'java'],
    ['model.cpp', 'cpp'],
    ['util.h', 'cpp'],
    ['AppDelegate.m', 'objective-c'],
    ['script.pl', 'perl'],
    ['analysis.r', 'r'],
    ['query.sql', 'sql'],
    ['style.scss', 'scss'],
    ['page.vue', 'html'],
    ['data.json', 'json'],
    ['tsconfig.jsonc', 'json'],
    ['config.yaml', 'yaml'],
    ['settings.toml', 'ini'],
  ];
  for (const [path, expected] of cases) {
    assert.equal(resolveCodeLanguage(path), expected, path);
  }
});

test('keeps markdown and plain-text documents on their original mode', () => {
  assert.equal(resolveCodeLanguage('notes.md'), 'markdown');
  assert.equal(resolveCodeLanguage('README.markdown'), 'markdown');
  assert.equal(resolveCodeLanguage('book.mdx'), 'mdx');
  assert.equal(resolveCodeLanguage('readme.txt'), 'markdown');
  assert.equal(resolveCodeLanguage('app.log'), 'markdown');
  assert.equal(resolveCodeLanguage('no-extension'), 'markdown');
  assert.equal(resolveCodeLanguage(null), 'markdown');
  assert.equal(resolveCodeLanguage(undefined), 'markdown');
  assert.equal(resolveCodeLanguage('image.png'), 'markdown');
});

test('recognizes exact filenames and dotfiles', () => {
  assert.equal(resolveCodeLanguage('Dockerfile'), 'dockerfile');
  assert.equal(resolveCodeLanguage('a/b/Dockerfile.dev'), 'dockerfile');
  assert.equal(resolveCodeLanguage('Makefile'), 'shell');
  assert.equal(resolveCodeLanguage('makefile.win'), 'shell');
  assert.equal(resolveCodeLanguage('.env'), 'ini');
  assert.equal(resolveCodeLanguage('.env.local'), 'ini');
  assert.equal(resolveCodeLanguage('.gitignore'), 'ini');
});

test('handles windows paths and mixed case', () => {
  assert.equal(resolveCodeLanguage('D:\\repo\\src\\App.TSX'), 'typescript');
  assert.equal(resolveCodeLanguage('C:\\proj\\Script.PS1'), 'powershell');
});

test('isCodeFile distinguishes pure code/config files from markdown and mdx', () => {
  assert.equal(isCodeFile('main.ts'), true);
  assert.equal(isCodeFile('query.sql'), true);
  assert.equal(isCodeFile('tsconfig.jsonc'), true);
  assert.equal(isCodeFile('notes.md'), false);
  assert.equal(isCodeFile('book.mdx'), false);
  assert.equal(isCodeFile('readme.txt'), false);
  assert.equal(isCodeFile(null), false);
});

test('codeLanguageLabel returns concise display names only for code files', () => {
  assert.equal(codeLanguageLabel('src/app.tsx'), 'TSX');
  assert.equal(codeLanguageLabel('main.rs'), 'Rust');
  assert.equal(codeLanguageLabel('Cargo.toml'), 'TOML');
  assert.equal(codeLanguageLabel('tsconfig.jsonc'), 'JSONC');
  assert.equal(codeLanguageLabel('Makefile'), 'Makefile');
  assert.equal(codeLanguageLabel('.env.local'), 'Env');
  assert.equal(codeLanguageLabel('notes.md'), null);
  assert.equal(codeLanguageLabel('book.mdx'), null);
  assert.equal(codeLanguageLabel(null), null);
});

test('resolved ids are limited to the loaded Monaco language set', () => {
  for (const path of ['a.ts', 'a.py', 'a.rs', 'a.json', 'Dockerfile', '.env', 'a.md', 'a.unknown']) {
    assert.ok(CODE_LANGUAGE_IDS.includes(resolveCodeLanguage(path)), path);
  }
});

test('both primary and secondary Monaco entry points register all code languages', () => {
  const shared = read('src/components/Editor/monacoLanguages.ts');
  for (const id of CODE_LANGUAGE_IDS) {
    if (id === 'json' || id === 'plaintext') continue;
    assert.match(shared, new RegExp(`basic-languages/${id}/${id}\\.contribution\\.js`), `missing contribution for ${id}`);
  }
  assert.match(shared, /setMonarchTokensProvider\('json'/);
  assert.match(shared, /setLanguageConfiguration\('json'/);

  const editor = read('src/components/Editor/Editor.tsx');
  assert.match(editor, /registerCustomMonacoLanguages\(monaco\)/);
  assert.match(editor, /\[activeTabId,\s*activeTabPath\]/);
  assert.match(editor, /isCurrentCodeFile\(\)/);

  const setup = read('src/components/Editor/monacoApiSetup.ts');
  assert.match(setup, /registerCustomMonacoLanguages\(monaco\)/);
});

test('secondary editor applies registered theme and syncs language after ready', () => {
  const secondary = read('src/components/Editor/SecondaryEditor.tsx');
  assert.match(secondary, /ensureMonacoTheme\(monaco,/);
  assert.match(secondary, /\[content,\s*path,\s*tabId,\s*ready\]/);
});

test('markdown indent guides disable themselves on code models and react to language changes', () => {
  const guides = read('src/components/Editor/markdownIndentGuides.ts');
  assert.match(guides, /onDidChangeModelLanguage\(refresh\)/);
  assert.match(guides, /languageId === 'markdown' \|\| languageId === 'mdx'/);
});

test('openable extensions and workspace file filter include aligned code formats', () => {
  const editable = new Set<string>(DIRECTLY_EDITABLE_EXTENSIONS);
  const rust = read('src-tauri/src/commands.rs');
  for (const ext of ['jsonc', 'xsd', 'xsl', 'html', 'htm', 'xhtml', 'm', 'mm', 'pl', 'pm', 'r']) {
    assert.ok(editable.has(ext), `DIRECTLY_EDITABLE_EXTENSIONS missing ${ext}`);
    assert.match(rust, new RegExp(`"${ext}"`), `commands.rs is_workspace_file missing ${ext}`);
  }
});
