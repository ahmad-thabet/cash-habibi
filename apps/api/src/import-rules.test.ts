import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

const API = '/api/v1';

// Everything below is fake fixture data: invented payees, amounts and categories.
const HEADER = 'date,description,payee,amount';
const CSV = [
  HEADER,
  '2026-02-01,PO GROCER MKT,Corner Market,-25.00',
  '2026-02-02,MONTHLY SALARY,Acme Corp,1500.00',
  '2026-02-03,FAKEBUCKS STORE 7,Fakebucks,-4.50',
  '2026-02-04,RANDOM KIOSK,Kiosk,-9.99',
  '2026-02-05,VINTAGE FINDS,Flea Market,-14.00',
].join('\n');

function setupClient(env: TestEnv) {
  return client(env.app);
}

async function upload(env: TestEnv, c: ReturnType<typeof client>, accountId: string, file = CSV) {
  const boundary = '----t' + Math.random().toString(16).slice(2);
  const mapping = JSON.stringify({
    dateColumn: 'date',
    descriptionColumn: 'description',
    payeeColumn: 'payee',
    amountColumn: 'amount',
  });
  const parts = [
    `--${boundary}\r\nContent-Disposition: form-data; name="accountId"\r\n\r\n${accountId}\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="mapping"\r\n\r\n${mapping}\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fake-bank.csv"\r\nContent-Type: text/csv\r\n\r\n${file}\r\n--${boundary}--\r\n`,
  ];
  const token = await c.csrf();
  return env.app.inject({
    method: 'POST',
    url: `${API}/imports/preview`,
    payload: Buffer.from(parts.join(''), 'utf8'),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-csrf-token': token,
      cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
}

describe('import rules (#76)', () => {
  describe('enabled flag on', () => {
    let env: TestEnv;
    let c: ReturnType<typeof client>;
    let accountId: string;
    let groceries: { id: string };
    let salary: { id: string };
    let vintage: { id: string };

    const post = async (url: string, body?: unknown, status = 201) => {
      const r = await c.req('POST', `${API}${url}`, body);
      expect(r.statusCode, r.body).toBe(status);
      return r.json();
    };
    const patch = async (url: string, body: unknown, status = 200) => {
      const r = await c.req('PATCH', `${API}${url}`, body);
      expect(r.statusCode, r.body).toBe(status);
      return r.json();
    };
    const get = async (url: string, status = 200) => {
      const r = await c.req('GET', `${API}${url}`, undefined, { csrf: false });
      expect(r.statusCode, r.body).toBe(status);
      return r.json();
    };

    beforeAll(async () => {
      env = await createTestEnv({ IMPORT_RULES_ENABLED: 'true' });
      c = setupClient(env);
      expect(
        (
          await c.req('POST', `${API}/auth/setup`, {
            email: 'rules@example.com',
            password: 'correct horse battery',
            displayName: 'R',
            baseCurrency: 'JOD',
            timezone: 'Asia/Amman',
          })
        ).statusCode,
      ).toBe(201);
      const acc = await post('/accounts', {
        name: 'Fake Bank',
        type: 'checking',
        currency: 'JOD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      });
      accountId = acc.id;
      groceries = await post('/categories', { name: 'Fake Groceries', kind: 'expense' });
      salary = await post('/categories', { name: 'Fake Salary', kind: 'income' });
      vintage = await post('/categories', { name: 'Fake Vintage', kind: 'expense' });
    });
    afterAll(async () => env.close());

    it('validates rule creation', async () => {
      const base = {
        name: 'r',
        matchField: 'description',
        matchType: 'contains',
        pattern: 'x',
        categoryId: groceries.id,
      };
      expect(
        (await c.req('POST', `${API}/import-rules`, { ...base, matchType: 'regex' })).statusCode,
      ).toBe(400);
      expect(
        (await c.req('POST', `${API}/import-rules`, { ...base, matchField: 'notes' })).statusCode,
      ).toBe(400);
      expect(
        (await c.req('POST', `${API}/import-rules`, { ...base, pattern: '   ' })).statusCode,
      ).toBe(400);
      expect(
        (await c.req('POST', `${API}/import-rules`, { ...base, priority: -1 })).statusCode,
      ).toBe(400);
      expect(
        (await c.req('POST', `${API}/import-rules`, { ...base, categoryId: crypto.randomUUID() }))
          .statusCode,
      ).toBe(422);
    });

    it('CRUDs rules and rejects duplicates', async () => {
      const rule = await post('/import-rules', {
        name: 'Groceries',
        matchField: 'description',
        matchType: 'contains',
        pattern: 'grocer',
        priority: 10,
        categoryId: groceries.id,
      });
      expect(rule.id).toBeTruthy();
      expect(
        (
          await c.req('POST', `${API}/import-rules`, {
            name: 'Groceries',
            matchField: 'description',
            matchType: 'contains',
            pattern: 'other',
            categoryId: groceries.id,
          })
        ).statusCode,
      ).toBe(409);
      const updated = await patch(`/import-rules/${rule.id}`, { priority: 1, enabled: true });
      expect(updated.priority).toBe(1);
      expect((await get('/import-rules')).length).toBe(1);
      const gone = await c.req('DELETE', `${API}/import-rules/${rule.id}`);
      expect(gone.statusCode).toBe(204);
      expect((await get('/import-rules')).length).toBe(0);
      expect(
        (await c.req('GET', `${API}/import-rules/${rule.id}`, undefined, { csrf: false }))
          .statusCode,
      ).toBe(404);
    });

    it('rejects a rule pointing at an archived category', async () => {
      const cat = await post('/categories', { name: 'Fake Archived', kind: 'expense' });
      await patch(`/categories/${cat.id}`, { isArchived: true });
      expect(
        (
          await c.req('POST', `${API}/import-rules`, {
            name: 'archived rule',
            matchField: 'description',
            matchType: 'contains',
            pattern: 'x',
            categoryId: cat.id,
          })
        ).statusCode,
      ).toBe(409);
    });

    describe('preview and commit', () => {
      let ruleGrocer: { id: string };
      let ruleVintage: { id: string };

      beforeAll(async () => {
        // Priority order decides: grocer (1) beats the payee rule (50) on row 1.
        ruleGrocer = await post('/import-rules', {
          name: 'Groceries',
          matchField: 'description',
          matchType: 'contains',
          pattern: 'GROCER', // case-insensitive against lowercase CSV values too
          priority: 1,
          categoryId: groceries.id,
        });
        await post('/import-rules', {
          name: 'Corner Market payee',
          matchField: 'payee',
          matchType: 'equals',
          pattern: 'corner market',
          priority: 50,
          categoryId: vintage.id,
        });
        await post('/import-rules', {
          name: 'Salary',
          matchField: 'description',
          matchType: 'starts_with',
          pattern: 'monthly sal',
          priority: 5,
          categoryId: salary.id,
        });
        // Kind mismatch on a negative row -> skipped, surfaced.
        await post('/import-rules', {
          name: 'Fakebucks wrong kind',
          matchField: 'description',
          matchType: 'contains',
          pattern: 'fakebucks',
          priority: 1,
          categoryId: salary.id,
        });
        await post('/import-rules', {
          name: 'Fakebucks',
          matchField: 'description',
          matchType: 'contains',
          pattern: 'fakebucks',
          priority: 20,
          categoryId: groceries.id,
        });
        // Vintage rule whose category gets archived before the preview -> skipped, surfaced.
        ruleVintage = await post('/import-rules', {
          name: 'Vintage',
          matchField: 'description',
          matchType: 'contains',
          pattern: 'vintage',
          priority: 1,
          categoryId: vintage.id,
        });
        // A pattern with regex metacharacters must be literal: 'kiosk.+' matches nothing.
        await post('/import-rules', {
          name: 'Regex-shaped',
          matchField: 'description',
          matchType: 'contains',
          pattern: 'kiosk.+',
          priority: 1,
          categoryId: groceries.id,
        });
        await patch(`/categories/${vintage.id}`, { isArchived: true });
      });

      it('applies rules in preview without writing transactions', async () => {
        const res = await upload(env, c, accountId);
        expect(res.statusCode, res.body).toBe(200);
        const body = res.json();
        // Row 4 (FAKEBUCKS) first matches the wrong-kind rule (priority 1) -> skipped as a kind mismatch.
        expect(body.summary.rules).toEqual({
          matched: 2,
          unmatched: 1,
          skipped: 2,
          conflicting: 2,
        });
        const byLine = new Map(body.rows.map((r: { line: number }) => [r.line, r]));
        const ruleOf = (n: number) =>
          (
            byLine.get(n) as {
              rule?: { ruleStatus: string; categoryId: string | null; ruleSkipReason?: string };
            }
          ).rule;
        expect(ruleOf(2)).toMatchObject({
          ruleStatus: 'matched',
          categoryId: groceries.id,
          ruleId: ruleGrocer.id,
        });
        expect(ruleOf(3)).toMatchObject({ ruleStatus: 'matched', categoryId: salary.id });
        expect(ruleOf(4)).toMatchObject({ ruleStatus: 'skipped', categoryId: null });
        expect(ruleOf(4)?.ruleSkipReason).toMatch(/income category/);
        expect(ruleOf(5)).toMatchObject({ ruleStatus: 'unmatched', categoryId: null });
        expect(ruleOf(6)).toMatchObject({
          ruleStatus: 'skipped',
          categoryId: null,
          ruleId: ruleVintage.id,
        });
        expect(ruleOf(6)?.ruleSkipReason).toMatch(/archived/);
        // Preview must not write transactions.
        const txs = await get('/transactions');
        expect(txs.length ?? txs.items?.length ?? 0).toBe(0);
      });

      it('commit re-applies rules deterministically and respects overrides', async () => {
        // Preview (same file reuses the batch), then change the winning rule before commit.
        const res = await upload(env, c, accountId);
        const batch = res.json().batch;
        // Disable the wrong-kind rule between preview and commit: commit re-applies the rules,
        // so the good Fakebucks rule (priority 20) now wins instead of the preview's skip.
        const wrongKind = (await get('/import-rules')).find(
          (r: { name: string }) => r.name === 'Fakebucks wrong kind',
        );
        await patch(`/import-rules/${wrongKind.id}`, { enabled: false });
        const commit = await c.req('POST', `${API}/imports/${batch.id}/commit`, {
          overrides: { 5: groceries.id }, // explicit choice beats the rule engine (row 5 was unmatched)
        });
        expect(commit.statusCode, commit.body).toBe(200);
        const txs = await get('/transactions');
        const list = (txs.items ?? txs) as { description: string; categoryId: string | null }[];
        // Imported descriptions join the description and payee cells ("DESC Payee").
        const catOf = (d: string) => list.find((t) => t.description.startsWith(d))?.categoryId;
        expect(list.length).toBe(5);
        expect(catOf('PO GROCER MKT')).toBe(groceries.id);
        expect(catOf('MONTHLY SALARY')).toBe(salary.id);
        expect(catOf('FAKEBUCKS STORE 7')).toBe(groceries.id);
        expect(catOf('RANDOM KIOSK')).toBe(groceries.id); // user override
        expect(catOf('VINTAGE FINDS')).toBe(null); // archived-category rule skipped
      });

      it('rejects an override pointing at an archived or wrong-kind category', async () => {
        const res = await upload(
          env,
          c,
          accountId,
          [HEADER, '2026-03-01,HELLO SHOP,Shop,-3.00'].join('\n'),
        );
        expect(res.statusCode, res.body).toBe(200);
        const batch = res.json().batch;
        expect(
          (
            await c.req('POST', `${API}/imports/${batch.id}/commit`, {
              overrides: { 2: vintage.id },
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await c.req('POST', `${API}/imports/${batch.id}/commit`, {
              overrides: { 2: salary.id },
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await c.req('POST', `${API}/imports/${batch.id}/commit`, {
              overrides: { 2: crypto.randomUUID() },
            })
          ).statusCode,
        ).toBe(422);
      });
    });
  });

  describe('disabled flag leaves v1.5.0 behavior identical', () => {
    let env: TestEnv;
    let c: ReturnType<typeof client>;
    let accountId: string;

    beforeAll(async () => {
      env = await createTestEnv({ IMPORT_RULES_ENABLED: 'false' });
      c = setupClient(env);
      expect(
        (
          await c.req('POST', `${API}/auth/setup`, {
            email: 'norules@example.com',
            password: 'correct horse battery',
            displayName: 'N',
            baseCurrency: 'JOD',
            timezone: 'Asia/Amman',
          })
        ).statusCode,
      ).toBe(201);
      const acc = await c.req('POST', `${API}/accounts`, {
        name: 'Fake Bank',
        type: 'checking',
        currency: 'JOD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      });
      accountId = acc.json().id;
    });
    afterAll(async () => env.close());

    it('has no rule endpoints', async () => {
      expect(
        (await c.req('GET', `${API}/import-rules`, undefined, { csrf: false })).statusCode,
      ).toBe(404);
      expect(
        (
          await c.req('POST', `${API}/import-rules`, {
            name: 'x',
            matchField: 'description',
            matchType: 'contains',
            pattern: 'x',
            categoryId: crypto.randomUUID(),
          })
        ).statusCode,
      ).toBe(404);
    });

    it('previews and commits with no rule fields and no categories', async () => {
      const res = await upload(env, c, accountId);
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json();
      expect(body.summary.rules).toBeUndefined();
      expect(body.rows.every((r: { rule?: unknown }) => r.rule === undefined)).toBe(true);
      const commit = await c.req('POST', `${API}/imports/${body.batch.id}/commit`);
      expect(commit.statusCode, commit.body).toBe(200);
    });
  });

  it('is on by default when the flag is not set (#95)', async () => {
    const env = await createTestEnv();
    try {
      const c = setupClient(env);
      expect(
        (
          await c.req('POST', `${API}/auth/setup`, {
            email: 'default@example.com',
            password: 'correct horse battery',
            displayName: 'D',
            baseCurrency: 'JOD',
            timezone: 'Asia/Amman',
          })
        ).statusCode,
      ).toBe(201);
      const r = await c.req('GET', `${API}/import-rules`, undefined, { csrf: false });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual([]);
    } finally {
      await env.close();
    }
  });
});
