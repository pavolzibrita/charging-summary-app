/**
 * Configuration loaded from Apps Script Script Properties.
 * Never hard-code spreadsheet IDs, tokens, VINs, or email addresses here.
 */

var CONFIG_DEFAULTS = {
  TIMEZONE: 'America/Toronto',
  CURRENCY: 'CAD',
  CHARGEHUB_ENABLED: 'true',
  CHARGEHUB_GMAIL_QUERY: 'from:passport@chargehub.com subject:"Charging Session Receipt"',
  CHARGEHUB_PROCESSED_LABEL: 'ChargingSummary/Processed',
  TESLA_ENABLED: 'false',
  TESLA_REGION: 'auto',
  TESLA_ALLOW_WAKE: 'false',
  TESLA_WAKE_FOR_ODOMETER: 'false',
  TESLA_WAKE_STALE_HOURS: '72',
  TARGET_CHARGE_LIMIT_PCT: '80'
};

var CONFIG_KEYS = [
  'SPREADSHEET_ID',
  'TIMEZONE',
  'CURRENCY',
  'CHARGEHUB_ENABLED',
  'CHARGEHUB_GMAIL_QUERY',
  'CHARGEHUB_PROCESSED_LABEL',
  'TESLA_ENABLED',
  'TESLA_CLIENT_ID',
  'TESLA_CLIENT_SECRET',
  'TESLA_REFRESH_TOKEN',
  'TESLA_ACCESS_TOKEN',
  'TESLA_ACCESS_TOKEN_EXPIRES_AT',
  'TESLA_AUTH_STATUS',
  'TESLA_REDIRECT_URI',
  'TESLA_FLEET_API_BASE',
  'TESLA_REGION',
  'TESLA_VIN',
  'TESLA_ALLOW_WAKE',
  'TESLA_WAKE_FOR_ODOMETER',
  'TESLA_WAKE_STALE_HOURS',
  'DEFAULT_USABLE_PACK_KWH',
  'TARGET_CHARGE_LIMIT_PCT'
];

/**
 * Read a property bag. In Apps Script this is Script Properties; tests can inject a map.
 * @param {Object=} override
 * @return {Object}
 */
function readRawProperties(override) {
  if (override) return override;
  if (typeof PropertiesService === 'undefined') return {};
  return PropertiesService.getScriptProperties().getProperties() || {};
}

/**
 * Build the runtime config object.
 * @param {Object=} override
 * @return {Object}
 */
function getConfig(override) {
  var raw = readRawProperties(override);
  var timezone = resolveConfiguredTimeZone_(raw);

  return {
    spreadsheetId: raw.SPREADSHEET_ID || '',
    timezone: timezone,
    currency: raw.CURRENCY || CONFIG_DEFAULTS.CURRENCY,
    chargeHubEnabled: parseBoolean(raw.CHARGEHUB_ENABLED, true),
    chargeHubGmailQuery: raw.CHARGEHUB_GMAIL_QUERY || CONFIG_DEFAULTS.CHARGEHUB_GMAIL_QUERY,
    chargeHubProcessedLabel: raw.CHARGEHUB_PROCESSED_LABEL || CONFIG_DEFAULTS.CHARGEHUB_PROCESSED_LABEL,
    teslaEnabled: parseBoolean(raw.TESLA_ENABLED, false),
    teslaClientId: raw.TESLA_CLIENT_ID || '',
    teslaClientSecret: raw.TESLA_CLIENT_SECRET || '',
    teslaRefreshToken: raw.TESLA_REFRESH_TOKEN || '',
    teslaRedirectUri: raw.TESLA_REDIRECT_URI || '',
    teslaAuthStatus: raw.TESLA_AUTH_STATUS || '',
    teslaFleetApiBase: raw.TESLA_FLEET_API_BASE || '',
    teslaRegion: String(raw.TESLA_REGION || CONFIG_DEFAULTS.TESLA_REGION).toLowerCase(),
    teslaVin: raw.TESLA_VIN || '',
    teslaAllowWake: parseBoolean(raw.TESLA_ALLOW_WAKE, false),
    teslaWakeForOdometer: parseWakeForOdometer_(raw),
    teslaWakeStaleHours: parseWakeStaleHours_(raw.TESLA_WAKE_STALE_HOURS),
    defaultUsablePackKwh: toNumber(raw.DEFAULT_USABLE_PACK_KWH),
    targetChargeLimitPct: toNumber(raw.TARGET_CHARGE_LIMIT_PCT) || 80
  };
}

/**
 * TIMEZONE Script Property, else spreadsheet timezone, else script timezone.
 * Node tests fall back to America/Toronto. Avoids getSpreadsheet() so config
 * loading cannot recurse through SPREADSHEET_ID lookup.
 * @param {Object} raw
 * @return {string}
 */
