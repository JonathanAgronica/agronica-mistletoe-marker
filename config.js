/* Research data sharing configuration (opt-in; nothing is sent unless the user turns sharing on).
   INGEST_KEY: ingest key sent as the X-Ingest-Key header. It is meant to sit in this static app; the server only accepts requests from the origin https://jonathanagronica.github.io.
   RESTORE_URL: GET my-marks when the device id is known (see README, v17).
   RESTORE_REQUEST_URL / RESTORE_VERIFY_URL: POST a 6-digit email code, then exchange it for marks. */
(function (root) {
  var cfg = {
    INGEST_URL: 'https://170-64-148-102.sslip.io/api/mistletoe/submit',
    INGEST_KEY: 'mm-f1e22c16ccf1fe6050906fae',
    ACCESS_STATUS_URL: 'https://170-64-148-102.sslip.io/api/mistletoe/access-status',
    ACCESS_URL: 'https://170-64-148-102.sslip.io/api/mistletoe/access-request',
    ACCESS_MAILTO: 'jonathan@agronicaag.com',
    RESTORE_URL: 'https://170-64-148-102.sslip.io/api/mistletoe/my-marks',
    RESTORE_REQUEST_URL: 'https://170-64-148-102.sslip.io/api/mistletoe/restore/request',
    RESTORE_VERIFY_URL: 'https://170-64-148-102.sslip.io/api/mistletoe/restore/verify',
    RESTORE_ENABLED: true,
    APP_VERSION: 'v17'
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = cfg; else root.MM_CONFIG = cfg;
})(typeof self !== 'undefined' ? self : this);
