/**
 * One-time data fixes for existing Sessions and Odometer rows.
 *
 * Sync is append-only and dedupes by Session ID, so this migration rewrites
 * Date / Tax / Charging Cost in place. It never inserts or deletes data rows
 * and is safe to run more than once.
 */

var SESSION_COL_ID = 0;
var SESSION_COL_PROVIDER = 1;
var SESSION_COL_START = 2;
var SESSION_COL_DATE = 3;
var SESSION_COL_ACTIVATION = 6;
var SESSION_COL_CHARGING = 7;
var SESSION_COL_IDLE = 8;
var SESSION_COL_TAX = 9;
var SESSION_COL_TOTAL = 10;

var ODOMETER_COL_TIMESTAMP = 0;
var ODOMETER_COL_DATE = 1;
var ODOMETER_COL_SOURCE = 9;

/**
 * Normalize a sheet Date cell to YYYY-MM-DD.
 * @param {*} value
 * @param {string=} tz
 * @return {string}
 */
function sheetDateKey_(value, tz) {
  if (value === null || value === undefined || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return toIsoDate(value, tz);
  }
  var text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  var parsed = parseDateTime(value);
  return parsed ? toIsoDate(parsed, tz) : '';
}

/**
 * True when a Sessions Provider cell is Tesla.
 * @param {*} provider
 * @return {boolean}
 */
function isTeslaProvider(provider) {
  return String(provider || '').trim().toLowerCase() === 'tesla';
}

/**
 * True when an Odometer Source cell marks a manual baseline row.
 * @param {*} source
 * @return {boolean}
 */
function isManualOdometerSource(source) {
  return String(source || '').trim().toLowerCase() === 'manual';
}

function odometerRowTime_(row) {
  var stamp = Array.isArray(row) ? row[ODOMETER_COL_TIMESTAMP] : (row && row.timestamp);
  var parsed = parseDateTime(stamp);
  if (parsed) return parsed.getTime();
  var dateValue = Array.isArray(row) ? row[ODOMETER_COL_DATE] : (row && row.date);
  parsed = parseDateTime(dateValue);
  return parsed ? parsed.getTime() : null;
}

function odometerRowSource_(row) {
  return Array.isArray(row) ? row[ODOMETER_COL_SOURCE] : (row && row.source);
}

/**
 * Index of the manual baseline odometer row, or -1.
 * Prefers the earliest row whose Source is Manual. If none are flagged,
 * the earliest row with an empty Source is treated as the user-entered baseline.
 * @param {Array<Array|Object>} rows
 * @return {number}
 */
function findManualBaselineOdometerIndex(rows) {
  var manualIndex = -1;
  var manualTime = Infinity;
  var emptyIndex = -1;
  var emptyTime = Infinity;

  (rows || []).forEach(function (row, index) {
    var source = String(odometerRowSource_(row) || '').trim();
    var time = odometerRowTime_(row);
    var rank = time === null ? Infinity : time;
    if (isManualOdometerSource(source)) {
      if (manualIndex === -1 || rank < manualTime) {
        manualIndex = index;
        manualTime = rank;
      }
      return;
    }
    if (!source) {
      if (emptyIndex === -1 || rank < emptyTime) {
        emptyIndex = index;
        emptyTime = rank;
      }
    }
  });

  if (manualIndex !== -1) return manualIndex;
  return emptyIndex;
}

/**
 * True when this odometer row must be left unchanged by the date migration.
 * @param {Array|Object} row
 * @param {number} index
 * @param {Array} rows
 * @return {boolean}
 */
function shouldSkipOdometerDateFix(row, index, rows) {
  if (isManualOdometerSource(odometerRowSource_(row))) return true;
  return findManualBaselineOdometerIndex(rows) === index;
}

/**
 * Plan Date-column updates from a stored full timestamp.
 * @param {Array<Array>} rows
 * @param {number} timestampIndex
 * @param {number} dateIndex
 * @param {string} tz
 * @param {function(Array, number, Array): boolean=} skipFn
 * @return {Array<{index: number, from: string, to: string}>}
 */