function resolveConfiguredTimeZone_(raw) {
  raw = raw || {};
  if (raw.TIMEZONE) return String(raw.TIMEZONE).trim() || CONFIG_DEFAULTS.TIMEZONE;

  if (typeof SpreadsheetApp !== 'undefined') {
    try {
      var ss = null;
      if (typeof SpreadsheetApp.getActiveSpreadsheet === 'function') {
        ss = SpreadsheetApp.getActiveSpreadsheet();
      }
      if (!ss && raw.SPREADSHEET_ID && typeof SpreadsheetApp.openById === 'function') {
        ss = SpreadsheetApp.openById(raw.SPREADSHEET_ID);
      }
      if (ss && typeof ss.getSpreadsheetTimeZone === 'function') {
        var sheetTz = ss.getSpreadsheetTimeZone();
        if (sheetTz) return sheetTz;
      }
    } catch (err) {
      // Spreadsheet may not be bound yet during first-time setup.
    }
  }

  if (typeof Session !== 'undefined' && typeof Session.getScriptTimeZone === 'function') {
    try {
      var scriptTz = Session.getScriptTimeZone();
      if (scriptTz) return scriptTz;
    } catch (err) {
      // Script timezone is unavailable in Node tests.
    }
  }

  return CONFIG_DEFAULTS.TIMEZONE;
}

/**
 * Force-wake flag. TESLA_WAKE_FOR_ODOMETER is canonical; TESLA_ALLOW_WAKE is a legacy alias.
 * @param {Object} raw
 * @return {boolean}
 */
function parseWakeForOdometer_(raw) {
  raw = raw || {};
  if (raw.TESLA_WAKE_FOR_ODOMETER !== undefined && raw.TESLA_WAKE_FOR_ODOMETER !== '') {
    return parseBoolean(raw.TESLA_WAKE_FOR_ODOMETER, false);
  }
  return parseBoolean(raw.TESLA_ALLOW_WAKE, false);
}

/**
 * Hours after which a sleeping car may be woken for a stale odometer reading.
 * 0 disables stale wakes. Invalid values fall back to 72.
 * @param {*} value
 * @return {number}
 */
function parseWakeStaleHours_(value) {
  if (value === null || value === undefined || value === '') {
    return toNumber(CONFIG_DEFAULTS.TESLA_WAKE_STALE_HOURS);
  }
  var hours = toNumber(value);
  if (hours === null || hours < 0) return toNumber(CONFIG_DEFAULTS.TESLA_WAKE_STALE_HOURS);
  return hours;
}

/**
 * Validate configuration and return { ok, errors, warnings }.
 * @param {Object=} override
 * @return {{ok: boolean, errors: string[], warnings: string[]}}
 */
function validateConfig(override) {
  var config = getConfig(override);
  var errors = [];
  var warnings = [];

  if (!config.chargeHubEnabled && !config.teslaEnabled) {
    errors.push('Enable at least one provider: CHARGEHUB_ENABLED or TESLA_ENABLED.');
  }

  if (config.teslaEnabled) {
    if (!config.teslaClientId) errors.push('TESLA_CLIENT_ID is required when TESLA_ENABLED is true.');
    if (!config.teslaRefreshToken) {
      warnings.push('TESLA_REFRESH_TOKEN is empty. Use Charging Summary → Reconnect Tesla after deploying the web app.');
    }
    if (['auto', 'na', 'eu'].indexOf(config.teslaRegion) === -1) {
      errors.push('TESLA_REGION must be auto, na, or eu.');
    }
    if (!config.teslaClientSecret) {
      warnings.push('TESLA_CLIENT_SECRET is empty. Token refresh follows the public Tesla example and may still succeed.');
    }
  }

  if (config.targetChargeLimitPct <= 0 || config.targetChargeLimitPct > 100) {
    errors.push('TARGET_CHARGE_LIMIT_PCT must be between 1 and 100.');
  }

  if (config.teslaWakeStaleHours < 0) {
    errors.push('TESLA_WAKE_STALE_HOURS must be 0 or greater.');
  }

  if (!config.spreadsheetId && typeof SpreadsheetApp !== 'undefined') {
    try {
      if (!SpreadsheetApp.getActiveSpreadsheet()) {
        warnings.push('SPREADSHEET_ID is empty and this script is not container-bound.');
      }
    } catch (err) {
      warnings.push('SPREADSHEET_ID is empty and no active spreadsheet is available.');
    }
  }

  return { ok: errors.length === 0, errors: errors, warnings: warnings, config: config };
}

/**
 * Persist a Script Property. Used when Tesla rotates the refresh token.
 * @param {string} key
 * @param {string} value
 */
function setScriptProperty(key, value) {
  if (typeof PropertiesService === 'undefined') {
    throw new Error('PropertiesService is only available in Apps Script.');
  }
  PropertiesService.getScriptProperties().setProperty(key, value);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CONFIG_DEFAULTS: CONFIG_DEFAULTS,
    CONFIG_KEYS: CONFIG_KEYS,
    getConfig: getConfig,
    validateConfig: validateConfig,
    readRawProperties: readRawProperties,
    resolveConfiguredTimeZone_: resolveConfiguredTimeZone_
  };
}
