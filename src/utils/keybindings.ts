/**
 * keybindings — 统一命令快捷键注册表、归一化、冲突检测与用户覆盖合并。
 *
 * 不依赖 DOM，可直接由 node:test 加载测试。
 */

export type CommandCategory = '文件' | '视图' | '知识库' | 'AI 与工具';

export interface CommandDescriptor {
  id: string;
  title: string;
  category: CommandCategory;
  defaultShortcut: string;
}

export interface ResolvedCommandBinding extends CommandDescriptor {
  shortcut: string;
  customized: boolean;
}

export const DEFAULT_COMMANDS: readonly CommandDescriptor[] = [
  { id: 'file.new', title: '新建文档', category: '文件', defaultShortcut: 'Ctrl+N' },
  { id: 'file.save', title: '保存文档', category: '文件', defaultShortcut: 'Ctrl+S' },
  { id: 'file.closeTab', title: '关闭当前标签页', category: '文件', defaultShortcut: 'Ctrl+W' },
  { id: 'file.openSwitcher', title: '统一搜索与快捷命令', category: '文件', defaultShortcut: 'Ctrl+P' },
  { id: 'file.dailyNote', title: '打开或新建今日日记', category: '文件', defaultShortcut: 'Ctrl+Alt+D' },
  { id: 'file.toggleReadOnly', title: '切换文档只读锁', category: '文件', defaultShortcut: 'Ctrl+Alt+L' },
  { id: 'view.split', title: '切换源码对照视图', category: '视图', defaultShortcut: 'Ctrl+Alt+1' },
  { id: 'view.wysiwyg', title: '切换所见即所得视图', category: '视图', defaultShortcut: 'Ctrl+Alt+M' },
  { id: 'view.immersive', title: '沉浸阅读模式', category: '视图', defaultShortcut: 'Ctrl+Alt+R' },
  { id: 'view.zen', title: '沉浸写作模式', category: '视图', defaultShortcut: 'Ctrl+Alt+Z' },
  { id: 'view.toggleFocusMode', title: '切换聚焦写作模式', category: '视图', defaultShortcut: 'Ctrl+Alt+F' },
  { id: 'view.toggleTypewriter', title: '切换打字机模式', category: '视图', defaultShortcut: 'Ctrl+Alt+T' },
  { id: 'view.presentation', title: '演示模式（幻灯片）', category: '视图', defaultShortcut: 'Ctrl+Alt+P' },
  { id: 'knowledge.open', title: '打开知识库管理', category: '知识库', defaultShortcut: 'Ctrl+Shift+K' },
  { id: 'knowledge.checkLinks', title: '检查文档链接', category: '知识库', defaultShortcut: 'Ctrl+Alt+V' },
  { id: 'ai.palette', title: '打开 AI 指令面板', category: 'AI 与工具', defaultShortcut: 'Ctrl+J' },
  { id: 'ai.proofread', title: '校对当前文档', category: 'AI 与工具', defaultShortcut: 'Ctrl+Shift+E' },
  { id: 'edit.findInDoc', title: '在当前文档查找替换', category: 'AI 与工具', defaultShortcut: 'Ctrl+Shift+F' },
  { id: 'app.settings', title: '打开设置面板', category: 'AI 与工具', defaultShortcut: 'Ctrl+,' },
];

const MODIFIER_NAMES = new Set(['ctrl', 'control', 'cmd', 'command', 'meta', 'super', 'alt', 'option', 'shift']);

const SPECIAL_KEY_NAMES: Record<string, string> = {
  ' ': 'Space',
  spacebar: 'Space',
  space: 'Space',
  escape: 'Esc',
  esc: 'Esc',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
};

