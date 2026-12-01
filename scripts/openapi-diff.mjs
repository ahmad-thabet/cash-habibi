// OpenAPI breaking-change check (#140). Compares two OpenAPI JSON documents and lists changes that break clients:
// a removed endpoint, a removed response field, a changed type, a new required request field or parameter.
// Usage: node scripts/openapi-diff.mjs OLD.json NEW.json   (exit 1 on a breaking change unless BREAKING_OK=1)
import console from 'node:console';
import { readFileSync } from 'node:fs';
import process from 'node:process';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function deref(doc, node, seen = new Set()) {
  if (!node || typeof node !== 'object') return node;
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
    if (seen.has(node.$ref)) return {};
    const next = new Set(seen).add(node.$ref);
    const target = node.$ref
      .slice(2)
      .split('/')
      .reduce((n, k) => n?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
    return deref(doc, target, next);
  }
  return node;
}

const typeOf = (s) => (Array.isArray(s.type) ? [...s.type].sort().join('|') : (s.type ?? ''));

/** side 'response': old fields must survive. side 'request': new required fields break. */
function compareSchema(docA, docB, a, b, where, side, out, depth = 0) {
  a = deref(docA, a);
  b = deref(docB, b);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || depth > 8) return;
  if (typeOf(a) && typeOf(b) && typeOf(a) !== typeOf(b)) {
    out.push(`${where}: type changed from ${typeOf(a)} to ${typeOf(b)}`);
    return;
  }
  const pa = a.properties ?? {};
  const pb = b.properties ?? {};
  for (const [k, sub] of Object.entries(pa)) {
    if (!(k in pb)) {
      if (side === 'response') out.push(`${where}: field "${k}" was removed`);
      continue;
    }
    compareSchema(docA, docB, sub, pb[k], `${where}.${k}`, side, out, depth + 1);
  }
  if (side === 'request') {
    const ra = new Set(a.required ?? []);
    for (const k of b.required ?? [])
      if (!ra.has(k)) out.push(`${where}: field "${k}" is now required`);
  }
  if (a.items && b.items)
    compareSchema(docA, docB, a.items, b.items, `${where}[]`, side, out, depth + 1);
}

const jsonSchema = (doc, content) => deref(doc, content?.['application/json']?.schema);

export function diff(oldDoc, newDoc) {
  const out = [];
  for (const [p, item] of Object.entries(oldDoc.paths ?? {})) {
    for (const m of METHODS) {
      const a = item[m];
      if (!a) continue;
      const label = `${m.toUpperCase()} ${p}`;
      const b = newDoc.paths?.[p]?.[m];
      if (!b) {
        out.push(`${label}: endpoint was removed`);
        continue;
      }
      const ra = jsonSchemaBody(oldDoc, a.requestBody);
      const rb = jsonSchemaBody(newDoc, b.requestBody);
      if (ra && rb) compareSchema(oldDoc, newDoc, ra, rb, `${label} request`, 'request', out);
      const params = (op) => new Map((op.parameters ?? []).map((x) => [`${x.in}:${x.name}`, x]));
      const pa = params(a);
      for (const [k, x] of params(b))
        if (x.required && !pa.has(k)) out.push(`${label}: parameter ${k} is now required`);
      for (const [code, resA] of Object.entries(a.responses ?? {})) {
        if (!code.startsWith('2')) continue;
        const resB = b.responses?.[code];
        if (!resB) {
          out.push(`${label}: response ${code} was removed`);
          continue;
        }
        const sa = jsonSchema(oldDoc, deref(oldDoc, resA).content);
        const sb = jsonSchema(newDoc, deref(newDoc, resB).content);
        if (sa && sb) compareSchema(oldDoc, newDoc, sa, sb, `${label} ${code}`, 'response', out);
      }
    }
  }
  return out;
}
const jsonSchemaBody = (doc, body) => jsonSchema(doc, deref(doc, body)?.content);

if (process.argv[1]?.endsWith('openapi-diff.mjs')) {
  const [oldFile, newFile] = process.argv.slice(2);
  if (!oldFile || !newFile) throw new Error('usage: openapi-diff.mjs OLD.json NEW.json');
  const found = diff(
    JSON.parse(readFileSync(oldFile, 'utf8')),
    JSON.parse(readFileSync(newFile, 'utf8')),
  );
  if (found.length === 0) console.log('OpenAPI: no breaking changes.');
  else {
    console.log(`OpenAPI: ${found.length} breaking change(s):`);
    for (const f of found) console.log(`- ${f}`);
    if (process.env.BREAKING_OK === '1')
      console.log('Allowed: the commits carry a breaking-change marker.');
    else process.exit(1);
  }
}
