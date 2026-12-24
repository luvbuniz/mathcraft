/* The new game lives in two folders, and this file (the same in both) keeps them apart:
     /game/  the game families play (every Play button on stackadoo.com goes here)
     /beta/  the test version, where new ideas are tried first
   Both are on stackadoo.com, so they share one browser storage. Unity keeps saves in IndexedDB '/idbfs', in a folder
   named md5(address of the page's folder), so each version has its own saves. Until Dec 2026 the families' game was at
   /beta/, so its saves are in the /beta/ folder: bringSaves() copies them to the /game/ folder once. It only ever adds
   to an empty /game/ folder and never changes or removes the /beta/ copy. It also runs on /beta/ BEFORE the test game
   opens, so the copy is always the real game from before any testing. */
(function () {
  'use strict';
  const path = location.pathname, id = /\/game\/[^/]*$/.test(path) ? 'game' : 'beta';
  const MARK = 'stackadoo.game.savesBrought', TESTER = 'stackadoo.tester';
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  function md5(text) {   // RFC 1321; only used to find Unity's save folder name
    const s = [7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21], b = new TextEncoder().encode(text), n = ((b.length + 8) >> 6) + 1, w = new Int32Array(n * 16);
    b.forEach((v, i) => { w[i >> 2] |= v << (i % 4 * 8); }); w[b.length >> 2] |= 128 << (b.length % 4 * 8); w[n * 16 - 2] = b.length * 8;
    let h = [1732584193, -271733879, -1732584194, 271733878];
    for (let o = 0; o < w.length; o += 16) {
      let [a, x, c, d] = h;
      for (let i = 0; i < 64; i++) {
        const r = i >> 4, f = r === 0 ? (x & c) | (~x & d) : r === 1 ? (d & x) | (~d & c) : r === 2 ? x ^ c ^ d : c ^ (x | ~d);
        const g = r === 0 ? i : r === 1 ? (5 * i + 1) % 16 : r === 2 ? (3 * i + 5) % 16 : 7 * i % 16;
        const t = (a + f + Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) + w[o + g]) | 0, k = s[r * 4 + i % 4];
        a = d; d = c; c = x; x = (x + (t << k | t >>> (32 - k))) | 0;
      }
      h = [h[0] + a | 0, h[1] + x | 0, h[2] + c | 0, h[3] + d | 0];
    }
    return h.map(v => [0, 8, 16, 24].map(k => (v >>> k & 255).toString(16).padStart(2, '0')).join('')).join('');
  }
  const folder = name => '/idbfs/' + md5(location.origin + '/' + name);

  function openSaves() {   // null when this browser has no Unity saves (or allows none); never creates the database
    return new Promise((resolve, reject) => {
      let q; try { q = indexedDB.open('/idbfs'); } catch { resolve(null); return; }
      let missing = false;
      q.onupgradeneeded = () => { missing = true; q.transaction.abort(); };
      q.onsuccess = () => resolve(q.result);
      q.onerror = e => { e.preventDefault(); missing || !q.error || /InvalidState|Security|NotAllowed/.test(q.error.name) ? resolve(null) : reject(q.error); };
    });
  }
  /* Resolves to 'done before' | 'nothing to bring' | 'already playing' | the number of files copied.
     Rejects if the saves are there but could not be copied: the caller must not open an empty game then. */
  async function bringSaves() {
    if (read(MARK)) return 'done before';
    const db = await openSaves(); let result = 'nothing to bring';
    if (db) try {
      if (db.objectStoreNames.contains('FILE_DATA')) result = await new Promise((resolve, reject) => {
        const tx = db.transaction('FILE_DATA', 'readwrite'), files = tx.objectStore('FILE_DATA'), from = folder('beta'), to = folder('game');
        let out = 'nothing to bring';
        tx.oncomplete = () => resolve(out); tx.onabort = tx.onerror = () => reject(tx.error || Error('save copy stopped'));
        files.getAllKeys().onsuccess = e => {
          const keys = e.target.result.map(String);
          if (keys.some(k => k.startsWith(to + '/'))) { out = 'already playing'; return; }
          const mine = keys.filter(k => k === from || k.startsWith(from + '/'));
          if (mine.length) out = mine.length;
          mine.forEach(k => { files.get(k).onsuccess = r => files.put(r.target.result, to + k.slice(from.length)); });   // one transaction: all of it or none
        };
      });
    } finally { db.close(); }
    write(MARK, new Date().toISOString() + ' ' + result);
    return result;
  }
  window.StackadooChannel = Object.freeze({
    id, test: id === 'beta', base: path.replace(/[^/]*$/, ''), cache: 'stackadoo-' + id + '-', key: name => 'stackadoo.' + id + '.' + name,
    ask: /^\/beta\//.test(path),   // on the website, visitors who land here by an old link are asked first
    isTester: () => read(TESTER) === '1', setTester: () => write(TESTER, '1'),
    bringSaves, folder
  });
})();