/** 归一化快捷键写法，统一修饰键顺序：`Ctrl+Alt+Shift+Key`；空串表示解绑。 */
export function normalizeShortcut(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const parts = trimmed
    .replace(/\s*\+\s*/g, '+')
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);

  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  let key = '';

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmd' || lower === 'command' || lower === 'meta' || lower === 'super') {
      hasCtrl = true;
    } else if (lower === 'alt' || lower === 'option') {
      hasAlt = true;
    } else if (lower === 'shift') {
      hasShift = true;
    } else if (SPECIAL_KEY_NAMES[lower]) {
      key = SPECIAL_KEY_NAMES[lower];
    } else if (/^f\d{1,2}$/i.test(part)) {
      key = part.toUpperCase();
    } else if (part.length === 1) {
      key = part.toUpperCase();
    } else {
      key = part;
    }
  }

  if (!key) return '';
  const tokens: string[] = [];
  if (hasCtrl) tokens.push('Ctrl');
  if (hasAlt) tokens.push('Alt');
  if (hasShift) tokens.push('Shift');
  tokens.push(key);
  return tokens.join('+');
}

export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** 将浏览器键盘事件转换为规范快捷键字符串；仅按修饰键时返回 null。 */
export function keyboardEventToShortcut(event: KeyEventLike): string | null {
  const rawKey = event.key;
  if (!rawKey) return null;
  const lower = rawKey.toLowerCase();
  if (MODIFIER_NAMES.has(lower)) return null;

  const tokens: string[] = [];
  if (event.ctrlKey || event.metaKey) tokens.push('Ctrl');
  if (event.altKey) tokens.push('Alt');
  if (event.shiftKey) tokens.push('Shift');

  const key = SPECIAL_KEY_NAMES[lower]
    ?? (/^f\d{1,2}$/i.test(rawKey) ? rawKey.toUpperCase() : rawKey.length === 1 ? rawKey.toUpperCase() : rawKey);
  tokens.push(key);
  return normalizeShortcut(tokens.join('+'));
}

/** 合并默认命令与用户覆盖，生成完整生效绑定列表。 */
export function resolveKeybindings(overrides?: Record<string, string> | null): ResolvedCommandBinding[] {
  const map = overrides ?? {};
  return DEFAULT_COMMANDS.map((cmd) => {
    const hasOverride = Object.prototype.hasOwnProperty.call(map, cmd.id);
    const shortcut = hasOverride ? normalizeShortcut(map[cmd.id] ?? '') : normalizeShortcut(cmd.defaultShortcut);
    return {
      ...cmd,
      shortcut,
      customized: hasOverride && shortcut !== normalizeShortcut(cmd.defaultShortcut),
    };
  });
}

/** 查询单个命令的当前生效快捷键。 */
export function getEffectiveShortcut(commandId: string, overrides?: Record<string, string> | null): string {
  const resolved = resolveKeybindings(overrides);
  return resolved.find((item) => item.id === commandId)?.shortcut ?? '';
}

/** 检测多个命令绑定到同一个快捷键的冲突集合。 */
export function findKeybindingConflicts(bindings: readonly ResolvedCommandBinding[]): Map<string, string[]> {
  const byShortcut = new Map<string, string[]>();
  for (const item of bindings) {
    if (!item.shortcut) continue;
    const list = byShortcut.get(item.shortcut) ?? [];
    list.push(item.id);
    byShortcut.set(item.shortcut, list);
  }
  const conflicts = new Map<string, string[]>();
  for (const [shortcut, ids] of byShortcut) {
    if (ids.length > 1) conflicts.set(shortcut, ids);
  }
  return conflicts;
}

/** 解析导入的快捷键 JSON（只接受已知命令 ID 且归一化快捷键）。 */
export function parseKeybindingsJson(raw: string): Record<string, string> {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('快捷键配置必须是 JSON 对象');
  }
  const knownIds = new Set(DEFAULT_COMMANDS.map((cmd) => cmd.id));
  const result: Record<string, string> = {};
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!knownIds.has(id)) continue;
    if (typeof value !== 'string') throw new Error(`命令 ${id} 的快捷键必须是字符串`);
    result[id] = normalizeShortcut(value);
  }
  return result;
}
