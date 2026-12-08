// Headless Chrome: persist (mocked), backup prompt, restore from KML and the safety copy, AgronicaWorld stub.
// Run: python3 -m http.server 8123 & ; NODE_PATH=<dir with puppeteer-core> node tests/backup.ui.test.js [baseUrl] [shotDir]
const puppeteer = require('puppeteer-core');
const fs = require('fs'), path = require('path'), assert = require('assert');
const tileStub = require('./tile-stub.js');
const KML = require('../kml.js');
const BASE = process.argv[2] || 'http://localhost:8123/';
const SHOTS = process.argv[3] || '/tmp/mm-backup-shots';
const ART = '/opt/cursor/artifacts';
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(ART, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DEV = '01234567-89ab-4def-8123-456789abcdef';
const DEV2 = 'abcdef01-2345-4abc-8def-0123456789ab';
const SERVER_MARKS = {
  ok: true,
  marks: [
    { id: 'srv-1', sessionId: 'Ssrv', t: 1700001000000, lat: -27.41, lon: 153.11, acc: 6, side: 'R', category: 'broken-irrigation', severity: 'moderate', variety: '741', status: 'found' },
    { id: 'srv-2', sessionId: 'Ssrv', t: 1700002000000, lat: -27.42, lon: 153.12, side: 'L', category: 'mistletoe', severity: 'heavy', status: 'treated' }
  ],
  sessions: [{ sessionId: 'Ssrv', firstSubmittedAt: '2023-11-14T22:13:20.000Z', lastSubmittedAt: '2023-11-14T23:00:00.000Z', variety: 'A4', markCount: 2, trackPointCount: 1, track: [{ lat: -27.41, lon: 153.11, time: '2023-11-14T22:13:20.000Z' }, { lat: -27.42, lon: 153.12, time: null }] }]
};

function installPage(page, tiles, opts) {
  return page.evaluateOnNewDocument((imagery, labels, opt) => {
    try {
      localStorage.setItem('mm-tile-url', imagery);
      localStorage.setItem('mm-label-url', labels);
      if (!localStorage.getItem('agronica-mistletoe-share-v1')) {
        localStorage.setItem('agronica-mistletoe-share-v1', JSON.stringify({ asked: true, email: 'tester@example.com', optIn: false }));
      }
    } catch (e) { /* ignore */ }
    window.__persistCalls = [];
    const store = navigator.storage || (navigator.storage = {});
    if (opt.hang) {
      store.persist = function () { window.__persistCalls.push('persist'); return new Promise(function () {}); };
      store.persisted = function () { return Promise.resolve(false); };
    } else {
      let kept = false;
      store.persist = function () { window.__persistCalls.push('persist'); kept = true; return Promise.resolve(true); };
      store.persisted = function () { window.__persistCalls.push('persisted'); return Promise.resolve(kept); };
    }
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
    window.__posts = []; window.__gets = []; window.__restoreMode = 'ok'; window.__restoreBody = { ok: true, marks: [], sessions: [] };
    const rf = window.fetch.bind(window);
    const R = (code, body, headers) => new Response(JSON.stringify(body), { status: code, headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}) });
    window.fetch = (url, o) => {
      url = String(url); o = o || {};
      if (/sslip\.io/.test(url)) {
        const method = (o.method || 'GET').toUpperCase();
        if (method === 'GET') {
          window.__gets.push({ url: url, headers: o.headers });
          if (/my-marks/.test(url)) {
            const mode = window.__restoreMode || 'ok';
            if (mode === 'empty') return Promise.resolve(R(200, { ok: true, marks: [], sessions: [] }));
            if (mode === '400') return Promise.resolve(R(400, { ok: false, error: 'deviceId must be a UUID' }));
            if (mode === '404') return Promise.resolve(R(404, { ok: false, error: 'email_restore_unavailable' }));
            if (mode === '429') return Promise.resolve(R(429, { ok: false, error: 'slow down' }, { 'Retry-After': '120' }));
            if (mode === '401') return Promise.resolve(R(401, { ok: false, error: 'bad key' }));
            if (mode === '405') return Promise.resolve(R(405, { ok: false, error: 'method' }));
            return Promise.resolve(R(200, window.__restoreBody));
          }
          if (/access-status/.test(url)) return Promise.resolve(R(200, { ok: true, status: 'none' }));
          return Promise.resolve(R(404, { ok: false, error: 'nf' }));
        }
        let body = null; try { body = o.body ? JSON.parse(o.body) : null; } catch (e) { body = null; }
        window.__posts.push({ url: url, method: method, headers: o.headers, body: body });
        if (/restore\/request/.test(url)) {
          const mode = window.__codeMode || 'ok';
          if (mode === '400') return Promise.resolve(R(400, { ok: false, error: 'bad email' }));
          if (mode === '429') return Promise.resolve(R(429, { ok: false, error: 'slow' }, { 'Retry-After': '120' }));
          if (mode === '401') return Promise.resolve(R(401, { ok: false, error: 'bad key' }));
          return Promise.resolve(R(200, { ok: true, emailed: true }));
        }
        if (/restore\/verify/.test(url)) {
          const mode = window.__verifyMode || 'ok';
          if (mode === '401') return Promise.resolve(R(401, { ok: false, error: 'invalid_code' }));
          if (mode === '429') return Promise.resolve(R(429, { ok: false, error: 'slow' }, { 'Retry-After': '60' }));
          if (mode === '400') return Promise.resolve(R(400, { ok: false, error: 'bad email' }));
          return Promise.resolve(R(200, window.__verifyBody || { ok: true, marks: [], sessions: [] }));
        }
        return Promise.resolve(R(200, { ok: true, received: body && body.marks ? body.marks.length : 0, status: 'pending' }));
      }
      return rf(url, o);
    };
  }, tiles.imagery, tiles.labels, opts);
}

