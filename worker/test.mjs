// Local Worker test with an in-memory KV mock: node worker/test.mjs
import worker from './src/index.js';

const store = new Map();
const env = {
  ADMIN_SECRET: 'test-secret',
  SAYIT_KV: {
    get: async k => store.get(k) ?? null,
    put: async (k, v) => { store.set(k, v); },
  },
};
const call = (path, opts = {}) => worker.fetch(new Request('https://say-it.test' + path, opts), env);
let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); };

check('health', (await (await call('/health')).json()).ok === true);
check('content default v1', (await (await call('/content/updates')).json()).version === 1);
check('admin unauthorized', (await call('/admin/content', { method: 'PUT', body: '{}' })).status === 401);
const item = { w: 'low-key', lv: 'B2', type: 'expression', pack: 'native', ar: 'بهدوء / من غير دوشة', def: 'quietly, not wanting attention', ex: 'I low-key love this song.', use: 'مع الصحاب، كلام يومي' };
const pub = await call('/admin/content', { method: 'PUT', headers: { authorization: 'Bearer test-secret' }, body: JSON.stringify({ items: [item] }) });
check('admin publish bumps version', pub.status === 200 && (await pub.json()).version === 2);
check('content now v2 with item', (await (await call('/content/updates')).json()).items[0].w === 'low-key');
check('admin rejects bad item', (await call('/admin/content', { method: 'PUT', headers: { authorization: 'Bearer test-secret' }, body: JSON.stringify({ items: [{ w: 'x' }] }) })).status === 422);

const id = 'a'.repeat(64);
check('sync pull 404 first', (await call('/sync/' + id)).status === 404);
const put1 = await call('/sync/' + id, { method: 'PUT', body: JSON.stringify({ baseRev: 0, payload: { iv: 'aXY=', data: 'Y2lwaGVy' } }) });
check('sync push rev1', put1.status === 200 && (await put1.json()).rev === 1);
check('sync conflict on stale rev', (await call('/sync/' + id, { method: 'PUT', body: JSON.stringify({ baseRev: 0, payload: { iv: 'aXY=', data: 'eA==' } }) })).status === 409);
const pulled = await (await call('/sync/' + id)).json();
check('sync pull returns ciphertext only', pulled.rev === 1 && pulled.payload.data === 'Y2lwaGVy');
check('sync bad id rejected', (await call('/sync/nope')).status === 400);
check('push subscribe', (await call('/push/subscribe', { method: 'POST', body: JSON.stringify({ id, subscription: { endpoint: 'https://push.example/x' } }) })).status === 200);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