function planDateFixes(rows, timestampIndex, dateIndex, tz, skipFn) {
  var changes = [];
  (rows || []).forEach(function (row, index) {
    if (skipFn && skipFn(row, index, rows)) return;
    var parsed = parseDateTime(row[timestampIndex]);
    if (!parsed) return;
    var next = toIsoDate(parsed, tz);
    var current = sheetDateKey_(row[dateIndex], tz);
    if (next && next !== current) {
      changes.push({ index: index, from: current, to: next });
    }
  });
  return changes;
}

function moneyEquals_(left, right) {
  var a = roundTo(toNumber(left), 2);
  var b = roundTo(toNumber(right), 2);
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a === b;
}

/**
 * If Tax is already stored but Charging Cost still includes that tax, split it.
 * Returns null when the row is already correct or cannot be split safely.
 * @param {Object} row
 * @return {{chargingCost: number, tax: number}|null}
 */
function splitTeslaCostFromStored(row) {
  row = row || {};
  var tax = toNumber(row.tax) || 0;
  var charging = toNumber(row.chargingCost);
  var idle = toNumber(row.idleFee) || 0;
  var activation = toNumber(row.activationFee) || 0;
  var total = toNumber(row.totalCost);
  if (charging === null || total === null || tax <= 0) return null;

  var withTax = roundTo(charging + idle + activation + tax, 2);
  if (withTax === roundTo(total, 2)) return null;

  var withoutSeparateTax = roundTo(charging + idle + activation, 2);
  if (withoutSeparateTax === roundTo(total, 2)) {
    return {
      chargingCost: roundTo(charging - tax, 2),
      tax: roundTo(tax, 2)
    };
  }
  return null;
}

function sessionRowToCost_(row) {
  return {
    sessionId: String(row[SESSION_COL_ID] || ''),
    provider: row[SESSION_COL_PROVIDER],
    activationFee: row[SESSION_COL_ACTIVATION],
    chargingCost: row[SESSION_COL_CHARGING],
    idleFee: row[SESSION_COL_IDLE],
    tax: row[SESSION_COL_TAX],
    totalCost: row[SESSION_COL_TOTAL]
  };
}

/**
 * Plan in-place Tesla Charging Cost / Tax updates.
 * History matches win; otherwise a stored-value split is used when safe.
 * Total Cost is never changed.
 * @param {Array<Array>} rows
 * @param {Object<string, Object>} historyById
 * @return {Array<{index: number, sessionId: string, chargingCost: number, tax: number, fromChargingCost: *, fromTax: *}>}
 */
function planTeslaCostFixes(rows, historyById) {
  historyById = historyById || {};
  var changes = [];
  (rows || []).forEach(function (row, index) {
    if (!isTeslaProvider(row[SESSION_COL_PROVIDER])) return;
    var sessionId = String(row[SESSION_COL_ID] || '');
    if (!sessionId) return;

    var next = null;
    var history = historyById[sessionId];
    if (history) {
      next = {
        chargingCost: roundTo(toNumber(history.chargingCost), 2),
        tax: roundTo(toNumber(history.tax), 2)
      };
    } else {
      next = splitTeslaCostFromStored(sessionRowToCost_(row));
    }
    if (!next || next.chargingCost === null || next.tax === null) return;
    if (moneyEquals_(row[SESSION_COL_CHARGING], next.chargingCost) &&
        moneyEquals_(row[SESSION_COL_TAX], next.tax)) {
      return;
    }
    changes.push({
      index: index,
      sessionId: sessionId,
      chargingCost: next.chargingCost,
      tax: next.tax,
      fromChargingCost: row[SESSION_COL_CHARGING],
      fromTax: row[SESSION_COL_TAX]
    });
  });
  return changes;
}

/**
 * Index parsed Tesla sessions by Session ID.
 * @param {Array<Object>} sessions
 * @return {Object<string, Object>}
 */
function indexTeslaSessionsById(sessions) {
  var map = {};
  (sessions || []).forEach(function (session) {
    if (!session || !session.sessionId) return;
    map[String(session.sessionId)] = session;
  });
  return map;
}

