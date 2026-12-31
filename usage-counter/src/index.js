// Stackadoo usage totals. It keeps ONE kind of thing: "on this day, this happened N times".
// It never stores or logs an id, name, grade, IP address, user agent, cookie or time of day.

export const EVENTS = ["visit", "week", "session", "step", "place_open", "place_time", "soon_tap",
  "math", "reading", "did", "item", "pet", "quest", "story", "show"];
const ORIGINS = new Set(["https://stackadoo.com", "https://www.stackadoo.com"]);
const CHANNELS = new Set(["beta", "game"]);
const WORD = /^[a-z0-9_.-]{0,40}$/;
const MAX_BODY = 6000, MAX_ENTRIES = 80, MAX_N = 3600, MAX_ROWS_A_DAY = 3000, KEEP_DAYS = 400;
const FEW = 30;   // under this many, the report says it is too early to judge

export function dayOf(ms) {   // US Eastern calendar day
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
}
export function addDays(day, n) {
  return new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}

/** The Monday on or before a day. "Different devices this week" is only right for whole Monday-to-Sunday weeks. */
export function monday(day) { return addDays(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7)); }

/** Only known events with short plain words get through. Anything else is dropped. */
export function clean(text) {
  if (typeof text !== "string" || text.length > MAX_BODY) return null;
  let body; try { body = JSON.parse(text); } catch { return null; }
  if (!body || !CHANNELS.has(body.ch) || !Array.isArray(body.e) || body.e.length > MAX_ENTRIES) return null;
  const rows = [];
  for (const x of body.e) {
    if (!Array.isArray(x)) continue;
    const [event, key, bucket, n] = x;
    if (!EVENTS.includes(event) || typeof key !== "string" || typeof bucket !== "string") continue;
    if (!WORD.test(key) || !WORD.test(bucket) || !Number.isInteger(n) || n < 1 || n > MAX_N) continue;
    rows.push([event, key, bucket, n]);
  }
  return { ch: body.ch, rows };
}

export class UsageCounter {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS totals (day TEXT, ch TEXT, event TEXT, key TEXT, bucket TEXT, n INTEGER NOT NULL, PRIMARY KEY (day, ch, event, key, bucket)) WITHOUT ROWID");
  }
  add(ch, rows, day) {
    const have = this.sql.exec("SELECT COUNT(*) AS c FROM totals WHERE day = ?", day).one().c;
    if (have === 0) this.sql.exec("DELETE FROM totals WHERE day < ?", addDays(day, -KEEP_DAYS));
    const full = have >= MAX_ROWS_A_DAY;
    for (const [event, key, bucket, n] of rows) {
      if (full) this.sql.exec("UPDATE totals SET n = n + ? WHERE day = ? AND ch = ? AND event = ? AND key = ? AND bucket = ?", n, day, ch, event, key, bucket);
      else this.sql.exec("INSERT INTO totals VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = n + excluded.n", day, ch, event, key, bucket, n);
    }
  }
  sums(ch, from, to) {
    return this.sql.exec("SELECT event, key, bucket, SUM(n) AS n FROM totals WHERE ch = ? AND day >= ? AND day <= ? GROUP BY event, key, bucket", ch, from, to).toArray();
  }
  async fetch(request) {
    const url = new URL(request.url), today = dayOf(Date.now());
    if (request.method === "POST") {
      const good = clean(await request.text());
      if (!good) return new Response(null, { status: 400 });
      if (good.rows.length) this.add(good.ch, good.rows, today);
      return new Response(null, { status: 204 });
    }
    const ch = url.searchParams.get("ch"), sofar = url.searchParams.get("when") === "now", mon = monday(today);
    const from = sofar ? mon : addDays(mon, -7), to = sofar ? today : addDays(mon, -1);
    if (url.pathname === "/csv") {
      const rows = this.sql.exec("SELECT day, event, key, bucket, n FROM totals WHERE ch = ? AND day >= ? ORDER BY day, event, key, bucket", ch, addDays(today, -90)).toArray();
      return new Response("day,event,key,bucket,count\n" + rows.map(r => [r.day, r.event, r.key, r.bucket, r.n].join(",")).join("\n") + "\n");
    }
    return Response.json({ ch, sofar, from, to, now: this.sums(ch, from, to), before: this.sums(ch, addDays(from, -7), addDays(from, -1)), today: this.sums(ch, today, today) });
  }
}

