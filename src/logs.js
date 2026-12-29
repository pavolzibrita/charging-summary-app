/**
 * Structured Logs tab helpers.
 *
 * Pure functions stay Node-testable. Sheet I/O is used only in Apps Script.
 * Never write tokens, secrets, VINs, emails, or other PII to Logs.
 */

var LOG_HEADERS = [
  'Timestamp',
  'Level',
  'Source',
  'Event',
  'Message',
  'Details'
];

var LOG_LEVELS = ['INFO', 'WARN', 'ERROR'];
var LOG_SOURCES = ['tesla', 'chargehub', 'sync', 'sheet', 'migrate'];
var LOG_RETENTION_DAYS = 60;
var WAKE_COOLDOWN_HOURS = 6;
var HOURLY_ODOMETER_DEDUPE_HOURS = 6;
var HOURLY_ODOMETER_BATTERY_DELTA_PCT = 2;

/**
 * Redact tokens, secrets, VINs, and emails from log text.
 * @param {*} value
 * @return {string}
 */
function redactLogText(value) {
  var text = String(value == null ? '' : value);
  text = text.replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [redacted]');
  text = text.replace(
    /(refresh_token|access_token|client_secret|TESLA_REFRESH_TOKEN|TESLA_CLIENT_SECRET|TESLA_CLIENT_ID)\s*[:=]\s*\S+/gi,
    '$1=[redacted]'
  );
  text = text.replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '[vin]');
  text = text.replace(/[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/gi, '[email]');
  return text;
}

/**
 * Logs tab keeps wake_up attempts, WARN/ERROR rows, and the migration summary.
 * Other INFO rows stay in Logger / console only.
 * @param {Object} entry
 * @return {boolean}
 */
function shouldWriteLogToSheet(entry) {
  entry = entry || {};
  var event = String(entry.event || '');
  var level = String(entry.level || 'INFO').toUpperCase();
  if (event === 'wake_up' || event === 'migrate_done') return true;
  return level === 'WARN' || level === 'ERROR';
}

/**
 * Write a log line to Apps Script Logger, or console in Node.
 * @param {string} line
 */
function writeLogLine_(line) {
  if (typeof Logger !== 'undefined' && Logger.log) {
    Logger.log(line);
    return;
  }
  if (typeof console !== 'undefined' && console.log) {
    console.log(line);
  }
}

/**
 * Normalize a log entry into a sheet row. Sensitive fields are redacted.
 * @param {Object} entry
 * @param {Date|string=} now
 * @return {Array}
 */
function buildLogRow(entry, now) {
  entry = entry || {};
  var stamp = parseDateTime(entry.timestamp) || parseDateTime(now) || new Date();
  var level = String(entry.level || 'INFO').toUpperCase();
  if (LOG_LEVELS.indexOf(level) === -1) level = 'INFO';
  var source = String(entry.source || 'sync').toLowerCase();
  if (LOG_SOURCES.indexOf(source) === -1) source = 'sync';
  return [
    stamp.toISOString(),
    level,
    source,
    redactLogText(entry.event || ''),
    redactLogText(entry.message || ''),
    redactLogText(entry.details || '')
  ];
}

/**
 * Keep log rows whose timestamp is within the retention window.
 * Unparseable timestamps are kept so a bad cell cannot wipe the tab.
 * @param {Array<Object|Array>} rows
 * @param {Date|string=} now
 * @param {number=} retentionDays
 * @return {Array}
 */
function pruneLogRows(rows, now, retentionDays) {
  var days = retentionDays == null ? LOG_RETENTION_DAYS : retentionDays;
  var kept = [];
  (rows || []).forEach(function (row) {
    var timestamp = Array.isArray(row) ? row[0] : (row && row.timestamp);
    if (shouldKeepLogRow(timestamp, now, days)) kept.push(row);
  });
  return kept;
}

/**
 * True when a log timestamp is newer than or equal to the retention cutoff.
 * @param {*} timestamp
 * @param {Date|string=} now
 * @param {number=} retentionDays
 * @return {boolean}
 */
function shouldKeepLogRow(timestamp, now, retentionDays) {
  var days = retentionDays == null ? LOG_RETENTION_DAYS : retentionDays;
  var stamp = parseDateTime(timestamp);
  if (!stamp) return true;
  var current = parseDateTime(now) || new Date();
  var ageDays = (current.getTime() - stamp.getTime()) / 86400000;
  return ageDays <= days;
}

/**
 * Decide whether a sleeping vehicle should be woken for an odometer sync.
 * @param {Object} options
 * @return {{wake: boolean, reason: string, elapsedHours: number|null}}
 */
