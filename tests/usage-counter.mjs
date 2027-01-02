/* The anonymous counter: only plain words get in, sums are right, and the weekly page says the right thing. node tests/usage-counter.mjs */
import assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../usage-counter/src/index.js', import.meta.url), 'utf8');
const { clean, dayOf, addDays, monday, report, UsageCounter } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const db = new DatabaseSync(':memory:');
const sql = { exec(q, ...a) { const s = db.prepare(q); const r = /^SELECT/.test(q) ? s.all(...a) : (s.run(...a), []); return { one: () => r[0], toArray: () => r }; } };
const c = new UsageCounter({ storage: { sql } });

assert.equal(clean('nope'), null); assert.equal(clean('{"ch":"other","e":[]}'), null); assert.equal(clean('x'.repeat(7000)), null);
assert.deepEqual(clean(JSON.stringify({ ch: 'beta', e: [['place_open', 'pets', '', 2], ['place_open', 'Fiona Smith', '', 1], ['email', 'a', '', 1], ['place_open', 'pets', '', 0], ['place_open', 'pets', '', 1.5], ['place_open', '<b>', '', 1], 'x'] })).rows, [['place_open', 'pets', '', 2]]);
assert.equal(dayOf(Date.parse('2027-01-02T03:00:00Z')), '2027-01-01'); assert.equal(addDays('2027-03-01', -1), '2027-02-28');

assert.equal(monday('2026-12-31'), '2026-12-28'); assert.equal(monday('2027-01-03'), '2026-12-28'); assert.equal(monday('2027-01-04'), '2027-01-04');
const today = dayOf(Date.now()), mon = monday(today), y = addDays(mon, -1), old = addDays(mon, -8);
for (let i = 0; i < 3; i++) c.add('beta', [['place_open', 'pets', '', 20], ['place_time', 'pets', '', 600], ['session', 'start', '', 40], ['session', 'min_5', '', 10], ['pet', 'cat-orange', 'adopt', 7]], y);
c.add('beta', [['place_open', 'pets', '', 30], ['session', 'start', '', 60]], old); c.add('game', [['session', 'start', '', 999]], y); c.add('beta', [['session', 'start', '', 5]], today);
const d = await (await c.fetch(new Request('https://u/week?ch=beta'))).json(), html = report(d);
assert.equal(d.now.find(r => r.event === 'place_open').n, 60); assert.equal(d.before.find(r => r.event === 'place_open').n, 30);
assert.match(html, /<td>Pet Store<\/td><td>60<\/td><td>30 min<\/td><td>30 sec<\/td>/); assert.match(html, /<td>5 min<\/td><td>30<\/td><td>25%<\/td>/);
assert.match(html, /Times the game was opened<\/td><td>120<\/td><td>60<\/td><td>\+100%/); assert.match(html, /Nobody opened these<\/h3><p>[^<]*Arcade/); assert.ok(!html.includes('999')); assert.match(html, /opened 5 times/); assert.match(html, /last full week/);
const w = await (await c.fetch(new Request('https://u/week?ch=beta&when=now'))).json(); assert.equal(w.from, mon); assert.equal(w.now.find(r => r.event === 'session').n, 5); assert.equal(w.before.find(r => r.event === 'place_open').n, 60); assert.match(report(w), /this week so far/);
c.add('beta', [['place_open', 'pets', '', 1]], addDays(today, -401)); db.exec("DELETE FROM totals WHERE day = '" + today + "'"); c.add('beta', [['visit', 'new', '', 1]], today);
assert.equal(db.prepare('SELECT COUNT(*) c FROM totals WHERE day < ?').get(addDays(today, -400)).c, 0);
for (let i = 0; i < 40; i++) c.add('beta', Array.from({ length: 80 }, (_, j) => ['item', 'k' + i + '_' + j, 'buy', 1]), today);
assert.ok(db.prepare('SELECT COUNT(*) c FROM totals WHERE day = ?').get(today).c <= 3080, 'a flood of made-up keys stops');
console.log('usage-counter: all passed'); fs.writeFileSync(process.env.PAGE || '/dev/null', html);
