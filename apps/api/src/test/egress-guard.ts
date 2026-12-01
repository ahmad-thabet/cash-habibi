/**
 * Egress guard (#135): API tests may only open connections to loopback, a local socket, the test database host,
 * or hosts listed in EGRESS_ALLOW (comma separated, for a local double). Anything else throws before any packet
 * is sent, so a test can never reach the real internet (fonts, FX or price providers, webhooks, OIDC).
 * Loaded through vitest `setupFiles`.
 */
import net from 'node:net';

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i;

function allowedHosts(): Set<string> {
  const out = new Set<string>();
  for (const h of (process.env.EGRESS_ALLOW ?? '').split(','))
    if (h.trim()) out.add(h.trim().toLowerCase());
  try {
    if (process.env.TEST_DATABASE_URL) {
      const host = new URL(process.env.TEST_DATABASE_URL).hostname.toLowerCase();
      out.add(host);
      // The same database's direct (non-pooled) endpoint, which tests needing session locks use.
      out.add(host.replace('-pooler', ''));
    }
  } catch {
    /* an unparsable URL just adds nothing */
  }
  return out;
}

export function hostOf(rawArgs: unknown[]): string | undefined {
  // Node's net.connect passes its normalized arguments as one array: [[options, cb]].
  const args = Array.isArray(rawArgs[0]) ? (rawArgs[0] as unknown[]) : rawArgs;
  const a0 = args[0];
  if (a0 && typeof a0 === 'object' && !Array.isArray(a0)) {
    const o = a0 as { host?: string; path?: string; port?: number };
    if (o.path && !o.host) return undefined; // unix socket
    return o.host ?? 'localhost';
  }
  if (typeof a0 === 'string' && Number.isNaN(Number(a0))) return undefined; // a unix socket path
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

export function isAllowed(host: string | undefined): boolean {
  if (host === undefined) return true;
  const h = host.toLowerCase();
  return LOOPBACK.test(h) || allowedHosts().has(h);
}

const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function patched(this: net.Socket, ...args: unknown[]) {
  const host = hostOf(args);
  if (!isAllowed(host)) {
    const err = new Error(`Egress blocked: tests may not connect to ${host}. Use a local double.`);
    queueMicrotask(() => this.destroy(err));
    return this;
  }
  return (original as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;