/* ---------------- the weekly page ---------------- */
const NAMES = { meadow: "Math Meadow (outside)", reading_town: "Reading Town (outside)", math_box: "Math ? box", reading_box: "Reading ? box",
  pets: "Pet Store", my_pets: "My Pets card", meet_pet: "Meet your pet card", farm: "Garden & Tools", sweets: "Stack Sweets", pizza: "Pizza Kitchen", grocery: "Country Grocery",
  furniture: "Stack Barn Furniture", dealer: "Car dealer (Math Meadow)", realestate: "Real Estate (Math Meadow)", station: "Train station", home: "Inside their house",
  math_theater: "Math Theater", wizlings_theater: "Wizlings Theater", library: "Library", bee: "Spelling Bee", arcade: "Arcade", cafe: "Cafe game",
  cafe_shop: "Cafe counter", motors: "Stack Motors", realty: "Stack Realty", letters: "Post Office letters", driving: "Driving", bag: "Bag", map: "Map",
  photos: "Photos", checkout: "Checkout", settings: "Menu and settings", rt_stack_home: "Stack Home" };
/** Places a child can visit. The page lists the ones nobody opened, so an unloved place cannot hide. */
const PLACES = ["math_box", "reading_box", "pets", "my_pets", "farm", "sweets", "pizza", "grocery", "furniture", "dealer", "realestate", "station", "home",
  "math_theater", "wizlings_theater", "library", "bee", "arcade", "cafe", "cafe_shop", "motors", "realty", "letters", "driving"];
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const nice = k => NAMES[k] || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");
const total = (rows, event, bucket, key) => rows.reduce((s, r) => s + (r.event === event && (bucket == null || r.bucket === bucket) && (key == null || r.key === key) ? r.n : 0), 0);
const keysOf = (rows, event) => [...new Set(rows.filter(r => r.event === event).map(r => r.key))];
const pct = (a, b) => b < FEW ? "too few to judge" : Math.round(100 * a / b) + "%";
const minutes = s => s < 60 ? s + " sec" : (s / 60).toFixed(s < 600 ? 1 : 0) + " min";

