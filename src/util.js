/**
 * Shared helpers used by parsers, providers, and sheet writers.
 * Pure functions live here so Node unit tests can load them without Apps Script.
 */

var MILES_TO_KM = 1.609344;

/**
 * Convert statute miles to kilometres.
 * @param {number} miles
 * @return {number|null}
 */
function milesToKm(miles) {
  var n = toNumber(miles);
  if (n === null) return null;
  return n * MILES_TO_KM;
}

/**
 * Parse a number from mixed input. Returns null when the value is missing.
 * @param {*} value
 * @return {number|null}
 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return isFinite(value) ? value : null;
  }
  var text = String(value).trim().replace(/,/g, '');
  if (!text) return null;
  var n = Number(text);
  return isFinite(n) ? n : null;
}

/**
 * Round to a fixed number of decimal places.
 * @param {number|null} value
 * @param {number} digits
 * @return {number|null}
 */
function roundTo(value, digits) {
  var n = toNumber(value);
  if (n === null) return null;
  var factor = Math.pow(10, digits || 0);
  return Math.round(n * factor) / factor;
}

/**
 * Parse a currency amount from receipt text such as "$1.25" or "CAD 12,40".
 * @param {string} text
 * @return {number|null}
 */
function parseMoney(text) {
  if (text === null || text === undefined) return null;
  var raw = String(text).trim();
  if (!raw) return null;
  var match = raw.match(/-?\$?\s*([0-9]+(?:[.,][0-9]{1,2})?)/);
  if (!match) return null;
  var normalized = match[1].replace(',', '.');
  return toNumber(normalized);
}

/**
 * Deterministic non-cryptographic hash used as a fallback session id.
 * @param {string} input
 * @return {string}
 */
function stableHash(input) {
  var str = String(input || '');
  var hash = 5381;
  for (var i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash = hash >>> 0;
  }
  return ('00000000' + hash.toString(16)).slice(-8);
}

/**
 * Strip HTML tags and decode a few common entities.
 * @param {string} html
 * @return {string}
 */
function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|table|section)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Parse an ISO-like timestamp into a Date, or null.
 * @param {string|Date} value
 * @return {Date|null}
 */
function parseDateTime(value) {
  if (!value) return null;
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return isNaN(value.getTime()) ? null : value;
  }
  var date = new Date(String(value));
  return isNaN(date.getTime()) ? null : date;
}

/**
 * Resolve the IANA timezone used for Session and Odometer Date columns.
 * An explicit value wins; otherwise TIMEZONE / spreadsheet / script timezone.
 * @param {string=} tz
 * @return {string}
 */
function resolveTimeZone(tz) {
  if (tz) return String(tz);
  if (typeof getConfig === 'function') {
    try {
      var config = getConfig();
      if (config && config.timezone) return String(config.timezone);
    } catch (err) {
      // Config may be unavailable during first-time setup.
    }
  }
  return 'America/Toronto';
}

/**
 * Format a Date as YYYY-MM-DD in the configured timezone.
 * Apps Script uses Utilities.formatDate; Node tests use Intl.
 * Pass tz='UTC' for calendar dates that were constructed as UTC midnight.
 * @param {Date|string} date
 * @param {string=} tz
 * @return {string}
 */
function toIsoDate(date, tz) {
  var parsed = parseDateTime(date);
  if (!parsed) return '';
  var timeZone = resolveTimeZone(tz);

  if (typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
    try {
      return Utilities.formatDate(parsed, timeZone, 'yyyy-MM-dd');
    } catch (err) {
      // Fall through to the Intl formatter used by Node tests.
    }
  }

  return formatIsoDateInTimeZone_(parsed, timeZone);
}

/**
 * Pure-JS YYYY-MM-DD formatter for a timezone.
 * @param {Date} date
 * @param {string} timeZone
 * @return {string}
 */
function formatIsoDateInTimeZone_(date, timeZone) {
  try {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    var map = {};
    for (var i = 0; i < parts.length; i++) {
      map[parts[i].type] = parts[i].value;
    }
    if (map.year && map.month && map.day) {
      return map.year + '-' + map.month + '-' + map.day;
    }
  } catch (err) {
    // Invalid timezone: fall back to UTC so a bad property cannot crash sync.
  }

  var y = date.getUTCFullYear();
  var m = ('0' + (date.getUTCMonth() + 1)).slice(-2);
  var d = ('0' + date.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + d;
}

/**
 * Duration in minutes between two timestamps.
 * @param {Date|string} start
 * @param {Date|string} stop
 * @return {number|null}
 */
function durationMinutes(start, stop) {
  var a = parseDateTime(start);
  var b = parseDateTime(stop);
  if (!a || !b) return null;
  var minutes = (b.getTime() - a.getTime()) / 60000;
  if (!isFinite(minutes) || minutes < 0) return null;
  return roundTo(minutes, 1);
}

/**
 * True when a Script Property or config flag is enabled.
 * @param {*} value
 * @param {boolean} defaultValue
 * @return {boolean}
 */
function parseBoolean(value, defaultValue) {
  if (value === null || value === undefined || value === '') return !!defaultValue;
  var text = String(value).trim().toLowerCase();
  if (text === 'true' || text === '1' || text === 'yes' || text === 'on') return true;
  if (text === 'false' || text === '0' || text === 'no' || text === 'off') return false;
  return !!defaultValue;
}

/**
 * Encode an object as application/x-www-form-urlencoded.
 * @param {Object} fields
 * @return {string}
 */
function toFormBody(fields) {
  var parts = [];
  Object.keys(fields).forEach(function (key) {
    if (fields[key] === null || fields[key] === undefined) return;
    parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(fields[key])));
  });
  return parts.join('&');
}

/**
 * Safe JSON parse that returns null instead of throwing.
 * @param {string} text
 * @return {*}
 */
function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MILES_TO_KM: MILES_TO_KM,
    milesToKm: milesToKm,
    toNumber: toNumber,
    roundTo: roundTo,
    parseMoney: parseMoney,
    stableHash: stableHash,
    htmlToText: htmlToText,
    parseDateTime: parseDateTime,
    resolveTimeZone: resolveTimeZone,
    toIsoDate: toIsoDate,
    durationMinutes: durationMinutes,
    parseBoolean: parseBoolean,
    toFormBody: toFormBody,
    tryParseJson: tryParseJson
  };
}
