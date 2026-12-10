# Agronica Mistletoe Marker

Offline-capable PWA (plain HTML/CSS/JS) for marking mistletoe on the LEFT or RIGHT of a row with GPS, exporting KML, and **finding** those marks again later with proximity alerts.

Live: https://jonathanagronica.github.io/agronica-mistletoe-marker/

## Modes (bottom tabs)
**Mark** – press START, then the huge LEFT / RIGHT buttons to drop a GPS mark. Menu: export/share KML, import KML, backup status, restore, clear.

**Other Left / Other Right** (Mark tab, under the big buttons) – opens a quick bottom sheet: *Broken irrigation*, *Phytophthora treatment*, *Nutritional issue*, *Missing tree* (or Cancel). Records a mark at the position where the button was tapped, e.g. `L-5 Broken irrigation`. KML export uses a distinct icon colour/shape per category (10 styles: `markL`/`markR` blue/orange circles, and `cat-<type>-L`/`-R` dark/light shades: irrigation cyan water drop, phytophthora purple triangle, nutrition pink square, missing tree green cross; older `#cat-<type>` exports still import) and writes `Category:` in the description plus `cat` in ExtendedData; import restores it. Shown in the marks list and maps.

**Find** – load a KML (file picker, drag & drop, "open with"/share to the installed app on Android/Chromium; the app's own export or any KML with points). Press START TRACKING:
- nearest unfound mark: distance, bearing arrow (device compass if available – iOS asks permission – otherwise direction of travel), LEFT/RIGHT label (as marked; for foreign points without a side it is relative to your heading)
- alerts at the alert radius (default 30 m, slider 5–100 m), at half radius and "arrived" (≤5 m, or radius/3 for tiny radii): escalating vibration + Web Audio beeps, optional spoken alert ("Mistletoe left, 20 metres")
- FOUND / TREATED buttons stop alerts for that point; progress "X of Y found"; **Find these** category filter (default all) limits targets, alerts, list and map; category points announce e.g. "Broken irrigation left, 20 metres"; list sorted by distance; map of points and your track
- sessions persist in localStorage; **Export found** writes a KML with found/treated status (re-importable)

## v9: satellite maps, About, Help, ad strip
- **Satellite maps everywhere** (Find map, the Menu map, the About location pin): Leaflet with Esri World Imagery tiles under the track, marks (same per-type colours/shapes, L darker / R lighter), your position + GPS accuracy circle + heading, the Find alert-radius circle, and found/treated styling. Tap a mark for details (Found / Treated buttons in Find). Buttons: **Follow me**, **Fit** (auto-fit to data; panning turns it off), **Labels** (place-names overlay, remembered), **Save map area for offline**. The legend is kept. Attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community".
- The Mark screen has no map (it would shrink the big LEFT/RIGHT buttons); the live map is in the Menu.
- **Offline tiles**: the service worker caches viewed tiles in `mistletoe-tiles-viewed` (capped at 2000, oldest evicted); "Save map area for offline" downloads the current view from the current zoom up to zoom 19 (as many zoom levels as fit in 1500 tiles; zoom in closer and save again for the deepest levels) into `mistletoe-tiles-saved` (cap 4000). Both caches survive app updates. With no signal and no cached tile the map shows its dark background and a note; GPS, marks and track still work.
- **About Agronica** (small link at the top of Mark and Find, and in the Menu): services blurb, tap-to-call, tap-to-email, website, Open in Maps, satellite pin. Contact details are those published at agronicaag.com/contact; the pin is approximate (Goodwood Road, Alloway).
- **Help bot** (cartoon avatar button at the top right, and in the Menu): offline keyword-matched FAQ with quick-reply chips and a "Contact Agronica" fallback. FAQ lives in `extras.js`.
- **Ad strip**: a slim 44px strip above the tab bar (hidden on very short screens), cycles every 6 s (paused briefly while marking), never pops up. Edit **`ads.json`** to change ads (name, by, text, image, url) - no code change, fetched network-first. Ad logos are the advertisers' own, downloaded locally into `img/ads/`.
- Test hook: `localStorage['mm-tile-url']` / `['mm-label-url']` override the tile templates (the headless tests serve stub tiles from a local server).

## v11: opt-in research data sharing
- **Welcome sheet** (first run; re-open any time from Menu -> *Research & data sharing*): friendly Agronica intro, explains the mistletoe modelling database (distribution + severity across districts), lists exactly what is shared, and has the **"Share my marks with Agronica for research"** checkbox - **OFF by default** - plus optional name / farm / district / default variety (A4, A16, A38, 741, 344, 246, 816, 842, 660, A203, MCT1, P, G, J, R, 47, Other + free text). From v16 the sheet is an email gate (below) and can no longer be skipped. Sharers can request access to the combined district data.
- **Severity chips**: after each mistletoe LEFT/RIGHT mark a Light / Moderate / Heavy row shows for ~4 s (non-blocking; unset by default). **Variety** per session is chosen in the Menu and stamped on new marks. Both are in the marks list and in KML export/import (`severity` / `variety` ExtendedData + description lines, also in Find exports).
- **Upload** (only when opted in): marks and a thinned track (>= 15 m apart) are queued in localStorage and POSTed as JSON to `INGEST_URL` (header `X-Ingest-Key` if `INGEST_KEY` is set) in batches (<= 200 marks / 1000 track pts), retrying with exponential backoff (15 s ... 1 h) when online, on app resume, on reconnect and with **Sync now**. Marks are deduped by id; a failing/absent server just leaves the queue in place. Only marks made *after* opting in are queued. Opting out stops uploads and clears the queue. Payload: `{deviceId, appVersion, sessionId, submittedAt, consent:true, contact?, district?, variety?, marks:[{id, lat, lon, accuracy, side, category, time, status?, severity?, variety?}], track?:[{lat,lon,time}]}`; `category` is `mistletoe | broken-irrigation | phytophthora | nutrition | missing-tree`. A mark whose severity is set after it was uploaded is re-sent with the same id (server should upsert on `id`).
- **Request collaborative data** (enabled once opted in and one sync has succeeded): email required, POSTs `{deviceId, name, email, farm, district, message}` to `ACCESS_URL`; queued when offline; if the endpoint answers 404 the app opens a prefilled `mailto:jonathan@agronicaag.com`.
- Config lives in `config.js` (`INGEST_URL`, `INGEST_KEY`, `ACCESS_URL`). The server must allow CORS for `POST` with `Content-Type: application/json` and `X-Ingest-Key` (preflight).
- Macca's FAQ covers sharing, collaborative data and severity/variety. Tests: `tests/share.test.js` (core with mocked fetch, KML), `tests/share.ui.test.js` (welcome, chips, upload, access request, FAQ; fetch mocked in-page).

## v12: AgronicaWorld ingest is live
- `config.js`: `INGEST_KEY` is set (sent as `X-Ingest-Key`; it is meant to sit in this static app - the server only accepts the origin `https://jonathanagronica.github.io`), plus `ACCESS_STATUS_URL`.
- Payload follows the server contract: `deviceId` is a UUID (`crypto.randomUUID`, old `mm-...` ids are migrated), `appVersion` <= 32 chars, `sessionId` <= 64 chars of `[A-Za-z0-9._:-]` (sanitised), `consent` exactly `true`, mark ids unique per submission and <= 64 chars, `time` ISO. Severity, variety and district are still sent (ignored by the server until supported).
- Chunking: <= 5000 marks, <= 20000 track points and < 1 MB per request. `429` honours `Retry-After` (no requests until then, also for Sync now). `400`/`413`: the batch is split to isolate invalid marks, which are dropped and logged (`console.warn`, shown as "rejected by server"); if everything is rejected the queue is kept (payload-wide error). `401`/`403`/`405`/5xx/network: queue kept, exponential backoff.
- Access request needs name + email; the reply status is `pending` or `approved`. **Access status** (`GET access-status?deviceId=`) is shown in the Research screen and re-checked on open, on resume and after syncs: `none | pending | approved | rejected | revoked | expired`. When approved: **Download KML / CSV** and **Load pooled data in Find/map** (parses the KML into a separate read-only, anonymised layer drawn on the Menu and Find maps; names/ids are discarded, in-memory only).

## v16: email required to use the app
- The welcome sheet is an entry gate. A valid email address has to be saved on the phone before Mark, Find or the menu can be used. Skip / Not now, Close, a tap on the sheet background, and Escape do not dismiss it.
- A blank address shows "Enter your email address to use Mistletoe Marker." An invalid one shows "That email address does not look right." The gate stays open either way.
- The address is stored in the existing research-settings record (`agronica-mistletoe-share-v1`). A returning phone that already has a valid address goes straight into the app.
- Phones that dismissed the v15 (or earlier) welcome sheet — `asked: true` and no email — see the gate on the next open. Marks, tracks, Find sessions and other settings are left as they are.
- Menu -> Research & data sharing, and the collaborative-data request form, open with that email filled in. It can be changed there, but not cleared or replaced with an invalid address.
- Sharing marks for research is still optional and **off** until the checkbox is ticked. The email stays on the phone either way. It is included in an upload only if you opt in.

## v17: backup and restore
Marks, tracks and Find sessions still start in localStorage. v17 adds a way back if that store is cleared.

- **Keep storage.** The first time an email is saved, and again on the first START, the app calls `navigator.storage.persist()`. It never waits on that call. Menu shows `Phone storage: kept`, `Phone storage: asking…`, or why the browser would not keep it.
- **Backup prompt.** Pressing STOP offers a one-tap KML backup when there are marks not in the last backup (`Back up` / `Later`). It uses the same KML export (share sheet, or a download). The offer is a bar on the Mark screen, not a dialog, and it hides again when you press START. Every 25 new marks the same bar can appear; Later dismisses that count. Menu shows `Last backup: <time>` and a short note when marks have not been backed up (including `for a while` after 12 hours).
- **Safety copy.** Each save also writes the marks, track and device id into IndexedDB (`agronica-mistletoe-safety`), a second store. An empty session does not wipe that copy.
- **Restore** (Menu -> Restore marks) merges. It never deletes marks already on the phone. The same mark id is skipped; a point with no id is skipped when side, time and position match. You see the new/duplicate counts before confirming. Category, side (and therefore colour), severity, variety, session and found/treated status are kept. Restored marks are marked imported and are not uploaded.
- **Device id.** Menu shows the current device id so it can be written down. A backup KML stores it in Document `ExtendedData` (`deviceId`). The safety copy stores it too. Restore offers **Use this device id** when a file or safety copy has a different UUID, and the Restore screen has a field to paste one. Saving it does not upload old marks.
- **AgronicaWorld restore** is on when `RESTORE_ENABLED` is true. **Email me a code** is for when the device id is lost: `POST /restore/request` with the email, then `POST /restore/verify` with the 6-digit code. The success text is only "If this email has shared marks, a 6-digit code is on its way. It's valid for 10 minutes." Delivery itself waits on a mail provider. **Fetch my marks** stays available when the device id is known (`GET /my-marks`).

### Restore contract (live)
`GET https://170-64-148-102.sslip.io/api/mistletoe/my-marks?deviceId=<uuid>&email=<email>`

Header: `X-Ingest-Key` (the same value as `INGEST_KEY` in `config.js`). No body. Method is GET only.

CORS: the server allows the origin `https://jonathanagronica.github.io` only. Preflight is 204, allows methods `GET, OPTIONS`, allows headers `Content-Type, X-Ingest-Key`, and exposes `Retry-After`.

`deviceId` must be a UUID. `email` is the address saved on the phone. Both are required. The app does not call this without a UUID.

**200** `{ok:true, marks, sessions}`

`marks` and `sessions` are arrays. Both are empty when nothing matches, including a wrong email. The app then shows `No shared marks found for this device and email` and does not change local marks.

Mark:

```json
{"id":"abc","sessionId":"S1","t":1700000000000,"lat":-25.1,"lon":152.3,"acc":4.2,"side":"L","category":"mistletoe","severity":"heavy","variety":"A16","status":"found"}
```

- `t` is epoch milliseconds.
- `side` is `L` or `R`.
- `acc`, `severity`, `variety` and `status` may be omitted.
- `severity` is `light`, `moderate` or `heavy` (stored on the mark as `sev`).
- `status` is `found` or `treated`. Find shows that tick when these marks are used as the current set.
- `category` uses the upload names. The app maps them back to local values: `mistletoe` -> `''`, `broken-irrigation` -> `irrigation`, `phytophthora` -> `phytophthora`, `nutrition` -> `nutrition`, `missing-tree` -> `missing`.

Session:

```json
{"sessionId":"S1","firstSubmittedAt":"2023-11-14T22:13:20.000Z","lastSubmittedAt":"2023-11-14T23:00:00.000Z","variety":"A16","markCount":2,"trackPointCount":1,"track":[{"lat":-25.1,"lon":152.3,"time":"2023-11-14T22:13:20.000Z"}]}
```

`track[].time` is an ISO string or null. A session `variety` is copied onto a mark only when that mark has none. Tracks are added beside the current track and do not replace it when one is already there.

**400** `{ok:false, error}` when `deviceId` or `email` is missing or bad. The app shows `error`.

**401** bad `X-Ingest-Key`. The app shows `AgronicaWorld refused the restore key.`

**404** `{ok:false, error:"email_restore_unavailable"}` when the query has an email and no device id. That GET does not send a code. Use the code routes below. The app shows `Email-only restore is not available. Enter the device id from the Menu or from a backup.`

### Email code (lost device id)
Both routes are `POST` with a JSON body, header `X-Ingest-Key`, header `Content-Type: application/json`, and `Cache-Control: no-store` (request and response). CORS is the origin `https://jonathanagronica.github.io`. The same limits apply to both: 429 with `Retry-After`. Request is limited to 3 per email per hour and 10 per IP per hour.

`POST https://170-64-148-102.sslip.io/api/mistletoe/restore/request`

Body: `{"email":"grower@example.com"}`

- **200** `{ok:true, emailed:true}` for any well-formed email. It does not say whether that address is on file. The app shows exactly: `If this email has shared marks, a 6-digit code is on its way. It's valid for 10 minutes.`
- **400** bad email.
- **401** bad key. The app shows `AgronicaWorld refused the restore key.`
- **429** `Retry-After`. The app shows `Try again in N minutes.`

A code lasts 10 minutes, works once, and is cleared after 5 wrong tries. A new request replaces the previous code. Mail may not leave the server until a provider is configured, so the app does not promise anything beyond that sentence.

`POST https://170-64-148-102.sslip.io/api/mistletoe/restore/verify`

Body: `{"email":"grower@example.com","code":"123456"}` (`code` is 6 digits).

- **200** `{ok:true, marks, sessions}` in the same shapes as `my-marks`, plus `deviceId` (UUID) on each mark and each session. The set covers every device that shared from that email. The app previews and merges by mark id. If every restored mark has the same `deviceId`, it offers **Use this device id**. More than one device id is not adopted automatically.
- **400** bad email.
- **401** `{error:"invalid_code"}` for a wrong, expired or used code, or an email that is not on file. The app shows `Code didn't work. Check it or request a new one.`
- **429** as above.

The code field is a numeric entry with `autocomplete="one-time-code"`. The email field is prefilled from the address saved at the gate.

**429** rate limited. Honour `Retry-After` (delta-seconds or HTTP-date). The app shows `Try again in N minutes.`

**405** any method other than GET.

Restored marks are stored with `imported: true`. They are not queued, and a later severity edit does not queue them either.

## Files
`index.html`, `style.css`, `app.js` (shell, Mark mode, shared GPS, wake lock), `find.js` (Find mode), `geo.js` (haversine/bearing/alert logic), `kml.js` (KML build/parse), `manifest.json`, `img/` (Agronica website photos as dark-overlaid backgrounds and the white `agronica-logo.svg`, from agronicaag.com; the logo is shown full-strength in the header and at ~55% opacity as a brand mark at the top of each view), `map.js` (Leaflet satellite map component), `extras.js` (About, Help bot, ad strip), `ads.json`, `vendor/leaflet/` (Leaflet 1.9.4, BSD-2, vendored - no CDN), `sw.js` (service worker, cache `mistletoe-marker-v17`), `config.js` + `share.js` (research data sharing), `backup.js` (persist, KML backup, IndexedDB safety copy, restore), `icons/`. Paths are relative so the app works under a subpath.

## Updates
The service worker uses `skipWaiting` + `clients.claim`; the app shell (html/js/css/manifest) is network-first with a 3 s timeout (cache fallback offline). When a new version takes over the page reloads itself ("App updated - reloading...") - or, if GPS is running, as soon as it is stopped. Bump `CACHE` in `sw.js` on every release.

## Icon / photo credit
The app icon (`icons/`) is a circular crop of a real photograph of macadamia leaves and nuts: *Macadamia integrifolia (leaves and immature nuts)*, photo by **Forest & Kim Starr** (Starr Environmental), Maui, 2008 - via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Starr_080715-9231_Macadamia_integrifolia.jpg), licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Cropped, colour-adjusted (slightly darkened) and composited on the Agronica orange (#ffb400) rounded square, with the white Agronica "a" mark (from `img/agronica-logo.svg`) shaded over it at 55% opacity.

## Tests
```
npm i @xmldom/xmldom puppeteer-core            # somewhere on NODE_PATH (the UI test serves stub map tiles itself - no internet needed)
NODE_PATH=... node tests/logic.test.js         # geo + KML logic
NODE_PATH=... node tests/share.test.js         # research upload
NODE_PATH=... node tests/backup.test.js        # backup, restore contract, no re-upload
python3 -m http.server 8123 &                  # then:
NODE_PATH=... node tests/ui.test.js            # headless Chrome with simulated GPS
NODE_PATH=... node tests/backup.ui.test.js     # persist, STOP backup, restore screens
```

## Credits
Leaflet 1.9.4 (BSD-2-Clause, `vendor/leaflet/LICENSE`). Imagery © Esri and partners (Maxar, Earthstar Geographics, GIS User Community). Product names/logos in `ads.json` belong to their owners.

## Limitations
Browsers suspend web pages when the screen is off: alerts only work while the app is open and the screen is on (Wake Lock keeps it on while tracking). iOS Safari has no vibration API (beeps/speech only) and cannot receive "share to app" files (use Load KML).

## Hosting
GitHub Pages, branch `main`, root (`/`).
