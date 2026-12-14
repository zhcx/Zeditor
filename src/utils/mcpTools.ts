/**
 * MCP 工具执行的纯函数：文档 revision 令牌与路径范围校验。
 * 保持零依赖，便于 node:test 直接加载。
 */

/** revision 令牌 = 长度 + FNV-1a 哈希十六进制；document_write 据此做 STALE 检测。 */
export function computeDocumentRevision(content: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${content.length}:${(hash >>> 0).toString(16)}`;
}

const normalizePath = (path: string): string => {
  if (!path || path !== path.trim()) return '';
  if (/^web:\/\//i.test(path)) return '';
  const unified = path.replace(/\//g, '\\');
  // 拒绝 Windows 驱动器相对路径（如 C:foo.md），避免调用方按盘符 CWD 解析发生范围逃逸。
  if (/^[a-z]:(?!\\)/i.test(unified)) return '';
  // 词法归约 `.` 与 `..` 段，阻止 `D:\ws\..\..\secret.txt` 通过前缀校验。
  const isUnc = unified.startsWith('\\\\');
  const driveMatch = /^[a-z]:\\/i.exec(unified);
  const isWindowsRoot = isUnc || Boolean(driveMatch);
  const rootPrefix = isUnc ? '\\\\' : driveMatch ? `${driveMatch[0].toLowerCase()}` : unified.startsWith('\\') ? '\\' : '';
  const remainder = isUnc
    ? unified.slice(2)
    : driveMatch
      ? unified.slice(3).replace(/^\\+/, '')
      : unified.replace(/^\\+/, '');
  const parts: string[] = [];
  for (const segment of remainder.split('\\')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!rootPrefix) {
        parts.push('..');
      }
      continue;
    }
    parts.push(segment);
  }
  const joined = `${rootPrefix}${parts.join('\\')}`;
  const trimmed = joined.endsWith('\\') && joined.length > 3 ? joined.slice(0, -1) : joined;
  // 仅 Windows/UNC 路径折叠大小写，保留 POSIX 大小写敏感语义。
  return isWindowsRoot ? trimmed.toLowerCase() : trimmed;
};

/**
 * 判断 filePath 是否位于允许范围内（已打开的工作区根 / 已打开文档所在目录）。
 * 对齐 VMark 的路径范围约束：范围外的 open / save_as 以 INVALID_PATH 拒绝。
 */
export function isPathWithinScope(filePath: string, scopeRoots: string[]): boolean {
  const target = normalizePath(filePath);
  if (!target) return false;
  return scopeRoots.some((root) => {
    const normalizedRoot = normalizePath(root);
    if (!normalizedRoot) return false;
    // 盘符根（c:\）或 POSIX 根（\）的子路径直接以根开头；普通根需加分隔符防止 notes2 误匹配 notes。
    const prefix = normalizedRoot.endsWith('\\') ? normalizedRoot : `${normalizedRoot}\\`;
    return target === normalizedRoot || target.startsWith(prefix);
  });
}

/** 结构化错误信封（领域错误，与 VMark 的错误形态对齐）。 */
export function mcpError(code: string, message: string, extra?: Record<string, unknown>): Record<string, unknown> {
  return { error: code, message, ...extra };
}
