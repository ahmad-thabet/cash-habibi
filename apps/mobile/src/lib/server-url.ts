/**
 * Normalizes a typed server address to a plain origin (scheme + host + port).
 * Adds https:// when no scheme is given, drops any path, query, hash and credentials,
 * and returns null for anything that is not a usable http(s) URL.
 */
export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!url.host) return null;
  return `${url.protocol}//${url.host}`;
}
