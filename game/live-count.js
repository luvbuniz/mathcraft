/* Live player heartbeat for /game/. COPPA-safe: a random id kept only in this
   variable, never saved to cookies, localStorage, or sessionStorage. */
(function () {
  'use strict';
  var ENDPOINT = '/api/live/hb';
  var tabId;
  try { tabId = crypto.randomUUID(); } catch (e) { return; }
  var timer = null;
  function beat() {
    try {
      fetch(ENDPOINT, { method: 'POST', body: tabId, keepalive: true, credentials: 'omit', cache: 'no-store' }).catch(function () {});
    } catch (e) {}
  }
  function start() {
    if (timer !== null) return;
    beat();
    timer = setInterval(beat, 30000);
  }
  function stop() {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else start();
  });
  if (!document.hidden) start();
})();
