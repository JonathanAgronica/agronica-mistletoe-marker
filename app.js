(function () {
  'use strict';
  var KEY = 'agronica-mistletoe-session-v1';
  var $ = function (id) { return document.getElementById(id); };

  var state = load();       // persisted: marks, track, extraTracks
  var watchId = null, tickTimer = null, wakeLock = null;
  var lastPos = null;       // {lat, lon, acc, ts}
  var running = false;

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && Array.isArray(s.marks) && Array.isArray(s.track)) {
        s.extraTracks = s.extraTracks || [];
        s.created = s.created || Date.now();
        return s;
      }
    } catch (e) { /* ignore */ }
    return { marks: [], track: [], extraTracks: [], created: Date.now() };
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { msg('Storage full! Export KML now.'); }
    if (window.Find && window.Find.marksChanged) { try { window.Find.marksChanged(); } catch (e2) { console.error(e2); } }
    try { if (window.Backup && window.Backup.stateSaved) window.Backup.stateSaved(); } catch (e3) { /* safety copy must never block marking */ }
  }
  var msgT;
  function msg(t, ms) {
    $('msg').textContent = t || '';
    clearTimeout(msgT);
    if (t) msgT = setTimeout(function () { $('msg').textContent = ''; }, ms || 4000);
  }

  // ---------- shared GPS (used by Mark and Find modes) ----------
  var owners = {}, listeners = [], statusKind = 'off', updatePending = false;
  function anyOwner() { return Object.keys(owners).length > 0; }
  function setStatus(txt, cls) {
    var s = $('status'); s.className = 'pill ' + cls; s.querySelector('b').textContent = txt; statusKind = cls;
    if (cls === 'off' && updatePending) location.reload();
  }
  function onPos(p) {
    lastPos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, ts: Date.now(),
      heading: p.coords.heading, speed: p.coords.speed };
    $('lat').textContent = lastPos.lat.toFixed(6);
    $('lon').textContent = lastPos.lon.toFixed(6);
    $('acc').textContent = '±' + Math.round(lastPos.acc) + ' m';
    setStatus('GPS OK', 'on');
    listeners.forEach(function (fn) { try { fn(lastPos); } catch (e) { console.error(e); } });
  }
  function onErr(e) {
    var m = { 1: 'Location permission denied', 2: 'Position unavailable', 3: 'GPS timeout' }[e.code] || e.message;
    msg(m + (location.protocol === 'http:' && location.hostname !== 'localhost' ? ' (GPS needs HTTPS)' : ''), 6000);
    if (anyOwner()) setStatus('NO FIX', 'wait');
  }
  function gpsStart(owner) {
    if (!('geolocation' in navigator)) { msg('Geolocation not supported'); return false; }
    var had = anyOwner();
    owners[owner] = true;
    if (!had) {
      setStatus('WAITING GPS', 'wait');
      watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
      requestWake();
    }
    return true;
  }
  function gpsStop(owner) {
    delete owners[owner];
    if (!anyOwner()) {
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      watchId = null; releaseWake(); setStatus('STOPPED', 'off');
    }
  }
  function tick() {
    if (!lastPos) return;
    if (Date.now() - lastPos.ts > 15000) return; // stale fix: skip
    var tp = { lat: lastPos.lat, lon: lastPos.lon, acc: lastPos.acc, ts: Date.now() };
    state.track.push(tp);
    if (window.Share) window.Share.trackPoint(tp, sessionId());
    save();
    render();
  }
  function start() {
    if (!gpsStart('mark')) return;
    running = true;
    tickTimer = setInterval(tick, 2000);
    setStartBtn(true);
    render();
    try { if (window.Backup && window.Backup.sessionStarted) window.Backup.sessionStarted(); } catch (e) { /* persist must never block START */ }
  }
  function stop() {
    running = false;
    clearInterval(tickTimer); tickTimer = null;
    gpsStop('mark');
    setStartBtn(false);
    render();
    try { if (window.Backup && window.Backup.sessionStopped) window.Backup.sessionStopped(); } catch (e) { /* backup offer must never block STOP */ }
  }
  function setStartBtn(on) {
    var b = $('startStop');
    b.className = on ? 'stop' : 'start';
    b.querySelector('span').textContent = on ? 'STOP' : 'START';
    b.querySelector('use').setAttribute('href', on ? '#i-stop' : '#i-play');
  }

  // ---------- wake lock ----------
  function requestWake() {
    if (!('wakeLock' in navigator) || wakeLock) return;
    navigator.wakeLock.request('screen').then(function (l) {
      wakeLock = l;
      l.addEventListener('release', function () { if (wakeLock === l) wakeLock = null; });
    }).catch(function () { /* not allowed – ignore */ });
  }
  function releaseWake() { if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; } }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && anyOwner() && !wakeLock) requestWake();
  });

  // ---------- tabs ----------
  function setView(v) {
    document.body.setAttribute('data-view', v);
    $('viewMark').classList.toggle('active', v === 'mark');
    $('viewFind').classList.toggle('active', v === 'find');
    [['tabMark', 'mark'], ['tabFind', 'find']].forEach(function (t) {
      var b = $(t[0]); b.classList.toggle('active', t[1] === v); b.setAttribute('aria-selected', t[1] === v);
    });
    try { localStorage.setItem('agronica-mistletoe-view', v); } catch (e) {}
    if (window.Find && v === 'find') window.Find.shown();
  }
  var toastT;
  function toast(t, ms) {
    var e = $('toast'); e.textContent = t; e.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { e.classList.remove('show'); }, ms || 3500);
  }

  // ---------- marks ----------
  function nextN() { return state.marks.reduce(function (mx, m) { return Math.max(mx, m.n || 0); }, 0) + 1; }
  function haveFix() { return lastPos && Date.now() - lastPos.ts <= 30000; }
  function sessionId() { return 'S' + (state.created || 0).toString(36); }
  function newId() { return window.Share ? window.Share.newId() : Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  var SEVS = ['light', 'moderate', 'heavy'];
  function setSeverity(id, sev) {
    var m = null; state.marks.forEach(function (x) { if (x.id === id) m = x; });
    if (!m) return false;
    if (SEVS.indexOf(sev) >= 0) m.sev = sev; else delete m.sev;
    save(); render();
    if (window.Share) window.Share.markUpdated(m, sessionId());
    return true;
  }
  function getVariety() { return state.variety || ''; }
  function setVariety(v) { v = (v || '').trim(); if (v) state.variety = v; else delete state.variety; save(); }
  function addMark(side, cat, at) {
    if (!running) { msg('Press START first'); return; }
    var p = at || lastPos;
    if (!p || (!at && !haveFix())) { msg('No GPS fix yet – mark not recorded', 5000); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); return; }
    var m = { id: newId(), sessionId: sessionId(), side: side, n: nextN(), lat: p.lat, lon: p.lon, acc: p.acc, ts: Date.now() };
    if (cat) m.cat = cat;
    if (state.variety) m.variety = state.variety;
    m.name = KML.markName(m);
    state.marks.push(m);
    save();
    try { if (window.Backup && window.Backup.markRecorded) window.Backup.markRecorded(); } catch (e) { /* nudge must never block a mark */ }
    if (window.Share) { window.Share.markAdded(m, sessionId()); if (!cat) window.Share.showSeverity(m); }
    if (navigator.vibrate) navigator.vibrate(side === 'L' ? 80 : [60, 40, 60]);
    flash(side, m.name, !!cat);
    render();
  }
  // ---------- "Other" issue marks (Other Left / Other Right -> category bottom sheet) ----------
  var catSide = null, catPos = null;
  function openCat(side) {
    if (!running) { msg('Press START first'); return; }
    if (!haveFix()) { msg('No GPS fix yet – mark not recorded', 5000); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); return; }
    catSide = side; catPos = { lat: lastPos.lat, lon: lastPos.lon, acc: lastPos.acc };   // position where the button was tapped
    $('catTitle').textContent = side === 'L' ? 'Other Left' : 'Other Right';
    $('catSheet').className = 'side' + side;
    Array.prototype.forEach.call(document.querySelectorAll('.cat-opt'), function (b) { b.style.setProperty('--c', KML.typeColor(b.getAttribute('data-cat'), side)); });
    if (navigator.vibrate) navigator.vibrate(25);
  }
  function closeCat() { $('catSheet').className = 'hidden'; catSide = null; catPos = null; }
  function pickCat(cat) {
    var side = catSide, at = catPos;
    closeCat();
    if (side) addMark(side, cat, at);
  }
  var flashT;
  function flash(side, txt, small) {
    var f = $('flash'), c = small ? ' sm ' : ' '; f.className = 'show' + c + side; f.textContent = txt;
    clearTimeout(flashT);
    flashT = setTimeout(function () { f.className = (small ? 'sm ' : '') + side; f.textContent = txt; f.style.opacity = ''; f.classList.remove('show'); }, 250);
  }
  function undo() {
    if (!state.marks.length) { msg('Nothing to undo'); return; }
    // undo the most recently recorded mark
    var idx = state.marks.length - 1;
    var m = state.marks.splice(idx, 1)[0];
    if (window.Share) { window.Share.markRemoved(m.id); if (window.Share.hideSeverity) window.Share.hideSeverity(); }
    save(); render();
    msg('Removed ' + KML.markName(m));
    if (navigator.vibrate) navigator.vibrate(30);
  }

  // ---------- rendering ----------
  function render() {
    var L = state.marks.filter(function (m) { return m.side === 'L'; }).length;
    var oth = state.marks.filter(function (m) { return m.cat; });
    L = state.marks.filter(function (m) { return m.side === 'L' && !m.cat; }).length;
    var R = state.marks.filter(function (m) { return m.side !== 'L' && !m.cat; }).length;
    $('npts').textContent = state.track.length;
    $('findTheseN').textContent = state.marks.length;
    if ($('useCurrentN')) $('useCurrentN').textContent = state.marks.length;
    $('nmarks').textContent = state.marks.length + ' (L' + L + ' / R' + R + ')' + (oth.length ? ' + ' + oth.length + ' other' : '');
    var lastL, lastR;
    state.marks.forEach(function (m) { if (m.cat) return; if (m.side === 'L') lastL = m; else lastR = m; });
    $('lastL').textContent = lastL ? 'last: ' + KML.markName(lastL) : '';
    $('lastR').textContent = lastR ? 'last: ' + KML.markName(lastR) : '';
    if (!$('sheet').classList.contains('hidden')) renderList();
  }
  $('plotLegend').innerHTML = KML.legendHtml();
  function renderList() {
    var ul = $('list'); ul.innerHTML = '';
    var sorted = state.marks.map(function (m, i) { return { m: m, i: i }; })
      .sort(function (a, b) { return (b.m.ts || 0) - (a.m.ts || 0); });
    $('listCount').textContent = state.marks.length + ' total';
    sorted.forEach(function (o) {
      var m = o.m, li = document.createElement('li');
      var tag = document.createElement('span'); tag.className = 'tag ' + m.side;
      var meta = document.createElement('span'); meta.className = 'meta';
      var cat = m.cat && KML.catById(m.cat);
      if (cat) {
        tag.textContent = m.side + '-' + m.n;
        tag.style.background = KML.typeColor(m.cat, m.side); tag.style.color = m.side === 'L' ? '#fff' : '#222';
        var cl = document.createElement('b'); cl.className = 'catlbl'; cl.style.color = cat.color;
        var sp = document.createElement('i'); sp.className = 'sp ' + cat.shape; sp.style.background = KML.typeColor(m.cat, m.side); cl.appendChild(sp);
        cl.appendChild(document.createTextNode(cat.label));
        meta.appendChild(cl); meta.appendChild(document.createElement('br'));
      } else tag.textContent = KML.markName(m);
      meta.appendChild(document.createTextNode((m.ts ? KML.fmtLocal(m.ts) : 'no time') + ' · ' + m.lat.toFixed(6) + ', ' + m.lon.toFixed(6) +
        (m.acc != null ? ' · ±' + Math.round(m.acc) + 'm' : '') + (m.sev ? ' · ' + m.sev : '') + (m.variety ? ' · ' + m.variety : '') + (m.imported ? ' · imported' : '')));
      var del = document.createElement('button'); del.className = 'del'; del.textContent = 'Delete';
      del.onclick = function () {
        if (confirm('Delete ' + KML.markName(m) + '?')) { state.marks.splice(o.i, 1); if (window.Share) window.Share.markRemoved(m.id); save(); render(); }
      };
      li.appendChild(tag); li.appendChild(meta); li.appendChild(del); ul.appendChild(li);
    });
    drawPlot();
  }
  // satellite map in the menu: track(s) + all marks + live position (Leaflet / Esri World Imagery, see map.js)
  var menuMap = null;
  function menuData() {
    var tracks = [state.track].concat(state.extraTracks.map(function (t) { return t.pts; }));
    var fit = state.marks.slice();
    tracks.forEach(function (t) { var step = Math.max(1, Math.ceil(t.length / 150)); for (var i = 0; i < t.length; i += step) fit.push(t[i]); });
    var pos = null, hd = null;
    if (lastPos && Date.now() - lastPos.ts <= 30000) {
      pos = { lat: lastPos.lat, lon: lastPos.lon, acc: lastPos.acc };
      if (lastPos.heading != null && !isNaN(lastPos.heading) && lastPos.speed != null && lastPos.speed > 0.7) hd = lastPos.heading;
      fit.push(pos);
    }
    return { marks: state.marks, tracks: tracks, pos: pos, heading: hd, fitPoints: fit,
      fitKey: state.marks.length + '|' + state.extraTracks.length + '|' + (state.track.length ? 1 : 0) };
  }
  function drawPlot() {
    if ($('sheet').classList.contains('hidden') || !window.MMap || !window.L) return;
    if (!menuMap) menuMap = window.MMap.create($('menuMap'), {});
    menuMap.update(menuData());
  }
  listeners.push(function () { drawPlot(); });
  window.__menuMap = function () { return menuMap; };

  // ---------- export / import ----------
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  var KML_TYPE = 'application/vnd.google-earth.kml+xml';
  function shareKml(kml, fname, title, text, done) {
    var file;
    try { file = new File([kml], fname, { type: KML_TYPE }); } catch (e) { file = null; }
    function finish(ok) { if (typeof done === 'function') try { done(!!ok); } catch (e) { /* ignore */ } }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: title, text: text })
        .then(function () { finish(true); })
        .catch(function (e) {
          if (e && e.name === 'AbortError') { finish(false); return; }
          download(kml, fname, KML_TYPE); finish(true);
        });
    } else {
      download(kml, fname, KML_TYPE);
      finish(true);
    }
  }
  function exportKml() {
    if (!state.marks.length && !state.track.length) { msg('Nothing to export yet'); return; }
    shareKml(KML.buildKml(state, { name: 'Mistletoe ' + stamp() }), 'mistletoe-' + stamp() + '.kml',
      'Mistletoe marks', state.marks.length + ' mistletoe marks (KML)');
  }
  function download(text, fname, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = document.createElement('a'); a.href = url; a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    msg('Downloaded ' + fname, 6000); toast('Downloaded ' + fname);
  }
  function key(m) { return (m.side || 'L') + '|' + m.ts + '|' + m.lat.toFixed(6) + '|' + m.lon.toFixed(6); }
  // Restore merges by mark id (position only when a mark has no id). Never deletes what is already here.
  function addRestored(marks, tracks, opts) {
    opts = opts || {};
    var haveId = {}, havePos = {};
    function pk(m) { return (window.Backup && window.Backup.posKey) ? window.Backup.posKey(m) : key(m); }
    state.marks.forEach(function (m) { if (m.id) haveId[String(m.id)] = 1; havePos[pk(m)] = 1; });
    var added = 0, dup = 0;
    (marks || []).forEach(function (src) {
      if (!src || !isFinite(src.lat) || !isFinite(src.lon)) return;
      var m = {};
      ['id', 'sessionId', 'side', 'cat', 'n', 'name', 'lat', 'lon', 'acc', 'ts', 'sev', 'variety', 'status', 'foundTs'].forEach(function (k) { if (src[k] != null && src[k] !== '') m[k] = src[k]; });
      m.lat = +src.lat; m.lon = +src.lon; m.ts = src.ts || 0;
      if (m.side !== 'L' && m.side !== 'R') m.side = 'L';
      if (m.status !== 'found' && m.status !== 'treated') delete m.status;
      else if (!m.foundTs) m.foundTs = m.ts || 0;
      m.imported = true; m.restored = true;
      if ((m.id && haveId[String(m.id)]) || (!m.id && havePos[pk(m)])) { dup++; return; }
      if (m.id) haveId[String(m.id)] = 1;
      havePos[pk(m)] = 1;
      if (!m.n) m.n = nextN();
      var keepName = m.name; delete m.name; m.name = keepName || KML.markName(m);
      state.marks.push(m); added++;
    });
    var tAdded = 0;
    (tracks || []).forEach(function (t) {
      if (!t || !t.pts || !t.pts.length) return;
      var sig = t.pts.length + '|' + t.pts[0].lat + '|' + t.pts[0].lon;
      var sameLive = state.track.length && state.track.length === t.pts.length && state.track[0].lat === t.pts[0].lat && state.track[0].lon === t.pts[0].lon;
      if (sameLive || state.extraTracks.some(function (x) { return x.sig === sig; })) return;
      if (!state.track.length && (t.primary || t.name === 'Track')) {
        state.track = t.pts.map(function (p) { return { lat: p.lat, lon: p.lon, acc: p.acc, ts: p.ts }; });
        tAdded++; return;
      }
      state.extraTracks.push({ name: t.name || 'Imported track', pts: t.pts, sig: sig }); tAdded++;
    });
    if (opts.variety && !state.variety) state.variety = opts.variety;
    state.marks.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    save(); render();
    return { added: added, dup: dup, tracks: tAdded };
  }
  function importKml(text) {
    var res;
    try { res = KML.parseKml(text); } catch (e) { msg('Could not read KML: ' + e.message, 6000); return; }
    var have = {}; state.marks.forEach(function (m) { have[key(m)] = 1; });
    var added = 0;
    res.marks.forEach(function (m) {
      if (have[key(m)]) return;
      have[key(m)] = 1; m.side = m.side || 'L'; delete m.status; delete m.foundTs; m.name = m.name || KML.markName(m); state.marks.push(m); added++;
    });
    var tAdded = 0;
    res.tracks.forEach(function (t) {
      var sig = t.pts.length + '|' + t.pts[0].lat + '|' + t.pts[0].lon;
      var dup = state.extraTracks.some(function (x) { return x.sig === sig; });
      if (!dup) { t.sig = sig; state.extraTracks.push(t); tAdded++; }
    });
    state.marks.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    save(); render();
    msg('Imported ' + added + ' new marks (' + (res.marks.length - added) + ' duplicates skipped), ' + tAdded + ' tracks', 7000);
  }

  // ---------- wiring ----------
  $('startStop').onclick = function () { running ? stop() : start(); };
  $('btnL').onclick = function () { addMark('L'); };
  $('btnR').onclick = function () { addMark('R'); };
  $('btnOL').onclick = function () { openCat('L'); };
  $('btnOR').onclick = function () { openCat('R'); };
  $('catCancel').onclick = closeCat;
  $('catBack').onclick = closeCat;
  Array.prototype.forEach.call(document.querySelectorAll('.cat-opt'), function (b) {
    b.onclick = function () { pickCat(b.getAttribute('data-cat')); };
  });
  $('undo').onclick = undo;
  $('menuBtn').onclick = function () { $('sheet').classList.remove('hidden'); renderList(); if (menuMap) menuMap.showSaved(); };
  $('closeSheet').onclick = function () { $('sheet').classList.add('hidden'); };
  $('exportBtn').onclick = exportKml;
  $('importBtn').onclick = function () { $('importFile').click(); };
  $('importFile').onchange = function (e) {
    var f = e.target.files[0]; if (!f) return;
    var r = new FileReader(); r.onload = function () { importKml(String(r.result)); };
    r.readAsText(f); e.target.value = '';
  };
  $('clearBtn').onclick = function () {
    if (confirm('Delete ALL marks and track? Export KML first!') && confirm('Really clear everything?')) {
      state = { marks: [], track: [], extraTracks: [], created: Date.now() };
      if (window.Share && window.Share.defaultVariety()) state.variety = window.Share.defaultVariety();
      save(); render(); if (window.Share) { window.Share.hideSeverity(); window.Share.syncVarietyUi(); }
    }
  };

  // one tap: open Find with this session's marks (in memory - marking, GPS and track keep running)
  $('findThese').onclick = function () {
    if (!state.marks.length) { msg('No marks yet - tap LEFT / RIGHT first'); return; }
    setView('find'); if (window.Find && window.Find.useCurrent) window.Find.useCurrent();
  };
  $('tabMark').onclick = function () { setView('mark'); };
  $('tabFind').onclick = function () { setView('find'); };
  var sw = null;
  try { sw = localStorage.getItem('agronica-mistletoe-view'); } catch (e) {}
  window.App = { gps: { start: gpsStart, stop: gpsStop, subscribe: function (fn) { listeners.push(fn); },
      last: function () { return lastPos; }, status: function () { return statusKind; } },
    shareKml: shareKml, download: download, toast: toast, setView: setView, stamp: stamp,
    setSeverity: setSeverity, getVariety: getVariety, setVariety: setVariety, sessionId: sessionId,
    marks: function () { return state.marks; }, sessionName: function () { return 'Current marks (' + KML.fmtLocal(state.created || Date.now()).slice(0, 16) + ')'; },
    snapshot: function () { return JSON.parse(JSON.stringify({ marks: state.marks, track: state.track, extraTracks: state.extraTracks, created: state.created, variety: state.variety || '' })); },
    addRestored: addRestored };

  if (!window.isSecureContext && location.hostname !== 'localhost') msg('GPS requires HTTPS – open the https:// address', 10000);
  render();
  if (sw === 'find') setView('find');
  if ('serviceWorker' in navigator) {
    var hadCtl = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      var chk = function () { try { reg.update(); } catch (e) {} };
      document.addEventListener('visibilitychange', function () { if (!document.hidden) chk(); });
      setInterval(chk, 30 * 60 * 1000);
    }).catch(function () {});
    // a new service worker (skipWaiting + clients.claim) took over: reload straight away unless GPS is running,
    // in which case reload as soon as it stops (marks/sessions are kept in localStorage either way)
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadCtl) { hadCtl = true; return; } // first install claiming the page: nothing to update
      if (reloaded) return;
      if (statusKind === 'off') { reloaded = true; toast('App updated - reloading...', 1500); setTimeout(function () { location.reload(); }, 400); }
      else { updatePending = true; toast('App updated - will reload when GPS stops', 8000); }
    });
  }
})();
