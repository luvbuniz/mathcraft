# Stackadoo anonymous usage totals

A small Cloudflare Worker with one SQLite Durable Object, on the free plan. It keeps sums only:
day, version (beta or game), event, key, bucket, count. No ids, names, grades, IP addresses, user agents,
cookies or times of day. Request logging is off. Totals older than 400 days are deleted.

- `POST /api/events/add` from the game page (`usage.js`). Only stackadoo.com may post. DNT and GPC are ignored politely (204, nothing kept).
- `GET /api/events/week?key=KEY` the weekly page: the last full Monday-to-Sunday week (US Eastern) against the one before.
  Add `&version=beta` for the test game, `&when=now` for this week so far.
- `GET /api/events/csv?key=KEY` the last 90 days as a spreadsheet file.

KEY is the secret `REPORT_KEY` (24 characters or more). It opens totals only. Never commit it. To cut off an old link, set a new one.
Without the secret both pages answer 404.

## Put it live (only after Amy approves and signs in to Cloudflare)
```
cd usage-counter
wrangler deploy --config ./wrangler.toml
wrangler secret put REPORT_KEY --config ./wrangler.toml
```
Always pass `--config ./wrangler.toml`: the repo root has its own `wrangler.jsonc`.

## Tests
`node tests/usage-counter.mjs` and `node tests/usage-client.cjs` (Node 22.5 or newer).