function shouldWakeForOdometer(options) {
  options = options || {};
  var state = String(options.vehicleState || '').toLowerCase();
  var now = parseDateTime(options.now) || new Date();
  var staleHours = toNumber(options.staleHours);
  if (staleHours === null) staleHours = 72;
  var forceWake = !!options.wakeForOdometer;
  var lastWakeAt = parseDateTime(options.lastWakeAt);
  var latestOdometerAt = parseDateTime(options.latestOdometerAt);
  var elapsedHours = latestOdometerAt
    ? (now.getTime() - latestOdometerAt.getTime()) / 3600000
    : null;

  if (state === 'online') {
    return { wake: false, reason: 'online', elapsedHours: elapsedHours };
  }

  if (lastWakeAt) {
    var sinceWakeHours = (now.getTime() - lastWakeAt.getTime()) / 3600000;
    if (sinceWakeHours < WAKE_COOLDOWN_HOURS) {
      return { wake: false, reason: 'wake cooldown', elapsedHours: elapsedHours };
    }
  }

  if (forceWake) {
    return { wake: true, reason: 'TESLA_WAKE_FOR_ODOMETER', elapsedHours: elapsedHours };
  }

  if (staleHours <= 0) {
    return { wake: false, reason: 'stale wakes disabled', elapsedHours: elapsedHours };
  }

  if (!latestOdometerAt) {
    return { wake: true, reason: 'No odometer row yet', elapsedHours: null };
  }

  if (elapsedHours >= staleHours) {
    return {
      wake: true,
      reason: 'Stale odometer (>' + staleHours + 'h)',
      elapsedHours: elapsedHours
    };
  }

  return { wake: false, reason: 'fresh', elapsedHours: elapsedHours };
}

/**
 * Convert a battery reading to 0..100 percentage points.
 * @param {*} batteryPct
 * @return {number|null}
 */
function batteryPercentPoints_(batteryPct) {
  var value = toNumber(batteryPct);
  if (value === null) return null;
  return value > 1 ? value : value * 100;
}

/**
 * Skip hourly odometer writes when km is unchanged and battery % moved < 2
 * within the last 6 hours.
 * @param {Object} latest
 * @param {Object} snapshot
 * @param {Date|string=} now
 * @param {number=} windowHours
 * @return {boolean}
 */
function shouldSkipNearDuplicateOdometer(latest, snapshot, now, windowHours) {
  if (!latest || !snapshot) return false;
  var latestAt = parseDateTime(latest.timestamp);
  if (!latestAt) return false;
  var current = parseDateTime(now) || new Date();
  var hours = windowHours == null ? HOURLY_ODOMETER_DEDUPE_HOURS : windowHours;
  var ageHours = (current.getTime() - latestAt.getTime()) / 3600000;
  if (ageHours >= hours) return false;

  var latestKm = roundTo(latest.odometerKm, 1);
  var snapKm = roundTo(snapshot.odometerKm, 1);
  if (latestKm === null || snapKm === null || latestKm !== snapKm) return false;

  var latestBatt = batteryPercentPoints_(latest.batteryPct);
  var snapBatt = batteryPercentPoints_(snapshot.batteryPct);
  if (latestBatt === null || snapBatt === null) return false;
  return Math.abs(latestBatt - snapBatt) < HOURLY_ODOMETER_BATTERY_DELTA_PCT;
}

/**
 * Filter snapshots that would spam near-identical hourly rows.
 * @param {Array<Object>} snapshots
 * @param {Object} latest
 * @param {Date|string=} now
 * @return {Array<Object>}
 */
function filterNearDuplicateOdometerSnapshots(snapshots, latest, now) {
  var kept = [];
  var previous = latest;
  (snapshots || []).forEach(function (snap) {
    if (shouldSkipNearDuplicateOdometer(previous, snap, now)) return;
    kept.push(snap);
    previous = snap;
  });
  return kept;
}

function ensureLogsSheet_(ss) {
  if (!ss) return null;
  var sheet = ss.getSheetByName(SHEET_LOGS);
  if (!sheet) sheet = ss.insertSheet(SHEET_LOGS);
  var first = '';
  try {
    first = String(sheet.getRange(1, 1).getValue() || '');
  } catch (err) {
    first = '';
  }
  if (first !== LOG_HEADERS[0]) {
    writeHeaders_(sheet, LOG_HEADERS);
    sheet.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
    sheet.setColumnWidth(1, 170);
    sheet.setColumnWidth(2, 80);
    sheet.setColumnWidth(3, 110);
    sheet.setColumnWidth(4, 130);
    sheet.setColumnWidth(5, 360);
    sheet.setColumnWidth(6, 280);
  }
  return sheet;
}

