import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('M1 Rust SQLite WAL + CJK FTS5 + notify engine is wired end-to-end', () => {
  const cargoToml = read('src-tauri/Cargo.toml');
  assert.match(cargoToml, /rusqlite\s*=\s*\{\s*version\s*=\s*"0\.32",\s*features\s*=\s*\["bundled"\]\s*\}/);
  assert.match(cargoToml, /notify\s*=\s*"7"/);

  const mainRs = read('src-tauri/src/main.rs');
  assert.match(mainRs, /mod knowledge_db;/);
  assert.match(mainRs, /knowledge_db::knowledge_db_sync/);
  assert.match(mainRs, /knowledge_db::knowledge_db_rag/);
  assert.match(mainRs, /knowledge_db::knowledge_db_search/);
  assert.match(mainRs, /knowledge_db::knowledge_db_stats/);
  assert.match(mainRs, /KnowledgeDbManager::new/);

  const knowledgeDbRs = read('src-tauri/src/knowledge_db.rs');
  assert.match(knowledgeDbRs, /journal_mode = WAL/);
  assert.match(knowledgeDbRs, /USING fts5/);
  assert.match(knowledgeDbRs, /zeditor-knowledge-delta/);
  assert.match(knowledgeDbRs, /fn tokenize_cjk_hybrid/);
  assert.match(knowledgeDbRs, /fn parse_search_query/);

  const ragService = read('src/services/knowledgeRag.ts');
  assert.match(ragService, /knowledge_db_rag/);

  const knowledgeStore = read('src/stores/knowledgeStore.ts');
  assert.match(knowledgeStore, /knowledge_db_sync/);

  const settingsPanel = read('src/components/Settings/KnowledgeSettingsPanel.tsx');
  assert.match(settingsPanel, /knowledge_db_stats/);
  assert.match(settingsPanel, /SQLite FTS5/);

  const appTsx = read('src/App.tsx');
  assert.match(appTsx, /zeditor-knowledge-delta/);

  const switcherTsx = read('src/components/DocumentSwitcher/DocumentSwitcher.tsx');
  assert.match(switcherTsx, /knowledge_db_search/);
  assert.match(switcherTsx, /知识库 FTS5 检索/);
});
