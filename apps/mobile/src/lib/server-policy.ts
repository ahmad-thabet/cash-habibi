import { normalizeServerUrl } from './server-url';

/**
 * #436: where the app may talk plain HTTP. HTTPS is always fine; HTTP is fine only to
 * hosts on the local network, and only when the user turned the toggle on. The toggle is
 * deliberately not persistent-per-server: it is one app-wide setting.
 *
 * The OS layer backs this up where it can: iOS keeps ATS on with only NSAllowsLocalNetworking
 * relaxed; Android needs usesCleartextTraffic for LAN IPs, so the public-HTTP block lives
 * here in code (decision recorded on milestone mobile-v0.1.0).
 */
export type HostClass = 'public' | 'private' | 'localhost' | 'local-name';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function classifyIpv4(host: string): HostClass | null {
  const m = IPV4.exec(host);
  if (!m) return null;
  const [a = 0, b = 0] = m.slice(1).map(Number);
  if (a > 255 || b > 255 || m.slice(1).some((o) => Number(o) > 255)) return 'public';
  if (a === 127) return 'localhost';
  if (a === 10 || a === 192 /* 192.168.x.x */ || a === 169) {
    if (a === 192 && b !== 168) return 'public';
    if (a === 169 && b !== 254) return 'public';
    return 'private';
  }
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  return 'public';
}

function classifyIpv6(host: string): HostClass {
  const h = host.toLowerCase();
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return 'localhost';
  // Unique local (fc00::/7) and link-local (fe80::/10) addresses.
  if (/^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h) || h.startsWith('fe80::'))
    return 'private';
  return 'public';
}

export function classifyHost(hostname: string): HostClass {
  let host = hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host === 'localhost' || host.endsWith('.localhost')) return 'localhost';
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan'))
    return 'local-name';
  if (host.includes(':')) return classifyIpv6(host);
  return classifyIpv4(host) ?? 'public';
}

export type PolicyResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'invalid' | 'public-http' | 'local-http-off' };

/** Normalizes the address and applies the cleartext policy. */
export function checkServerPolicy(raw: string, allowLocalHttp: boolean): PolicyResult {
  const url = normalizeServerUrl(raw);
  if (!url) return { ok: false, reason: 'invalid' };
  if (url.startsWith('https://')) return { ok: true, url };
  const host = new URL(url).hostname;
  const cls = classifyHost(host);
  if (cls === 'public') return { ok: false, reason: 'public-http' };
  if (!allowLocalHttp) return { ok: false, reason: 'local-http-off' };
  return { ok: true, url };
}
