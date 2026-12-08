// Backup / restore core: KML round-trip, merge, AgronicaWorld my-marks contract, no re-upload.
// Run: NODE_PATH=<dir with @xmldom/xmldom> node tests/backup.test.js
const assert = require('assert');
const { DOMParser } = require('@xmldom/xmldom');
const BK = require('../backup.js');
const KML = require('../kml.js');
const SH = require('../share.js');
const CFG = require('../config.js');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

eq(CFG.APP_VERSION, 'v17');
eq(CFG.RESTORE_URL, 'https://170-64-148-102.sslip.io/api/mistletoe/my-marks');
eq(CFG.RESTORE_ENABLED, true);
eq(BK.CAT_FROM_SERVER, {
  mistletoe: '',
  'broken-irrigation': 'irrigation',
  phytophthora: 'phytophthora',
  nutrition: 'nutrition',
  'missing-tree': 'missing'
});
eq(KML.CATS.map(c => c.id), ['irrigation', 'phytophthora', 'nutrition', 'missing']);
eq(BK.EMPTY_MSG, 'No shared marks found for this device and email');
ok(/Email-only restore is not available/.test(BK.EMAIL_ONLY_MSG));
ok(!/check your email/i.test(BK.EMAIL_ONLY_MSG));

const DEV = '01234567-89ab-4def-8123-456789abcdef';
const DEV2 = 'abcdef01-2345-4abc-8def-0123456789ab';
ok(BK.UUID_RE.test(DEV) && BK.UUID_RE.test(DEV2) && !BK.UUID_RE.test('mm-not-a-uuid'));

// category, severity, status, epoch t, session variety + track
const sessions = [{
  sessionId: 'Skeep', firstSubmittedAt: '2023-11-14T22:13:20.000Z', lastSubmittedAt: '2023-11-14T23:00:00.000Z',
  variety: 'A16', markCount: 5, trackPointCount: 2,
  track: [{ lat: -25.2, lon: 152.4, time: '2023-11-14T22:13:20.000Z' }, { lat: -25.21, lon: 152.41, time: null }]
}];
const raw = [
  { id: 'a', sessionId: 'Skeep', t: 1700000000000, lat: -25.1, lon: 152.3, acc: 4, side: 'L', category: 'mistletoe', severity: 'heavy', variety: '741', status: 'found' },
  { id: 'b', sessionId: 'Skeep', t: 1700000060000, lat: -25.11, lon: 152.31, side: 'R', category: 'broken-irrigation', severity: 'Moderate', status: 'treated' },
  { id: 'c', sessionId: 'Skeep', t: 1700000120000, lat: -25.12, lon: 152.32, side: 'L', category: 'phytophthora' },
  { id: 'd', sessionId: 'Skeep', t: 1700000180000, lat: -25.13, lon: 152.33, side: 'R', category: 'nutrition', severity: 'light' },
  { id: 'e', sessionId: 'Sother', t: 1700000240000, lat: -25.14, lon: 152.34, side: 'L', category: 'missing-tree' },
  { id: 'bad', t: 1, lat: 999, lon: 0, side: 'L', category: 'mistletoe' }
];
const mapped = BK.mapServerMarks(raw, sessions);
eq(mapped.map(m => m.cat || ''), ['', 'irrigation', 'phytophthora', 'nutrition', 'missing']);
eq(mapped.map(m => m.side), ['L', 'R', 'L', 'R', 'L']);
eq(mapped.map(m => m.sev), ['heavy', 'moderate', undefined, 'light', undefined]);
eq(mapped.map(m => m.status), ['found', 'treated', undefined, undefined, undefined]);
eq(mapped[0].ts, 1700000000000);
eq(mapped[0].variety, '741');
eq(mapped[2].variety, 'A16', 'session variety fills a mark that has none');
eq(mapped[4].variety, undefined, 'different session does not donate variety');
ok(mapped.every(m => m.imported === true && m.restored === true));
eq(KML.typeColor(mapped[1].cat, mapped[1].side), '#5ee6ff');
eq(KML.typeColor('', 'L'), '#2d62ff');
const tracks = BK.tracksFromSessions(sessions);
eq(tracks.length, 1);
eq(tracks[0].pts[0].ts, Date.parse('2023-11-14T22:13:20.000Z'));
eq(tracks[0].pts[1].ts, 0, 'null track time is kept as a point');
eq(tracks[0].primary, true);

