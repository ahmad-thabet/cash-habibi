import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { hostOf, isAllowed } from './egress-guard.js';

describe('egress guard', () => {
  it('allows loopback and unix sockets, blocks other hosts', () => {
    expect(isAllowed('127.0.0.1')).toBe(true);
    expect(isAllowed('localhost')).toBe(true);
    expect(isAllowed('::1')).toBe(true);
    expect(isAllowed(hostOf(['/tmp/a.sock']))).toBe(true);
    expect(isAllowed('example.org')).toBe(false);
    expect(isAllowed('203.0.113.9')).toBe(false);
  });
  it('refuses a real outbound connection before any packet is sent', async () => {
    const err = await new Promise<Error>((resolve) => {
      const s = net.connect({ host: '203.0.113.9', port: 80 });
      s.on('error', resolve);
    });
    expect(err.message).toMatch(/Egress blocked/);
  });
  it('still reaches a local server', async () => {
    const server = net.createServer((c) => c.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    const got = await new Promise<string>((resolve, reject) => {
      const s = net.connect({ host: '127.0.0.1', port });
      s.on('data', (d) => resolve(String(d)));
      s.on('error', reject);
    });
    server.close();
    expect(got).toBe('ok');
  });
});

describe('e2e server egress guard', () => {
  it('blocks outbound connections and allows loopback', async () => {
    const { execFileSync } = await import('node:child_process');
    const script = `
      import net from 'node:net';
      const t = (host) => new Promise((r) => {
        const s = net.connect({ host, port: 9 });
        s.on('error', (e) => r(e.message));
      });
      console.log(JSON.stringify([await t('203.0.113.9'), await t('127.0.0.1')]));`;
    const out = execFileSync(
      process.execPath,
      [
        '--import',
        new URL('../../../e2e/scripts/egress-guard.mjs', import.meta.url).pathname,
        '--input-type=module',
        '-e',
        script,
      ],
      { encoding: 'utf8' },
    );
    const [blocked, loop] = JSON.parse(out) as string[];
    expect(blocked).toMatch(/Egress blocked/);
    expect(loop).not.toMatch(/Egress blocked/);
  });
});
