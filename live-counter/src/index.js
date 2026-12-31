// Stackadoo live player counter. Aggregate only.
// Stores a random per-tab id (made in memory by the page) and the time of its last heartbeat.
// No cookies, no IP addresses, no request headers, and no logs of who visited.

const TTL_MS = 60 * 1000;
const ALLOWED_ORIGINS = new Set(["https://stackadoo.com", "https://www.stackadoo.com"]);
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

function corsHeaders(origin) {
  const h = { "Vary": "Origin", "Cache-Control": "no-store" };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, GET, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class LiveCounter {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS tabs (id TEXT PRIMARY KEY, seen INTEGER NOT NULL)");
  }

  prune(now) {
    this.sql.exec("DELETE FROM tabs WHERE seen < ?", now - TTL_MS);
  }

  count(now) {
    this.prune(now);
    const row = this.sql.exec("SELECT COUNT(*) AS n FROM tabs").one();
    return Number(row.n) || 0;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const now = Date.now();
    if (url.pathname === "/beat" && request.method === "POST") {
      const id = (await request.text()).trim();
      if (!ID_RE.test(id)) return new Response("bad id", { status: 400 });
      this.sql.exec(
        "INSERT INTO tabs (id, seen) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET seen = excluded.seen",
        id, now
      );
      this.prune(now);
      // Wake up later to clear stale rows even if nobody sends more heartbeats.
      const alarm = await this.ctx.storage.getAlarm();
      if (alarm === null) await this.ctx.storage.setAlarm(now + TTL_MS);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/count" && request.method === "GET") {
      return Response.json({ active: this.count(now) });
    }
    return new Response("not found", { status: 404 });
  }

  async alarm() {
    const now = Date.now();
    this.prune(now);
    const row = this.sql.exec("SELECT COUNT(*) AS n FROM tabs").one();
    if ((Number(row.n) || 0) > 0) await this.ctx.storage.setAlarm(now + TTL_MS);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin);
    const path = url.pathname.replace(/^\/api\/live/, "") || "/";

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // A browser on another site must not be able to post heartbeats.
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return new Response("forbidden", { status: 403, headers: cors });
    }

    const stub = env.LIVE.get(env.LIVE.idFromName("global"));

    if (path === "/hb" && request.method === "POST") {
      const body = await request.text();
      if (body.length > 80) return new Response("bad id", { status: 400, headers: cors });
      const res = await stub.fetch("https://live/beat", { method: "POST", body });
      return new Response(null, { status: res.status, headers: cors });
    }

    if (path === "/count" && request.method === "GET") {
      const secret = env.COUNT_SECRET || "";
      const auth = request.headers.get("Authorization") || "";
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!secret || !safeEqual(given, secret)) {
        return new Response("unauthorized", { status: 401, headers: cors });
      }
      const res = await stub.fetch("https://live/count");
      const data = await res.json();
      return Response.json({ active: data.active }, { headers: cors });
    }

    return new Response("not found", { status: 404, headers: cors });
  },
};