/**
 * Append one structured log row.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} entry
 */
function appendLog_(ss, entry) {
  if (!ss) return;
  if (!shouldWriteLogToSheet(entry)) return;
  var sheet = ensureLogsSheet_(ss);
  if (!sheet) return;
  var row = buildLogRow(entry);
  var start = Math.max(sheet.getLastRow() + 1, 2);
  sheet.getRange(start, 1, 1, LOG_HEADERS.length).setValues([row]);
}

/**
 * Delete log rows older than retentionDays (default 60).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {number=} retentionDays
 * @return {number} rows removed
 */
function pruneOldLogs_(ss, retentionDays) {
  if (!ss) return 0;
  var sheet = ss.getSheetByName(SHEET_LOGS);
  if (!sheet) return 0;
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var values = sheet.getRange(2, 1, last - 1, LOG_HEADERS.length).getValues();
  var kept = pruneLogRows(values, new Date(), retentionDays);
  var removed = values.length - kept.length;
  if (!removed) return 0;
  sheet.getRange(2, 1, values.length, LOG_HEADERS.length).clearContent();
  if (kept.length) {
    sheet.getRange(2, 1, kept.length, LOG_HEADERS.length).setValues(kept);
  }
  return removed;
}

/**
 * Latest odometer snapshot from the Odometer tab.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @return {Object|null}
 */
function readLatestOdometerSnapshot_(ss) {
  if (!ss) return null;
  var sheet = ss.getSheetByName(SHEET_ODOMETER);
  if (!sheet) return null;
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var values = sheet.getRange(2, 1, last - 1, 4).getValues();
  var latest = null;
  var latestTime = -1;
  values.forEach(function (row) {
    var stamp = parseDateTime(row[0]);
    var time = stamp ? stamp.getTime() : -1;
    if (!latest || time >= latestTime) {
      latestTime = time;
      latest = {
        timestamp: stamp ? stamp.toISOString() : row[0],
        odometerKm: toNumber(row[2]),
        batteryPct: toNumber(row[3])
      };
    }
  });
  return latest;
}

/**
 * Timestamp of the most recent wake_up log row.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @return {Date|null}
 */
function readLastWakeAttemptAt_(ss) {
  if (!ss) return null;
  var sheet = ss.getSheetByName(SHEET_LOGS);
  if (!sheet) return null;
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var values = sheet.getRange(2, 1, last - 1, 4).getValues();
  var latest = null;
  values.forEach(function (row) {
    if (String(row[3] || '') !== 'wake_up') return;
    var stamp = parseDateTime(row[0]);
    if (!stamp) return;
    if (!latest || stamp.getTime() > latest.getTime()) latest = stamp;
  });
  return latest;
}

/**
 * Write a log entry when a spreadsheet context is available.
 * @param {Object} ctx
 * @param {Object} entry
 */
function emitLog_(ctx, entry) {
  var safe = entry || {};
  writeLogLine_(
    String(safe.level || 'INFO') + ' ' +
    String(safe.source || 'sync') + ' ' +
    String(safe.event || '') + ': ' +
    redactLogText(safe.message || '')
  );
  if (!shouldWriteLogToSheet(safe)) return;
  if (ctx && ctx.spreadsheet && typeof appendLog_ === 'function') {
    try {
      appendLog_(ctx.spreadsheet, safe);
    } catch (err) {
      writeLogLine_('Logs write failed.');
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    LOG_HEADERS: LOG_HEADERS,
    LOG_LEVELS: LOG_LEVELS,
    LOG_SOURCES: LOG_SOURCES,
    LOG_RETENTION_DAYS: LOG_RETENTION_DAYS,
    WAKE_COOLDOWN_HOURS: WAKE_COOLDOWN_HOURS,
    HOURLY_ODOMETER_DEDUPE_HOURS: HOURLY_ODOMETER_DEDUPE_HOURS,
    redactLogText: redactLogText,
    shouldWriteLogToSheet: shouldWriteLogToSheet,
    buildLogRow: buildLogRow,
    pruneLogRows: pruneLogRows,
    shouldKeepLogRow: shouldKeepLogRow,
    shouldWakeForOdometer: shouldWakeForOdometer,
    shouldSkipNearDuplicateOdometer: shouldSkipNearDuplicateOdometer,
    filterNearDuplicateOdometerSnapshots: filterNearDuplicateOdometerSnapshots
  };
}
