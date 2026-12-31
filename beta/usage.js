/* Anonymous usage totals ("the Pet Store was opened 3 times"). Never sends a name, grade, id, cookie or time.
   The game calls allow(1) first; it stays silent if a grown-up turned counting off in Grown-ups settings,
   or if the browser asks not to be tracked. Every failure is ignored, so the game is never held up. */
(function () {
  'use strict';
  const CH = /\/game\/[^/]*$/.test(location.pathname) ? 'game' : 'beta', nav = navigator;
  const no = nav.globalPrivacyControl === true || nav.doNotTrack === '1' || window.doNotTrack === '1';
  let on = false, timer = 0, box = new Map();
  function send() {
    timer = 0; if (!on || !box.size) return;
    const all = [...box.values()]; box = new Map();
    for (let i = 0; i < all.length; i += 60) {
      try { fetch('/api/events/add', { method: 'POST', body: JSON.stringify({ ch: CH, e: all.slice(i, i + 60) }), keepalive: true, credentials: 'omit', cache: 'no-store' }).catch(() => {}); } catch (e) {}
    }
  }
  window.StackadooUsage = {
    allow(yes) { on = !!yes && !no; if (!on) { box = new Map(); clearTimeout(timer); timer = 0; } },
    add(event, key, bucket, n) {
      if (!on) return;
      const id = event + '|' + key + '|' + bucket, row = box.get(id);
      if (row) row[3] = Math.min(3600, row[3] + n); else if (box.size < 400) box.set(id, [event, key, bucket, Math.min(3600, n)]);
      if (!timer) timer = setTimeout(send, 60000);
    }
  };
  addEventListener('pagehide', send);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(timer); send(); } });
})();
