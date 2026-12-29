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
 * True for Date objects, including Apps Script / Sheets values that expose getTime().
 * @param {*} value
 * @return {boolean}
 */
function isDateLike_(value) {
  if (!value || typeof value !== 'object') return false;
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return typeof value.getTime === 'function';
  }
  return typeof value.getTime === 'function' && typeof value.getFullYear === 'function';
}

/**
 * Read calendar parts of an instant in an IANA timezone.
 * @param {Date} date
 * @param {string} timeZone
 * @return {{year: number, month: number, day: number, hour: number, minute: number, second: number}|null}
 */
function zonedDateTimeParts_(date, timeZone) {
  try {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(date);
    var map = {};
    for (var i = 0; i < parts.length; i++) {
      map[parts[i].type] = parts[i].value;
    }
    var hour = Number(map.hour);
    if (hour === 24) hour = 0;
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour: hour,
      minute: Number(map.minute),
      second: Number(map.second)
    };
  } catch (err) {
    return null;
  }
}

/**
 * Offset of timeZone from UTC at the given instant, in milliseconds.
 * @param {Date} date
 * @param {string} timeZone
 * @return {number|null}
 */
function timeZoneOffsetMs_(date, timeZone) {
  var parts = zonedDateTimeParts_(date, timeZone);
  if (!parts) return null;
  var asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - date.getTime();
}

/**
 * Convert a wall-clock time in timeZone into a Date instant.
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @param {number} hour
 * @param {number} minute
 * @param {number} second
 * @param {string} timeZone
 * @return {Date|null}
 */
function zonedWallTimeToDate_(year, month, day, hour, minute, second, timeZone) {
  var utcGuess = Date.UTC(year, month - 1, day, hour, minute, second || 0);
  var offset = timeZoneOffsetMs_(new Date(utcGuess), timeZone);
  if (offset === null) {
    var local = new Date(year, month - 1, day, hour, minute, second || 0);
    return isNaN(local.getTime()) ? null : local;
  }
  var instant = utcGuess - offset;
  var offset2 = timeZoneOffsetMs_(new Date(instant), timeZone);
  if (offset2 !== null && offset2 !== offset) instant = utcGuess - offset2;
  var date = new Date(instant);
  return isNaN(date.getTime()) ? null : date;
}

/**
 * Parse Sheets display text such as 'yyyy-MM-dd HH:mm' in the configured timezone.
 * ISO strings with Z or an offset are left to the Date parser.
 * @param {string} text
 * @return {Date|null}
 */
function parseSheetDateTime_(text) {
  var match = String(text || '').trim().match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/
  );
  if (!match) return null;
  return zonedWallTimeToDate_(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] || 0),
    resolveTimeZone()
  );
}

/**
 * Parse a timestamp from a Date, ISO string, or Sheets 'yyyy-MM-dd HH:mm' text.
 * @param {string|Date|*} value
 * @return {Date|null}
 */
function parseDateTime(value) {
  if (value === null || value === undefined || value === '') return null;
  if (isDateLike_(value)) {
    var time = value.getTime();
    if (isNaN(time)) return null;
    return Object.prototype.toString.call(value) === '[object Date]' ? value : new Date(time);
  }
  var text = String(value).trim();
  if (!text) return null;
  var sheetDate = parseSheetDateTime_(text);
  if (sheetDate) return sheetDate;
  var date = new Date(text);
  return isNaN(date.getTime()) ? null : date;
}

/**
 * Store a timestamp as an ISO UTC string when it can be parsed.
 * Date objects, ISO strings, and Sheets 'yyyy-MM-dd HH:mm' text all become
 * the same canonical form. Unparseable values are returned unchanged.
 * @param {*} value
 * @return {string|*}
 */
function normalizeOdometerTimestamp(value) {
  if (value === null || value === undefined || value === '') return '';
  var parsed = parseDateTime(value);
  return parsed ? parsed.toISOString() : value;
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
    normalizeOdometerTimestamp: normalizeOdometerTimestamp,
    resolveTimeZone: resolveTimeZone,
    toIsoDate: toIsoDate,
    durationMinutes: durationMinutes,
    parseBoolean: parseBoolean,
    toFormBody: toFormBody,
    tryParseJson: tryParseJson
  };
}
