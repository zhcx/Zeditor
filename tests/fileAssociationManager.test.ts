import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

test('文件关联管理：设置页可选择关联分组并调用后端命令', () => {
  const panel = read('src/components/Settings/SettingsPanel.tsx')
  const component = read('src/components/Settings/FileAssociationSettings.tsx')

  assert.match(panel, /FileAssociationSettings/)
  assert.match(panel, /file_associations/)
  assert.match(component, /get_file_association_settings/)
  assert.match(component, /set_file_association_group_enabled/)
  assert.match(component, /recommendedDefault/)
})

test('文件关联后端命令已注册，脚本分组不再占用 Code 的默认打开方式', () => {
  const main = read('src-tauri/src/main.rs')
  const module = read('src-tauri/src/file_associations.rs')
  const config = JSON.parse(read('src-tauri/tauri.conf.json'))
  const groups = config.bundle.fileAssociations as Array<{ name: string; ext: string[]; rank?: string; role?: string }>

  assert.match(main, /mod file_associations;/)
  assert.match(main, /file_associations::get_file_association_settings/)
  assert.match(main, /file_associations::set_file_association_group_enabled/)
  assert.match(module, /pub fn get_file_association_settings/)
  assert.match(module, /pub fn set_file_association_group_enabled/)

  const script = groups.find((group) => group.name === 'Zeditor.Script')
  assert.ok(script)
  assert.equal(script.rank, 'Alternate')
  assert.equal(script.role, 'Viewer')
  assert.ok(script.ext.includes('bat') && script.ext.includes('ps1'))

  const code = groups.find((group) => group.name === 'Zeditor.Code')
  assert.ok(code)
  assert.ok(!code.ext.includes('bat') && !code.ext.includes('ps1'))
})

test('Windows 安装钩子在 APP_ASSOCIATE 后还原脚本默认值并保留 OpenWithProgids', () => {
  const hooks = read('src-tauri/windows/markdown-file-association.nsh')
  assert.match(hooks, /ZEDITOR_FIX_SCRIPT_ASSOCIATIONS/)
  assert.match(hooks, /ZEDITOR_RESTORE_SCRIPT_ASSOCIATION/)
  assert.match(hooks, /OpenWithProgids/)
  assert.match(hooks, /Zeditor\.Script_backup/)
  assert.match(hooks, /"bat" "batfile"/)
  assert.match(hooks, /"ps1" "Microsoft\.PowerShellScript\.1"/)
  assert.match(hooks, /UPDATEFILEASSOC/)
})
