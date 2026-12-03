import { describe, expect, it } from 'vitest';

import { normalizeServerUrl } from './server-url';

describe('normalizeServerUrl', () => {
  const cases: Array<[string, string | null]> = [
    // bare host gets https
    ['demo.example.com', 'https://demo.example.com'],
    ['demo.example.com:8443', 'https://demo.example.com:8443'],
    // scheme kept, path/query/hash and trailing slash dropped
    ['https://demo.example.com/', 'https://demo.example.com'],
    ['https://demo.example.com/api/v1', 'https://demo.example.com'],
    ['https://demo.example.com/healthz?x=1#frag', 'https://demo.example.com'],
    // whitespace and case
    ['  https://Demo.Example.COM/Path  ', 'https://demo.example.com'],
    ['HTTPS://demo.example.com', 'https://demo.example.com'],
    // local network addresses
    ['http://192.168.1.10:8080', 'http://192.168.1.10:8080'],
    ['http://raspberrypi.local', 'http://raspberrypi.local'],
    ['http://[fd00::1]:9000', 'http://[fd00::1]:9000'],
    ['localhost:3000', 'https://localhost:3000'],
    // credentials are dropped
    ['https://user:pass@demo.example.com', 'https://demo.example.com'],
    // rejected
    ['', null],
    ['   ', null],
    ['ftp://demo.example.com', null],
    ['not a url with spaces', null],
    ['https://', null],
  ];

  it.each(cases)('%s -> %s', (input, expected) => {
    expect(normalizeServerUrl(input)).toBe(expected);
  });
});