// merge by id; position only when there is no id; never drops the existing list
const existing = [{ id: 'a', side: 'L', lat: -25.1, lon: 152.3, ts: 1700000000000, cat: 'irrigation', sev: 'light' }];
const incoming = [
  { id: 'a', side: 'R', lat: -1, lon: 1, ts: 9 },
  { id: 'b', side: 'L', lat: -25.2, lon: 152.4, ts: 2, cat: 'nutrition', sev: 'heavy', variety: '816', sessionId: 'Skeep', status: 'found' },
  { side: 'L', lat: -25.5, lon: 152.5, ts: 3 },
  { side: 'L', lat: -25.5, lon: 152.5, ts: 3 }
];
const prev = BK.mergePreview(existing, incoming);
eq(prev.total, 4);
eq(prev.dup, 2, 'same id, and a repeated point with no id');
eq(prev.add.map(m => m.id || ''), ['b', '']);
ok(/2 are new and 2 are already/.test(BK.previewText(prev, 'this file')) && /Your existing marks stay/.test(BK.previewText(prev, 'this file')));
eq(BK.previewText({ total: 0, add: [], dup: 0 }, 'AgronicaWorld'), 'No marks found in AgronicaWorld.');

// KML keeps id, session, category, severity, variety, status, and the document device id
const dev = DEV;
const sess = { deviceId: dev, marks: [
  { id: 'm1', sessionId: 'Skeep', side: 'L', n: 5, cat: 'irrigation', name: 'L-5 Broken irrigation', lat: -27.2, lon: 153.2, acc: 3, ts: 1700000100000, sev: 'heavy', variety: 'A16', status: 'treated' },
  { id: 'm2', sessionId: 'Skeep', side: 'R', n: 2, lat: -27.3, lon: 153.3, acc: 4, ts: 1700000200000 }
], track: [{ lat: -27.2, lon: 153.2, ts: 1 }, { lat: -27.21, lon: 153.21, ts: 2 }] };
const kml = KML.buildKml(sess, { deviceId: dev });
ok(/<Data name="deviceId"><value>01234567-89ab-4def-8123-456789abcdef<\/value>/.test(kml));
ok(/<Data name="id"><value>m1<\/value>/.test(kml) && /<Data name="sessionId"><value>Skeep<\/value>/.test(kml));
ok(/<Data name="status"><value>treated<\/value>/.test(kml) && /<Data name="severity"><value>heavy<\/value>/.test(kml));
const parsed = KML.parseKml(kml, DOMParser);
eq(parsed.deviceId, dev);
eq(parsed.marks.map(m => [m.id, m.sessionId, m.side, m.cat, m.sev, m.variety, m.status]), [
  ['m1', 'Skeep', 'L', 'irrigation', 'heavy', 'A16', 'treated'],
  ['m2', 'Skeep', 'R', '', undefined, undefined, '']
]);
eq(KML.typeColor(parsed.marks[0].cat, parsed.marks[0].side), '#0a8fb5');

// offer + reminder
eq(BK.shouldOffer(0, 'stop', 25, 0), false);
eq(BK.shouldOffer(3, 'stop', 25, 0), true);
eq(BK.shouldOffer(3, 'stop', 25, 3), false, 'Later dismisses this count until it changes');
eq(BK.shouldOffer(25, 'mark', 25, 0), true);
eq(BK.shouldOffer(24, 'mark', 25, 0), false);
eq(BK.shouldOffer(25, 'mark', 25, 25), false);
eq(BK.reminderText(2, 0, 100), '2 marks not backed up yet.');
ok(/for a while/.test(BK.reminderText(2, 1000, 1000 + BK.REMIND_MS)));
eq(BK.reminderText(0, 1000, 99999), '');
eq(BK.formatBackupTime(0, 1000), 'never');
eq(BK.formatBackupTime(1000, 1000), 'just now');
eq(BK.retryAfterMinutes('120', 0), 2);
eq(BK.retryMessage(2), 'Try again in 2 minutes.');
eq(BK.retryMessage(1), 'Try again in 1 minute.');
eq(BK.retryAfterMinutes(new Date(1700000000000 + 90000).toUTCString(), 1700000000000), 2);

function respond(status, body, headers) {
  headers = headers || {};
  return {
    ok: status >= 200 && status < 300, status: status,
    headers: { get: k => headers[k] || headers[k.toLowerCase()] || null },
    json: () => Promise.resolve(body)
  };
}
const calls = [];
function fetchEnv(responder) {
  return {
    cfg: CFG,
    fetch: (url, o) => {
      calls.push({ url: url, o: o });
      const r = responder(url, o);
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    }
  };
}