function readSheetRows_(sheet, width) {
  if (!sheet) return [];
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, width).getValues();
}

function fetchTeslaHistoryForMigration_(ctx) {
  var config = ctx.config || {};
  if (!config.teslaClientId || !config.teslaRefreshToken) {
    emitLog_(ctx, {
      level: 'WARN',
      source: 'migrate',
      event: 'tesla_tax',
      message: 'Tesla credentials are missing. Tax and Charging Cost were left unchanged unless a stored split was possible.'
    });
    return [];
  }
  if (typeof syncTeslaSessions !== 'function') {
    emitLog_(ctx, {
      level: 'WARN',
      source: 'migrate',
      event: 'tesla_tax',
      message: 'Tesla history fetch is unavailable. Tax and Charging Cost were left unchanged unless a stored split was possible.'
    });
    return [];
  }
  try {
    return syncTeslaSessions(ctx) || [];
  } catch (err) {
    emitLog_(ctx, {
      level: 'WARN',
      source: 'migrate',
      event: 'tesla_tax',
      message: 'Tesla charging history could not be re-fetched. Tax and Charging Cost were left unchanged unless a stored split was possible.',
      details: redactLogText(err && err.message ? err.message : err)
    });
    return [];
  }
}

/**
 * Recompute local dates and Tesla tax on existing rows.
 * Safe to run from the Charging Summary menu or the Apps Script editor.
 * @return {{sessionDates: number, odometerDates: number, teslaCosts: number}}
 */
