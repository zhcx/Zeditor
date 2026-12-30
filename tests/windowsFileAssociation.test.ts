import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

test('Windows bundles register Markdown, text and code files', () => {
  const config = JSON.parse(read('src-tauri/tauri.conf.json'))
  const windowsConfig = JSON.parse(read('src-tauri/tauri.windows.conf.json'))
  const byName = (name: string) =>
    config.bundle.fileAssociations?.find((item: { name?: string }) => item.name === name)

  const markdown = byName('Zeditor.Markdown')
  assert.deepEqual(markdown?.ext, ['md', 'markdown', 'mdx'])
  assert.equal(markdown?.description, 'Markdown Document')

  const text = byName('Zeditor.Text')
  assert.ok(text, 'text association should be declared')
  for (const ext of ['txt', 'text', 'log', 'diff', 'patch', 'csv', 'tsv']) {
    assert.ok(text.ext.includes(ext), `text association should include .${ext}`)
  }

  const code = byName('Zeditor.Code')
  assert.ok(code, 'code association should be declared')
  for (const ext of ['ts', 'tsx', 'js', 'py', 'rs', 'go', 'json', 'yaml', 'css', 'html', 'sql', 'cpp']) {
    assert.ok(code.ext.includes(ext), `code association should include .${ext}`)
  }

  // 可执行脚本不能进入「默认打开方式」：双击 .bat/.cmd/.ps1 必须仍交给系统脚本宿主。
  const script = byName('Zeditor.Script')
  assert.ok(script, 'script association should be declared')
  for (const ext of ['sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1', 'vbs', 'wsf']) {
    assert.ok(script.ext.includes(ext), `script association should include .${ext}`)
    assert.ok(!code.ext.includes(ext), `.${ext} must not stay in the default code association`)
  }
  assert.equal(script.rank, 'Alternate')
  assert.equal(script.role, 'Viewer')

  const canvas = byName('Zeditor.Canvas')
  assert.deepEqual(canvas?.ext, ['canvas'])

  const iconEntries = [
    { progId: 'Zeditor.Markdown', icon: 'markdown-file.ico', componentRef: 'MarkdownFileAssociationIcon' },
    { progId: 'Zeditor.Text', icon: 'text-file.ico', componentRef: 'TextFileAssociationIcon' },
    { progId: 'Zeditor.Code', icon: 'code-file.ico', componentRef: 'CodeFileAssociationIcon' },
    { progId: 'Zeditor.Script', icon: 'script-file.ico', componentRef: 'ScriptFileAssociationIcon' },
    { progId: 'Zeditor.Canvas', icon: 'canvas-file.ico', componentRef: 'CanvasFileAssociationIcon' },
  ]

  assert.match(windowsConfig.bundle.windows.nsis.installerHooks, /markdown-file-association\.nsh$/)
  assert.match(windowsConfig.bundle.windows.wix.fragmentPaths[0], /markdown-file-association\.wxs$/)

  const hooks = read('src-tauri/windows/markdown-file-association.nsh')
  const wix = read('src-tauri/windows/markdown-file-association.wxs')
  assert.match(hooks, /UPDATEFILEASSOC/)

  for (const entry of iconEntries) {
    assert.ok(existsSync(`src-tauri/icons/${entry.icon}`), `missing ${entry.icon}`)
    assert.ok(windowsConfig.bundle.resources.includes(`icons/${entry.icon}`), `unbundled ${entry.icon}`)
    assert.ok(windowsConfig.bundle.windows.wix.componentRefs.includes(entry.componentRef), `missing WiX ref ${entry.componentRef}`)
    assert.match(hooks, new RegExp(`${entry.progId.replace('.', '\\.')}\\\\DefaultIcon`))
    assert.match(hooks, new RegExp(entry.icon.replace('.', '\\.')))
    assert.match(wix, new RegExp(`${entry.progId.replace('.', '\\.')}\\\\DefaultIcon`))
    assert.match(wix, new RegExp(`${entry.icon.replace('.', '\\.')},0`))
  }
})

test('desktop startup and later launches forward supported paths to the editor', () => {
  const cargo = read('src-tauri/Cargo.toml')
  const main = read('src-tauri/src/main.rs')
  const app = read('src/App.tsx')

  assert.match(cargo, /tauri-plugin-single-instance/)
  assert.match(main, /take_pending_open_files/)
  assert.match(main, /enqueue_open_files/)
  assert.match(main, /tauri_plugin_single_instance::init/)
  assert.match(main, /open-files/)
  // 打开方式/双击传入的代码文件必须被后端放行，而不是只接受 md/txt。
  assert.match(main, /OPENABLE_TEXT_EXTENSIONS/)
  assert.match(main, /"py"/)
  assert.match(main, /"rs"/)
  assert.match(main, /"ts"/)
  assert.match(app, /take_pending_open_files/)
  assert.match(app, /listen<string\[\]>\('open-files'/)
})