(async () => {
  calls.length = 0;
  const body = { ok: true, marks: raw.filter(m => m.id !== 'bad'), sessions: sessions };
  let r = await BK.fetchMyMarks(fetchEnv(() => respond(200, body)), { deviceId: DEV, email: 'grower@example.com' });
  ok(r.ok && !r.empty && r.marks.length === 5, JSON.stringify({ ok: r.ok, n: r.marks && r.marks.length }));
  eq(calls[0].o.method, 'GET');
  eq(calls[0].o.headers['X-Ingest-Key'], CFG.INGEST_KEY);
  ok(calls[0].url.startsWith(CFG.RESTORE_URL + '?deviceId=' + encodeURIComponent(DEV) + '&email=' + encodeURIComponent('grower@example.com')), calls[0].url);
  ok(!/emailed/.test(calls[0].url));
  eq(r.marks[1].cat, 'irrigation');
  eq(r.tracks.length, 1);

  r = await BK.fetchMyMarks(fetchEnv(() => respond(200, { ok: true, marks: [], sessions: [] })), { deviceId: DEV, email: 'wrong@example.com' });
  ok(r.ok && r.empty && r.marks.length === 0);
  eq(r.message, 'No shared marks found for this device and email');

  r = await BK.fetchMyMarks(fetchEnv(() => respond(400, { ok: false, error: 'deviceId must be a UUID' })), { deviceId: 'nope', email: 'a@b.co' });
  eq(r.status, 400); eq(r.ok, false); eq(r.message, 'deviceId must be a UUID');

  r = await BK.fetchMyMarks(fetchEnv(() => respond(401, { ok: false, error: 'bad key' })), { deviceId: DEV, email: 'a@b.co' });
  eq(r.status, 401); ok(/refused the restore key/.test(r.message));

  r = await BK.fetchMyMarks(fetchEnv(() => respond(404, { ok: false, error: 'email_restore_unavailable' })), { email: 'a@b.co' });
  eq(r.status, 404); eq(r.error, 'email_restore_unavailable');
  eq(r.message, BK.EMAIL_ONLY_MSG);
  ok(!/check your email/i.test(r.message));
  ok(!calls[calls.length - 1].url.includes('deviceId='), 'email without a device id is the 404 case');

  r = await BK.fetchMyMarks(fetchEnv(() => respond(429, { ok: false, error: 'slow down' }, { 'Retry-After': '120' })), { deviceId: DEV, email: 'a@b.co' });
  eq(r.status, 429); eq(r.minutes, 2); eq(r.message, 'Try again in 2 minutes.');

  r = await BK.fetchMyMarks(fetchEnv(() => respond(405, { ok: false, error: 'method' })), { deviceId: DEV, email: 'a@b.co' });
  eq(r.status, 405); ok(/GET/.test(r.message));

  let disabledCalls = 0;
  r = await BK.fetchMyMarks({ cfg: Object.assign({}, CFG, { RESTORE_ENABLED: false }), fetch: () => { disabledCalls++; return Promise.resolve(respond(200, {})); } }, { deviceId: DEV, email: 'a@b.co' });
  eq(disabledCalls, 0); eq(r.reason, 'disabled');

  // restored marks are never queued, including a later severity edit; a mark the user just made still is
  function mem() { const d = {}; return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, _d: d }; }
  const st = mem();
  const postedBodies = [];
  const core = SH.createCore({
    cfg: CFG, storage: st, now: () => 1700000000000, online: () => true,
    fetch: (url, o) => { if (o && o.body) postedBodies.push(JSON.parse(o.body)); return Promise.resolve(respond(200, { ok: true, received: 1 })); },
    schedule: () => ({}), unschedule: () => {}
  });
  core.setProfile({ email: 'a@b.co' });
  core.setOptIn(true);
  const restored = r = mapped[0];
  eq(core.enqueueMark(restored, restored.sessionId), false);
  core.updateMark(Object.assign({}, restored, { sev: 'light' }), restored.sessionId);
  eq(core.status().queuedMarks, 0);
  core.enqueueMark({ id: 'live1', side: 'L', lat: -25, lon: 152, acc: 3, ts: 1700000000000 }, 'S1');
  eq(core.status().queuedMarks, 1);
  ok(core.adoptDeviceId(DEV2));
  eq(core.deviceId(), DEV2);
  eq(core.status().queuedMarks, 1, 'adopting a device id does not queue restored marks or drop a real one');
  eq(core.adoptDeviceId('not-a-uuid'), false);
  eq(core.deviceId(), DEV2);
  const sent = await core.flush(true);
  ok(sent.ok && sent.sentMarks === 1);
  eq(core.queue().marks.length, 0);
  ok(postedBodies.some(b => (b.marks || []).some(m => m.id === 'live1')));
  ok(!postedBodies.some(b => (b.marks || []).some(m => m.id === 'a')), 'restored id was not uploaded');

  eq(CFG.RESTORE_REQUEST_URL, 'https://170-64-148-102.sslip.io/api/mistletoe/restore/request');
  eq(CFG.RESTORE_VERIFY_URL, 'https://170-64-148-102.sslip.io/api/mistletoe/restore/verify');
  calls.length = 0;
  r = await BK.requestRestoreCode(fetchEnv(() => respond(200, { ok: true, emailed: true })), { email: ' Grower@Example.com ' });
  ok(r.ok && r.emailed); eq(r.message, BK.CODE_SENT_MSG);
  eq(calls[0].o.method, 'POST');
  eq(calls[0].url, CFG.RESTORE_REQUEST_URL);
  eq(calls[0].o.body && JSON.parse(calls[0].o.body), { email: 'Grower@Example.com' });
  eq(calls[0].o.headers['X-Ingest-Key'], CFG.INGEST_KEY);
  eq(calls[0].o.headers['Content-Type'], 'application/json');
  eq(calls[0].o.headers['Cache-Control'], 'no-store');
  eq(calls[0].o.cache, 'no-store');
  r = await BK.requestRestoreCode(fetchEnv(() => respond(400, { ok: false, error: 'bad email' })), { email: 'nope' });
  eq(r.status, 400); eq(r.message, 'bad email');
  r = await BK.requestRestoreCode(fetchEnv(() => respond(429, { ok: false, error: 'slow' }, { 'Retry-After': '120' })), { email: 'a@b.co' });
  eq(r.status, 429); eq(r.message, 'Try again in 2 minutes.');

  const multiMarks = [
    { id: 'd1', sessionId: 'Sa', t: 1700000000000, lat: -25.1, lon: 152.3, side: 'L', category: 'mistletoe', severity: 'light', status: 'found', deviceId: DEV },
    { id: 'd2', sessionId: 'Sb', t: 1700000060000, lat: -25.2, lon: 152.4, side: 'R', category: 'missing-tree', severity: 'heavy', deviceId: DEV2 }
  ];
  const multiSessions = [
    { sessionId: 'Sa', deviceId: DEV, variety: 'A4', markCount: 1, trackPointCount: 0, firstSubmittedAt: '2023-11-14T22:13:20.000Z', lastSubmittedAt: '2023-11-14T22:13:20.000Z' },
    { sessionId: 'Sb', deviceId: DEV2, variety: '741', markCount: 1, trackPointCount: 1, track: [{ lat: -25.2, lon: 152.4, time: '2023-11-14T22:13:20.000Z' }] }
  ];
  calls.length = 0;
  r = await BK.verifyRestoreCode(fetchEnv(() => respond(200, { ok: true, marks: multiMarks, sessions: multiSessions })), { email: 'a@b.co', code: '123456' });
  ok(r.ok && !r.empty && r.marks.length === 2);
  eq(calls[0].url, CFG.RESTORE_VERIFY_URL);
  eq(JSON.parse(calls[0].o.body), { email: 'a@b.co', code: '123456' });
  eq(calls[0].o.method, 'POST');
  eq(calls[0].o.headers['Cache-Control'], 'no-store');
  eq(r.marks.map(m => m.deviceId), [DEV, DEV2]);
  eq(BK.oneDeviceId(r.marks), '', 'two devices are not collapsed');
  eq(r.marks[0].status, 'found'); eq(r.marks[0].sev, 'light'); eq(r.marks[0].cat || '', '');
  eq(r.marks[1].cat, 'missing'); eq(r.marks[1].sev, 'heavy'); eq(r.marks[1].variety, '741');
  eq(r.tracks.length, 1);
  const same = BK.mapServerMarks(multiMarks.map((m, i) => Object.assign({}, m, { deviceId: DEV })), multiSessions.map(s => Object.assign({}, s, { deviceId: DEV })));
  eq(BK.oneDeviceId(same), DEV);
  ok(r.marks.every(m => m.imported));
  r = await BK.verifyRestoreCode(fetchEnv(() => respond(401, { ok: false, error: 'invalid_code' })), { email: 'a@b.co', code: '000000' });
  eq(r.status, 401); eq(r.error, 'invalid_code'); eq(r.message, BK.CODE_BAD_MSG);
  r = await BK.verifyRestoreCode(fetchEnv(() => respond(429, { ok: false, error: 'slow' }, { 'Retry-After': '60' })), { email: 'a@b.co', code: '123456' });
  eq(r.status, 429); eq(r.message, 'Try again in 1 minute.');

  const src = require('fs').readFileSync(require('path').join(__dirname, '../extras.js'), 'utf8');
  ok(/id: 'lost'/.test(src) && /Lost my marks\?/.test(src) && /Restore marks/.test(src) && /device id/.test(src));
  ok(!/check your email/i.test(src));
  console.log('backup tests passed:', n, 'assertions');
})().catch(e => { console.error('BACKUP TEST FAILED', e); process.exit(1); });