(async () => {
  const tiles = await tileStub.start();
  const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const origin = new URL(BASE).origin;

  // persist() must not block START, even if the promise never settles
  {
    const ctx = await browser.createBrowserContext();
    await ctx.overridePermissions(origin, ['geolocation']);
    const page = await ctx.newPage();
    await installPage(page, tiles, { hang: true });
    await page.evaluateOnNewDocument(() => { try { localStorage.removeItem('agronica-mistletoe-share-v1'); } catch (e) {} });
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setGeolocationOverride', { latitude: -27.5, longitude: 153.0, accuracy: 5 });
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await sleep(400);
    assert.ok(await page.$eval('#share', e => !e.classList.contains('hidden')), 'email gate is up');
    await page.type('#shEmail', 'hang@example.com');
    await page.click('#shSave');
    await sleep(400);
    assert.ok(await page.evaluate(() => window.__persistCalls.indexOf('persist') >= 0), 'email gate asks to keep storage');
    await page.click('#startStop');
    await page.waitForFunction(() => document.querySelector('#status b').textContent === 'GPS OK', { timeout: 8000 });
    await page.click('#menuBtn');
    await sleep(200);
    assert.strictEqual(await page.$eval('#persistStatus', e => e.getAttribute('data-state')), 'asking');
    assert.ok(/Phone storage: asking/.test(await page.$eval('#persistStatus', e => e.textContent)));
    await ctx.close();
  }

  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(origin, ['geolocation']);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  { const click = page.click.bind(page); page.click = (sel, o) => click(sel, Object.assign({ checkCoverage: false }, o || {})); }
  await installPage(page, tiles, { hang: false });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const cdp = await page.createCDPSession();
  await cdp.send('Emulation.setGeolocationOverride', { latitude: -27.5, longitude: 153.0, accuracy: 5 });
  const txt = id => page.$eval('#' + id, e => e.textContent.trim());
  const box = sel => page.$eval(sel, e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; });
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await sleep(500);
  assert.ok(await page.evaluate(() => window.__persistCalls.indexOf('persist') >= 0), 'returning phone asks to keep storage');
  await page.click('#menuBtn');
  await sleep(300);
  await page.waitForFunction(() => document.querySelector('#persistStatus').getAttribute('data-state') === 'persisted');
  assert.strictEqual(await txt('persistStatus'), 'Phone storage: kept');
  assert.strictEqual(await txt('backupWhen'), 'Last backup: never');
  assert.strictEqual(await txt('deviceIdLine'), 'Device id: not created yet');
  await page.click('#closeSheet');

  await page.click('#startStop');
  await page.waitForFunction(() => document.querySelector('#status b').textContent === 'GPS OK', { timeout: 8000 });
  await page.click('#menuBtn'); await sleep(200);
  await page.select('#varSel', 'A16');
  await page.click('#closeSheet');
  await page.click('#btnL'); await sleep(200);
  await page.click('#sevRow [data-sev="heavy"]'); await sleep(200);
  await page.click('#btnOR'); await sleep(200);
  await page.click('.cat-opt[data-cat="irrigation"]'); await sleep(300);
  await page.click('#startStop');
  await sleep(300);
  assert.ok(!(await page.$eval('#backupOffer', e => e.classList.contains('hidden'))), 'STOP offers a backup');
  assert.ok(/Back up/.test(await txt('backupOfferTxt')));
  assert.strictEqual(await txt('backupNow'), 'Back up');

  const offerLayout = () => page.evaluate(() => {
    const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const hit = (a, b) => !(a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5);
    const offer = r('#backupOffer'), now = r('#backupNow'), later = r('#backupLater');
    const vw = window.innerWidth, vh = window.innerHeight;
    const inside = a => a.x >= -1 && a.y >= -1 && a.r <= vw + 1 && a.b <= vh + 1;
    const covers = ['#btnL', '#btnR', '#btnOL', '#btnOR', '#startStop'].filter(s => hit(offer, r(s)));
    return { vw: vw, vh: vh, inside: inside(now) && inside(later), covers: covers, nowH: now.h, laterH: later.h, bigH: r('#btnL').h, overflow: document.documentElement.scrollWidth > vw + 2 };
  });
  let lay = await offerLayout();
  assert.ok(lay.inside && !lay.covers.length && lay.nowH >= 40 && lay.laterH >= 40 && !lay.overflow && lay.bigH > 80, '390 offer layout ' + JSON.stringify(lay));
  await page.screenshot({ path: path.join(ART, 'backup-prompt-390.png') });
  await page.screenshot({ path: path.join(SHOTS, 'backup-prompt-390.png') });
  await page.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(200);
  lay = await offerLayout();
  assert.ok(lay.inside && !lay.covers.length && lay.nowH >= 40 && !lay.overflow && lay.bigH > 40, '360 offer layout ' + JSON.stringify(lay));
  await page.screenshot({ path: path.join(ART, 'backup-prompt-360.png') });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(150);

  await page.click('#menuBtn'); await sleep(200);
  assert.ok(/not backed up yet/.test(await txt('backupHint')), await txt('backupHint'));

  // device id, then the one-tap backup (KML includes that id)
  await page.click('#restoreBtn'); await sleep(300);
  const restoreLayout = () => page.evaluate(() => {
    const r = s => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom, display: cs.display }; };
    const hit = (a, b) => a.display !== 'none' && b.display !== 'none' && !(a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5);
    const title = r('#restoreTitle'), close = r('#closeRestore'), fetchBtn = r('#restoreServerBtn'), field = r('#restoreDeviceId');
    const root = document.getElementById('restore');
    const vw = window.innerWidth;
    return { overlap: hit(title, close), fetchH: fetchBtn.h, fieldH: field.h, overflow: root.scrollWidth > vw + 2, emailBtn: !!document.getElementById('restoreEmailBtn') };
  });
  lay = await restoreLayout();
  assert.ok(!lay.overlap && lay.fetchH >= 44 && lay.fieldH >= 40 && !lay.overflow && !lay.emailBtn, '390 restore layout ' + JSON.stringify(lay));
  await page.screenshot({ path: path.join(ART, 'restore-screen-390.png') });
  await page.screenshot({ path: path.join(SHOTS, 'restore-screen-390.png') });
  await page.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(150);
  lay = await restoreLayout();
  assert.ok(!lay.overlap && lay.fetchH >= 44 && lay.fieldH >= 40 && !lay.overflow, '360 restore layout ' + JSON.stringify(lay));
  await page.screenshot({ path: path.join(ART, 'restore-screen-360.png') });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.type('#restoreDeviceId', DEV);
  await page.click('#restoreSaveDevice');
  await sleep(200);
  assert.ok(/Device id saved/.test(await txt('restoreDeviceMsg')), await txt('restoreDeviceMsg'));
  await page.click('#closeRestore');
  await page.click('#menuBtn'); await sleep(200);
  assert.strictEqual(await txt('deviceIdLine'), 'Device id: ' + DEV);
  await page.click('#closeSheet');

  await page.evaluate(() => {
    window.__sharedKml = '';
    window.App.shareKml = function (kml, fname, title, text, done) { window.__sharedKml = kml; if (done) done(true); };
  });
  await page.click('#backupNow');
  await sleep(200);
  const shared = await page.evaluate(() => window.__sharedKml);
  assert.ok(shared.indexOf('<Data name="deviceId"><value>' + DEV + '</value>') >= 0, 'backup KML carries the device id');
  assert.ok(/name="severity"/.test(shared) && /name="id"/.test(shared) && /irrigation/.test(shared));
  assert.ok(await page.$eval('#backupOffer', e => e.classList.contains('hidden')), 'offer closes after a backup');
  await page.click('#menuBtn'); await sleep(200);
  assert.strictEqual(await txt('backupWhen'), 'Last backup: just now');
  assert.strictEqual(await txt('backupHint'), '');
  await page.evaluate(() => {
    const meta = JSON.parse(localStorage.getItem('agronica-mistletoe-backup-v1'));
    meta.ids = {}; meta.pos = {};
    meta.at = Date.now() - 13 * 60 * 60 * 1000;
    localStorage.setItem('agronica-mistletoe-backup-v1', JSON.stringify(meta));
    window.Backup.refresh();
  });
  assert.ok(/for a while/.test(await txt('backupHint')), await txt('backupHint'));
  await page.click('#closeSheet');

  await page.evaluate(() => window.Backup.whenSafety());
  await page.click('#startStop');
  await page.waitForFunction(() => document.querySelector('#status b').textContent === 'GPS OK', { timeout: 8000 });
  await page.click('#btnL'); await sleep(250);
  await page.click('#startStop');
  await sleep(200);
  await page.evaluate(() => window.Backup.whenSafety());
  const safety = await page.evaluate(() => window.Backup.safetyRecord());
  assert.ok(safety && safety.marks.length >= 3 && safety.deviceId === DEV, JSON.stringify(safety && { n: safety.marks.length, deviceId: safety.deviceId }));
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-session-v1')).marks);
  const keep = before.find(m => m.sev === 'heavy' && !m.cat);
  assert.ok(keep && keep.id && keep.sessionId && keep.variety === 'A16');

  const fileMarks = [
    { id: keep.id, sessionId: keep.sessionId, side: 'L', n: keep.n, lat: keep.lat, lon: keep.lon, acc: keep.acc, ts: keep.ts, sev: 'heavy', variety: 'A16' },
    { id: 'kml-new', sessionId: 'Sfile', side: 'R', n: 9, cat: 'nutrition', lat: -27.55, lon: 153.05, acc: 5, ts: 1700003000000, sev: 'light', variety: '816', status: 'found' }
  ];
  fs.writeFileSync('/tmp/mm-restore.kml', KML.buildKml({ marks: fileMarks, track: [] }, { deviceId: DEV2 }));
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#restoreBtn'); await sleep(200);
  const input = await page.$('#restoreFile');
  await input.uploadFile('/tmp/mm-restore.kml');
  await sleep(400);
  const preview = await txt('restorePreviewTxt');
  assert.ok(/2 marks in this file/.test(preview) && /1 is new/.test(preview) && /1 is already/.test(preview), preview);
  assert.ok(/colour/.test(await txt('restorePreview')) && /not sent to the research database/.test(await page.$eval('#restorePreview', e => e.textContent)));
  assert.ok((await txt('restoreAdoptTxt')).indexOf(DEV2) >= 0, await txt('restoreAdoptTxt'));
  await page.click('#restoreAdoptBtn');
  await sleep(150);
  await page.click('#restoreConfirm');
  await sleep(400);
  let marks = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-session-v1')).marks);
  assert.strictEqual(marks.filter(m => m.id === keep.id).length, 1, 'existing id was not duplicated');
  const added = marks.find(m => m.id === 'kml-new');
  assert.ok(added && added.imported && added.cat === 'nutrition' && added.side === 'R' && added.sev === 'light' && added.variety === '816' && added.sessionId === 'Sfile' && added.status === 'found', JSON.stringify(added));
  assert.strictEqual(KML.typeColor(added.cat, added.side), '#ff8cc6');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-share-v1')).deviceId), DEV2);
  await page.click('#closeRestore');
  await page.click('#menuBtn'); await sleep(150);
  assert.strictEqual(await txt('deviceIdLine'), 'Device id: ' + DEV2);
  await page.click('#closeSheet');

  // safety copy survives a cleared mark list and a lost device id
  const expectN = marks.length;
  await page.evaluate(() => window.Backup.whenSafety());
  await page.evaluate(() => {
    localStorage.removeItem('agronica-mistletoe-session-v1');
    const s = JSON.parse(localStorage.getItem('agronica-mistletoe-share-v1'));
    delete s.deviceId;
    localStorage.setItem('agronica-mistletoe-share-v1', JSON.stringify(s));
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await sleep(600);
  assert.ok((await txt('nmarks')).startsWith('0 '), await txt('nmarks'));
  await page.click('#menuBtn'); await sleep(150);
  assert.strictEqual(await txt('deviceIdLine'), 'Device id: not created yet');
  await page.click('#restoreBtn'); await sleep(300);
  assert.ok(/kept on this phone/.test(await txt('restoreSafetyInfo')), await txt('restoreSafetyInfo'));
  await page.click('#restoreSafetyBtn');
  await sleep(300);
  assert.ok(/safety copy/.test(await txt('restorePreviewTxt')) && /new/.test(await txt('restorePreviewTxt')), await txt('restorePreviewTxt'));
  assert.ok((await txt('restoreAdoptTxt')).indexOf(DEV2) >= 0, await txt('restoreAdoptTxt'));
  await page.click('#restoreConfirm');
  await sleep(400);
  marks = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-session-v1')).marks);
  assert.strictEqual(marks.length, expectN);
  const back = marks.find(m => m.id === keep.id);
  assert.ok(back && back.imported && back.sev === 'heavy' && back.variety === 'A16' && back.sessionId === keep.sessionId && !back.cat);
  const irr = marks.find(m => m.cat === 'irrigation');
  assert.ok(irr && irr.side === 'R' && irr.imported);
  await page.click('#restoreAdoptBtn');
  await sleep(150);
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-share-v1')).deviceId), DEV2);

  // server restore: 200, empty, 400, 404, 429 — restored marks are not uploaded; Find ticks come back
  await page.click('#closeRestore'); await sleep(150);
  await page.evaluate(body => { window.__restoreBody = body; window.__restoreMode = 'ok'; window.__posts = []; }, SERVER_MARKS);
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#menuShare'); await sleep(300);
  await page.click('#shOpt');
  await page.click('#shSave');
  await sleep(400);
  await page.click('#startStop');
  await page.waitForFunction(() => document.querySelector('#status b').textContent === 'GPS OK', { timeout: 8000 });
  await page.click('#btnR'); await sleep(300);
  const liveId = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-session-v1')).marks.filter(m => !m.imported).pop().id);
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#restoreBtn'); await sleep(200);
  if ((await page.$eval('#restoreDeviceId', e => e.value)) !== DEV2) await page.evaluate(id => { document.getElementById('restoreDeviceId').value = id; }, DEV2);
  await page.click('#restoreServerBtn');
  await sleep(500);
  assert.ok(/2 marks in AgronicaWorld/.test(await txt('restorePreviewTxt')) && /2 are new/.test(await txt('restorePreviewTxt')), await txt('restorePreviewTxt'));
  const got = await page.evaluate(() => window.__gets.filter(g => /my-marks/.test(g.url)).pop());
  assert.ok(got.url.indexOf('deviceId=' + encodeURIComponent(DEV2)) >= 0 && got.url.indexOf('email=' + encodeURIComponent('tester@example.com')) >= 0, got.url);
  assert.strictEqual(got.headers['X-Ingest-Key'], 'mm-f1e22c16ccf1fe6050906fae');
  await page.click('#restoreConfirm');
  await sleep(400);
  marks = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-session-v1')).marks);
  const s1 = marks.find(m => m.id === 'srv-1'), s2 = marks.find(m => m.id === 'srv-2');
  assert.ok(s1 && s1.imported && s1.cat === 'irrigation' && s1.side === 'R' && s1.sev === 'moderate' && s1.variety === '741' && s1.status === 'found' && s1.sessionId === 'Ssrv' && s1.ts === 1700001000000, JSON.stringify(s1));
  assert.ok(s2 && s2.imported && !s2.cat && s2.side === 'L' && s2.sev === 'heavy' && s2.status === 'treated' && s2.variety === 'A4', JSON.stringify(s2));
  assert.strictEqual(KML.typeColor(s1.cat, s1.side), '#5ee6ff');
  await page.click('#closeRestore');
  await page.click('#tabFind'); await sleep(300);
  await page.click('#useCurrent'); await sleep(400);
  const statuses = await page.evaluate(() => {
    const s = Find._debug().F.sessions.find(x => x.id === 'live');
    return s.points.filter(p => p.status).map(p => p.status).sort();
  });
  assert.deepStrictEqual(statuses, ['found', 'found', 'treated']);
  await page.click('#tabMark'); await sleep(200);
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#menuShare'); await sleep(300);
  await page.click('#shSync');
  await sleep(800);
  const ids = await page.evaluate(() => window.__posts.filter(p => /submit/.test(p.url)).flatMap(p => (p.body.marks || []).map(m => m.id)));
  assert.ok(ids.indexOf(liveId) >= 0, 'a mark made after opt-in is still uploaded: ' + ids.join(','));
  assert.ok(ids.indexOf('srv-1') < 0 && ids.indexOf('srv-2') < 0 && ids.indexOf('kml-new') < 0 && ids.indexOf(keep.id) < 0, 'restored ids were not uploaded: ' + ids.join(','));
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-queue-v1') || '{"marks":[]}').marks.map(m => m.id));
  assert.ok(!queued.some(id => id === 'srv-1' || id === 'srv-2' || id === 'kml-new' || id === keep.id), 'restored ids are not waiting in the queue');

  await page.click('#shClose'); await sleep(200);
  await page.click('#menuBtn'); await sleep(200);
  await page.click('#restoreBtn'); await sleep(200);
  await page.evaluate(() => { window.__restoreMode = 'empty'; });
  await page.click('#restoreServerBtn'); await sleep(400);
  assert.strictEqual(await txt('restoreServerMsg'), 'No shared marks found for this device and email');
  await page.evaluate(() => { window.__restoreMode = '400'; });
  await page.click('#restoreServerBtn'); await sleep(300);
  assert.strictEqual(await txt('restoreServerMsg'), 'deviceId must be a UUID');
  await page.evaluate(() => { window.__restoreMode = '404'; });
  await page.click('#restoreServerBtn'); await sleep(300);
  assert.strictEqual(await txt('restoreServerMsg'), 'Email-only restore is not available. Enter the device id from the Menu or from a backup.');
  assert.ok(!/check your email/i.test(await page.$eval('#restore', e => e.textContent)));
  await page.evaluate(() => { window.__restoreMode = '429'; });
  await page.click('#restoreServerBtn'); await sleep(300);
  assert.strictEqual(await txt('restoreServerMsg'), 'Try again in 2 minutes.');
  assert.ok(!(await page.$eval('#restoreServerBtn', e => e.disabled)), '429 does not disable restore');
  await page.evaluate(() => { document.getElementById('restoreDeviceId').value = 'not-a-uuid'; });
  await page.click('#restoreSaveDevice');
  assert.ok(/not a UUID/.test(await txt('restoreDeviceMsg')), await txt('restoreDeviceMsg'));

  assert.strictEqual(await page.$eval('#restoreCodeEmail', e => e.value), 'tester@example.com', 'code email is prefilled from the gate');
  assert.strictEqual(await page.$eval('#restoreCode', e => e.getAttribute('autocomplete')), 'one-time-code');
  assert.strictEqual(await page.$eval('#restoreCode', e => e.getAttribute('inputmode')), 'numeric');
  await page.evaluate(() => { window.__codeMode = '400'; });
  await page.click('#restoreCodeBtn'); await sleep(250);
  assert.strictEqual(await txt('restoreCodeMsg'), 'bad email');
  await page.evaluate(() => { window.__codeMode = '429'; });
  await page.click('#restoreCodeBtn'); await sleep(250);
  assert.strictEqual(await txt('restoreCodeMsg'), 'Try again in 2 minutes.');
  await page.evaluate(() => { window.__codeMode = 'ok'; });
  await page.click('#restoreCodeBtn'); await sleep(250);
  assert.strictEqual(await txt('restoreCodeMsg'), "If this email has shared marks, a 6-digit code is on its way. It's valid for 10 minutes.");
  const req = await page.evaluate(() => window.__posts.filter(p => /restore\/request/.test(p.url)).pop());
  assert.strictEqual(req.method, 'POST');
  assert.deepStrictEqual(req.body, { email: 'tester@example.com' });
  assert.strictEqual(req.headers['X-Ingest-Key'], 'mm-f1e22c16ccf1fe6050906fae');
  assert.strictEqual(req.headers['Cache-Control'], 'no-store');
  assert.strictEqual(req.headers['Content-Type'], 'application/json');
  await page.type('#restoreCode', '000000');
  await page.evaluate(() => { window.__verifyMode = '401'; });
  await page.click('#restoreVerifyBtn'); await sleep(250);
  assert.strictEqual(await txt('restoreCodeMsg'), "Code didn't work. Check it or request a new one.");
  await page.evaluate(() => { window.__verifyMode = '429'; });
  await page.click('#restoreVerifyBtn'); await sleep(250);
  assert.strictEqual(await txt('restoreCodeMsg'), 'Try again in 1 minute.');
  const multi = { ok: true, marks: [
    { id: 'mail-a', sessionId: 'Sa', t: 1700004000000, lat: -27.6, lon: 153.2, side: 'L', category: 'nutrition', severity: 'light', status: 'found', deviceId: '01234567-89ab-4def-8123-456789abcdef' },
    { id: 'mail-b', sessionId: 'Sb', t: 1700005000000, lat: -27.61, lon: 153.21, side: 'R', category: 'missing-tree', severity: 'heavy', deviceId: 'abcdef01-2345-4abc-8def-0123456789ab' }
  ], sessions: [
    { sessionId: 'Sa', deviceId: '01234567-89ab-4def-8123-456789abcdef', variety: 'A4', markCount: 1, trackPointCount: 0 },
    { sessionId: 'Sb', deviceId: 'abcdef01-2345-4abc-8def-0123456789ab', variety: '741', markCount: 1, trackPointCount: 0 }
  ] };
  await page.evaluate(body => { window.__verifyBody = body; window.__verifyMode = 'ok'; }, multi);
  await page.click('#restoreVerifyBtn'); await sleep(300);
  assert.ok(/2 marks in the email code/.test(await txt('restorePreviewTxt')) && /2 are new/.test(await txt('restorePreviewTxt')), await txt('restorePreviewTxt'));
  assert.ok(await page.$eval('#restoreAdopt', e => e.classList.contains('hidden')), 'two device ids are not adopted automatically');
  await page.click('#restoreConfirm'); await sleep(300);
  const mailed = await page.evaluate(() => JSON.parse(localStorage.getItem('agronica-mistletoe-session-v1')).marks.filter(m => m.id === 'mail-a' || m.id === 'mail-b'));
  assert.strictEqual(mailed.length, 2);
  assert.ok(mailed.every(m => m.imported) && mailed.find(m => m.id === 'mail-a').cat === 'nutrition' && mailed.find(m => m.id === 'mail-a').status === 'found');
  assert.strictEqual(mailed.find(m => m.id === 'mail-b').cat, 'missing');
  const qids = await page.evaluate(() => (JSON.parse(localStorage.getItem('agronica-mistletoe-queue-v1') || '{"marks":[]}').marks || []).map(m => m.id));
  assert.ok(qids.indexOf('mail-a') < 0 && qids.indexOf('mail-b') < 0, 'code-restored marks are not queued');
  await page.click('#closeRestore');

  const lost = await page.evaluate(() => window.Extras.answer('I lost my marks').text);
  assert.ok(/Restore marks/.test(lost) && /device id/.test(lost) && /safety copy/.test(lost), lost.slice(0, 180));
  assert.ok(!/check your email/i.test(lost));

  const real = errors.filter(e => !/favicon|Failed to load resource|net::ERR/.test(e));
  assert.deepStrictEqual(real, [], 'console errors: ' + real.join(' | '));
  console.log('backup UI tests passed');
  await ctx.close();
  await browser.close();
  tiles.close();
})().catch(e => { console.error('BACKUP UI TEST FAILED', e); process.exit(1); });
