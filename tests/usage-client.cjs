/* beta/usage.js: sums, one send a minute, silent when switched off or asked not to track. node tests/usage-client.cjs */
const assert = require('node:assert'), fs = require('fs'), vm = require('vm'), src = fs.readFileSync(__dirname + '/../beta/usage.js', 'utf8');
function page(nav = {}, path = '/beta/play.html') {
  const w = { sent: [], timers: [], on: {}, location: { pathname: path }, navigator: nav, document: { hidden: false, addEventListener: (t, f) => { w.on[t] = f; } }, addEventListener: (t, f) => { w.on[t] = f; },
    setTimeout: (f, ms) => w.timers.push([f, ms]), clearTimeout() {}, fetch: (u, o) => { w.sent.push([u, o]); return Promise.reject(Error('offline')); } };
  w.window = w; vm.runInNewContext(src, w); return w;
}
let p = page(); p.StackadooUsage.add('math', 'addition', 'right', 1); assert.equal(p.timers.length, 0, 'silent until the game allows it');
p.StackadooUsage.allow(1); for (let i = 0; i < 3; i++) p.StackadooUsage.add('math', 'addition', 'right', 1); p.StackadooUsage.add('place_open', 'pets', '', 1);
assert.equal(p.timers.length, 1); assert.equal(p.timers[0][1], 60000); p.timers[0][0](); assert.equal(p.sent.length, 1);
assert.deepEqual(JSON.parse(p.sent[0][1].body), { ch: 'beta', e: [['math', 'addition', 'right', 3], ['place_open', 'pets', '', 1]] }); assert.equal(p.sent[0][1].credentials, 'omit'); assert.equal(p.sent[0][1].headers, undefined);
p.StackadooUsage.add('pet', 'any', 'tap', 1); p.document.hidden = true; p.on.visibilitychange(); assert.equal(p.sent.length, 2, 'sends when the page is left');
p.StackadooUsage.add('pet', 'any', 'tap', 1); p.StackadooUsage.allow(0); p.on.pagehide(); p.StackadooUsage.add('pet', 'any', 'tap', 1); p.on.pagehide(); assert.equal(p.sent.length, 2, 'the switch stops it and drops what was waiting');
for (const nav of [{ doNotTrack: '1' }, { globalPrivacyControl: true }]) { p = page(nav); p.StackadooUsage.allow(1); p.StackadooUsage.add('pet', 'any', 'tap', 1); p.on.pagehide(); assert.equal(p.sent.length, 0); }
p = page({}, '/game/'); p.StackadooUsage.allow(1); for (let i = 0; i < 130; i++) p.StackadooUsage.add('item', 'k' + i, 'buy', 1); p.on.pagehide(); assert.equal(p.sent.length, 3); assert.equal(JSON.parse(p.sent[0][1].body).ch, 'game');
process.on('unhandledRejection', e => { throw e; }); setTimeout(() => console.log('usage-client: all passed'), 20);
