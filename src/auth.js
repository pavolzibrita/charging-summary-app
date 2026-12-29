/**
 * Tesla OAuth token cache, locked refresh, and owner-only reconnect web app.
 *
 * Access tokens are reused until five minutes before expiry. Refresh is
 * serialized with LockService so overlapping hourly / 6-hour triggers cannot
 * rotate the same single-use refresh token twice. A 400/401 invalid_grant
 * style failure sets TESLA_AUTH_STATUS=needs_reconnect and stops Tesla calls
 * until the owner reconnects through doGet().
 *
 * Never hard-code client IDs, secrets, tokens, emails, or deployment URLs.
 */

var TESLA_AUTHORIZE_URL = 'https://auth.tesla.com/oauth2/v3/authorize';
var TESLA_TOKEN_URL = 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token';
var TESLA_AUTH_SKEW_MS = 5 * 60 * 1000;
var TESLA_AUTH_LOCK_MS = 30000;
var TESLA_AUTH_STATE_TTL_SEC = 600;
var TESLA_AUTH_STATE_CACHE_KEY = 'tesla_oauth_state';
var TESLA_AUTH_ALERT_INTERVAL_MS = 24 * 60 * 60 * 1000;
var TESLA_AUTH_DEFAULT_EXPIRES_IN = 28800;
var TESLA_RECONNECT_MESSAGE = 'Tesla needs reconnecting: open the Reconnect Tesla link (Dashboard/email).';
var TESLA_AUTH_STATUS_NEEDS_RECONNECT = 'needs_reconnect';
var TESLA_AUTH_STATUS_OK = 'ok';
var TESLA_FLEET_API_BASE_NA = 'https://fleet-api.prd.na.vn.cloud.tesla.com';
var TESLA_FLEET_API_BASE_EU = 'https://fleet-api.prd.eu.vn.cloud.tesla.com';

var TESLA_AUTH_RUNTIME_ = null;

/**
 * Inject a fake runtime in Node tests. Pass null to restore Apps Script services.
 * @param {Object|null} runtime
 */
function setTeslaAuthRuntimeForTests(runtime) {
  TESLA_AUTH_RUNTIME_ = runtime || null;
}

function teslaAuthRuntime_() {
  if (TESLA_AUTH_RUNTIME_) return TESLA_AUTH_RUNTIME_;
  return {
    now: function () {
      return Date.now();
    },
    getProperties: function () {
      if (typeof PropertiesService === 'undefined') return {};
      return PropertiesService.getScriptProperties().getProperties() || {};
    },
    setProperty: function (key, value) {
      PropertiesService.getScriptProperties().setProperty(key, String(value));
    },
    deleteProperty: function (key) {
      PropertiesService.getScriptProperties().deleteProperty(key);
    },
    fetch: function (url, options) {
      return teslaAuthHttp_(url, options);
    },
    waitLock: function (timeoutMs) {
      var lock = LockService.getScriptLock();
      lock.waitLock(timeoutMs || TESLA_AUTH_LOCK_MS);
      return lock;
    },
    releaseLock: function (lock) {
      if (lock && typeof lock.releaseLock === 'function') lock.releaseLock();
    },
    cacheGet: function (key) {
      return CacheService.getScriptCache().get(key);
    },
    cachePut: function (key, value, ttlSec) {
      CacheService.getScriptCache().put(key, value, ttlSec);
    },
    cacheRemove: function (key) {
      CacheService.getScriptCache().remove(key);
    },
    sleep: function (ms) {
      if (typeof Utilities !== 'undefined' && Utilities.sleep) Utilities.sleep(ms);
    },
    randomState: function () {
      if (typeof Utilities !== 'undefined' && Utilities.getUuid) return Utilities.getUuid();
      return String(Date.now()) + '-' + String(Math.random()).slice(2);
    },
    ownerEmail: function () {
      try {
        return Session.getEffectiveUser().getEmail() || '';
      } catch (err) {
        return '';
      }
    },
    sendEmail: function (to, subject, body) {
      MailApp.sendEmail(to, subject, body);
    },
    webAppUrl: function () {
      try {
        return ScriptApp.getService().getUrl() || '';
      } catch (err) {
        return '';
      }
    },
    spreadsheet: function () {
      try {
        if (typeof getSpreadsheet === 'function') return getSpreadsheet();
      } catch (err) {
        return null;
      }
      return null;
    }
  };
}