function migrateDataFixes() {
  var ss = getSpreadsheet();
  if (typeof ensureSyncSheets_ === 'function') {
    ensureSyncSheets_(ss);
  }
  var config = getConfig();
  var tz = config.timezone || resolveTimeZone();
  var ctx = { spreadsheet: ss, config: config };

  emitLog_(ctx, {
    level: 'INFO',
    source: 'migrate',
    event: 'migrate_start',
    message: 'Starting date and Tesla tax migration.',
    details: 'timezone=' + tz
  });

  var sessionsSheet = ss.getSheetByName(SHEET_SESSIONS);
  var odometerSheet = ss.getSheetByName(SHEET_ODOMETER);
  var sessionRows = readSheetRows_(sessionsSheet, SESSION_HEADERS.length);
  var odometerRows = readSheetRows_(odometerSheet, ODOMETER_HEADERS.length);

  var sessionDateFixes = planDateFixes(sessionRows, SESSION_COL_START, SESSION_COL_DATE, tz);
  sessionDateFixes.forEach(function (change) {
    sessionsSheet.getRange(change.index + 2, SESSION_COL_DATE + 1).setValue(change.to);
    emitLog_(ctx, {
      level: 'INFO',
      source: 'migrate',
      event: 'session_date',
      message: 'Updated Sessions Date from stored Start Time.',
      details: String(sessionRows[change.index][SESSION_COL_ID] || '') + ' ' + change.from + ' -> ' + change.to
    });
  });

  sessionRows.forEach(function (row, index) {
    if (row[SESSION_COL_ID] && !parseDateTime(row[SESSION_COL_START])) {
      emitLog_(ctx, {
        level: 'WARN',
        source: 'migrate',
        event: 'session_date',
        message: 'Skipped Sessions Date update because Start Time is missing.',
        details: String(row[SESSION_COL_ID])
      });
    }
  });

  var odometerDateFixes = planDateFixes(
    odometerRows,
    ODOMETER_COL_TIMESTAMP,
    ODOMETER_COL_DATE,
    tz,
    shouldSkipOdometerDateFix
  );
  odometerDateFixes.forEach(function (change) {
    odometerSheet.getRange(change.index + 2, ODOMETER_COL_DATE + 1).setValue(change.to);
    emitLog_(ctx, {
      level: 'INFO',
      source: 'migrate',
      event: 'odometer_date',
      message: 'Updated Odometer Date from stored Timestamp.',
      details: change.from + ' -> ' + change.to
    });
  });

  var baselineIndex = findManualBaselineOdometerIndex(odometerRows);
  if (baselineIndex !== -1) {
    emitLog_(ctx, {
      level: 'INFO',
      source: 'migrate',
      event: 'odometer_date',
      message: 'Left the manual baseline Odometer row unchanged.',
      details: 'row ' + (baselineIndex + 2)
    });
  }

  odometerRows.forEach(function (row, index) {
    if (shouldSkipOdometerDateFix(row, index, odometerRows)) return;
    if ((row[ODOMETER_COL_TIMESTAMP] || row[ODOMETER_COL_DATE]) && !parseDateTime(row[ODOMETER_COL_TIMESTAMP])) {
      emitLog_(ctx, {
        level: 'WARN',
        source: 'migrate',
        event: 'odometer_date',
        message: 'Skipped Odometer Date update because Timestamp is missing.',
        details: 'row ' + (index + 2)
      });
    }
  });

  var teslaRows = sessionRows.filter(function (row) {
    return isTeslaProvider(row[SESSION_COL_PROVIDER]);
  });
  var historyById = {};
  if (teslaRows.length) {
    historyById = indexTeslaSessionsById(fetchTeslaHistoryForMigration_(ctx));
  }

  var teslaFixes = planTeslaCostFixes(sessionRows, historyById);
  teslaFixes.forEach(function (change) {
    sessionsSheet.getRange(change.index + 2, SESSION_COL_CHARGING + 1).setValue(change.chargingCost);
    sessionsSheet.getRange(change.index + 2, SESSION_COL_TAX + 1).setValue(change.tax);
    emitLog_(ctx, {
      level: 'INFO',
      source: 'migrate',
      event: 'tesla_tax',
      message: 'Updated Tesla Charging Cost and Tax.',
      details: change.sessionId + ' charging ' + change.fromChargingCost + ' -> ' + change.chargingCost +
        ', tax ' + change.fromTax + ' -> ' + change.tax
    });
  });

  teslaRows.forEach(function (row) {
    var sessionId = String(row[SESSION_COL_ID] || '');
    if (!sessionId || historyById[sessionId]) return;
    var stored = splitTeslaCostFromStored(sessionRowToCost_(row));
    if (stored) return;
    var tax = toNumber(row[SESSION_COL_TAX]) || 0;
    var charging = toNumber(row[SESSION_COL_CHARGING]);
    var total = toNumber(row[SESSION_COL_TOTAL]);
    if (tax === 0 && charging !== null && total !== null && roundTo(charging, 2) === roundTo(total, 2)) {
      emitLog_(ctx, {
        level: 'WARN',
        source: 'migrate',
        event: 'tesla_tax',
        message: 'Tesla row still has $0 tax and no matching history session.',
        details: sessionId
      });
    }
  });

  if (typeof renderDashboard === 'function') {
    renderDashboard(ss);
  }

  var summary = 'Migration complete. Session dates updated: ' + sessionDateFixes.length +
    '. Odometer dates updated: ' + odometerDateFixes.length +
    '. Tesla cost rows updated: ' + teslaFixes.length + '.';
  emitLog_(ctx, {
    level: 'INFO',
    source: 'migrate',
    event: 'migrate_done',
    message: summary
  });
  if (typeof Logger !== 'undefined') Logger.log(summary);
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(summary, 'Charging Summary', 8);
  } catch (err) {
    // Editor runs and triggers have no spreadsheet toast.
  }

  return {
    sessionDates: sessionDateFixes.length,
    odometerDates: odometerDateFixes.length,
    teslaCosts: teslaFixes.length
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    sheetDateKey_: sheetDateKey_,
    isTeslaProvider: isTeslaProvider,
    isManualOdometerSource: isManualOdometerSource,
    findManualBaselineOdometerIndex: findManualBaselineOdometerIndex,
    shouldSkipOdometerDateFix: shouldSkipOdometerDateFix,
    planDateFixes: planDateFixes,
    splitTeslaCostFromStored: splitTeslaCostFromStored,
    planTeslaCostFixes: planTeslaCostFixes,
    indexTeslaSessionsById: indexTeslaSessionsById,
    migrateDataFixes: migrateDataFixes
  };
}
