// Say It Cloudflare Worker
// - Serves the PWA (static assets binding) when deployed with wrangler.toml
// - GET  /content/updates   versioned content feed (KV override, else bundled file via assets)
// - PUT  /admin/content     publish content (Bearer ADMIN_SECRET, set via `wrangler secret put`)
// - GET  /sync/:id          pull encrypted state   (id = SHA-256 of the user's sync code)
// - PUT  /sync/:id          push encrypted state with optimistic revision check
// - POST /push/subscribe    store a Web Push subscription under the sync id
// The Worker never sees plaintext user data: the app encrypts with AES-GCM
// using a key derived from the sync code before anything leaves the device.

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const MAX_SYNC_BYTES = 512 * 1024;
const MAX_CONTENT_ITEMS = 5000;
const TYPES = new Set(['word', 'expression', 'sentence', 'idiom']);
const PACKS = new Set(['daily', 'feelings', 'social', 'gym', 'work', 'travel', 'money',
  'study', 'expressions', 'native', 'sayit', 'idioms']);

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}
function cors(res) {
  const h = new Headers(res.headers);
  h.set('access-control-allow-origin', '*');
  h.set('access-control-allow-methods', 'GET,PUT,POST,OPTIONS');
  h.set('access-control-allow-headers', 'content-type,authorization');
  return new Response(res.body, { status: res.status, headers: h });
}
const isSyncId = id => /^[0-9a-f]{64}$/.test(id || '');

function validItem(it) {
  return it && typeof it.w === 'string' && it.w.length >= 1 && it.w.length <= 80
    && TYPES.has(it.type) && PACKS.has(it.pack)
    && (it.lv === 'B1' || it.lv === 'B2' || it.lv === undefined)
    && typeof (it.ar ?? '') === 'string' && typeof (it.def ?? '') === 'string'
    && typeof (it.ex ?? '') === 'string' && typeof (it.use ?? '') === 'string';
}

async function handleContent(request, env) {
  if (request.method === 'GET') {
    const stored = env.SAYIT_KV ? await env.SAYIT_KV.get('content:updates') : null;
    if (stored) return new Response(stored, { headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=60' } });
    // Fall back to the bundled content/updates.json served as a static asset.
    if (env.ASSETS) {
      const asset = await env.ASSETS.fetch(new URL('/content/updates.json', request.url));
      if (asset.ok) return asset;
    }
    return json({ version: 1, items: [] });
  }
  return json({ error: 'method' }, 405);
}

async function handleAdminContent(request, env) {
  if (!env.ADMIN_SECRET) return json({ error: 'admin secret not configured' }, 501);
  const auth = request.headers.get('authorization') || '';
  if (auth !== `Bearer ${env.ADMIN_SECRET}`) return json({ error: 'unauthorized' }, 401);
  if (!env.SAYIT_KV) return json({ error: 'KV not bound' }, 501);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length > MAX_CONTENT_ITEMS || !items.every(validItem))
    return json({ error: 'invalid items' }, 422);
  const prev = JSON.parse((await env.SAYIT_KV.get('content:updates')) || '{"version":1,"items":[]}');
  const next = { version: (prev.version || 1) + 1, updated: new Date().toISOString(), items };
  await env.SAYIT_KV.put('content:updates', JSON.stringify(next));
  return json({ ok: true, version: next.version, count: items.length });
}

async function handleSync(request, env, id) {
  if (!isSyncId(id)) return json({ error: 'bad id' }, 400);
  if (!env.SAYIT_KV) return json({ error: 'KV not bound' }, 501);
  const key = 'sync:' + id;
  if (request.method === 'GET') {
    const stored = await env.SAYIT_KV.get(key);
    if (!stored) return json({ error: 'not found' }, 404);
    return new Response(stored, { headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } });
  }
  if (request.method === 'PUT') {
    const text = await request.text();
    if (text.length > MAX_SYNC_BYTES) return json({ error: 'too large' }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    if (!body.payload || typeof body.payload.iv !== 'string' || typeof body.payload.data !== 'string')
      return json({ error: 'payload required' }, 422);
    const current = JSON.parse((await env.SAYIT_KV.get(key)) || '{"rev":0}');
    if ((body.baseRev || 0) !== (current.rev || 0))
      return json({ error: 'conflict', rev: current.rev || 0 }, 409);
    const next = { rev: (current.rev || 0) + 1, updatedAt: new Date().toISOString(), payload: body.payload };
    await env.SAYIT_KV.put(key, JSON.stringify(next));
    return json({ ok: true, rev: next.rev });
  }
  return json({ error: 'method' }, 405);
}

async function handlePushSubscribe(request, env) {
  if (!env.SAYIT_KV) return json({ error: 'KV not bound' }, 501);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  if (!isSyncId(body.id) || !body.subscription || !body.subscription.endpoint)
    return json({ error: 'id and subscription required' }, 422);
  await env.SAYIT_KV.put('push:' + body.id, JSON.stringify(body.subscription));
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    let res;
    if (url.pathname === '/health') res = json({ ok: true, app: 'say-it', kv: !!env.SAYIT_KV });
    else if (url.pathname === '/content/updates') res = await handleContent(request, env);
    else if (url.pathname === '/admin/content' && request.method === 'PUT') res = await handleAdminContent(request, env);
    else if (url.pathname.startsWith('/sync/')) res = await handleSync(request, env, url.pathname.slice(6));
    else if (url.pathname === '/push/subscribe' && request.method === 'POST') res = await handlePushSubscribe(request, env);
    else if (env.ASSETS) res = await env.ASSETS.fetch(request);
    else res = json({ error: 'not found' }, 404);
    return cors(res);
  },
};
