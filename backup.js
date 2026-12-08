/* Backup and restore for marks.
   Safety copy: IndexedDB (agronica-mistletoe-safety), separate from localStorage, including the device id.
   File backup: KML with ExtendedData (mark id, sessionId, side, cat, severity, variety, status) and the device id on the Document.
   Server restore (live, full contract in the README):
     GET {RESTORE_URL}?deviceId={uuid}&email={email}   header X-Ingest-Key
     200 {ok:true, marks:[...], sessions:[...]}  — empty arrays when nothing matches
     400 {ok:false, error}  401 bad key  404 email_restore_unavailable (no deviceId; server does not email)
     429 Retry-After  405 anything but GET
   Restored marks are stored with imported:true and are never uploaded. */
(function (root) {
  'use strict';
  var BKEY = 'agronica-mistletoe-backup-v1';
  var PKEY = 'agronica-mistletoe-persist-v1';
  var SKEY = 'agronica-mistletoe-share-v1';
  var DB_NAME = 'agronica-mistletoe-safety';
  var DB_STORE = 'copies';
  var BACKUP_EVERY = 25;
  var REMIND_MS = 12 * 60 * 60 * 1000;
  var SEVS = ['light', 'moderate', 'heavy'];
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  var EMPTY_MSG = 'No shared marks found for this device and email';
  var EMAIL_ONLY_MSG = 'Email-only restore is not available. Enter the device id from the Menu or from a backup.';
  var CODE_SENT_MSG = 'If this email has shared marks, a 6-digit code is on its way. It\'s valid for 10 minutes.';
  var CODE_BAD_MSG = 'Code didn\'t work. Check it or request a new one.';
  // Server category -> local mark cat. Local ids (kml.js CATS): irrigation, phytophthora, nutrition, missing. Mistletoe is ''.
  var CAT_FROM_SERVER = {
    mistletoe: '',
    'broken-irrigation': 'irrigation',
    phytophthora: 'phytophthora',
    nutrition: 'nutrition',
    'missing-tree': 'missing'
  };
  var PERSIST_LABEL = {
    persisted: 'Phone storage: kept',
    denied: 'Phone storage: not kept (the browser may clear it)',
    unsupported: 'Phone storage: this browser cannot pin it',
    error: 'Phone storage: could not ask to keep it',
    asking: 'Phone storage: asking\u2026',
    unknown: 'Phone storage: not requested yet'
  };
  function retryAfterMinutes(retryAfter, now) {
    var ms = NaN, v = retryAfter == null ? '' : String(retryAfter).trim();
    if (/^\d+(\.\d+)?$/.test(v)) ms = parseFloat(v) * 1000;
    else if (v) { var t = Date.parse(v); if (!isNaN(t)) ms = t - (now || Date.now()); }
    if (!isFinite(ms) || ms < 0) ms = 60000;
    return Math.max(1, Math.ceil(ms / 60000));
  }
  function retryMessage(mins) { return 'Try again in ' + mins + ' minute' + (mins === 1 ? '' : 's') + '.'; }

  function posKey(m) {
    var side = m && m.side === 'R' ? 'R' : 'L';
    var lat = Number(m && m.lat), lon = Number(m && m.lon);
    return side + '|' + ((m && m.ts) || 0) + '|' + (isFinite(lat) ? lat.toFixed(6) : '') + '|' + (isFinite(lon) ? lon.toFixed(6) : '');
  }
  function mergePreview(existing, incoming) {
    var haveId = {}, havePos = {};
    (existing || []).forEach(function (m) {
      if (!m) return;
      if (m.id) haveId[String(m.id)] = 1;
      havePos[posKey(m)] = 1;
    });
    var add = [], dup = 0, total = 0;
    (incoming || []).forEach(function (m) {
      if (!m || !isFinite(Number(m.lat)) || !isFinite(Number(m.lon))) return;
      total++;
      var id = m.id ? String(m.id) : '';
      if ((id && haveId[id]) || (!id && havePos[posKey(m)])) { dup++; return; }
      if (id) haveId[id] = 1;
      havePos[posKey(m)] = 1;
      add.push(m);
    });
    return { add: add, dup: dup, total: total };
  }
  function previewText(p, source) {
    var where = source ? ' in ' + source : '';
    var total = p.total || 0, addN = p.add ? p.add.length : 0, dup = p.dup || 0;
    if (!total) return 'No marks found' + where + '.';
    var noun = total === 1 ? 'mark' : 'marks';
    if (!addN) return total + ' ' + noun + where + '. All of them are already on this phone. Nothing will be deleted.';
    var neu = addN === 1 ? '1 is new' : addN + ' are new';
    var extra = dup ? (' and ' + dup + (dup === 1 ? ' is already on this phone' : ' are already on this phone')) : '';
    var ask = addN === 1 ? 'Add the 1 new mark?' : 'Add the ' + addN + ' new marks?';
    return total + ' ' + noun + where + '. ' + neu + extra + '. ' + ask + ' Your existing marks stay.';
  }
  function epochMs(t) {
    if (typeof t === 'number' && isFinite(t)) return t;
    if (typeof t === 'string' && /^\d+$/.test(t.trim())) return parseInt(t.trim(), 10);
    return 0;
  }
  function mapServerMark(s) {
    if (!s || !isFinite(+s.lat) || !isFinite(+s.lon) || Math.abs(+s.lat) > 90 || Math.abs(+s.lon) > 180) return null;
    var ts = epochMs(s.t);
    var catKey = s.category == null || s.category === '' ? 'mistletoe' : String(s.category);
    var cat = Object.prototype.hasOwnProperty.call(CAT_FROM_SERVER, catKey) ? CAT_FROM_SERVER[catKey] : '';
    var side = String(s.side || '').toUpperCase() === 'R' ? 'R' : 'L';
    var m = { side: side, lat: +s.lat, lon: +s.lon, ts: ts, imported: true, restored: true };
    if (s.id) m.id = String(s.id).slice(0, 64);
    if (s.sessionId) m.sessionId = String(s.sessionId).slice(0, 64);
    if (s.acc != null && s.acc !== '' && isFinite(+s.acc)) m.acc = +s.acc;
    if (cat) m.cat = cat;
    var sev = String(s.severity || '').toLowerCase();
    if (SEVS.indexOf(sev) >= 0) m.sev = sev;
    if (s.variety) m.variety = String(s.variety).slice(0, 60);
    if (s.status === 'found' || s.status === 'treated') { m.status = s.status; m.foundTs = ts || 0; }
    if (s.deviceId && UUID_RE.test(String(s.deviceId).trim())) m.deviceId = String(s.deviceId).trim();
    return m;
  }
  function stampDeviceIds(marks, sessions) {
    var by = {};
    (sessions || []).forEach(function (s) {
      if (s && s.sessionId && s.deviceId && UUID_RE.test(String(s.deviceId).trim())) by[String(s.sessionId)] = String(s.deviceId).trim();
    });
    (marks || []).forEach(function (m) {
      if (!m.deviceId && m.sessionId && by[m.sessionId]) m.deviceId = by[m.sessionId];
    });
    return marks;
  }
  function oneDeviceId(marks) {
    var id = '';
    for (var i = 0; i < (marks || []).length; i++) {
      var d = marks[i] && marks[i].deviceId ? String(marks[i].deviceId).trim() : '';
      if (!UUID_RE.test(d)) return '';
      if (!id) id = d;
      else if (id !== d) return '';
    }
    return id;
  }
  function applySessions(marks, sessions) {
    var by = {};
    (sessions || []).forEach(function (s) { if (s && s.sessionId) by[String(s.sessionId)] = s; });
    (marks || []).forEach(function (m) {
      var s = by[m.sessionId];
      if (s && !m.variety && s.variety) m.variety = String(s.variety).slice(0, 60);
    });
    return marks;
  }
  function tracksFromSessions(sessions) {
    var out = [];
    (sessions || []).forEach(function (s) {
      if (!s || !s.track || !s.track.length) return;
      var pts = [];
      s.track.forEach(function (p) {
        if (!p || !isFinite(+p.lat) || !isFinite(+p.lon)) return;
        var ts = 0;
        if (typeof p.time === 'number' && isFinite(p.time)) ts = p.time;
        else if (p.time) { var d = Date.parse(p.time); ts = isNaN(d) ? 0 : d; }
        pts.push({ lat: +p.lat, lon: +p.lon, ts: ts });
      });
      if (pts.length) out.push({ name: 'Shared track ' + (s.sessionId || (out.length + 1)), pts: pts, primary: out.length === 0 });
    });
    return out;
  }
  function mapServerMarks(arr, sessions) {
    var marks = [];
    (arr || []).forEach(function (s) { var m = mapServerMark(s); if (m) marks.push(m); });
    applySessions(marks, sessions);
    return stampDeviceIds(marks, sessions);
  }
  function parseRestoreBody(status, json, retryAfter, kind) {
    status = status | 0;
    json = json && typeof json === 'object' ? json : {};
    if (status === 429) {
      var mins = retryAfterMinutes(retryAfter);
      return { ok: false, status: 429, minutes: mins, error: retryMessage(mins), message: retryMessage(mins) };
    }
    if (status === 404) return { ok: false, status: 404, error: 'email_restore_unavailable', message: EMAIL_ONLY_MSG };
    if (status === 401) {
      if (kind === 'verify' || json.error === 'invalid_code') return { ok: false, status: 401, error: 'invalid_code', message: CODE_BAD_MSG };
      return { ok: false, status: 401, error: 'bad key', message: 'AgronicaWorld refused the restore key.' };
    }
    if (kind === 'request') {
      if ((status === 200 || status === 0) && json.ok !== false) return { ok: true, emailed: true, message: CODE_SENT_MSG };
      var reqErr = json.error ? String(json.error) : 'Could not request a code.';
      return { ok: false, status: status || 0, error: reqErr, message: reqErr };
    }
    if (status === 405) return { ok: false, status: 405, error: 'method', message: 'Restore has to use GET.' };
    if (status === 400) {
      var err = json.error ? String(json.error) : 'Check the device id and email.';
      return { ok: false, status: 400, error: err, message: err };
    }
    if (status && (status < 200 || status >= 300)) {
      var other = json.error ? String(json.error) : ('Server replied ' + status);
      return { ok: false, status: status, error: other, message: other };
    }
    if (json.ok === false) {
      var no = json.error ? String(json.error) : 'Could not restore marks.';
      return { ok: false, status: status || 200, error: no, message: no };
    }
    var marks = mapServerMarks(json.marks, json.sessions);
    var sessions = json.sessions || [];
    var tracks = tracksFromSessions(sessions);
    if (!marks.length) return { ok: true, empty: true, marks: [], sessions: sessions, tracks: tracks, message: EMPTY_MSG };
    return { ok: true, empty: false, marks: marks, sessions: sessions, tracks: tracks };
  }
  function restoreEnabled(cfg) { return !!(cfg && cfg.RESTORE_ENABLED && cfg.RESTORE_URL); }
  function readBody(r) {
    if (!r || typeof r.json !== 'function') return Promise.resolve(null);
    var p; try { p = r.json(); } catch (e) { return Promise.resolve(null); }
    if (!p || typeof p.then !== 'function') return Promise.resolve(null);
    return p.then(function (j) { return j; }, function () { return null; });
  }
  function fetchMyMarks(env, opts) {
    opts = opts || {};
    var cfg = env.cfg || {};
    if (!restoreEnabled(cfg)) return Promise.resolve({ ok: false, unavailable: true, reason: 'disabled', status: 0 });
    var email = String(opts.email || '').trim();
    var deviceId = String(opts.deviceId || '').trim();
    var q = [];
    if (deviceId) q.push('deviceId=' + encodeURIComponent(deviceId));
    if (email) q.push('email=' + encodeURIComponent(email));
    var url = cfg.RESTORE_URL + (cfg.RESTORE_URL.indexOf('?') >= 0 ? '&' : '?') + q.join('&');
    var headers = { Accept: 'application/json' };
    if (cfg.INGEST_KEY) headers['X-Ingest-Key'] = cfg.INGEST_KEY;
    return env.fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', headers: headers }).then(function (r) {
      var status = (r && r.status) | 0;
      var retryAfter = '';
      try { retryAfter = r && r.headers && r.headers.get ? (r.headers.get('Retry-After') || '') : ''; } catch (e) { retryAfter = ''; }
      return readBody(r).then(function (j) { return parseRestoreBody(status || (r && r.ok ? 200 : 0), j, retryAfter); });
    }, function () {
      return { ok: false, error: 'Could not reach AgronicaWorld. Your KML backup and the safety copy on this phone still work.', network: true };
    });
  }
  function postRestore(env, url, body, kind) {
    var cfg = env.cfg || {};
    if (!cfg.RESTORE_ENABLED || !url) return Promise.resolve({ ok: false, unavailable: true, reason: 'disabled', status: 0 });
    var headers = { Accept: 'application/json', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (cfg.INGEST_KEY) headers['X-Ingest-Key'] = cfg.INGEST_KEY;
    return env.fetch(url, { method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', headers: headers, body: JSON.stringify(body) }).then(function (r) {
      var status = (r && r.status) | 0;
      var retryAfter = '';
      try { retryAfter = r && r.headers && r.headers.get ? (r.headers.get('Retry-After') || '') : ''; } catch (e) { retryAfter = ''; }
      return readBody(r).then(function (j) { return parseRestoreBody(status || (r && r.ok ? 200 : 0), j, retryAfter, kind); });
    }, function () {
      return { ok: false, error: 'Could not reach AgronicaWorld. Your KML backup and the safety copy on this phone still work.', network: true };
    });
  }
  function requestRestoreCode(env, opts) {
    opts = opts || {};
    return postRestore(env, (env.cfg || {}).RESTORE_REQUEST_URL, { email: String(opts.email || '').trim() }, 'request');
  }
  function verifyRestoreCode(env, opts) {
    opts = opts || {};
    return postRestore(env, (env.cfg || {}).RESTORE_VERIFY_URL, { email: String(opts.email || '').trim(), code: String(opts.code || '').trim() }, 'verify');
  }
  function unbackedMarks(marks, meta) {
    meta = meta || {};
    var ids = meta.ids || {}, pos = meta.pos || {};
    return (marks || []).filter(function (m) {
      if (!m) return false;
      if (m.id && ids[String(m.id)]) return false;
      if (pos[posKey(m)]) return false;
      return true;
    });
  }
  function backupRecord(marks, now) {
    var ids = {}, pos = {};
    (marks || []).forEach(function (m) {
      if (!m) return;
      if (m.id) ids[String(m.id)] = 1;
      pos[posKey(m)] = 1;
    });
    return { at: now || Date.now(), ids: ids, pos: pos };
  }
  function shouldOffer(unbacked, reason, every, dismissed) {
    if (!unbacked) return false;
    if (reason === 'stop') return unbacked !== dismissed;
    if (reason === 'mark') return unbacked >= every && unbacked % every === 0 && unbacked !== dismissed;
    return false;
  }
  function reminderText(unbacked, lastAt, now) {
    if (!unbacked) return '';
    var n = unbacked + ' mark' + (unbacked === 1 ? '' : 's');
    if (!lastAt) return n + ' not backed up yet.';
    if ((now || Date.now()) - lastAt >= REMIND_MS) return (unbacked === 1 ? '1 mark has not been backed up for a while.' : n + ' have not been backed up for a while.');
    return n + ' since the last backup.';
  }
  function formatBackupTime(ts, now) {
    if (!ts) return 'never';
    var s = Math.round(((now || Date.now()) - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
    if (s < 86400) return Math.max(1, Math.round(s / 3600)) + ' h ago';
    try { return new Date(ts).toLocaleString(); } catch (e) { return new Date(ts).toISOString(); }
  }
  function offerMessage(n, reason) {
    if (reason === 'mark') return n + ' new marks. Back up now?';
    return n === 1 ? 'Session finished. Back up this mark?' : 'Session finished. Back up ' + n + ' marks?';
  }

  var core = {
    BKEY: BKEY, PKEY: PKEY, DB_NAME: DB_NAME, BACKUP_EVERY: BACKUP_EVERY, REMIND_MS: REMIND_MS,
    CAT_FROM_SERVER: CAT_FROM_SERVER, PERSIST_LABEL: PERSIST_LABEL, UUID_RE: UUID_RE,
    EMPTY_MSG: EMPTY_MSG, EMAIL_ONLY_MSG: EMAIL_ONLY_MSG, CODE_SENT_MSG: CODE_SENT_MSG, CODE_BAD_MSG: CODE_BAD_MSG,
    posKey: posKey, mergePreview: mergePreview, previewText: previewText, mapServerMark: mapServerMark,
    mapServerMarks: mapServerMarks, applySessions: applySessions, tracksFromSessions: tracksFromSessions,
    stampDeviceIds: stampDeviceIds, oneDeviceId: oneDeviceId,
    parseRestoreBody: parseRestoreBody, retryAfterMinutes: retryAfterMinutes, retryMessage: retryMessage,
    restoreEnabled: restoreEnabled, fetchMyMarks: fetchMyMarks, requestRestoreCode: requestRestoreCode, verifyRestoreCode: verifyRestoreCode,
    unbackedMarks: unbackedMarks,
    backupRecord: backupRecord, shouldOffer: shouldOffer, reminderText: reminderText,
    formatBackupTime: formatBackupTime, offerMessage: offerMessage
  };
  if (typeof document === 'undefined') { if (typeof module !== 'undefined' && module.exports) module.exports = core; return; }

  // =================== browser ===================
  var $ = function (id) { return document.getElementById(id); };
  var dismissed = 0, pending = null, serverOff = false, safetyRec = null, persistPending = false, persistPromise = null;
  var safetyTimer = null, safetyWrite = Promise.resolve(false), dbPromise = null;

  function readMeta() {
    try { var v = JSON.parse(localStorage.getItem(BKEY)); if (v && typeof v === 'object') return v; } catch (e) { /* ignore */ }
    return { at: 0, ids: {}, pos: {} };
  }
  function writeMeta(rec) { try { localStorage.setItem(BKEY, JSON.stringify(rec)); } catch (e) { /* ignore */ } }
  function readPersist() {
    try { var v = JSON.parse(localStorage.getItem(PKEY)); if (v && v.state) return v; } catch (e) { /* ignore */ }
    return { state: 'unknown', at: 0 };
  }
  function remember(state) {
    try { localStorage.setItem(PKEY, JSON.stringify({ state: state, at: Date.now() })); } catch (e) { /* ignore */ }
    paintPersist();
    return state;
  }
  function paintPersist() {
    var el = $('persistStatus'); if (!el) return;
    var state = persistPending ? 'asking' : (readPersist().state || 'unknown');
    el.textContent = PERSIST_LABEL[state] || PERSIST_LABEL.unknown;
    el.setAttribute('data-state', state);
  }
  function requestPersist() {
    var store = root.navigator && root.navigator.storage;
    if (!store || typeof store.persist !== 'function') { persistPending = false; return Promise.resolve(remember('unsupported')); }
    if (persistPending) return persistPromise || Promise.resolve('asking');
    persistPending = true; paintPersist();
    var p;
    try { p = store.persist(); }
    catch (e) { persistPending = false; return Promise.resolve(remember('error')); }
    persistPromise = Promise.resolve(p).then(function (ok) {
      persistPending = false; return remember(ok ? 'persisted' : 'denied');
    }, function () { persistPending = false; return remember('error'); });
    return persistPromise;
  }
  function currentMarks() { return (root.App && root.App.marks) ? root.App.marks() : []; }
  function unbackedCount() { return unbackedMarks(currentMarks(), readMeta()).length; }
  function refreshBackupUi() {
    var meta = readMeta(), n = unbackedMarks(currentMarks(), meta).length;
    if ($('backupWhen')) $('backupWhen').textContent = 'Last backup: ' + formatBackupTime(meta.at, Date.now());
    if ($('backupHint')) {
      var t = reminderText(n, meta.at, Date.now());
      $('backupHint').textContent = t;
      $('backupHint').className = t ? 'warn' : '';
    }
    paintPersist();
    paintDevice();
    return { unbacked: n, at: meta.at || 0 };
  }
  function currentDeviceId() {
    var id = '';
    try { id = String((shareSettings().deviceId || '')).trim(); } catch (e) { id = ''; }
    return UUID_RE.test(id) ? id : '';
  }
  function paintDevice() {
    var el = $('deviceIdLine'); if (!el) return;
    var id = currentDeviceId();
    el.textContent = id ? ('Device id: ' + id) : 'Device id: not created yet';
    el.setAttribute('data-id', id);
  }
  function showOffer(text) {
    if (!$('backupOffer')) return;
    $('backupOfferTxt').textContent = text;
    $('backupOffer').classList.remove('hidden');
  }
  function hideOffer() { if ($('backupOffer')) $('backupOffer').classList.add('hidden'); }
  function idb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!root.indexedDB) { reject(new Error('no idb')); return; }
      var req; try { req = root.indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () { var db = req.result; if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }
  function writeSafety(snap) {
    if (!snap || !snap.marks || !snap.marks.length) return Promise.resolve(false);
    var rec = { marks: snap.marks, track: snap.track || [], extraTracks: snap.extraTracks || [], created: snap.created || 0, variety: snap.variety || '', deviceId: currentDeviceId(), savedAt: Date.now() };
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(rec, 'latest');
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error('abort')); };
      });
    }).catch(function () { return false; });
  }
  function readSafety() {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var rq = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get('latest');
        rq.onsuccess = function () { resolve(rq.result || null); };
        rq.onerror = function () { reject(rq.error); };
      });
    }).catch(function () { return null; });
  }
  function scheduleSafety(snap) {
    clearTimeout(safetyTimer);
    safetyWrite = new Promise(function (resolve) {
      safetyTimer = setTimeout(function () { writeSafety(snap).then(resolve, function () { resolve(false); }); }, 400);
    });
  }
  function flushSafety() {
    clearTimeout(safetyTimer);
    var snap = root.App && root.App.snapshot ? root.App.snapshot() : null;
    safetyWrite = writeSafety(snap);
    return safetyWrite;
  }
  function stateSaved() { if (root.App && root.App.snapshot) scheduleSafety(root.App.snapshot()); }
  function sessionStarted() { hideOffer(); requestPersist(); }
  function sessionStopped() {
    flushSafety();
    var n = unbackedCount();
    if (shouldOffer(n, 'stop', BACKUP_EVERY, dismissed)) showOffer(offerMessage(n, 'stop'));
  }
  function markRecorded() {
    var n = unbackedCount();
    if (shouldOffer(n, 'mark', BACKUP_EVERY, dismissed)) showOffer(offerMessage(n, 'mark'));
  }
  function doBackup() {
    var snap = root.App.snapshot();
    if (!snap.marks.length && !(snap.track && snap.track.length)) { if (root.App.toast) root.App.toast('Nothing to back up yet'); return; }
    var kml = root.KML.buildKml(snap, { name: 'Mistletoe backup ' + root.App.stamp(), deviceId: currentDeviceId() });
    var fname = 'mistletoe-backup-' + root.App.stamp() + '.kml';
    root.App.shareKml(kml, fname, 'Mistletoe backup', snap.marks.length + ' mistletoe marks (KML backup)', function (ok) {
      if (!ok) return;
      writeMeta(backupRecord(snap.marks, Date.now()));
      dismissed = 0; hideOffer(); refreshBackupUi(); flushSafety();
      if (root.App.toast) root.App.toast('Backup saved', 4000);
    });
  }
  function shareSettings() {
    try { var v = JSON.parse(localStorage.getItem(SKEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  function hasEmail() { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String((shareSettings().email || '')).trim()); }
  function refreshSafetyUi() {
    return readSafety().then(function (rec) {
      safetyRec = rec;
      var el = $('restoreSafetyInfo'), btn = $('restoreSafetyBtn');
      if (!el) return rec;
      if (!rec || !rec.marks || !rec.marks.length) {
        el.textContent = 'No safety copy on this phone yet. It is written as you mark, in a store separate from the main list.';
        if (btn) btn.disabled = true;
        return rec;
      }
      el.textContent = rec.marks.length + ' mark' + (rec.marks.length === 1 ? '' : 's') + ' kept on this phone' + (rec.savedAt ? ', saved ' + formatBackupTime(rec.savedAt, Date.now()) : '') + '.';
      if (btn) btn.disabled = false;
      return rec;
    });
  }
  function hidePreview() { pending = null; if ($('restorePreview')) $('restorePreview').classList.add('hidden'); }
  function showPreview(p, source, extra) {
    extra = extra || {};
    pending = { preview: p, source: source, allMarks: extra.allMarks || p.add, tracks: extra.tracks || [], opts: extra.opts || {} };
    $('restorePreviewTxt').textContent = previewText(p, source);
    $('restoreConfirm').disabled = !p.add.length;
    $('restoreConfirm').textContent = !p.add.length ? 'Nothing to add' : (p.add.length === 1 ? 'Add 1 mark' : 'Add ' + p.add.length + ' marks');
    $('restorePreview').classList.remove('hidden');
    try { $('restorePreview').scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
  }
  function confirmRestore() {
    if (!pending || !root.App || !root.App.addRestored) return;
    var fresh = mergePreview(root.App.snapshot().marks, pending.allMarks);
    if (!fresh.add.length) { showPreview(fresh, pending.source, pending); return; }
    var res = root.App.addRestored(fresh.add, pending.tracks || [], pending.opts || {});
    var line = 'Added ' + res.added + ' mark' + (res.added === 1 ? '' : 's') + '. Existing marks were kept.';
    hidePreview();
    if ($('restoreResult')) $('restoreResult').textContent = line;
    if (root.App.toast) root.App.toast('Restored ' + res.added + ' mark' + (res.added === 1 ? '' : 's'), 4000);
    refreshSafetyUi(); refreshBackupUi();
  }
  var offeredDeviceId = '';
  function offerDevice(id) {
    id = String(id || '').trim();
    offeredDeviceId = UUID_RE.test(id) ? id : '';
    var box = $('restoreAdopt'); if (!box) return;
    if (!offeredDeviceId) { box.classList.add('hidden'); return; }
    var same = offeredDeviceId === currentDeviceId();
    if ($('restoreAdoptTxt')) $('restoreAdoptTxt').textContent = same ? 'Device id in this backup matches this phone.' : ('This backup includes device id ' + offeredDeviceId + '. Use it on this phone?');
    if ($('restoreAdoptBtn')) $('restoreAdoptBtn').classList.toggle('hidden', same);
    box.classList.remove('hidden');
  }
  function saveDeviceId(id) {
    id = String(id == null ? ($('restoreDeviceId') && $('restoreDeviceId').value) : id).trim();
    if (!UUID_RE.test(id)) { if ($('restoreDeviceMsg')) $('restoreDeviceMsg').textContent = 'That device id is not a UUID.'; return false; }
    if (!(root.Share && root.Share.adoptDeviceId && root.Share.adoptDeviceId(id))) {
      if ($('restoreDeviceMsg')) $('restoreDeviceMsg').textContent = 'Could not save that device id.';
      return false;
    }
    if ($('restoreDeviceId')) $('restoreDeviceId').value = id;
    if ($('restoreDeviceMsg')) $('restoreDeviceMsg').textContent = 'Device id saved on this phone. Restored marks are not uploaded.';
    refreshBackupUi();
    if (offeredDeviceId) offerDevice(offeredDeviceId);
    return true;
  }
  function onKmlText(text) {
    var res;
    try { res = root.KML.parseKml(text); }
    catch (e) { if ($('restoreFileMsg')) $('restoreFileMsg').textContent = 'Could not read that KML.'; return; }
    if ($('restoreFileMsg')) $('restoreFileMsg').textContent = '';
    offerDevice(res.deviceId);
    var p = mergePreview(root.App.snapshot().marks, res.marks);
    showPreview(p, 'this file', { allMarks: res.marks, tracks: res.tracks || [] });
  }
  function previewSafety() {
    if (!safetyRec || !safetyRec.marks || !safetyRec.marks.length) return;
    var tracks = [];
    if (safetyRec.track && safetyRec.track.length) tracks.push({ name: 'Track', pts: safetyRec.track, primary: true });
    (safetyRec.extraTracks || []).forEach(function (t) { if (t && t.pts && t.pts.length) tracks.push(t); });
    offerDevice(safetyRec.deviceId);
    var p = mergePreview(root.App.snapshot().marks, safetyRec.marks);
    showPreview(p, 'the safety copy', { allMarks: safetyRec.marks, tracks: tracks, opts: { variety: safetyRec.variety || '' } });
  }
  function setupServerCard() {
    var cfg = root.MM_CONFIG || {};
    if (!restoreEnabled(cfg)) {
      serverOff = true;
      if ($('restoreServerBtn')) $('restoreServerBtn').disabled = true;
      if ($('restoreCodeBtn')) $('restoreCodeBtn').disabled = true;
      if ($('restoreVerifyBtn')) $('restoreVerifyBtn').disabled = true;
      if ($('restoreServerNote')) $('restoreServerNote').textContent = 'Server restore is turned off in this version. Use a KML backup or the safety copy on this phone.';
      if ($('restoreServerCard')) $('restoreServerCard').setAttribute('data-state', 'disabled');
      return;
    }
    if ($('restoreServerCard')) $('restoreServerCard').setAttribute('data-state', 'ready');
    if ($('restoreServerNote')) $('restoreServerNote').textContent = 'When you know the device id, fetch the marks shared from that phone. Lost it? Email yourself a 6-digit code above.';
  }
  function codeEmail() {
    var typed = $('restoreCodeEmail') ? $('restoreCodeEmail').value.trim() : '';
    return typed || String(shareSettings().email || '').trim();
  }
  function setCodeBusy(on) {
    if (serverOff) return;
    if ($('restoreCodeBtn')) $('restoreCodeBtn').disabled = !!on;
    if ($('restoreVerifyBtn')) $('restoreVerifyBtn').disabled = !!on;
  }
  function showCodeMsg(t) { if ($('restoreCodeMsg')) $('restoreCodeMsg').textContent = t || ''; }
  function requestCode() {
    if (serverOff) return;
    var email = codeEmail();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showCodeMsg('That email address does not look right.'); return; }
    showCodeMsg('Requesting a code\u2026');
    setCodeBusy(true);
    requestRestoreCode({ cfg: root.MM_CONFIG, fetch: function (u, o) { return root.fetch(u, o); } }, { email: email }).then(function (r) {
      setCodeBusy(false);
      showCodeMsg(r.message || r.error || 'Could not request a code.');
    });
  }
  function verifyCode() {
    if (serverOff) return;
    var email = codeEmail();
    var code = $('restoreCode') ? $('restoreCode').value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showCodeMsg('That email address does not look right.'); return; }
    if (!/^\d{6}$/.test(code)) { showCodeMsg('Enter the 6-digit code.'); return; }
    showCodeMsg('Checking the code\u2026');
    setCodeBusy(true);
    verifyRestoreCode({ cfg: root.MM_CONFIG, fetch: function (u, o) { return root.fetch(u, o); } }, { email: email, code: code }).then(function (r) {
      setCodeBusy(false);
      if (r.empty) { showCodeMsg(EMPTY_MSG); hidePreview(); return; }
      if (!r.ok) { showCodeMsg(r.message || r.error || 'Could not restore marks.'); return; }
      showCodeMsg('');
      var id = oneDeviceId(r.marks || []);
      if (id) offerDevice(id); else if ($('restoreAdopt')) $('restoreAdopt').classList.add('hidden');
      showPreview(mergePreview(root.App.snapshot().marks, r.marks || []), 'the email code', { allMarks: r.marks || [], tracks: r.tracks || [] });
    });
  }
  function setServerBusy(on) {
    if (serverOff) return;
    if ($('restoreServerBtn')) $('restoreServerBtn').disabled = !!on;
  }
  function runServer() {
    if (serverOff) return;
    var email = String(shareSettings().email || '').trim();
    var deviceId = $('restoreDeviceId') ? $('restoreDeviceId').value.trim() : currentDeviceId();
    if (!UUID_RE.test(deviceId)) {
      if ($('restoreServerMsg')) $('restoreServerMsg').textContent = 'Enter the device id (a UUID) from the Menu or from a backup.';
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if ($('restoreServerMsg')) $('restoreServerMsg').textContent = 'Save an email address first (Menu \u2192 Research & data sharing).';
      return;
    }
    if ($('restoreServerMsg')) $('restoreServerMsg').textContent = 'Fetching your marks\u2026';
    setServerBusy(true);
    fetchMyMarks({ cfg: root.MM_CONFIG, fetch: function (u, o) { return root.fetch(u, o); } }, { email: email, deviceId: deviceId }).then(function (r) {
      setServerBusy(false);
      if (r.empty) { if ($('restoreServerMsg')) $('restoreServerMsg').textContent = EMPTY_MSG; hidePreview(); return; }
      if (!r.ok) { if ($('restoreServerMsg')) $('restoreServerMsg').textContent = r.message || r.error || 'Could not fetch marks.'; return; }
      if ($('restoreServerMsg')) $('restoreServerMsg').textContent = '';
      showPreview(mergePreview(root.App.snapshot().marks, r.marks || []), 'AgronicaWorld', { allMarks: r.marks || [], tracks: r.tracks || [] });
    });
  }
  function openRestore() {
    if ($('sheet')) $('sheet').classList.add('hidden');
    if ($('help')) $('help').classList.add('hidden');
    if ($('about')) $('about').classList.add('hidden');
    hidePreview();
    if ($('restoreResult')) $('restoreResult').textContent = '';
    if ($('restoreFileMsg')) $('restoreFileMsg').textContent = '';
    if ($('restoreServerMsg')) $('restoreServerMsg').textContent = '';
    if ($('restoreDeviceMsg')) $('restoreDeviceMsg').textContent = '';
    if ($('restoreAdopt')) $('restoreAdopt').classList.add('hidden');
    if ($('restoreDeviceId') && !$('restoreDeviceId').value.trim()) $('restoreDeviceId').value = currentDeviceId();
    if ($('restoreCodeMsg')) $('restoreCodeMsg').textContent = '';
    if ($('restoreCodeEmail') && !$('restoreCodeEmail').value.trim()) $('restoreCodeEmail').value = String(shareSettings().email || '').trim();
    $('restore').classList.remove('hidden');
    $('restore').scrollTop = 0;
    refreshSafetyUi();
  }
  function closeRestore() { $('restore').classList.add('hidden'); }
  function wire() {
    if ($('backupNow')) $('backupNow').onclick = function () { doBackup(); };
    if ($('backupLater')) $('backupLater').onclick = function () { dismissed = unbackedCount(); hideOffer(); };
    if ($('restoreBtn')) $('restoreBtn').onclick = openRestore;
    if ($('closeRestore')) $('closeRestore').onclick = closeRestore;
    if ($('restoreFileBtn')) $('restoreFileBtn').onclick = function () { $('restoreFile').click(); };
    if ($('restoreFile')) $('restoreFile').onchange = function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () { onKmlText(String(r.result)); };
      r.onerror = function () { if ($('restoreFileMsg')) $('restoreFileMsg').textContent = 'Could not read that file.'; };
      r.readAsText(f); e.target.value = '';
    };
    if ($('restoreSafetyBtn')) $('restoreSafetyBtn').onclick = previewSafety;
    if ($('restoreServerBtn')) $('restoreServerBtn').onclick = function () { runServer(); };
    if ($('restoreCodeBtn')) $('restoreCodeBtn').onclick = function () { requestCode(); };
    if ($('restoreVerifyBtn')) $('restoreVerifyBtn').onclick = function () { verifyCode(); };
    if ($('restoreSaveDevice')) $('restoreSaveDevice').onclick = function () { saveDeviceId(); };
    if ($('restoreAdoptBtn')) $('restoreAdoptBtn').onclick = function () { if (offeredDeviceId) saveDeviceId(offeredDeviceId); };
    if ($('restoreConfirm')) $('restoreConfirm').onclick = confirmRestore;
    if ($('restoreCancel')) $('restoreCancel').onclick = function () { hidePreview(); };
    if ($('menuBtn')) $('menuBtn').addEventListener('click', refreshBackupUi);
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.key === 'Esc') && $('restore') && !$('restore').classList.contains('hidden')) closeRestore();
    });
  }
  function init() {
    wire();
    setupServerCard();
    refreshBackupUi();
    if (hasEmail()) requestPersist();
  }
  root.Backup = {
    requestPersist: requestPersist, sessionStarted: sessionStarted, sessionStopped: sessionStopped,
    stateSaved: stateSaved, markRecorded: markRecorded, refresh: refreshBackupUi, openRestore: openRestore,
    whenSafety: function () { return safetyWrite; },
    safetyCount: function () { return readSafety().then(function (r) { return r && r.marks ? r.marks.length : 0; }); },
    safetyRecord: function () { return readSafety(); },
    posKey: posKey, mergePreview: mergePreview, previewText: previewText, core: core
  };
  init();
})(typeof self !== 'undefined' ? self : this);
