export function parseStoredStringArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function readStoredStringArray(key: string): string[] {
  try {
    return parseStoredStringArray(localStorage.getItem(key));
  } catch {
    return [];
  }
}

/** 工作区根目录写在 localStorage 的键，以及其变更事件名。 */
export const WORKSPACE_ROOTS_STORAGE_KEY = 'zeditor.workspace-roots';
export const WORKSPACE_ROOTS_CHANGED_EVENT = 'zeditor-workspace-roots-changed';

export function writeStoredStringArray(key: string, values: string[]): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(values));
    // 同标签页写入不会触发 storage 事件，组件无法感知根目录变化；
    // 这里在写入工作区根目录后派发一个自定义事件，供工作区相关视图订阅刷新。
    if (
      key === WORKSPACE_ROOTS_STORAGE_KEY
      && typeof window !== 'undefined'
      && typeof window.dispatchEvent === 'function'
      && typeof CustomEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent(WORKSPACE_ROOTS_CHANGED_EVENT));
    }
    return true;
  } catch {
    return false;
  }
}
