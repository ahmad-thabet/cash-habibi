import { describe, expect, it } from 'vitest';

import { checkServerPolicy, classifyHost } from './server-policy';

describe('classifyHost', () => {
  const cases: Array<[string, string]> = [
    ['example.com', 'public'],
    ['ledger.example.co.uk', 'public'],
    ['8.8.8.8', 'public'],
    ['192.167.1.1', 'public'],
    ['172.32.0.1', 'public'],
    ['10.0.0.5', 'private'],
    ['172.16.3.4', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.20', 'private'],
    ['169.254.0.1', 'private'],
    ['localhost', 'localhost'],
    ['foo.localhost', 'localhost'],
    ['127.0.0.1', 'localhost'],
    ['127.5.5.5', 'localhost'],
    ['printer.local', 'local-name'],
    ['nas.internal', 'local-name'],
    ['router.lan', 'local-name'],
    ['::1', 'localhost'],
    ['[::1]', 'localhost'],
    ['fd00::1234', 'private'],
    ['fc12:abcd::1', 'private'],
    ['fe80::1', 'private'],
    ['[fe80::1]', 'private'],
    ['2001:4860:4860::8888', 'public'],
  ];
  it.each(cases)('%s is %s', (host, expected) => {
    expect(classifyHost(host)).toBe(expected);
  });
});

describe('checkServerPolicy', () => {
  it('accepts https to any host', () => {
    for (const input of ['example.com', 'https://ledger.example.com', '192.168.1.20', 'https://10.0.0.5:8443']) {
      const r = checkServerPolicy(input, false);
      expect(r).toEqual({ ok: true, url: expect.stringMatching(/^https:/) });
    }
  });

  it('rejects http to a public host even with the toggle on', () => {
    for (const input of ['http://example.com', 'http://8.8.8.8', 'http://[2001:4860:4860::8888]']) {
      expect(checkServerPolicy(input, true)).toEqual({ ok: false, reason: 'public-http' });
    }
  });

  it('allows http on local networks only with the toggle on', () => {
    for (const input of ['http://192.168.1.20', 'http://10.0.0.5:3000', 'http://localhost:8080', 'http://nas.local', 'http://[fe80::1]']) {
      expect(checkServerPolicy(input, false)).toEqual({ ok: false, reason: 'local-http-off' });
      expect(checkServerPolicy(input, true)).toEqual({ ok: true, url: expect.stringMatching(/^http:/) });
    }
  });

  it('rejects unusable addresses', () => {
    for (const input of ['', '   ', 'ftp://example.com', 'not a host', 'http://']) {
      expect(checkServerPolicy(input, true).ok).toBe(false);
    }
  });

  it('defaults to https and drops paths and credentials', () => {
    expect(checkServerPolicy('user:pw@example.com/some/path?q=1', false)).toEqual({
      ok: true,
      url: 'https://example.com',
    });
  });
});
