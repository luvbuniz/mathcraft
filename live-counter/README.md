# Stackadoo live player counter (live on stackadoo.com since Dec 31, 2026)

A tiny Cloudflare Worker plus one SQLite-backed Durable Object that counts how many
game tabs are open right now. It is aggregate only and stays on the Workers Free plan.

## What it stores
- A random id that each game tab makes in memory with `crypto.randomUUID()`. It is never
  saved in a cookie, localStorage, or sessionStorage, and it disappears when the tab closes.
- The time of that tab's last heartbeat.
- Rows older than 60 seconds are deleted. Nothing else is stored: no IP address, no
  headers, no user agent. Request logging is off (`observability.enabled = false`).

## Endpoints
- `POST /api/live/hb` with the tab id as the plain-text body. Returns 204.
  Requests whose `Origin` is not stackadoo.com or www.stackadoo.com get 403.
- `GET /api/live/count` returns `{"active": N}`. Requires the header
  `Authorization: Bearer <COUNT_SECRET>`. Without it, returns 401.

The client script is `game/live-count.js`, loaded by `game/index.html`. It sends a
heartbeat every 30 seconds while the tab is visible, stops while hidden, and ignores
all errors, so the game is unaffected if the counter is not deployed.

## Deploy (only after Amy approves and signs in to Cloudflare)
```
cd live-counter
wrangler login                      # opens a Cloudflare OAuth page to approve
wrangler deploy --config ./wrangler.toml
wrangler secret put COUNT_SECRET --config ./wrangler.toml   # paste a long random value
```
Pass `--config ./wrangler.toml` every time. The repo root has its own `wrangler.jsonc`
for the site, and Wrangler picks that up otherwise.

Then, in the Cloudflare dashboard, open the stackadoo.com zone, go to
Workers Routes, and add the route `stackadoo.com/api/live/*` pointing to
`stackadoo-live-counter`. (Or uncomment the routes block in wrangler.toml before deploying.)
Until that route exists, `/api/live/hb` on stackadoo.com is served by GitHub Pages and
returns 404, and the heartbeat fails silently.

## Read the count
```
curl -s -H "Authorization: Bearer <COUNT_SECRET>" https://stackadoo.com/api/live/count
```

## Local test
```
cd live-counter
echo 'COUNT_SECRET=local-test-only' > .dev.vars
wrangler dev --local --config ./wrangler.toml --port 8799
curl -X POST --data "11111111-2222-3333-4444-555555555555" http://127.0.0.1:8799/api/live/hb
curl -H "Authorization: Bearer local-test-only" http://127.0.0.1:8799/api/live/count
```

Local test results on Dec 31, 2026: heartbeat 204, bad origin 403, bad id 400,
count without or with a wrong secret 401, count with the secret returned the
aggregate number, two tabs counted as 2, and after 62 seconds with no heartbeat
the count was 0. No Set-Cookie header was sent.
