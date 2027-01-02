(async function() {
  'use strict';
  const $ = id => document.getElementById(id), core = window.StackadooTransfer;
  let releaseWorld = () => {};
  let source = null, instance = null, starting = false, importing = false, localSource = false, pendingOriginal = null, lookupVersion = 0, findAfterSignIn = false;
  const CH = window.StackadooChannel;   // /game/ (families) or /beta/ (test version): see channel.js
  const BETA_JS = 'counts1';   // bump with the ?v= in play.html; printed in the console so testers can tell what is live
  const say = text => { $('status').textContent = text; };
  // cache6 (Pip dojo9: one reload in ~17 sat at 70% 'Opening the game…' for 2.5+ min with the console silent after
  // Unity's cached-code lines): every loading step is logged with its time, every device-storage read has a time
  // limit (a stuck read falls back to the network), and a watchdog offers 'Tap to retry' if nothing moves for a while.
  const T0 = performance.now(), LIMIT = 20000;
  let lastStage = 'start', lastMove = T0, loadDone = false, watchdog = 0;
  const stage = text => { lastStage = text; lastMove = performance.now(); console.log('[Stackadoo load] ' + text + ' (+' + Math.round(lastMove - T0) + ' ms)'); };
  const moved = () => { lastMove = performance.now(); };
  // twa1: the Android app (com.stackadoo.twa) opens /app/?source=twa, which forwards here with ?source=twa. Chrome only
  // gives the first page an android-app:// referrer, so remember it for this app session. The app is Chrome itself:
  // saves, the device game copy and the parent sign-in are the same stackadoo.com storage as in the Chrome browser.
  const IN_APP = (() => { try {
    const yes = new URLSearchParams(location.search).get('source') === 'twa' || (document.referrer || '').startsWith('android-app://') || sessionStorage.getItem('stackadoo.inApp') === '1';
    if (yes) sessionStorage.setItem('stackadoo.inApp', '1');
    return yes;
  } catch { return false; } })();
  if (IN_APP) document.documentElement.classList.add('in-app');
  // twa1: one big progress bar. It shows real progress (downloaded bytes of the world parts, then Unity's own loader
  // progress) and, between real updates, creeps slowly toward the end of the current step so it never looks frozen on
  // slow phones (Pip: 60-70 s with nothing moving). It never goes backwards and only shows 100% when the game is ready.
  const bar = {shown: 0, target: 0, cap: 0, timer: 0};
  // Unity's own progress reaches 90% once its files are in; the long part on slow phones (starting the game code) comes
  // after that and reports nothing. So Unity 0-90% fills half of what is left, reading the saved world counts too, and
  // the last step creeps toward 97%.
  let unityFrom = .1;
  const unitySpan = () => .99 - unityFrom;
  const unityProgress = value => value < .9 ? progress(unityFrom + unitySpan() * .5 * value / .9, unityFrom + unitySpan() * .5 * Math.min(1, value / .9 + .2))
                                            : progress(unityFrom + unitySpan() * .5, .97);
  function paintBar() {
    const pct = loadDone ? 100 : Math.min(99, Math.floor(bar.shown * 100));
    $('load-fill').style.width = (loadDone ? 100 : Math.max(2, bar.shown * 100)) + '%';
    $('load-percent').textContent = pct + '%';
    $('load-bar').setAttribute('aria-valuenow', String(pct));
    if (pct >= 90 && !loadDone && !$('load-retry')) $('load-title').textContent = 'Almost there!';
  }
  function progress(fraction, creepTo = fraction) {
    bar.target = Math.max(bar.target, Math.min(fraction, .99)); bar.cap = Math.max(bar.cap, bar.target, Math.min(creepTo, .99));
    if (!bar.timer) bar.timer = setInterval(() => {
      if (loadDone) { clearInterval(bar.timer); bar.timer = 0; paintBar(); return; }
      if (bar.shown < bar.target) bar.shown = Math.min(bar.target, bar.shown + Math.max((bar.target - bar.shown) * .3, .003));
      else if (bar.shown < bar.cap - .01) bar.shown += .0012;   // about 0.5% a second
      paintBar();
    }, 250);
  }
  const loadTitle = text => { if (!$('load-retry')) $('load-title').textContent = text; };
  // A phone that still runs the classic game's site-wide /sw.js from before Nov 24, 2026 controls this page on its
  // first visit and would copy the world download into its own cache. This folder's own tiny worker (registered below) takes
  // over as soon as it activates; wait for that, briefly, before downloading.
  async function betaWorkerInCharge() {
    try {
      const sw = navigator.serviceWorker, now = sw && sw.controller;
      if (!now || new URL(now.scriptURL).pathname.startsWith(CH.base)) return;
      stage('page controlled by ' + new URL(now.scriptURL).pathname + '; waiting for the ' + CH.base + ' worker');
      await limit(new Promise(done => sw.addEventListener('controllerchange', done, {once: true})), 'beta worker', 1000);
      stage('the ' + CH.base + ' worker is in charge');
    } catch (e) { stage('continuing without the ' + CH.base + ' worker (' + ((e && e.message) || e) + ')'); }
  }
  const limit = (promise, what, ms = LIMIT) => { let timer; return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(Error('stalled: ' + what)), ms); })]).finally(() => clearTimeout(timer)); };
  const RETRY_KEY = CH.key('retryFromNetwork');
  let fromNetwork = false; try { fromNetwork = !!sessionStorage.getItem(RETRY_KEY); sessionStorage.removeItem(RETRY_KEY); } catch {}
  function offerRetry(why) {
    if (loadDone || $('load-retry')) return;
    stage('STALLED: ' + why + ' (no progress for ' + Math.round((performance.now() - lastMove) / 1000) + ' s); offering Tap to retry');
    const button = document.createElement('button'); button.id = 'load-retry'; button.className = 'button'; button.textContent = 'Tap to retry';
    button.style.cssText = 'font-size:22px;min-height:56px;padding:12px 28px;cursor:pointer';
    button.onclick = () => { try { sessionStorage.setItem(RETRY_KEY, lastStage); } catch {} location.reload(); };
    $('load-message').textContent = 'Opening is taking longer than it should. If it stays stuck, tap to retry (the game downloads again).';
    $('loading').append(button);
  }
  function startWatchdog() {
    clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (loadDone) { clearInterval(watchdog); return; }
      // downloads on a slow connection may take a while per 20 MB part; everything else should keep moving
      const allowed = /^download/.test(lastStage) ? 90000 : /^unity starting/.test(lastStage) ? 60000 : 25000;
      if (performance.now() - lastMove > allowed) { clearInterval(watchdog); offerRetry(lastStage); }
    }, 2000);
  }
  // The site-wide sw.js (old game) would otherwise also control /beta/ and copy every game download into its own
  // cache. This tiny /beta/ worker takes over these pages instead; it has no fetch handler, so requests go straight out.
  try { navigator.serviceWorker?.register('sw.js?v=1', {scope:'./'}).catch(() => {}); } catch {}
  // ---- on-device game cache (Cache Storage; Unity keeps the code files in its own IndexedDB cache) ----
  async function openGameStore(version) {
    try {
      if (!window.caches || !version) return null;
      const name = CH.cache + version, keys = await limit(caches.keys(), 'cache list');
      const old = keys.filter(k => k.startsWith(CH.cache) && k !== name);
      await limit(Promise.all(old.map(k => caches.delete(k))), 'old cache delete');
      let seen = null; try { seen = localStorage.getItem(CH.key('cachedBuild')); } catch {}
      if (fromNetwork || (seen && seen !== version) || (!seen && old.length)) {   // also after a stalled load: fetch Unity's code fresh   // a new build: Unity's cached code files belong to the old one
        await limit(Promise.all(keys.filter(k => k.startsWith('UnityCache')).map(k => caches.delete(k))), 'unity cache delete');
        await limit(new Promise(done => { try { const r = indexedDB.deleteDatabase('UnityCache'); r.onsuccess = r.onerror = r.onblocked = done; } catch { done(); } }), 'unity db delete', 8000).catch(() => {});
      }
      try { localStorage.setItem(CH.key('cachedBuild'), version); } catch {}
      try { navigator.storage?.persist?.(); } catch {}
      const cache = await limit(caches.open(name), 'cache open');
      if (!CH.test) await bringDownload(cache, version, keys);
      return {cache, hit: false};
    } catch (e) { stage('device storage unavailable (' + (e.message || e) + '), using the network'); return null; }
  }
  // /game/ only: until Dec 2026 this game was at /beta/. Reuse that download instead of fetching ~95 MB again, then free
  // its space (unless this device tests the /beta/ version, which looks after its own copy).
  async function bringDownload(cache, version, keys) {
    const from = 'stackadoo-beta-' + version;
    try {
      if (!fromNetwork && keys.includes(from) && !(await cache.match(WORLD_SIZE))) {
        const old = await caches.open(from), size = await old.match('/beta/' + WORLD_SIZE), world = size && await old.match('/beta/' + WORLD);
        if (world) {
          stage('bringing the saved download from /beta/'); const alive = setInterval(moved, 2000);
          try { await limit(cache.put(WORLD, world), 'download move', 60000); await cache.put(WORLD_SIZE, size); stage('saved download brought over'); }
          finally { clearInterval(alive); }
        }
      }
    } catch (e) { stage('could not reuse the /beta/ download (' + ((e && e.message) || e) + ')'); try { await cache.delete(WORLD_SIZE); await cache.delete(WORLD); } catch {} }
    if (!CH.isTester()) for (const k of keys) if (k.startsWith('stackadoo-beta-')) await caches.delete(k).catch(() => {});
  }
  // The world file (about 226 MB packed, 258 MB unpacked) is kept on the device already unpacked, as one disk-backed
  // entry. A later visit hands it to Unity as it is: Unity reads it once into a single buffer of the right size, with
  // no packed copy and no in-page unzip (that pair was the 500+ MB spike while 'Opening the game…').
  const WORLD = 'Build/world-unpacked', WORLD_SIZE = 'Build/world-unpacked-bytes';
  async function savedWorld(store) {
    try {
      if (!store) return null;
      if (fromNetwork) { stage('retry after a stall: dropping the saved world, downloading again'); await limit(Promise.all([store.cache.delete(WORLD_SIZE), store.cache.delete(WORLD)]), 'saved world delete'); return null; }
      const size = await limit(store.cache.match(WORLD_SIZE), 'saved size'), found = size && await limit(store.cache.match(WORLD), 'saved world lookup');
      if (!found) return null;
      const blob = await limit(found.blob(), 'saved world open');   // disk-backed: nothing is read into memory here
      if (!blob.size || blob.size !== Number(await limit(size.text(), 'saved size read'))) { await store.cache.delete(WORLD_SIZE); await store.cache.delete(WORLD); return null; }
      store.hit = true; return blob;
    } catch (e) { stage('saved world not usable (' + (e.message || e) + '), downloading'); try { store.cache.delete(WORLD_SIZE); store.cache.delete(WORLD); } catch {} return null; }
  }
  // Downloads each part (checked against its size and SHA-256), and, when it can, unpacks it straight into the
  // device cache as it arrives: only one 20 MB part is in memory at a time. Without Cache Storage or a built-in
  // gzip unpacker it falls back to handing Unity the packed parts (Unity unpacks them itself).
  async function downloadWorld(parts, store, show, unpack) {
    let writer = null, put = null, pieces = [], size = 0, done = 0;
    if (unpack) { const ds = new DecompressionStream('gzip'); writer = ds.writable.getWriter(); put = store.cache.put(WORLD, new Response(ds.readable, {headers:{'Content-Type':'application/octet-stream'}})); put.catch(() => {}); }
    for (const part of parts) {
      stage('download part ' + (parts.indexOf(part) + 1) + ' of ' + parts.length);
      const download = await fetch(part.url, {cache:'no-store'});
      if (!download.ok) { writer?.abort().catch(() => {}); throw Error('A game download was interrupted. Please try again.'); }
      let bytes;
      if (download.body && download.body.getReader) {   // twa1: read the part as it arrives so the bar moves inside a 20 MB part
        const into = new Uint8Array(part.bytes), reader = download.body.getReader(); let got = 0, shownAt = 0;
        for (;;) {
          const {value, done: finished} = await limit(reader.read(), 'download part ' + (parts.indexOf(part) + 1), 90000);
          if (finished) break;
          if (got + value.byteLength > part.bytes) { reader.cancel().catch(() => {}); writer?.abort().catch(() => {}); throw Error('A game file did not download correctly. Please reload and try again.'); }
          into.set(value, got); got += value.byteLength; moved();
          if (got - shownAt >= 262144 || got === part.bytes) { shownAt = got; show(done + got, false, part.bytes); }
        }
        if (got !== part.bytes) { writer?.abort().catch(() => {}); throw Error('A game file did not download correctly. Please reload and try again.'); }
        bytes = into.buffer;
      } else bytes = await download.arrayBuffer();
      if (bytes.byteLength !== part.bytes) { writer?.abort().catch(() => {}); throw Error('A game file did not download correctly. Please reload and try again.'); }
      if (window.crypto && crypto.subtle && typeof crypto.subtle.digest === 'function') {
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
        if (hash !== part.sha256) { writer?.abort().catch(() => {}); throw Error('A game file did not download correctly. Please reload and try again.'); }
      } else if (window.isSecureContext) {
        writer?.abort().catch(() => {}); throw Error('This browser cannot verify the game download.');
      } else {
        console.warn('[Stackadoo load] skipping SHA-256 on non-HTTPS LAN preview');
      }
      if (part === parts[parts.length - 1]) size = new DataView(bytes).getUint32(bytes.byteLength - 4, true);   // gzip footer: unpacked size
      if (writer) await limit(writer.write(new Uint8Array(bytes)), 'saving part to the device', 60000); else pieces.push(bytes);
      bytes = null; done += part.bytes; show(done, false, 0);
    }
    if (!writer) return new Blob(pieces, {type:'application/octet-stream'});
    stage('download done; finishing the saved copy');
    await limit(writer.close(), 'saved copy close', 60000); await limit(put, 'saved copy write', 60000);
    const blob = await limit((async () => (await store.cache.match(WORLD))?.blob())(), 'saved copy reopen');
    if (!blob || blob.size !== size) { await store.cache.delete(WORLD); throw Error('unpack size'); }
    await limit(store.cache.put(WORLD_SIZE, new Response(String(size))), 'saved size write');   // written last: marks the saved world complete
    return blob;
  }
  // cache3 (Pip dojo6: 536-655 MB for ~2 s while opening): Unity used to read the world through a stream, so the
  // whole file passed through the page twice (thousands of small chunks waiting to be freed, plus its own buffer).
  // Now the page fills ONE buffer of exactly the world's size straight from the device copy (a BYOB read writes into
  // it in place, nothing else is allocated), hands that buffer to Unity, which keeps it as the game file, and drops
  // its own reference. The buffer is only filled when Unity asks for it, after its code has loaded.
  async function worldBuffer(blob) {
    let buffer = new ArrayBuffer(blob.size), offset = 0;
    try {
      const reader = blob.stream().getReader({mode:'byob'});
      while (offset < blob.size) {
        const {value, done} = await limit(reader.read(new Uint8Array(buffer, offset, Math.min(blob.size - offset, 4 << 20))), 'saved world read at ' + Math.round(offset / 1048576) + ' MB');
        if (done) break;
        buffer = value.buffer; offset += value.byteLength; moved(); unityProgress(.9 * offset / blob.size * .95);   // the read hands back the same memory
        if (offset % (64 << 20) < value.byteLength) { stage('world read ' + Math.round(offset / 1048576) + ' MB'); $('load-message').textContent = 'Opening your saved world: ' + Math.round(offset / 1048576) + ' of ' + Math.round(blob.size / 1048576) + ' MB'; }
      }
      reader.releaseLock();
    } catch (e) {   // no in-place reads here (or one stalled): copy 8 MB slices into the buffer instead
      stage('world read by slices (' + (e.message || e) + ')');
      if (buffer.detached || buffer.byteLength !== blob.size) buffer = new ArrayBuffer(blob.size);
      const into = new Uint8Array(buffer);
      for (offset = 0; offset < blob.size; offset += 8 << 20) { into.set(new Uint8Array(await limit(blob.slice(offset, offset + (8 << 20)).arrayBuffer(), 'saved world slice at ' + Math.round(offset / 1048576) + ' MB')), offset); moved(); }
      offset = blob.size;   // every slice landed (the loop steps past the end)
    }
    if (offset !== blob.size) throw Error('The saved game could not be read. Please reload.');
    return buffer;
  }
  const WORLD_URL = new URL('Build/stackadoo-world.data#device', location.href).href;
  function handWorldToUnity(blob, parts) {
    const realFetch = window.fetch;
    window.fetch = function(input, init) {
      const url = typeof input === 'string' ? input : input?.url;
      if (url !== WORLD_URL || !blob) return realFetch.apply(window, arguments);
      window.fetch = realFetch; const source = blob; blob = null;
      stage('unity asked for the world (' + Math.round(source.size / 1048576) + ' MB)');
      const fromDevice = source.packed ? source.arrayBuffer() : worldBuffer(source);
      return fromDevice.catch(e => {   // the saved copy could not be read in time: forget it and use the network
        stage('world read failed (' + (e.message || e) + '); downloading it instead');
        try { localStorage.removeItem(CH.key('cachedBuild')); caches.keys().then(keys => keys.filter(k => k.startsWith(CH.cache)).forEach(k => caches.delete(k))); } catch {}
        return downloadWorld(parts, null, (done) => { moved(); $('load-message').textContent = 'Downloading the world: ' + Math.round(done/1048576) + ' MB'; }, false).then(b => b.arrayBuffer());
      }).then(buffer => { stage('world handed to Unity'); return buffer; }).then(buffer => ({ok:true, status:200, statusText:'OK', url:WORLD_URL, type:'basic', redirected:false, body:null, bodyUsed:false,
        // Unity's reader sets aside a buffer as big as Content-Length before it looks at the body; with no body it uses
        // arrayBuffer() instead, so a 0 here keeps it from reserving a second 258 MB (and from warning about no length)
        headers:new Headers({'Content-Length':'0', 'Content-Type':'application/octet-stream'}),
        arrayBuffer() { const b = buffer; buffer = null; return b ? Promise.resolve(b) : Promise.reject(Error('used')); },   // Unity takes it; the page keeps nothing
        clone() { return this; }}));
    };
    return () => { if (window.fetch !== realFetch && blob) window.fetch = realFetch; blob = null; };
  }
  async function cachedScript(store, url) {
    try {
      if (!store) return url;
      let found = await limit(store.cache.match(url), 'loader lookup');
      if (!found) { const r = await fetch(url, {cache:'no-store'}); if (!r.ok) return url; await limit(store.cache.put(url, r), 'loader save'); found = await limit(store.cache.match(url), 'loader reopen'); }
      return found ? URL.createObjectURL(new Blob([await limit(found.blob(), 'loader read')], {type:'text/javascript'})) : url;
    } catch { return url; }
  }
  function showSource(value, label) {
    localSource = false; source = value; $('players').replaceChildren(); $('transfer').hidden = false;
    for (const name of source.names) {
      const row = document.createElement('label'), input = document.createElement('input'), text = document.createElement('span');
      input.type = 'checkbox'; input.value = name; text.textContent = name;
      input.addEventListener('change', () => { $('import').disabled = !selected().length || importing; });
      row.append(input, text); $('players').append(row);
    }
    $('import').disabled = true; $('source-note').textContent = label;
    say(source.names.length ? 'Choose the player or players you want to copy.' : 'No old games were found here. Try the browser you used before, check a cloud backup, or start a new adventure.');
  }
  function selected() { return [...$('players').querySelectorAll('input:checked')].map(input => input.value); }
  $('check-local').onclick = () => {
    ++lookupVersion;$('cloud').disabled=false;
    try { showSource(core.fromStorage(localStorage), 'Games saved in this browser. The originals will stay unchanged.'); localSource = true; }
    catch (e) { say(e.message || 'This browser did not allow access to old saves. You can choose a backup file instead.'); }
  };
  $('backup-file').onchange = async event => {
    try {
      const file = event.target.files[0]; if (!file) return;
      ++lookupVersion;$('cloud').disabled=false;
      if (file.size > 20 * 1024 * 1024) throw Error('Choose a backup smaller than 20 MB.');
      showSource(core.fromJSON(await file.text()), 'A copy from your backup file. Learning records are included.');
    } catch (e) { say(e.message || 'That backup could not be opened.'); }
    finally { event.target.value = ''; }
  };
  async function checkCloud() {
    const account = window.StackadooBetaAccount, user = account?.auth.currentUser;
    if (!user) { findAfterSignIn=true; $('signin-dialog').showModal(); say('Sign in with the parent account you used before. We will then check for its old backup.'); return; }
    localSource=false;source=null;$('players').replaceChildren();$('transfer').hidden=true;$('import').disabled=true;
    const lookup=++lookupVersion;
    $('cloud').disabled = true; say('Looking for a backup in your parent account…');
    try {
      const {sdk, db} = await firestore();
      const snap = await sdk.getDocFromServer(sdk.doc(db, 'users', user.uid));   // read only: users/{uid} is never written here
      if (lookup!==lookupVersion || account.auth.currentUser?.uid!==user.uid) return;
      const blob = snap.data()?.blob;
      if (!snap.exists() || typeof blob !== 'string') { say('No cloud backup was found. Games may still be saved on the device where you played.'); return; }
      showSource(Object.assign(core.fromJSON(blob), {origin: 'cloud'}), 'Copy from this parent account’s cloud backup. We will not change the cloud backup.');
    } catch { if(lookup===lookupVersion) say('We could not read the cloud backup. Check your connection and parent account, or use a backup file.'); }
    finally { if(lookup===lookupVersion) $('cloud').disabled = false; }
  }
  $('cloud').onclick=checkCloud;
  function openFinder() {
    if(importing)return;
    $('signin-dialog').close();closeWebsiteControls();
    document.body.classList.remove('playing');$('setup').hidden=false;$('game').hidden=true;
    $('check-local').click();
    $('other-saves').open=true;
    if(!source?.names.length) checkCloud();
    $('check-local').focus();
  }
  window.addEventListener('stackadoo-find-players',openFinder);
  $('signin-dialog').addEventListener('close',()=>{findAfterSignIn=false;});
  window.addEventListener('stackadoo-account',event=>{
    ++lookupVersion;
    if(!localSource){source=null;$('players').replaceChildren();$('transfer').hidden=true;$('import').disabled=true;}
    $('cloud').disabled=false;
    if(event.detail.signedIn && findAfterSignIn){findAfterSignIn=false;$('signin-dialog').close();checkCloud();}
    if(event.detail.signedIn) autoImportOldGame();
    cloudSignedIn();
  });
  // ---- d14: grown-up cloud backup / restore, and the old game brought over on sign-in ----
  // Firestore paths: users/{uid}/stackadoo/{player} only (one snapshot per player, written whole with setDoc). users/{uid}
  // and its old-game 'blob' are only ever read. Unity side: CloudSnapshot (export/import with a local copy first) and
  // OldGameAutoImport (already imported here / same name as a player here).
  let fsdk = null, fdb = null;
  const waiting = {};
  async function firestore() {
    const account = window.StackadooBetaAccount;
    if (!account) throw Object.assign(Error('signed out'), {code: 'signed-out'});
    if (!fsdk) fsdk = await import('https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js');
    if (!fdb) {
      fdb = fsdk.getFirestore(account.app);
      const emu = window.STACKADOO_AUTH_CONFIG?.emulator;   // local QA only (never set in the live auth-config.js)
      if (emu?.firestore) fsdk.connectFirestoreEmulator(fdb, emu.firestore[0], emu.firestore[1]);
    }
    return {sdk: fsdk, db: fdb};
  }
  async function gameReady(ms = 600000) {
    const t = performance.now();
    while (!(instance && !starting)) { if (performance.now() - t > ms) throw Object.assign(Error('no game'), {code: 'no-game'}); await new Promise(r => setTimeout(r, 500)); }
  }
  function askUnity(method, arg, kind, ms = 30000) {
    return new Promise((resolve, reject) => {
      if (!instance) { reject(Object.assign(Error('no game'), {code: 'no-game'})); return; }
      const timer = setTimeout(() => { delete waiting[kind]; reject(Object.assign(Error('timeout'), {code: 'timeout'})); }, ms);
      waiting[kind] = result => { clearTimeout(timer); resolve(result); };
      instance.SendMessage('Stackadoo web transfer', method, arg);
    });
  }
  const KB = bytes => Math.max(1, Math.round(bytes / 1024)) + ' KB';
  const when = iso => { try { return new Date(iso).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}); } catch { return iso || 'an earlier day'; } };
  const SNAPSHOT_LIMIT = 900 * 1024, GZIP_FROM = 256 * 1024;
  async function pack(text) {
    if (text.length < GZIP_FROM || !window.CompressionStream) return {encoding: 'json', snapshot: text};
    const gz = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    let bin = ''; for (let i = 0; i < gz.length; i += 0x8000) bin += String.fromCharCode.apply(null, gz.subarray(i, i + 0x8000));
    return {encoding: 'gzip-base64', snapshot: btoa(bin)};
  }
  async function unpack(data) {
    if (data.encoding !== 'gzip-base64') return data.snapshot;
    const bin = atob(data.snapshot), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  function cloudError(e) {
    const code = e?.code || '';
    if (code === 'signed-out') return 'Sign in with your parent account first.';
    if (code === 'no-game') return 'Open the game first, then try again.';
    if (code === 'timeout') return 'The game didn\u2019t answer. Please try again.';
    if (!navigator.onLine || code === 'unavailable' || code === 'failed-precondition') return 'You\u2019re offline. Connect to the internet and try again. Nothing was changed.';
    if (code === 'permission-denied') return 'Your parent account can\u2019t save backups yet. Nothing was changed. Please try again later.';
    if (code === 'invalid-argument' || code === 'resource-exhausted') return 'This game is too big to back up. Nothing was changed.';
    return 'That didn\u2019t work. Nothing was changed. Please try again.';
  }
  const cloudSay = text => { $('cloud-status').textContent = text; };
  function cloudBusy(on) { for (const id of ['cloud-backup', 'cloud-restore', 'cloud-undo']) $(id).disabled = on; $('cloud-list').querySelectorAll('button').forEach(b => b.disabled = on); }
  function askGrownUp(text, yes) {
    return new Promise(resolve => {
      $('cloud-confirm-text').textContent = text; $('cloud-yes').textContent = yes; $('cloud-confirm').hidden = false; $('cloud-yes').focus();
      const finish = answer => { $('cloud-confirm').hidden = true; $('cloud-yes').onclick = $('cloud-no').onclick = null; resolve(answer); };
      $('cloud-yes').onclick = () => finish(true); $('cloud-no').onclick = () => finish(false);
    });
  }
  function signedInUser() { const user = window.StackadooBetaAccount?.auth.currentUser; if (!user) throw Object.assign(Error('signed out'), {code: 'signed-out'}); return user; }
  function cloudSignedIn() { const user = window.StackadooBetaAccount?.auth.currentUser; $('cloud-account').textContent = user ? 'Parent account: ' + (user.email || 'signed in') : 'Sign in with your parent account to back up or restore.'; }
  function openCloud() {
    closeWebsiteControls(); if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
    $('cloud-list').replaceChildren(); $('cloud-confirm').hidden = true; cloudSay(''); cloudSignedIn(); $('cloud-dialog').showModal();
  }
  async function cloudBackup() {
    if (CH.test && CH.ask) { cloudSay('Backups are off in the test version, so your real backup stays safe.'); return; }
    cloudBusy(true); $('cloud-list').replaceChildren();
    try {
      const user = signedInUser(); await gameReady(5000);
      cloudSay('Getting the game ready to back up\u2026');
      const r = await askUnity('CloudExport', '', 'export');
      if (!r.ok) { cloudSay(r.message || 'This game couldn\u2019t be backed up.'); return; }
      const packed = await pack(r.snapshot);
      if (packed.snapshot.length > SNAPSHOT_LIMIT) { cloudSay('This game is too big to back up (' + KB(packed.snapshot.length) + '). Nothing was changed.'); return; }
      const {sdk, db} = await firestore(), ref = sdk.doc(db, 'users', user.uid, 'stackadoo', r.player);
      const old = await sdk.getDocFromServer(ref);
      if (old.exists() && old.data().name !== r.name && !await askGrownUp('Your account already has a backup of ' + (old.data().name || 'another player') + ' from ' + when(old.data().savedAt) + '. Replace it with ' + (r.name || 'this player') + '\u2019s game?', 'Replace backup')) { cloudSay('Nothing was changed.'); return; }
      if (signedInUser().uid !== user.uid) throw Object.assign(Error('account changed'), {code:'signed-out'});
      cloudSay('Backing up\u2026');
      await sdk.setDoc(ref, {schema: 1, player: r.player, name: r.name, savedAt: r.savedAt, gameVersion: JSON.parse(r.snapshot).gameVersion || '', bytes: r.bytes, encoding: packed.encoding, snapshot: packed.snapshot, updatedAt: sdk.serverTimestamp()});
      cloudSay('Backed up ' + (r.name || 'this player') + '\u2019s game to your parent account (' + KB(r.bytes) + ').');
      console.log('[Stackadoo cloud] backup ' + r.player + ' ' + r.bytes + ' bytes (' + packed.encoding + ', ' + packed.snapshot.length + ' stored)');
    } catch (e) { console.warn('[Stackadoo cloud] backup failed', e?.code || e); cloudSay(cloudError(e)); }
    finally { cloudBusy(false); }
  }
  async function cloudRestoreList() {
    cloudBusy(true); $('cloud-list').replaceChildren();
    try {
      const user = signedInUser(); const {sdk, db} = await firestore();
      cloudSay('Looking for backups in your parent account\u2026');
      const list = await sdk.getDocsFromServer(sdk.collection(db, 'users', user.uid, 'stackadoo'));
      const docs = list.docs.filter(d => d.data()?.schema === 1 && typeof d.data().snapshot === 'string');
      if (!docs.length) { cloudSay('No backup was found in this parent account yet. Use Back up to my account first.'); return; }
      cloudSay('Choose the backup to put on this device.');
      for (const d of docs) {
        const data = d.data(), row = document.createElement('div'), text = document.createElement('span'), button = document.createElement('button');
        row.className = 'cloud-row'; text.textContent = (data.name || 'Player') + ' \u00b7 saved ' + when(data.savedAt) + ' \u00b7 ' + KB(data.bytes || data.snapshot.length);
        button.className = 'button cream'; button.textContent = 'Restore this'; button.dataset.player = d.id; button.onclick = () => cloudRestore(data);
        row.append(text, button); $('cloud-list').append(row);
      }
    } catch (e) { console.warn('[Stackadoo cloud] list failed', e?.code || e); cloudSay(cloudError(e)); }
    finally { cloudBusy(false); }
  }
  async function cloudRestore(data) {
    cloudBusy(true);
    try {
      const user = signedInUser(); await gameReady(5000);
      const here = await askUnity('CloudExport', '', 'export');
      const name = here.name || 'this player';
      if (!await askGrownUp('This replaces ' + name + '\u2019s game on this device with the backup of ' + (data.name || 'a player') + ' from ' + when(data.savedAt) + '. We\u2019ll keep a copy of the current game first.', 'Replace ' + name + '\u2019s game')) { cloudSay('Nothing was changed.'); return; }
      if (signedInUser().uid !== user.uid) throw Object.assign(Error('account changed'), {code:'signed-out'});
      cloudSay('Restoring\u2026');
      const text = await unpack(data);
      const r = await askUnity('CloudImport', text, 'import', 60000);
      if (!r.ok) { cloudSay(r.message || 'The restore couldn\u2019t finish. Nothing was changed.'); return; }
      console.log('[Stackadoo cloud] restored ' + r.keys + ' keys into ' + r.player + '; copy of the old game kept in ' + r.backupKey);
      cloudSay('Restored. The game will restart in a moment.');
      setTimeout(() => location.reload(), 2500);   // Unity saved; the page restarts so the game reads the restored save
    } catch (e) { console.warn('[Stackadoo cloud] restore failed', e?.code || e); cloudSay(cloudError(e)); }
    finally { cloudBusy(false); }
  }
  async function cloudUndo() {
    cloudBusy(true);
    try {
      await gameReady(5000);
      if (!await askGrownUp('Put back the game this player had just before the last restore? We\u2019ll keep a copy of the current game first.', 'Put it back')) { cloudSay('Nothing was changed.'); return; }
      const r = await askUnity('CloudUndo', '', 'undo', 60000);
      cloudSay(r.message || (r.ok ? 'Done.' : 'That didn\u2019t work. Nothing was changed.'));
      if (r.ok) setTimeout(() => location.reload(), 2500);
    } catch (e) { cloudSay(cloudError(e)); }
    finally { cloudBusy(false); }
  }
  $('cloud-open').onclick = openCloud; $('cloud-backup').onclick = cloudBackup; $('cloud-restore').onclick = cloudRestoreList; $('cloud-undo').onclick = cloudUndo;
  $('cloud-signin').onclick = () => { $('cloud-dialog').close(); $('signin-dialog').showModal(); };
  // Old game on sign-in (d15, Amy 20 Nov: parents don't look unless something blocks the game, and kids tap everything):
  // users/{uid}.blob (read only) -> the game says which players are new on this device -> a grown-up hold blocks the game ->
  // a checklist with nothing ticked (Bring selected / Bring all / Not now). Nothing comes over by itself. "Not now" is
  // remembered on this device; Parent account -> Find my saved players still lists them. The notice is built from what the
  // game really brought over.
  const AUTO_KEY = uid => 'stackadoo.beta.oldGameAuto.' + uid;
  const HOLD_MS = 3000;
  let autoBusy = false;
  function sendImport(payload) { return new Promise(resolve => { waiting.transfer = resolve; importing = true; instance.SendMessage('Stackadoo web transfer', 'ImportSelected', payload); }); }
  function kidNotice(text) {
    $('transfer-result').replaceChildren(document.createTextNode(text));
    document.querySelector('.transfer-notice').hidden = false;
  }
  function broughtWords(r) {
    const got = r.imported || [], n = got.length;
    if (!n) return 'Those players were already here, so nothing new was brought over.';
    const list = n > 6 ? got.slice(0, 5).join(', ') + ' and ' + (n - 5) + ' more' : got.join(', ');
    return 'Brought over ' + n + (n === 1 ? ' player: ' : ' players: ') + list + '.' + (n > 1 ? ' Swipe \u203A on \u201CWho\u2019s playing?\u201D to see everyone.' : '')
      + (r.skipped?.length ? ' ' + r.skipped.length + ' ' + (r.skipped.length === 1 ? 'was' : 'were') + ' already here.' : '');
  }
  // The hold: pointer or Space/Enter held for 3 s. Letting go, sliding off or a second finger starts it over.
  function holdButton(button, onDone) {
    let timer = null;
    const stop = () => { clearTimeout(timer); timer = null; button.classList.remove('holding'); };
    const begin = e => { if (timer || button.disabled) return; if (e) e.preventDefault(); button.classList.add('holding'); timer = setTimeout(() => { stop(); onDone(); }, HOLD_MS); };
    button.onpointerdown = e => { if (e.isPrimary === false) { stop(); return; } try { button.releasePointerCapture(e.pointerId); } catch {} begin(e); };   // no capture: sliding off must stop it
    button.onpointerup = button.onpointercancel = stop;
    button.onpointerleave = stop;
    button.oncontextmenu = e => e.preventDefault();
    button.onkeydown = e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) begin(e); else if (e.key === ' ' || e.key === 'Enter') e.preventDefault(); };
    button.onkeyup = e => { if (e.key === ' ' || e.key === 'Enter') stop(); };
    button.onclick = e => e.preventDefault();   // a quick tap does nothing
    return stop;
  }
  // Resolves to the chosen player names (as the game listed them) or null for "Not now".
  function chooseOldPlayers(fresh, preview) {
    return new Promise(resolve => {
      const dlg = $('old-game-dialog'), n = fresh.length;
      $('old-game-intro').textContent = 'Your old Stackadoo game has ' + n + (n === 1 ? ' player' : ' players') + ' not on this device yet.';
      $('old-game-gate').hidden = false; $('old-game-pick').hidden = true; $('old-game-big').hidden = true;
      $('old-game-list').replaceChildren();
      const boxes = fresh.map(p => {
        const row = document.createElement('label'), box = document.createElement('input'), text = document.createElement('span');
        box.type = 'checkbox'; box.value = p.name; box.checked = false;
        text.textContent = p.name;
        if (p.nameTaken) { const note = document.createElement('small'); note.textContent = '. A player here has this name, so it will be added as \u201C' + p.newName + '\u201D'; text.append(note); }
        row.append(box, text); $('old-game-list').append(row);
        box.onchange = update; return {box, p};
      });
      const used = preview.usedBytes || 0, ask = preview.askAboveBytes || 700 * 1024, refuse = preview.refuseAboveBytes || 950 * 1024;
      const total = list => used + list.reduce((a, x) => a + (x.p.bytes || 0), 0);
      function update() {
        const picked = boxes.filter(x => x.box.checked), t = total(picked);
        $('old-game-bring').disabled = !picked.length || t > refuse;
        $('old-game-bring').textContent = picked.length ? 'Bring ' + picked.length + ' selected' : 'Bring selected';
        $('old-game-size').textContent = 'This browser can keep about 1 MB of game saves. ' + (picked.length ? 'With these: about ' + KB(t) + '.' : 'In use now: about ' + KB(used) + '.') + (t > refuse ? ' That is too much for this browser at once. Choose fewer players.' : '');
        $('old-game-big').hidden = true;
      }
      $('old-game-all').textContent = 'Bring all ' + n;
      $('old-game-all').disabled = total(boxes) > refuse;
      if (total(boxes) > refuse) $('old-game-all').title = 'Too much for this browser at once. Choose fewer players.';
      let stopHold = () => {};
      let done = false;
      const finish = names => { done = true; stopHold(); dlg.oncancel = dlg.onclose = null; dlg.close(); resolve(names); };
      const bring = list => {
        if (!list.length) return;
        const t = total(list);
        if (t > refuse) { update(); return; }
        if (t > ask) {
          $('old-game-big-text').textContent = 'That is a lot for this browser (about ' + KB(t) + ' of its 1 MB). There may be little room left for new building. Bring anyway?';
          $('old-game-big').hidden = false; $('old-game-anyway').focus();
          $('old-game-anyway').onclick = () => finish(list.map(x => x.p.name));
          $('old-game-fewer').onclick = () => { $('old-game-big').hidden = true; };
          return;
        }
        finish(list.map(x => x.p.name));
      };
      stopHold = holdButton($('old-game-hold'), () => { $('old-game-gate').hidden = true; $('old-game-pick').hidden = false; update(); $('old-game-list').querySelector('input')?.focus(); });
      $('old-game-later').onclick = $('old-game-skip').onclick = () => finish(null);
      $('old-game-bring').onclick = () => bring(boxes.filter(x => x.box.checked));
      $('old-game-all').onclick = () => bring(boxes);
      dlg.oncancel = e => { e.preventDefault(); finish(null); };
      dlg.onclose = () => { if (!done) finish(null); };
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      if ($('signin-dialog').open) $('signin-dialog').close();   // the parent just signed in there; this one is the next step
      update(); dlg.showModal(); $('old-game-hold').focus();
    });
  }
  async function autoImportOldGame() {
    const account = window.StackadooBetaAccount, user = account?.auth.currentUser;
    if (!user || autoBusy) return;
    let handled = null; try { handled = localStorage.getItem(AUTO_KEY(user.uid)); } catch { return; }
    if (handled) { console.log('[Stackadoo old game] already handled on this device (' + handled + ')'); return; }
    autoBusy = true;
    const mark = how => { try { localStorage.setItem(AUTO_KEY(user.uid), how + ' ' + new Date().toISOString()); } catch {} console.log('[Stackadoo old game] ' + how); };
    try {
      const {sdk, db} = await firestore();
      const snap = await sdk.getDocFromServer(sdk.doc(db, 'users', user.uid));   // read only
      if (account.auth.currentUser?.uid !== user.uid) return;
      const blob = snap.exists() ? snap.data()?.blob : null;
      if (typeof blob !== 'string') { mark('no old game'); return; }
      const old = core.fromJSON(blob);
      if (!old.names.length) { mark('no old players'); return; }
      await gameReady();
      if (account.auth.currentUser?.uid !== user.uid) return;
      while (importing) await new Promise(r => setTimeout(r, 500));
      const preview = await askUnity('OldGamePreview', core.select(old, old.names, 'cloud'), 'preview', 60000);
      if (!preview.ok) { console.warn('[Stackadoo old game] preview failed', preview.message); return; }
      const fresh = preview.players.filter(p => !p.alreadyHere);
      console.log('[Stackadoo old game] ' + preview.players.length + ' old players, ' + fresh.length + ' new here, about ' + KB(preview.usedBytes) + ' in use');
      if (!fresh.length) { mark('nothing new'); return; }
      const names = await chooseOldPlayers(fresh, preview);
      if (!names) { mark('not now'); return; }
      while (importing) await new Promise(r => setTimeout(r, 500));
      kidNotice('Bringing your old players over\u2026');
      const r = await sendImport(core.select(old, names, 'cloud'));
      if (!r.ok) { kidNotice(r.message || 'We couldn\u2019t bring over your old game this time. Nothing was changed.'); return; }
      kidNotice(broughtWords(r));
      mark('imported ' + (r.imported || []).length);
    } catch (e) { console.warn('[Stackadoo old game] auto import stopped', e?.code || e); }
    finally { autoBusy = false; }
  }
  window.StackadooBeta = {
    askLeave,
    cardOpen(open) {
      unityBackReady = true;
      $('website-controls').hidden = open;
      if (open) closeWebsiteControls();
    },
    cloudResult(kind, json) { const done = waiting[kind]; delete waiting[kind]; if (done) done(JSON.parse(json)); },
  transferResult(json) {
    importing = false; const result = JSON.parse(json);
    if (waiting.transfer) { const done = waiting.transfer; delete waiting.transfer; pendingOriginal = null; done(result); return; }
    let words = result.ok && Array.isArray(result.imported) ? broughtWords(result) : result.message;   // d15: from what the game brought over
    if (result.ok && pendingOriginal) {
      try {
        const current = core.select(core.fromStorage(localStorage), pendingOriginal.names);
        words += current === pendingOriginal.payload ? '\nChecked: the selected original browser saves are unchanged.' : '\nThe old browser saves changed during the test. Keep both versions and review before continuing.';
      } catch { words += '\nThe originals could not be rechecked. Please keep your old game.'; }
    }
    pendingOriginal = null;
    $('transfer-result').textContent = words;
    document.querySelector('.transfer-notice').hidden = false;
    $('import').disabled = !selected().length;
    if (!result.ok) $('retry-transfer').focus();
    // Originals stay in the old game's storage. Unity keeps their complete source records in its own save.
  }};
  async function start(payload, originalSnapshot = null) {
    if (starting || importing) return;
    starting = true; $('skip').disabled = $('import').disabled = true;
    try {
      if (!instance) {
        // Saves from when this game was at /beta/. If they are there but can't be copied, stop: never open an empty game over them.
        try { const got = await limit(CH.bringSaves(), 'save copy'); stage('saves: ' + (typeof got === 'number' ? got + ' files brought from /beta/' : got)); }
        catch (e) { stage('save copy failed: ' + ((e && e.message) || e)); throw Error('Your saved game is safe, but we couldn\u2019t open it yet. Please tap Play Stackadoo to try again.'); }
        unityFrom = .1;   // where the bar is when Unity's own loader takes over (no world parts: early)
        const response = await fetch('game-config.json', {cache:'no-store'});
        if (!response.ok) throw Error('The browser game is not available yet. Please try again later.');
        const config = await response.json();
        function pickTextureFormat(cfg) {
          if (!cfg || !cfg.etc2 || !cfg.etc2.dataParts) return { format: 'dxt', parts: cfg.dataParts, cacheKey: cfg.buildVersion };
          try {
            const c = document.createElement('canvas');
            const gl = c.getContext('webgl2') || c.getContext('webgl');
            if (gl) {
              const hasEtc = !!gl.getExtension('WEBGL_compressed_texture_etc');
              const hasS3tc = !!gl.getExtension('WEBGL_compressed_texture_s3tc');
              try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
              if (hasEtc && !hasS3tc) return { format: 'etc2', parts: cfg.etc2.dataParts, cacheKey: cfg.buildVersion + '-etc2' };
            }
          } catch {}
          return { format: 'dxt', parts: cfg.dataParts, cacheKey: cfg.buildVersion };
        }
        const tex = pickTextureFormat(config);
        $('setup').hidden = true; $('game').hidden = false; document.body.classList.add('playing'); $('loading').hidden = false; progress(.02, .05);
        stage('config ' + config.buildVersion + ' (tex ' + tex.format + ')' + (fromNetwork ? ' (retry after a stall: fresh download)' : '')); startWatchdog();
        stage('texture format: ' + tex.format);
        // Keep the game on this device: each build is stored once in Cache Storage (named by buildVersion; files are
        // keyed by their ?v=<sha> URLs), so later visits load the world without downloading it again. Older builds'
        // copies are removed when the version changes. If storage is unavailable (private mode, quota) we just download.
        await betaWorkerInCharge();
        const store = await openGameStore(tex.cacheKey); progress(.04, .06);
        console.log('[Stackadoo web] beta.js ' + BETA_JS + ' | game-config ' + config.buildVersion + ' | tex ' + tex.format + ' | unity ' + (config.unityCommit || '?') + (config.webDeploy ? ' | deploy ' + config.webDeploy : ''));
        if (tex.parts) {
          const total = tex.parts.reduce((sum, part) => sum + part.bytes, 0);
          // Download: 5% -> 75% by bytes (it creeps toward the end of the part being downloaded). Then Unity: 75% -> 99%.
          const show = (done, saved, partBytes = 0) => {
            if (saved) { progress(.2, .3); loadTitle('Opening your world…'); $('load-tip').textContent = 'Your world is saved on this device, so no big download this time.'; }
            else { progress(.05 + .7 * done / total, .05 + .7 * Math.min(total, done + partBytes) / total); loadTitle('Downloading your world…'); }
            $('load-message').textContent = (saved ? 'Opening the saved world: ' : 'Downloading the world: ') + Math.round(done/1024/1024) + ' of ' + Math.round(total/1024/1024) + ' MB'; };
          stage('looking for the saved world');
          let world = await savedWorld(store);
          unityFrom = world ? .2 : .75;
          if (world) { stage('saved world found (' + Math.round(world.size / 1048576) + ' MB)'); show(total, true); }
          else {
            const unpack = !!(store && window.DecompressionStream);
            if (!unpack) { const w0 = await downloadWorld(tex.parts, store, show, false); w0.packed = true; world = w0; } else
            try { world = await downloadWorld(tex.parts, store, show, unpack); }
            catch (e) { const why = (e && e.message) || String(e); if (!unpack || /^A game/.test(why)) throw e; stage('saving on the device failed (' + why + '), playing from the download'); try { await limit(store.cache.delete(WORLD), 'saved world delete'); } catch {} world = await downloadWorld(tex.parts, store, show, false); world.packed = true; }   // storage full etc.: play from the download
          }
          config.dataUrl = WORLD_URL; releaseWorld = handWorldToUnity(world, tex.parts); world = null;   // memory (phones): read once into the buffer Unity keeps
          $('load-message').textContent = 'Opening the game…'; progress(unityFrom, unityFrom + .05);
        }
        stage('loading the Unity loader');
        const loaderSrc = await cachedScript(store, config.loaderUrl);
        try {
        await new Promise((resolve,reject) => { const script = document.createElement('script'); script.src = loaderSrc; script.onload=resolve; script.onerror=()=>reject(Error('The game download did not start. Please check your connection.')); document.body.append(script); });
        if (loaderSrc.startsWith('blob:')) URL.revokeObjectURL(loaderSrc);
        stage('unity starting'); loadTitle('Building Math Meadow…');
        let shown = -1;
        instance = await createUnityInstance($('unity-canvas'), {...config, cacheControl:url=>url.startsWith('blob:')||url===WORLD_URL?'no-store':(store && /[?&]v=/.test(url)?'immutable':'must-revalidate'), devicePixelRatio:Math.min(window.devicePixelRatio || 1,1.5), showBanner:(message,type)=>{if(type==='error') $('load-message').textContent=message;}}, value => { unityProgress(value); const step = Math.floor(value * 4); if (step !== shown) { shown = step; stage('unity starting: ' + Math.round(value * 100) + '%'); } else moved(); });
        loadDone = true; clearInterval(watchdog); paintBar(); stage('game ready');
        } finally { releaseWorld(); releaseWorld = () => {}; }   // Unity has the world; the page keeps no reference to it
        $('loading').hidden = true; $('full-screen').disabled = false;
      }
      $('setup').hidden = true; $('game').hidden = false; document.body.classList.add('playing');
      if (payload) { pendingOriginal = originalSnapshot; importing = true; document.querySelector('.transfer-notice').hidden = false; $('transfer-result').textContent='Bringing your selected games and learning records…'; instance.SendMessage('Stackadoo web transfer','ImportSelected',payload); }
      try { localStorage.setItem('stackadoo.beta.hasPlayed','1'); } catch {}
      $('unity-canvas').focus();
    } catch (e) { loadDone = true; clearInterval(watchdog); stage('failed: ' + ((e && e.message) || e)); document.body.classList.remove('playing'); $('setup').hidden=false; $('game').hidden=true; say((e && e.message) || 'The game could not start. Please try again in an up-to-date browser.'); }
    finally { starting=false; $('skip').disabled=false; $('import').disabled=importing || !selected().length; }
  }
  $('skip').onclick=()=>start(null);
  $('import').onclick=()=>{ try { const names=selected(), payload=core.select(source,names,source.origin); start(payload,localSource?{names,payload}:null); } catch(e) {say(e.message);} };
  $('full-screen').onclick=async()=>{
    closeWebsiteControls();
    try {
      if (!$('unity-canvas').requestFullscreen) throw Error('Fullscreen unavailable');
      await $('unity-canvas').requestFullscreen();
    } catch {
      $('transfer-result').textContent='The game already fills your browser. This browser could not hide its tabs and address bar.';
      document.querySelector('.transfer-notice').hidden=false;
    }
  };
  function closeWebsiteControls() { $('website-tools').hidden=true; $('website-controls').setAttribute('aria-expanded','false'); $('website-controls').textContent='⋯'; }
  function openWebsiteControls() { $('website-tools').hidden=false; $('website-controls').setAttribute('aria-expanded','true'); $('website-controls').textContent='Close website controls'; }
  function askGrownUpGate(onAllowed) {
    const dlg = $('grownup-gate-dialog');
    if (!dlg) { onAllowed(); return; }
    let stopHold = () => {};
    const cleanup = () => { stopHold(); dlg.onclose = null; };
    stopHold = holdButton($('grownup-gate-hold'), () => { cleanup(); dlg.close(); onAllowed(); });
    $('grownup-gate-cancel').onclick = () => { cleanup(); dlg.close(); };
    dlg.onclose = cleanup;
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    dlg.showModal();
    $('grownup-gate-hold').focus();
  }
  $('website-controls').onclick=()=>{ const open=$('website-tools').hidden; if (!open) { closeWebsiteControls(); return; } askGrownUpGate(openWebsiteControls); };
  // WebGL context loss recovery (Google Play App Stability on 4 GB devices / app backgrounding).
  $('unity-canvas').addEventListener('webglcontextlost', event => {
    event.preventDefault();
    console.warn('[Stackadoo web] webglcontextlost detected');
    if ($('context-lost-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'context-lost-banner';
    banner.setAttribute('role', 'alert');
    banner.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;background:rgba(255,248,231,0.96);color:#173b4e;font:600 20px system-ui,sans-serif;text-align:center;';
    banner.innerHTML = '<h2 style="margin:0;font-size:26px">Stackadoo paused for a moment</h2><p style="margin:0;max-width:440px;font-weight:400">Your progress is saved. Tap below to pick up right where you left off.</p>';
    const btn = document.createElement('button');
    btn.className = 'button green';
    btn.textContent = 'Resume game';
    btn.style.cssText = 'font-size:20px;min-height:52px;padding:12px 28px;cursor:pointer;';
    btn.onclick = () => location.reload();
    banner.append(btn);
    document.body.append(banner);
  }, false);
  $('unity-canvas').addEventListener('webglcontextrestored', () => {
    console.log('[Stackadoo web] webglcontextrestored');
    const banner = $('context-lost-banner');
    if (banner) banner.remove();
  }, false);
  $('game-account').onclick=()=>$('signin-dialog').showModal();
  $('retry-transfer').onclick=()=>{if(importing)return; closeWebsiteControls(); document.body.classList.remove('playing'); $('setup').hidden=false;$('game').hidden=true;$('check-local').focus();};
  $('dismiss-transfer').onclick=()=>{document.querySelector('.transfer-notice').hidden=true;};
  $('game-help').onclick=()=>$('game-help-dialog').showModal();
  document.querySelector('#auth-account a.button.cream').onclick=event=>{event.preventDefault();$('signin-dialog').close();start(null);};
  $('auth-find-players').onclick=event=>{event.preventDefault();openFinder();};
  // A reload keeps the current history entry. Never stack guards or copy an
  // email sign-in code (auth-ui.js has already removed it from the address).
  const leave = $('leave-dialog');
  let leaving = false, unityBackReady = false;
  function armBack() {
    if (!history.state?.stackadooPlay) history.pushState({stackadooPlay:true}, '');
  }
  function askLeave() {
    if (leaving || document.querySelector('dialog[open]')) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    leave.showModal();
    $('keep-playing').focus();
  }
  function handleBack() {
    if (leaving) return;
    const dialog = document.activeElement?.closest('dialog[open]') || document.querySelector('dialog[open]');
    if (dialog) {
      if (dialog.id === 'old-game-dialog') $('old-game-later').click();
      else if (dialog.id === 'cloud-dialog' && !$('cloud-confirm').hidden) $('cloud-no').click();
      else if (dialog.id === 'grownup-gate-dialog') $('grownup-gate-cancel').click();
      else dialog.close();
      return;
    }
    if (!$('website-tools').hidden) { closeWebsiteControls(); return; }
    if (instance && !$('setup').hidden) { start(null); return; }
    if (instance && unityBackReady) {
      instance.SendMessage('Stackadoo web transfer', 'PageBack', '');
      return;
    }
    askLeave();
  }
  $('keep-playing').onclick = () => leave.close();
  $('leave-game').onclick = () => {
    leaving = true;
    leave.close();
    // Skip both the guard and the game. A fresh TWA has no previous document.
    if (history.length > 2) history.go(-2);
    else {
      // If this tab cannot be closed, remove the guard before replacing
      // the game so Back from the website does not reopen it.
      window.close();
      history.back();
      setTimeout(() => location.replace('index.html'), 300);
    }
  };
  $('cloud-dialog').addEventListener('close', () => {
    if (!$('cloud-confirm').hidden) $('cloud-no').click();
  });
  window.addEventListener('popstate', () => {
    if (leaving || history.state?.stackadooPlay) return;
    armBack();
    handleBack();
  });
  window.addEventListener('pageshow', () => { leaving = false; armBack(); });
  // Chrome can skip a history entry created before the first user gesture.
  // CloseWatcher also catches system Back in that case. Native dialogs have
  // their own close watchers, so leave their cancel/close events in charge.
  function watchBack() {
    if (!IN_APP || !window.CloseWatcher || leaving) return;
    const watcher = new CloseWatcher();
    watcher.onclose = () => {
      if (leaving) return;
      watchBack();
      if (!document.querySelector('dialog[open]')) handleBack();
    };
  }
  armBack();
  watchBack();

  const entry=new URLSearchParams(location.search);
  function begin() {
    if(entry.has('account')) openFinder();
    else if(entry.has('transfer')) $('check-local').click();
    else start(null);
  }
  // Old bookmarks and links still come to /beta/. Send families to the real game; a grown-up can choose to test.
  if (CH.ask && !CH.isTester()) {
    $('test-real').href = '/game/' + location.search;
    $('setup').hidden = true; $('test-gate').hidden = false;
    const stop = holdButton($('test-hold'), () => { stop(); CH.setTester(); $('test-gate').hidden = true; $('setup').hidden = false; begin(); });
  } else begin();
})();