function teslaAuthHttp_(url, options) {
  options = options || {};
  var response = UrlFetchApp.fetch(url, {
    method: options.method || 'get',
    muteHttpExceptions: true,
    headers: options.headers || {},
    payload: options.payload,
    contentType: options.contentType
  });
  var code = response.getResponseCode();
  var text = response.getContentText();
  return { code: code, text: text, json: tryParseJson(text) };
}

function teslaAuthNow_() {
  return teslaAuthRuntime_().now();
}

function teslaAuthProps_() {
  return teslaAuthRuntime_().getProperties() || {};
}

function teslaAuthSet_(key, value) {
  teslaAuthRuntime_().setProperty(key, value);
}

function teslaAuthDelete_(key) {
  teslaAuthRuntime_().deleteProperty(key);
}

function teslaNeedsReconnectMessage_() {
  return TESLA_RECONNECT_MESSAGE;
}

function isTeslaNeedsReconnectError_(err) {
  var message = err && err.message ? String(err.message) : String(err || '');
  return message.indexOf(TESLA_RECONNECT_MESSAGE) !== -1;
}

function teslaAuthStatus_(props) {
  props = props || teslaAuthProps_();
  return String(props.TESLA_AUTH_STATUS || '').toLowerCase();
}

function teslaAuthNeedsReconnect_(props) {
  return teslaAuthStatus_(props) === TESLA_AUTH_STATUS_NEEDS_RECONNECT;
}

/**
 * True when a cached access token can be reused.
 * @param {Object} props
 * @param {number} now
 * @return {boolean}
 */
function teslaAccessTokenIsFresh_(props, now) {
  props = props || {};
  var token = props.TESLA_ACCESS_TOKEN || '';
  var expiresAt = toNumber(props.TESLA_ACCESS_TOKEN_EXPIRES_AT);
  if (!token || expiresAt === null) return false;
  return expiresAt - now > TESLA_AUTH_SKEW_MS;
}

function normalizeTeslaFleetBase_(value) {
  var text = String(value || '').trim().replace(/\/$/, '');
  if (text === TESLA_FLEET_API_BASE_NA || text === TESLA_FLEET_API_BASE_EU) return text;
  return '';
}

function teslaFleetAudience_(config) {
  config = config || {};
  var region = String(config.teslaRegion || 'auto').toLowerCase();
  if (region === 'eu') return TESLA_FLEET_API_BASE_EU;
  if (region === 'na') return TESLA_FLEET_API_BASE_NA;
  var stored = normalizeTeslaFleetBase_(
    config.teslaFleetApiBase || teslaAuthProps_().TESLA_FLEET_API_BASE
  );
  return stored || TESLA_FLEET_API_BASE_NA;
}

function teslaRefreshAudience_(config) {
  config = config || {};
  var region = String(config.teslaRegion || 'auto').toLowerCase();
  if (region === 'eu' || region === 'na') return teslaFleetAudience_(config);
  return normalizeTeslaFleetBase_(
    config.teslaFleetApiBase || teslaAuthProps_().TESLA_FLEET_API_BASE
  );
}

function teslaOAuthScopes_(config) {
  config = config || {};
  var scopes = ['openid', 'offline_access', 'vehicle_device_data', 'vehicle_charging_cmds'];
  var staleHours = toNumber(config.teslaWakeStaleHours);
  if (config.teslaWakeForOdometer || (staleHours !== null && staleHours > 0)) {
    scopes.push('vehicle_cmds');
  }
  return scopes.join(' ');
}

function teslaRedirectUri_(config) {
  var props = teslaAuthProps_();
  if (props.TESLA_REDIRECT_URI) return String(props.TESLA_REDIRECT_URI).trim();
  if (config && config.teslaRedirectUri) return String(config.teslaRedirectUri).trim();
  return teslaAuthRuntime_().webAppUrl() || '';
}

/**
 * Public reconnect URL for the Dashboard, menu, and owner email.
 * @return {string}
 */
function getTeslaReconnectUrl() {
  var base = teslaRedirectUri_();
  if (!base) return '';
  return base + (base.indexOf('?') === -1 ? '?' : '&') + 'action=connect';
}

