# Say It on Cloudflare

One Worker serves everything: the PWA (static assets), the content feed,
encrypted sync, and push subscriptions. KV stores sync ciphertext and the
content override. No secret is ever committed to this repo.

## How Muse stays connected (content updates)

New words/expressions/slang reach the installed app **without a code update**:

1. Muse prepares items and runs `node tools/publish-content.mjs items.json`
   (validates, merges into `content/updates.json`, bumps the version).
2. Commit + push to GitHub.
3. Cloudflare Workers Builds (connected to this repo) redeploys automatically.
4. The app checks the feed on open / back-online / return-to-app, merges new
   items into the bank, caches them for offline, and toasts "N new words".

Deployed 2026-12-31 at https://say-it.yousefmuhammad217.workers.dev —
the primary install link. Workers Builds is connected to this repo, so
every push redeploys automatically.

## Sync (private by design)

- Settings → Sync & updates → **Create** a sync code on the first device,
  enter the same code on the second.
- State is encrypted on-device (AES-GCM, key derived from the code) before
  upload. The Worker stores ciphertext under `SHA-256(code)` only.
- Merges are union-based with tombstones: words/favourites/mistakes/diary
  from both devices survive; deletions travel; settings follow the newer
  device; counters take the max. Revision conflicts retry after re-merge.
- Offline: everything keeps working locally; sync retries on reconnect,
  return-to-app, and 4s after changes.

## One-time deploy (needs Yousef's Cloudflare account)

These steps need account access, so they are Yousef's (or done together
through the secure flow — never paste tokens in chat):

```bash
npm i -g wrangler        # or use npx wrangler
wrangler login           # browser sign-in to Cloudflare
wrangler kv namespace create SAYIT_KV
# paste the printed id into worker/wrangler.toml (REPLACE_WITH_KV_NAMESPACE_ID)
wrangler secret put ADMIN_SECRET --config worker/wrangler.toml   # type it there, not in chat
wrangler deploy --config worker/wrangler.toml
```

Then either:
- **Workers Builds (recommended):** Cloudflare dashboard → Workers → say-it →
  Settings → Build → connect this GitHub repo, build command empty,
  deploy command `npx wrangler deploy --config worker/wrangler.toml`.
  Every push (code or content) then deploys itself.
- Or deploy manually with the command above after each push.

### Dashboard-only route (no token anywhere)

If `wrangler` is not signed in on the machine, everything can be done from
the Cloudflare dashboard with the saved account sign-in — no API token is
created, pasted, or stored:

1. Dashboard → Workers & Pages → KV → **Create namespace** named `SAYIT_KV`.
   Copy its **namespace ID** (an identifier, not a secret) into
   `worker/wrangler.toml`, commit, and push.
2. Dashboard → Workers & Pages → Create → **Import a repository** →
   GitHub `yousefMuhammad7/say-it`, Worker name `say-it`, root directory
   `/`, build command empty, deploy command
   `npx wrangler deploy --config worker/wrangler.toml`. Deploy.
3. Worker → Settings → Variables and Secrets → add secret `ADMIN_SECRET`
   with a fresh random value typed/generated in the dashboard only; never
   copy it into chat, files, or memory. Until it is set, the admin endpoint
   stays locked (501) and content updates still flow through the repo feed.
4. Verify the `*.workers.dev` URL: `/health`, `/content/updates`, the app
   itself, and a sync push/pull round-trip.

After deploy, open the `*.workers.dev` URL, install the PWA from there, and
paste that URL into Settings → Sync & updates on each device (same-origin
serving also makes content updates automatic). A custom domain can be
attached later in the dashboard without code changes.

## Push notifications

The service worker already handles rich push (deep link to review) and the
Worker stores subscriptions (`POST /push/subscribe`). Sending still needs
VAPID keys as Worker secrets (`wrangler secret put VAPID_PRIVATE_KEY`) and a
sender — deliberately not faked here. In-app reminders work today.

## Local checks

```bash
node worker/test.mjs     # API: content, admin auth, sync revisions, push sub
```
