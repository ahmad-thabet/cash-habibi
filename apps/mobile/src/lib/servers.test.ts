import { describe, expect, it } from 'vitest';

import { createMemoryStore, storeKey } from './secure-store';
import { ServerStore } from './servers';

describe('storeKey', () => {
  it('keeps safe characters and encodes the rest', () => {
    expect(storeKey('plain-1.0_ok')).toBe('plain-1.0_ok');
    expect(storeKey('https://ledger.example.com:8443')).toBe(
      'https_3a_2f_2fledger.example.com_3a8443',
    );
  });
});

describe('ServerStore', () => {
  const url = 'https://ledger.example.com';

  it('saves, lists and updates servers most-recent first', async () => {
    const store = new ServerStore(createMemoryStore());
    expect(await store.list()).toEqual([]);
    await store.save(url);
    await store.save('https://other.example.com');
    const list = await store.list();
    expect(list.map((s) => s.url)).toEqual(['https://other.example.com', url]);
    // Saving the same URL again keeps one entry and refreshes its use time.
    await store.save(url);
    expect((await store.list()).map((s) => s.url)).toEqual([url, 'https://other.example.com']);
  });

  it('removes a server and its tokens together', async () => {
    const store = new ServerStore(createMemoryStore());
    await store.save(url);
    await store.saveTokens(url, { accessToken: 'a', refreshToken: 'r' });
    await store.remove(url);
    expect(await store.list()).toEqual([]);
    expect(await store.tokens(url)).toBeNull();
  });

  it('round-trips tokens and rejects malformed entries', async () => {
    const backing = createMemoryStore();
    const store = new ServerStore(backing);
    const tokens = { accessToken: 'a.b.c', refreshToken: 'xyz' };
    await store.saveTokens(url, tokens);
    expect(await store.tokens(url)).toEqual(tokens);
    await backing.setItem('servers.v1', '{not json');
    expect(await store.list()).toEqual([]);
    await store.saveTokens(url, tokens);
    await backing.setItem(`tokens.${storeKey(url)}`, '{"accessToken":1}');
    expect(await store.tokens(url)).toBeNull();
  });
});
