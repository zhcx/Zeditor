/**
 * imageResolver — 解析 CM6 Live Preview 中的本地相对/绝对图片路径，
 * 在桌面端（Tauri）自动转为可安全加载的 asset URL，同时保留远程与 data URL。
 */

const REMOTE_OR_DATA_RE = /^(?:https?:\/\/|data:image\/|asset:\/\/|blob:)/i;
const WINDOWS_ABS_RE = /^[a-zA-Z]:[\\/]/;

function normalizePosixSegments(raw: string): string {
  const parts = raw.split('/');
  const stack: string[] = [];
  const isDrive = /^[a-zA-Z]:$/.test(parts[0] ?? '');
  const isRoot = raw.startsWith('/');

  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i];
    if (i === 0 && isDrive) {
      stack.push(seg);
      continue;
    }
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > (isDrive ? 1 : 0)) {
        stack.pop();
      }
      continue;
    }
    stack.push(seg);
  }
  const joined = stack.join('/');
  return isRoot ? `/${joined}` : joined;
}

/**
 * 若 `src` 为本地路径（相对当前文档或绝对磁盘路径），返回归一化后的绝对磁盘路径；
 * 若为远程/data/asset URL 或无基路径可解析，则返回 `null`。
 */
export function resolveLocalImagePath(src: string, activeFilePath: string | null): string | null {
  const trimmed = src.trim();
  if (!trimmed || REMOTE_OR_DATA_RE.test(trimmed)) return null;
  // 去除 query / hash 片段
  const cleanPath = trimmed.split(/[?#]/)[0] ?? '';
  if (!cleanPath) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(cleanPath);
  } catch {
    decoded = cleanPath;
  }

  const slash = decoded.replace(/\\/g, '/');
  if (WINDOWS_ABS_RE.test(slash) || slash.startsWith('/')) {
    return normalizePosixSegments(slash);
  }

  if (!activeFilePath) return null;
  const activeSlash = activeFilePath.replace(/\\/g, '/');
  const lastSlash = activeSlash.lastIndexOf('/');
  if (lastSlash < 0) return null;
  const baseDir = activeSlash.slice(0, lastSlash);
  return normalizePosixSegments(`${baseDir}/${slash}`);
}

/**
 * 解析最终用于 `<img>` 的安全渲染地址。
 * 在桌面端注入 Tauri `convertFileSrc` 转换函数即可直接显示本地相对路径图片。
 */
export function resolveCm6ImageSrc(
  src: string,
  activeFilePath: string | null,
  convertLocalSrc?: (localPath: string) => string,
): string {
  const trimmed = src.trim();
  if (!trimmed || REMOTE_OR_DATA_RE.test(trimmed)) return trimmed;
  const localPath = resolveLocalImagePath(trimmed, activeFilePath);
  if (localPath && convertLocalSrc) {
    try {
      return convertLocalSrc(localPath);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}
