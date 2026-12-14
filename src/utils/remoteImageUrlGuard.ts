/**
 * 远程图片 URL 的 SSRF 前置校验（纯函数，便于在 node:test 里直接单测）。
 *
 * 只做字面量与主机名层面的快速拦截；真正的兜底在 Rust 出口
 * （commands::fetch_remote_image：DNS 解析后钉住 IP + 重定向逐跳校验）。
 */

export const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

export function isBlockedIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1, 5).map(Number);
  if (octets.some(part => part > 255)) return true;
  const [a, b] = octets;
  return (
    a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224
  );
}

export function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host.includes(':')) return false;
  if (host === '::1' || host === '::') return true;
  if (host.startsWith('::ffff:')) return true; // IPv4-mapped
  return /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.includes('%');
}

export function isBlockedRemoteHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, '');
  if (!normalized) return true;
  return (
    normalized === 'localhost'
    || BLOCKED_HOSTNAME_SUFFIXES.some(suffix => normalized.endsWith(suffix))
    || isBlockedIpv4(normalized)
    || isBlockedIpv6(normalized)
  );
}

export function assertSafeRemoteImageUrl(source: string): URL {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    throw new Error('远程图片地址无效。');
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') throw new Error('远程图片仅支持 http/https 地址。');
  if (url.username || url.password) throw new Error('远程图片地址不允许包含用户信息。');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) throw new Error('远程图片地址缺少主机名。');
  if (isBlockedRemoteHost(host)) throw new Error('已拒绝访问本地/内网远程图片地址。');
  return url;
}