function teslaConnectionStatus_(config) {
  config = config || (typeof getConfig === 'function' ? getConfig(teslaAuthProps_()) : {});
  var props = teslaAuthProps_();
  var reconnectUrl = getTeslaReconnectUrl();
  if (!config.teslaEnabled) {
    return { enabled: false, ok: true, label: '', reconnectUrl: reconnectUrl };
  }
  if (teslaAuthNeedsReconnect_(props) || !props.TESLA_REFRESH_TOKEN) {
    return {
      enabled: true,
      ok: false,
      label: reconnectUrl ? 'Reconnect Tesla' : 'Needs reconnect',
      reconnectUrl: reconnectUrl
    };
  }
  return { enabled: true, ok: true, label: 'Connected', reconnectUrl: reconnectUrl };
}

function escapeHtml_(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function teslaAuthHtmlPage_(title, bodyHtml) {
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><title>' +
    escapeHtml_(title) +
    '</title><style>body{font-family:Arial,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px;}' +
    '.card{max-width:520px;margin:40px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;}' +
    'h1{font-size:22px;margin:0 0 12px;}p{line-height:1.5;color:#334155;}' +
    'a.button,button{display:inline-block;background:#0369a1;color:#fff;text-decoration:none;border:0;border-radius:8px;padding:10px 16px;font-size:15px;}' +
    '.muted{color:#64748b;font-size:13px;}</style></head><body><div class="card">' +
    bodyHtml +
    '</div></body></html>';
  if (typeof HtmlService !== 'undefined' && HtmlService.createHtmlOutput) {
    return HtmlService.createHtmlOutput(html).setTitle(title);
  }
  return {
    html: html,
    getContent: function () {
      return html;
    }
  };
}

function teslaAuthLog_(ctx, entry) {
  if (typeof emitLog_ === 'function') {
    emitLog_(ctx || teslaAuthLogContext_(), entry);
    return;
  }
  if (typeof Logger !== 'undefined' && Logger.log) {
    Logger.log(String((entry && entry.message) || ''));
  }
}

function teslaAuthLogContext_(ctx) {
  if (ctx && ctx.spreadsheet) return ctx;
  var ss = teslaAuthRuntime_().spreadsheet();
  return { spreadsheet: ss, config: ctx && ctx.config };
}

function teslaErrorText_(result) {
  if (!result) return '';
  var json = result.json || {};
  return [
    json.error,
    json.error_description,
    json.error_reason,
    result.text
  ].filter(Boolean).join(' ').toLowerCase();
}

/**
 * 400/401 invalid_grant / login_required style token failures need a reconnect.
 * @param {Object} result
 * @return {boolean}
 */
function isTeslaFatalAuthFailure_(result) {
  if (!result) return false;
  var code = Number(result.code);
  if (code !== 400 && code !== 401) return false;
  var text = teslaErrorText_(result);
  if (!text) return true;
  return /invalid_grant|invalid_token|login_required|unauthorized_client|invalid_client|access_denied|invalid_auth_code/.test(text) ||
    code === 401;
}

function isTeslaTransientAuthFailure_(result, thrown) {
  if (thrown) return true;
  if (!result) return true;
  var code = Number(result.code);
  if (!code) return true;
  return code === 429 || code >= 500;
}

function teslaAuthBackoffMs_(attempt) {
  var delays = [400, 1200, 2500];
  return delays[Math.min(attempt, delays.length - 1)];
}

function teslaTokenRequest_(fields) {
  var runtime = teslaAuthRuntime_();
  var lastResult = null;
  var lastError = null;
  for (var attempt = 0; attempt < 3; attempt++) {
    lastError = null;
    try {
      lastResult = runtime.fetch(TESLA_TOKEN_URL, {
        method: 'post',
        payload: toFormBody(fields),
        contentType: 'application/x-www-form-urlencoded'
      });
    } catch (err) {
      lastError = err;
      lastResult = null;
    }
    if (!lastError && lastResult && lastResult.code >= 200 && lastResult.code < 300 &&
        lastResult.json && lastResult.json.access_token) {
      return lastResult;
    }
    var transient = isTeslaTransientAuthFailure_(lastResult, lastError);
    if (!transient || attempt === 2) break;
    runtime.sleep(teslaAuthBackoffMs_(attempt));
  }
  if (lastError) throw lastError;
  return lastResult || { code: 0, text: '', json: null };
}

/**
 * Persist rotated tokens. Refresh token is written before the access token is returned.
 * @param {Object} json
 * @param {number} now
 */
function storeTeslaTokens_(json, now) {
  json = json || {};
  now = now || teslaAuthNow_();
  if (json.refresh_token) {
    teslaAuthSet_('TESLA_REFRESH_TOKEN', json.refresh_token);
  }
  if (json.access_token) {
    teslaAuthSet_('TESLA_ACCESS_TOKEN', json.access_token);
    var expiresIn = toNumber(json.expires_in);
    if (expiresIn === null || expiresIn <= 0) expiresIn = TESLA_AUTH_DEFAULT_EXPIRES_IN;
    teslaAuthSet_('TESLA_ACCESS_TOKEN_EXPIRES_AT', String(now + expiresIn * 1000));
  }
}

function clearTeslaReconnectState_() {
  teslaAuthSet_('TESLA_AUTH_STATUS', TESLA_AUTH_STATUS_OK);
  teslaAuthDelete_('TESLA_AUTH_ALERT_AT');
  teslaAuthDelete_('TESLA_AUTH_ERROR_LOGGED');
}

function shouldSendTeslaReconnectEmail_(props, now) {
  props = props || {};
  var last = toNumber(props.TESLA_AUTH_ALERT_AT);
  if (last === null) return true;
  return now - last >= TESLA_AUTH_ALERT_INTERVAL_MS;
}

function sendTeslaReconnectEmail_(now) {
  var runtime = teslaAuthRuntime_();
  var to = runtime.ownerEmail();
  if (!to) return false;
  var url = getTeslaReconnectUrl();
  var body = 'Charging Summary cannot refresh the Tesla Fleet API token.\n\n' +
    TESLA_RECONNECT_MESSAGE + '\n\n';
  if (url) {
    body += 'Reconnect Tesla:\n' + url + '\n\n';
  } else {
    body += 'Deploy this Apps Script project as a web app, add the web app URL as an Allowed Redirect URI in the Tesla developer app, then open Charging Summary → Reconnect Tesla in the spreadsheet.\n\n';
  }
  body += 'Each tool must complete its own Tesla authorization. Do not copy a refresh token between apps.';
  runtime.sendEmail(to, 'Charging Summary: Tesla needs reconnecting', body);
  teslaAuthSet_('TESLA_AUTH_ALERT_AT', String(now));
  return true;
}

/**
 * Flip to needs_reconnect, log one ERROR, and email the owner at most once per 24h.
 * @param {Object=} ctx
 * @param {string=} details
 */
function markTeslaNeedsReconnect_(ctx, details) {
  var now = teslaAuthNow_();
  var props = teslaAuthProps_();
  var already = teslaAuthNeedsReconnect_(props);
  teslaAuthSet_('TESLA_AUTH_STATUS', TESLA_AUTH_STATUS_NEEDS_RECONNECT);

  if (!already && String(props.TESLA_AUTH_ERROR_LOGGED || '') !== 'true') {
    teslaAuthLog_(ctx, {
      level: 'ERROR',
      source: 'tesla',
      event: 'token_refresh',
      message: TESLA_RECONNECT_MESSAGE,
      details: typeof redactLogText === 'function' ? redactLogText(details || '') : (details || '')
    });
    teslaAuthSet_('TESLA_AUTH_ERROR_LOGGED', 'true');
  }

  props = teslaAuthProps_();
  if (shouldSendTeslaReconnectEmail_(props, now)) {
    try {
      sendTeslaReconnectEmail_(now);
    } catch (err) {
      teslaAuthLog_(ctx, {
        level: 'WARN',
        source: 'tesla',
        event: 'token_refresh',
        message: 'Tesla reconnect email could not be sent.',
        details: typeof redactLogText === 'function' ? redactLogText(err && err.message ? err.message : err) : ''
      });
    }
  }
}

function remindTeslaReconnectIfNeeded_(ctx) {
  var now = teslaAuthNow_();
  var props = teslaAuthProps_();
  if (!teslaAuthNeedsReconnect_(props)) return;
  if (shouldSendTeslaReconnectEmail_(props, now)) {
    try {
      sendTeslaReconnectEmail_(now);
    } catch (err) {
      // Keep Tesla calls stopped even if MailApp fails.
    }
  }
}

function withTeslaAuthLock_(fn) {
  var runtime = teslaAuthRuntime_();
  var lock = runtime.waitLock(TESLA_AUTH_LOCK_MS);
  try {
    return fn();
  } finally {
    runtime.releaseLock(lock);
  }
}

function refreshTeslaAccessTokenLocked_(config, options) {
  config = config || {};
  options = options || {};
  var props = teslaAuthProps_();
  var now = teslaAuthNow_();

  if (teslaAuthNeedsReconnect_(props)) {
    remindTeslaReconnectIfNeeded_(options.ctx);
    throw new Error(TESLA_RECONNECT_MESSAGE);
  }

  if (!options.forceRefresh && teslaAccessTokenIsFresh_(props, now)) {
    return props.TESLA_ACCESS_TOKEN;
  }

  if (options.forceRefresh && options.staleToken &&
      props.TESLA_ACCESS_TOKEN &&
      props.TESLA_ACCESS_TOKEN !== options.staleToken &&
      teslaAccessTokenIsFresh_(props, now)) {
    return props.TESLA_ACCESS_TOKEN;
  }

  var refreshToken = props.TESLA_REFRESH_TOKEN || config.teslaRefreshToken || '';
  var clientId = props.TESLA_CLIENT_ID || config.teslaClientId || '';
  var clientSecret = props.TESLA_CLIENT_SECRET || config.teslaClientSecret || '';
  if (!refreshToken || !clientId) {
    markTeslaNeedsReconnect_(options.ctx, 'Tesla refresh token or client id is missing.');
    throw new Error(TESLA_RECONNECT_MESSAGE);
  }

  var fields = {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken
  };
  if (clientSecret) fields.client_secret = clientSecret;
  var refreshAudience = teslaRefreshAudience_(config);
  if (refreshAudience) fields.audience = refreshAudience;

  var result;
  try {
    result = teslaTokenRequest_(fields);
  } catch (err) {
    throw new Error('Tesla token refresh failed (network).');
  }

  if (result && result.code >= 200 && result.code < 300 && result.json && result.json.access_token) {
    storeTeslaTokens_(result.json, teslaAuthNow_());
    clearTeslaReconnectState_();
    if (result.json.refresh_token && result.json.refresh_token !== refreshToken) {
      teslaAuthLog_(options.ctx, {
        level: 'INFO',
        source: 'tesla',
        event: 'token_refresh',
        message: 'Tesla refresh token rotated and stored in Script Properties.'
      });
    }
    return result.json.access_token;
  }

  if (isTeslaFatalAuthFailure_(result)) {
    markTeslaNeedsReconnect_(options.ctx, 'HTTP ' + (result && result.code));
    throw new Error(TESLA_RECONNECT_MESSAGE);
  }

  throw new Error('Tesla token refresh failed (' + ((result && result.code) || 'network') + ').');
}

/**
 * Return a usable Tesla access token, refreshing only when the cache is stale.
 * @param {Object} config
 * @param {Object=} options  { forceRefresh, staleToken, ctx }
 * @return {string}
 */
function getTeslaAccessToken(config, options) {
  config = config || (typeof getConfig === 'function' ? getConfig() : {});
  options = options || {};
  var props = teslaAuthProps_();
  var now = teslaAuthNow_();

  if (teslaAuthNeedsReconnect_(props)) {
    remindTeslaReconnectIfNeeded_(options.ctx);
    throw new Error(TESLA_RECONNECT_MESSAGE);
  }

  if (!options.forceRefresh && teslaAccessTokenIsFresh_(props, now)) {
    return props.TESLA_ACCESS_TOKEN;
  }

  return withTeslaAuthLock_(function () {
    return refreshTeslaAccessTokenLocked_(config, options);
  });
}

/**
 * Refresh the Tesla access token. Kept for callers that still use the old name.
 * Prefer getTeslaAccessToken(), which reuses a cached token when it is still fresh.
 * @param {Object} config
 * @return {string}
 */
function refreshTeslaAccessToken(config) {
  return getTeslaAccessToken(config, { forceRefresh: true });
}

function teslaAuthorizeUrl_(config, state, redirectUri) {
  var params = {
    client_id: config.teslaClientId || '',
    locale: 'en-US',
    prompt: 'login',
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: teslaOAuthScopes_(config),
    state: state
  };
  return TESLA_AUTHORIZE_URL + '?' + toFormBody(params);
}

/**
 * Verify the OAuth state against the value stored in CacheService.
 * @param {string} state
 * @return {boolean}
 */
function verifyTeslaOAuthState_(state) {
  if (!state) return false;
  var expected = teslaAuthRuntime_().cacheGet(TESLA_AUTH_STATE_CACHE_KEY);
  if (!expected) return false;
  return String(expected) === String(state);
}

function consumeTeslaOAuthState_() {
  teslaAuthRuntime_().cacheRemove(TESLA_AUTH_STATE_CACHE_KEY);
}

function beginTeslaOAuth_(config) {
  var state = teslaAuthRuntime_().randomState();
  teslaAuthRuntime_().cachePut(TESLA_AUTH_STATE_CACHE_KEY, state, TESLA_AUTH_STATE_TTL_SEC);
  return state;
}

function exchangeTeslaAuthorizationCode_(config, code, redirectUri) {
  var fields = {
    grant_type: 'authorization_code',
    client_id: config.teslaClientId,
    client_secret: config.teslaClientSecret,
    code: code,
    audience: teslaFleetAudience_(config),
    redirect_uri: redirectUri
  };
  return teslaTokenRequest_(fields);
}

function teslaUsersRegionUrl_(base) {
  return String(base || '').replace(/\/$/, '') + '/api/1/users/region';
}

function parseTeslaUsersRegion_(result) {
  if (!result || result.code < 200 || result.code >= 300 || !result.json) return '';
  var payload = result.json.response || result.json;
  return normalizeTeslaFleetBase_(payload && (payload.fleet_api_base_url || payload.fleetApiBaseUrl));
}

/**
 * GET /api/1/users/region works on any regional Fleet API host.
 * @param {string} accessToken
 * @param {string} preferredBase
 * @return {string}
 */
function fetchTeslaUsersRegion_(accessToken, preferredBase) {
  var bases = [];
  var preferred = normalizeTeslaFleetBase_(preferredBase) || TESLA_FLEET_API_BASE_NA;
  bases.push(preferred);
  if (preferred !== TESLA_FLEET_API_BASE_NA) bases.push(TESLA_FLEET_API_BASE_NA);
  if (preferred !== TESLA_FLEET_API_BASE_EU) bases.push(TESLA_FLEET_API_BASE_EU);

  for (var i = 0; i < bases.length; i++) {
    try {
      var result = teslaAuthRuntime_().fetch(teslaUsersRegionUrl_(bases[i]), {
        method: 'get',
        headers: { Authorization: 'Bearer ' + accessToken }
      });
      var resolved = parseTeslaUsersRegion_(result);
      if (resolved) return resolved;
    } catch (err) {
      // Try the other regional host.
    }
  }
  return '';
}

function refreshTeslaTokensForAudienceLocked_(config, audience) {
  var props = teslaAuthProps_();
  var refreshToken = props.TESLA_REFRESH_TOKEN || '';
  var clientId = (config && config.teslaClientId) || props.TESLA_CLIENT_ID || '';
  var clientSecret = (config && config.teslaClientSecret) || props.TESLA_CLIENT_SECRET || '';
  if (!refreshToken || !clientId || !audience) return false;

  var fields = {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
    audience: audience
  };
  if (clientSecret) fields.client_secret = clientSecret;

  var result;
  try {
    result = teslaTokenRequest_(fields);
  } catch (err) {
    return false;
  }
  if (result && result.code >= 200 && result.code < 300 && result.json && result.json.access_token) {
    storeTeslaTokens_(result.json, teslaAuthNow_());
    return true;
  }
  return false;
}

/**
 * Store reconnect tokens under the script lock, resolve Fleet API region in auto
 * mode, and refresh with the correct audience when it differs.
 * @param {Object} json
 * @param {Object} config
 * @param {string} audienceUsed
 * @return {boolean}
 */
function persistTeslaConnectTokensLocked_(json, config, audienceUsed) {
  return withTeslaAuthLock_(function () {
    storeTeslaTokens_(json, teslaAuthNow_());
    clearTeslaReconnectState_();

    var region = String((config && config.teslaRegion) || 'auto').toLowerCase();
    var resolved = '';
    if (region === 'na' || region === 'eu') {
      resolved = teslaFleetAudience_(config);
    } else {
      resolved = fetchTeslaUsersRegion_(json.access_token, audienceUsed);
    }
    if (resolved) teslaAuthSet_('TESLA_FLEET_API_BASE', resolved);

    if (resolved && audienceUsed && resolved !== audienceUsed) {
      refreshTeslaTokensForAudienceLocked_(config, resolved);
    }
    return true;
  });
}

function updateTeslaDashboardStatus_() {
  try {
    var ss = teslaAuthRuntime_().spreadsheet();
    if (!ss || typeof ss.getSheetByName !== 'function') return;
    var sheet = ss.getSheetByName(typeof SHEET_DASHBOARD !== 'undefined' ? SHEET_DASHBOARD : 'Dashboard');
    if (!sheet) return;
    var config = typeof getConfig === 'function' ? getConfig(teslaAuthProps_()) : {};
    if (typeof paintTeslaConnectionStatus_ === 'function') {
      paintTeslaConnectionStatus_(sheet, config);
    }
  } catch (err) {
    // Dashboard may be missing during first-time setup.
  }
}

function teslaConnectPage_(config) {
  config = config || (typeof getConfig === 'function' ? getConfig(teslaAuthProps_()) : {});
  if (!config.teslaClientId) {
    return teslaAuthHtmlPage_(
      'Connect Tesla',
      '<h1>Connect Tesla</h1><p>Set <code>TESLA_CLIENT_ID</code> in Script Properties, then reload this page.</p>'
    );
  }
  var redirectUri = teslaRedirectUri_(config);
  if (!redirectUri) {
    return teslaAuthHtmlPage_(
      'Connect Tesla',
      '<h1>Connect Tesla</h1><p>Deploy this project as a web app, then add the web app URL as an Allowed Redirect URI in the Tesla developer app. You can also store that URL in Script Property <code>TESLA_REDIRECT_URI</code>.</p>'
    );
  }
  var state = beginTeslaOAuth_(config);
  var authorizeUrl = teslaAuthorizeUrl_(config, state, redirectUri);
  return teslaAuthHtmlPage_(
    'Connect Tesla',
    '<h1>Connect Tesla</h1>' +
      '<p>Authorize Charging Summary to read Tesla charging history and vehicle data. Tokens stay in Script Properties and are never shown here.</p>' +
      '<p><a class="button" href="' + escapeHtml_(authorizeUrl) + '" target="_top">Connect Tesla</a></p>' +
      '<p class="muted">This page is restricted to the script owner.</p>'
  );
}

function teslaCallbackPage_(params) {
  params = params || {};
  var config = typeof getConfig === 'function' ? getConfig(teslaAuthProps_()) : {};
  if (!verifyTeslaOAuthState_(params.state)) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>The reconnect request expired or the state value did not match. Open the Reconnect Tesla link and try again.</p>'
    );
  }
  consumeTeslaOAuthState_();

  if (!params.code) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>Tesla did not return an authorization code.</p>'
    );
  }
  if (!config.teslaClientId || !config.teslaClientSecret) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>Set <code>TESLA_CLIENT_ID</code> and <code>TESLA_CLIENT_SECRET</code> in Script Properties, then reconnect.</p>'
    );
  }

  var redirectUri = teslaRedirectUri_(config);
  var audienceUsed = teslaFleetAudience_(config);
  var result;
  try {
    result = exchangeTeslaAuthorizationCode_(config, params.code, redirectUri);
  } catch (err) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>The token exchange could not be completed. Try Connect Tesla again.</p>'
    );
  }

  if (!result || result.code < 200 || result.code >= 300 || !result.json || !result.json.access_token || !result.json.refresh_token) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>Tesla rejected the authorization code. Open the Reconnect Tesla link and try again.</p>'
    );
  }

  try {
    persistTeslaConnectTokensLocked_(result.json, config, audienceUsed);
  } catch (err) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>The new tokens could not be stored. Open the Reconnect Tesla link and try again.</p>'
    );
  }
  teslaAuthLog_(null, {
    level: 'INFO',
    source: 'tesla',
    event: 'tesla_connected',
    message: 'Tesla account connected. Refresh token stored in Script Properties.'
  });
  updateTeslaDashboardStatus_();
  return teslaAuthHtmlPage_(
    'Tesla connected',
    '<h1>Tesla connected</h1><p>Charging Summary stored the new tokens in Script Properties. You can close this tab and return to the spreadsheet.</p>'
  );
}

