// Local Worker test with an in-memory KV mock: node worker/test.mjs
import worker, { _test } from './src/index.js';

const store = new Map();
const env = {
  ADMIN_SECRET: 'test-secret',
  SAYIT_KV: {
    get: async k => store.get(k) ?? null,
    put: async (k, v) => { store.set(k, v); },
    delete: async k => { store.delete(k); },
    list: async ({ prefix }) => ({
      keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })),
      list_complete: true,
    }),
  },
  ASSETS: {
    fetch: async req => {
      const path = new URL(req.url || req).pathname;
      if (path === '/version.json')
        return new Response(JSON.stringify({ version: '2099.1.1', notes: ['Faster reviews'] }));
      if (path === '/content/updates.json')
        return new Response(JSON.stringify({ version: 2, items: [{ w: 'low-key', type: 'expression', pack: 'native' }] }));
      return new Response('nf', { status: 404 });
    },
  },
};
const call = (path, opts = {}) => worker.fetch(new Request('https://say-it.test' + path, opts), env);
let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); };

check('health', (await (await call('/health')).json()).ok === true);
check('content falls back to bundled feed', (await (await call('/content/updates')).json()).version === 2);
check('admin unauthorized', (await call('/admin/content', { method: 'PUT', body: '{}' })).status === 401);
const item = { w: 'low-key', lv: 'B2', type: 'expression', pack: 'native', ar: 'بهدوء / من غير دوشة', def: 'quietly, not wanting attention', ex: 'I low-key love this song.', use: 'مع الصحاب، كلام يومي' };
const pub = await call('/admin/content', { method: 'PUT', headers: { authorization: 'Bearer test-secret' }, body: JSON.stringify({ items: [{ w: 'low-key', type: 'expression', pack: 'native' }] }) });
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
/* ---- Web Push: VAPID, subscribe, encrypted delivery, cron checks ---- */
const b64u = buf => Buffer.from(buf).toString('base64url');
const recvPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const recvPub = new Uint8Array(await crypto.subtle.exportKey('raw', recvPair.publicKey));
const authSecret = crypto.getRandomValues(new Uint8Array(16));
const subscription = {
  endpoint: 'https://push.example/send/abc',
  keys: { p256dh: b64u(recvPub), auth: b64u(authSecret) },
};
const vapid1 = await (await call('/push/vapid-public')).json();
const vapid2 = await (await call('/push/vapid-public')).json();
check('vapid public key stable', !!vapid1.key && vapid1.key === vapid2.key);
check('push subscribe rejects missing keys',
  (await call('/push/subscribe', { method: 'POST', body: JSON.stringify({ id, subscription: { endpoint: 'https://push.example/x' } }) })).status === 422);
const evening = Date.UTC(2026, 11, 31, 19, 40); // 21:40 Cairo (UTC+2)
const subBody = {
  id, subscription, prefs: { updates: true, due: true },
  quietFrom: '05:00', quietTo: '16:00', tzOffsetMin: 120, cap: 3,
  contentVersion: 2, appVersion: '2026.12.31.0',
  plan: { at: evening, title: 'Say It · tonight 9:40', body: 'Quick: what does “low-key” mean?', url: './#review', tag: 'sayit-review' },
};
check('push subscribe with prefs+plan',
  (await call('/push/subscribe', { method: 'POST', body: JSON.stringify(subBody) })).status === 200);

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => { sent.push({ url, opts }); return new Response(null, { status: 201 }); };
async function decryptPush(body) {
  const salt = body.slice(0, 16), idlen = body[20];
  const asPub = body.slice(21, 21 + idlen), cipher = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: asKey }, recvPair.privateKey, 256));
  const hkdf = async (salt2, ikm, info, len) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt2, info },
    await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));
  const enc = new TextEncoder();
  const ikm = await hkdf(authSecret, secret,
    new Uint8Array([...enc.encode('WebPush: info\0'), ...recvPub, ...asPub]), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce },
    await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), cipher));
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}
// cron at 21:40 Cairo: plan due + app version newer in assets; content already v2 seen
const cron1 = await _test.runChecks(env, evening);
check('cron sent plan + app update', cron1.plans === 1 && cron1.app === 1 && sent.length === 2);
const payloads = [];
for (const m of sent) payloads.push(await decryptPush(new Uint8Array(m.opts.body)));
check('push payload decrypts (RFC 8291)', payloads.some(p => p.url === './#review' && p.body.includes('low-key')));
check('app update payload rich', payloads.some(p => p.title.includes('2099.1.1') && p.body.includes('Faster')));
check('vapid auth header present', sent.every(m => /^vapid t=/.test(m.opts.headers.authorization)));
// again: nothing new, plan consumed -> no repeat
sent.length = 0;
const cron2 = await _test.runChecks(env, evening + 60000);
check('cron does not repeat', cron2.plans === 0 && cron2.app === 0 && sent.length === 0);
// new content publish pushes immediately
const pub2 = await call('/admin/content', { method: 'PUT', headers: { authorization: 'Bearer test-secret' },
  body: JSON.stringify({ items: [item, { ...item, w: 'ghost someone' }] }) });
check('admin publish v3', pub2.status === 200);
check('content publish pushed new words', sent.length === 1 &&
  (await decryptPush(new Uint8Array(sent[0].opts.body))).title.includes('2 new words'));
// quiet hours: 10:00 Cairo held
sent.length = 0;
await call('/push/subscribe', { method: 'POST', body: JSON.stringify({
  ...subBody, contentVersion: 2,
  plan: { at: Date.UTC(2026, 11, 31, 8, 0), title: 'x', body: 'y', url: './#review' } }) });
const cronQuiet = await _test.runChecks(env, Date.UTC(2026, 11, 31, 8, 0));
check('quiet hours hold push', sent.length === 0 && cronQuiet.plans === 0);
globalThis.fetch = realFetch;
check('push unsubscribe', (await call('/push/unsubscribe',
  { method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }) })).status === 200);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
