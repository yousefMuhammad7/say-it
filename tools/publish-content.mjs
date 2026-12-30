#!/usr/bin/env node
// Publish new content items into content/updates.json and bump the version.
// Usage: node tools/publish-content.mjs items.json
// items.json = [{w, lv, type, pack, ar, def, ex, use}, ...]
// Then commit + push: Cloudflare redeploys, the app merges the new words
// on next open with no code update. This is how Muse stays connected.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const feedPath = path.join(root, 'content', 'updates.json');
const TYPES = new Set(['word', 'expression', 'sentence', 'idiom']);
const PACKS = new Set(['daily', 'feelings', 'social', 'gym', 'work', 'travel', 'money',
  'study', 'expressions', 'native', 'sayit', 'idioms']);

const incoming = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (!Array.isArray(incoming) || !incoming.length) { console.error('items must be a non-empty array'); process.exit(1); }
for (const it of incoming) {
  if (!it.w || !TYPES.has(it.type) || !PACKS.has(it.pack) || !['B1', 'B2'].includes(it.lv)
      || !it.ar || !it.def || !it.ex || !it.use) {
    console.error('invalid item (needs w, lv B1|B2, type, pack, ar, def, ex, use):', JSON.stringify(it));
    process.exit(1);
  }
}
const feed = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
const byKey = new Map((feed.items || []).map(x => [x.w.toLowerCase() + '|' + x.type, x]));
let added = 0, updated = 0;
for (const it of incoming) {
  const k = it.w.toLowerCase() + '|' + it.type;
  if (byKey.has(k)) updated++; else added++;
  byKey.set(k, it);
}
feed.items = [...byKey.values()];
feed.version = (feed.version || 1) + 1;
feed.updated = new Date().toISOString().slice(0, 10);
fs.writeFileSync(feedPath, JSON.stringify(feed, null, 1) + '\n');
console.log(`content v${feed.version}: ${added} added, ${updated} updated, ${feed.items.length} total in feed`);
console.log('Now commit + push. The app picks it up on next open.');