/**
 * Owner-only web app entry point for Tesla OAuth.
 * No code: show the Connect Tesla page. Callback: exchange the code and store tokens.
 * @param {Object} e
 * @return {HtmlOutput|Object}
 */
function doGet(e) {
  e = e || {};
  var params = e.parameter || {};
  if (params.error) {
    return teslaAuthHtmlPage_(
      'Tesla connection failed',
      '<h1>Tesla connection failed</h1><p>Tesla did not authorize the request. Open the Reconnect Tesla link and try again.</p>'
    );
  }
  if (params.code) {
    return teslaCallbackPage_(params);
  }
  return teslaConnectPage_();
}

/**
 * Spreadsheet menu action: show the owner-only reconnect link.
 */
function showTeslaReconnectDialog() {
  var url = getTeslaReconnectUrl();
  var message;
  if (url) {
    message = 'Open this owner-only link to reconnect Tesla:\n\n' + url;
  } else {
    message = 'Deploy this project as a web app (Execute as: Me, Who has access: Only myself), add the web app URL as an Allowed Redirect URI in the Tesla developer app, then run this menu item again.';
  }
  try {
    var html = HtmlService.createHtmlOutput(
      '<p style="font-family:Arial,sans-serif;line-height:1.5;">' +
        (url
          ? 'Open this owner-only link to reconnect Tesla:</p><p><a href="' + escapeHtml_(url) + '" target="_blank">' + escapeHtml_(url) + '</a></p>'
          : escapeHtml_(message) + '</p>')
    ).setWidth(520).setHeight(180);
    SpreadsheetApp.getUi().showModalDialog(html, 'Reconnect Tesla');
  } catch (err) {
    SpreadsheetApp.getUi().alert('Reconnect Tesla', message, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TESLA_AUTHORIZE_URL: TESLA_AUTHORIZE_URL,
    TESLA_TOKEN_URL: TESLA_TOKEN_URL,
    TESLA_AUTH_SKEW_MS: TESLA_AUTH_SKEW_MS,
    TESLA_RECONNECT_MESSAGE: TESLA_RECONNECT_MESSAGE,
    TESLA_AUTH_STATUS_NEEDS_RECONNECT: TESLA_AUTH_STATUS_NEEDS_RECONNECT,
    setTeslaAuthRuntimeForTests: setTeslaAuthRuntimeForTests,
    teslaAccessTokenIsFresh_: teslaAccessTokenIsFresh_,
    teslaFleetAudience_: teslaFleetAudience_,
    teslaRefreshAudience_: teslaRefreshAudience_,
    parseTeslaUsersRegion_: parseTeslaUsersRegion_,
    teslaOAuthScopes_: teslaOAuthScopes_,
    teslaConnectionStatus_: teslaConnectionStatus_,
    getTeslaReconnectUrl: getTeslaReconnectUrl,
    getTeslaAccessToken: getTeslaAccessToken,
    refreshTeslaAccessToken: refreshTeslaAccessToken,
    verifyTeslaOAuthState_: verifyTeslaOAuthState_,
    teslaAuthorizeUrl_: teslaAuthorizeUrl_,
    isTeslaFatalAuthFailure_: isTeslaFatalAuthFailure_,
    isTeslaTransientAuthFailure_: isTeslaTransientAuthFailure_,
    isTeslaNeedsReconnectError_: isTeslaNeedsReconnectError_,
    markTeslaNeedsReconnect_: markTeslaNeedsReconnect_,
    doGet: doGet,
    teslaNeedsReconnectMessage_: teslaNeedsReconnectMessage_
  };
}