export function report(d) {
  const { now, before } = d, t = (e, b, k) => total(now, e, b, k), p = (e, b, k) => total(before, e, b, k);
  const table = (head, rows) => rows.length ? "<table><thead><tr>" + head.map(h => "<th>" + esc(h) + "</th>").join("") + "</tr></thead><tbody>" +
    rows.map(r => "<tr>" + r.map(c => "<td>" + esc(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table>" : "<p>Nothing counted yet.</p>";
  const change = (a, b) => b < FEW && a < FEW ? "too few to judge" : b === 0 ? "new" : (a >= b ? "+" : "") + Math.round(100 * (a - b) / b) + "%";
  const line = (label, e, b, k) => [label, t(e, b, k), p(e, b, k), change(t(e, b, k), p(e, b, k))];
  const starts = t("session", null, "start");
  const places = keysOf(now, "place_open").map(k => [k, t("place_open", null, k), t("place_time", null, k)]).sort((a, b) => b[1] - a[1]);
  const quiet = PLACES.filter(k => !t("place_open", null, k));
  const pair = (event, a, b) => keysOf(now, event).map(k => [nice(k), t(event, a, k), t(event, b, k)]).sort((x, y) => y[1] + y[2] - x[1] - x[2]);
  const list = (event, bucket) => keysOf(now, event).map(k => [nice(k), t(event, bucket, k)]).filter(r => r[1]).sort((a, b) => b[1] - a[1]);
  const skills = event => keysOf(now, event).map(k => { const r = t(event, "right", k), w = t(event, "wrong", k); return [nice(k), r + w, pct(r, r + w)]; }).sort((a, b) => b[1] - a[1]);
  const steps = [["start", "Made a player"], ["pet", "Adopted a pet"], ["answer", "Answered a first question"], ["buy", "Bought a first thing"], ["build", "Placed a first brick"], ["reading_town", "Reached Reading Town"]];
  const S = [];
  S.push("<h2>1. Are families coming back?</h2>", table(["", "This week", "Week before", "Change"], [
    line("Devices that played, added up day by day", "visit"), line("Different devices in the week", "week"),
    line("Devices never counted before", "visit", null, "new"), line("Came back the next day", "visit", "1"), line("Came back after 2 to 6 days", "visit", "2-6"),
    line("Came back after a week or more", "visit", "7plus"), line("Times the game was opened", "session", null, "start")]));
  S.push("<h2>2. How long do they stay?</h2>", table(["Played at least", "Visits", "Share of visits"], [1, 5, 10, 20, 30, 45].map(m => [m + " min", t("session", null, "min_" + m), pct(t("session", null, "min_" + m), starts)])));
  S.push("<h2>3. Which places do kids open?</h2>", table(["Place", "Times opened", "Total time", "Average stay"], places.map(([k, n, s]) => [nice(k), n, minutes(s), minutes(Math.round(s / Math.max(1, n)))])));
  S.push("<h3>Nobody opened these</h3><p>" + (starts < FEW ? "Too few visits to judge yet." : quiet.length ? quiet.map(k => esc(nice(k))).join(", ") + "." : "Every place was opened at least once.") + "</p>");
  S.push("<h2>4. Pets</h2>", table(["What", "This week", "Week before", "Change"], [line("Adopted free", "pet", "adopt"), line("Bought", "pet", "buy"), line("Tapped a pet", "pet", "tap"), line("Gave treats", "pet", "treat")]),
    "<h3>Favorite pets (adopted or bought)</h3>", table(["Pet", "Times"], keysOf(now, "pet").map(k => [nice(k), t("pet", "adopt", k) + t("pet", "buy", k)]).filter(r => r[1]).sort((a, b) => b[1] - a[1])));
  S.push("<h2>5. New players: where do they stop?</h2>", table(["Step", "Players"], steps.map(([k, label]) => [label, t("step", null, k)])));
  S.push("<h2>6. Things kids buy and put in their homes</h2>", table(["Item", "Bought", "Placed"], pair("item", "buy", "place")));
  S.push("<h2>7. Stories and shows</h2>", table(["Story", "Started", "Finished"], pair("story", "start", "finish")), table(["Show", "Started", "Finished"], pair("show", "start", "finish")));
  S.push("<h2>8. Learning</h2>", table(["Math skill", "Answers", "Right"], skills("math")), table(["Reading skill", "Answers", "Right"], skills("reading")));
  S.push("<h2>9. Activities and quests</h2>", table(["Activity", "Amount"], list("did")), table(["Quest finished", "Times"], list("quest")));
  S.push("<h2>10. Taps on things that are not ready</h2>", table(["Thing", "Taps"], list("soon_tap")));
  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex,nofollow\"><title>Stackadoo weekly numbers</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:820px;margin:0 auto;padding:20px;color:#1d2b45;background:#fffdf7}h1{margin:0}h2{margin:34px 0 8px}h3{margin:18px 0 4px;font-size:17px}table{border-collapse:collapse;width:100%;margin:8px 0 16px}th,td{text-align:left;padding:7px 10px;border-bottom:1px solid #e4dfcf}th{font-size:14px;color:#5a6680}td:not(:first-child),th:not(:first-child){text-align:right}</style></head><body><h1>Stackadoo weekly numbers</h1><p><strong>" +
    (d.ch === "beta" ? "Test version (/beta/)" : "Live game (/game/, website and Android app)") + "</strong>, " + esc(d.from) + " to " + esc(d.to) + " " + (d.sofar ? "(this week so far, not finished)" : "(last full week)") + ", compared with the week before. Today so far: opened " + total(d.today, "session", null, "start") + " times.</p><p>These are totals only. Nothing here can be traced to a child or a family. Families who turned counting off are not included. Under " + FEW + ", it is too early to judge.</p>" + S.join("") + "</body></html>";
}

async function same(a, b) {   // compares without leaking where they differ
  const h = async s => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = [await h(a), await h(b)]; let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]; return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), path = url.pathname.replace(/^\/api\/events/, "") || "/";
    const plain = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
    const stub = () => env.USAGE.get(env.USAGE.idFromName("totals"));
    if (path === "/add" && request.method === "POST") {
      if (!ORIGINS.has(request.headers.get("Origin"))) return new Response(null, { status: 403, headers: plain });
      if (request.headers.get("DNT") === "1" || request.headers.get("Sec-GPC") === "1") return new Response(null, { status: 204, headers: plain });
      if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY) return new Response(null, { status: 413, headers: plain });
      const r = await stub().fetch("https://usage/add", { method: "POST", body: await request.text() });   // only the text goes on, no headers
      return new Response(null, { status: r.status, headers: plain });
    }
    if ((path === "/week" || path === "/csv") && request.method === "GET") {
      if (!env.REPORT_KEY || env.REPORT_KEY.length < 24 || !await same(url.searchParams.get("key") || "", env.REPORT_KEY)) return new Response("not found", { status: 404, headers: plain });
      const ch = url.searchParams.get("version") === "beta" ? "beta" : "game";
      const r = await stub().fetch("https://usage" + path + "?ch=" + ch + (url.searchParams.get("when") === "now" ? "&when=now" : ""));
      if (path === "/csv") return new Response(await r.text(), { headers: { ...plain, "Content-Type": "text/csv; charset=utf-8" } });
      return new Response(report(await r.json()), { headers: { ...plain, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } });
    }
    return new Response("not found", { status: 404, headers: plain });
  },
};
