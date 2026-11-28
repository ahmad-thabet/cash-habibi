import { spawn } from 'node:child_process';
import fs from 'node:fs';
const B = 'http://localhost:3100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('node', ['apps/api/dist/main.js'], {
  cwd: process.env.HOME + '/ptf',
  env: {
    ...process.env,
    PORT: '3100',
    ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
    WEB_DIST: process.env.HOME + '/ptf/apps/web/dist',
    SESSION_COOKIE_SECURE: 'false',
    ATTACHMENTS_DIR: '/tmp/att',
    APP_ORIGIN: B,
  },
  stdio: 'inherit',
});
for (let i = 0; i < 40; i++) {
  try {
    if ((await fetch(B + '/healthz')).ok) break;
  } catch {}
  await sleep(500);
}
let cookies = '';
const call = async (method, path, body) => {
  const h = { 'content-type': 'application/json', cookie: cookies };
  if (method !== 'GET') {
    const r = await fetch(B + '/api/v1/auth/csrf', { headers: { cookie: cookies } });
    const sc = r.headers.getSetCookie();
    if (sc.length)
      cookies = [
        ...new Set([...cookies.split('; ').filter(Boolean), ...sc.map((c) => c.split(';')[0])]),
      ].join('; ');
    h.cookie = cookies;
    h['x-csrf-token'] = (await r.json()).csrfToken;
  }
  const r = await fetch(B + '/api/v1' + path, {
    method,
    headers: h,
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.getSetCookie();
  if (sc.length) {
    const m = new Map(
      cookies
        .split('; ')
        .filter(Boolean)
        .map((c) => c.split('=')),
    );
    for (const c of sc) {
      const [k, v] = c.split(';')[0].split('=');
      m.set(k, v);
    }
    cookies = [...m].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  return r.status === 204 ? null : r.json();
};
await call('POST', '/auth/setup', {
  email: 'r@example.com',
  password: 'correct horse battery',
  displayName: 'R',
  baseCurrency: 'USD',
  timezone: 'Asia/Amman',
});
const acc = await call('POST', '/accounts', {
  name: 'حساب جاري طويل الاسم للاختبار',
  type: 'checking',
  currency: 'USD',
  openingBalance: '123456789',
  openingDate: '2026-01-01',
});
await call('POST', '/transactions', {
  accountId: acc.id,
  amount: '-1234567',
  postedDate: '2026-02-01',
  description: 'A very long transaction description to test wrapping in right to left layout',
});
await call('POST', '/scheduled-payments', {
  name: 'Rent',
  direction: 'expense',
  amount: '50000',
  currency: 'USD',
  frequency: 'monthly',
  startDate: new Date().toISOString().slice(0, 10),
  accountId: acc.id,
});
const sid = cookies.split('; ').map((c) => c.split('='));
// chrome via CDP
const chrome = spawn(
  'google-chrome',
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--remote-debugging-port=9333',
    '--window-size=390,844',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
let ws;
for (let i = 0; i < 40; i++) {
  try {
    const t = await (await fetch('http://localhost:9333/json')).json();
    const pg = t.find((x) => x.type === 'page');
    if (pg) {
      ws = new WebSocket(pg.webSocketDebuggerUrl);
      break;
    }
  } catch {}
  await sleep(300);
}
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pend = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) {
    pend.get(d.id)(d);
    pend.delete(d.id);
  }
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
  mobile: true,
});
for (const [k, v] of sid) await send('Network.setCookie', { name: k, value: v, url: B });
const out = [];
for (const lng of ['ar', 'en'])
  for (const p of [
    '',
    'accounts',
    'transactions',
    'scheduled',
    'investments',
    'reports',
    'settings',
    'import',
  ]) {
    await send('Page.navigate', { url: `${B}/${p}?lng=${lng}` });
    await sleep(1800);
    const r = await send('Runtime.evaluate', {
      expression:
        'JSON.stringify({dir:document.documentElement.dir,sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth})',
      returnByValue: true,
    });
    const o = JSON.parse(r.result.result.value);
    out.push({ lng, p: p || 'dashboard', ...o, over: o.sw > o.cw });
    if (lng === 'ar' && ['', 'transactions', 'settings', 'reports'].includes(p)) {
      const s = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(
        `/downloads/rtl-${p || 'dashboard'}.png`,
        Buffer.from(s.result.data, 'base64'),
      );
    }
  }
console.log(JSON.stringify(out, null, 0).replaceAll('},{', '},\n{'));
chrome.kill();
server.kill();
ws.close();
process.exit(0);
