'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { logs, config } = require('./load');

function readSrc(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
}

describe('Logs tab schema and retention', () => {
  it('defines the Logs headers in sheet setup', () => {
    assert.deepEqual(logs.LOG_HEADERS, [
      'Timestamp',
      'Level',
      'Source',
      'Event',
      'Message',
      'Details'
    ]);
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /SHEET_LOGS = 'Logs'/);
    assert.match(sheet, /writeHeaders_\(logs, LOG_HEADERS\)/);
    assert.match(sheet, /yyyy-mm-dd hh:mm:ss/);
    assert.match(sheet, /SHEET_DASHBOARD, SHEET_SESSIONS, SHEET_ODOMETER, SHEET_METRICS, SHEET_LOGS/);
    const main = readSrc('main.js');
    assert.match(main, /function syncOdometer\(/);
    assert.match(main, /Sync Odometer Now/);
    assert.match(main, /Remove duplicate odometer rows/);
    assert.match(main, /dedupeOdometerRows/);
    assert.match(main, /everyHours\(1\)/);
    assert.match(main, /everyHours\(6\)/);
    assert.match(main, /pruneOldLogs_\(ss, LOG_RETENTION_DAYS\)/);
  });

  it('builds a redacted structured log row', () => {
    const row = logs.buildLogRow({
      timestamp: '2026-04-10T12:00:00.000Z',
      level: 'warn',
      source: 'tesla',
      event: 'wake_up',
      message: 'Stale odometer (>72h)',
      details: 'Bearer abc.def.ghi vin XXXXXXXXXXXXXXXXX user@example.com'
    });
    assert.equal(row[1], 'WARN');
    assert.equal(row[2], 'tesla');
    assert.equal(row[3], 'wake_up');
    assert.match(row[5], /\[redacted\]/);
    assert.match(row[5], /\[vin\]/);
    assert.match(row[5], /\[email\]/);
    assert.doesNotMatch(row[5], /XXXXXXXXXXXXXXXXX/);
    assert.doesNotMatch(row[5], /user@example.com/);
  });

  it('keeps entries up to 60 days and drops older rows', () => {
    const now = '2026-04-10T12:00:00.000Z';
    const kept = logs.pruneLogRows(
      [
        ['2026-02-09T12:00:00.000Z', 'INFO', 'tesla', 'wake_up', 'exactly 60 days', ''],
        ['2026-02-09T11:59:59.000Z', 'WARN', 'sync', 'sync_error', 'older than 60 days', ''],
        ['2026-04-01T00:00:00.000Z', 'ERROR', 'chargehub', 'parse_warn', 'recent', '']
      ],
      now,
      60
    );
    assert.equal(kept.length, 2);
    assert.equal(kept[0][4], 'exactly 60 days');
    assert.equal(kept[1][4], 'recent');
  });

  it('writes wake_up, WARN/ERROR, migrate_done, and odometer_dedupe to the sheet, not routine INFO', () => {
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'INFO',
      source: 'tesla',
      event: 'token_refresh',
      message: 'Tesla refresh token rotated and stored in Script Properties.'
    }), false);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'INFO',
      source: 'migrate',
      event: 'session_date',
      message: 'Updated Sessions Date from stored Start Time.'
    }), false);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'INFO',
      source: 'tesla',
      event: 'wake_up',
      message: 'Stale odometer (>72h)'
    }), true);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'WARN',
      source: 'tesla',
      event: 'wake_up',
      message: 'Wake failed or timed out'
    }), true);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'WARN',
      source: 'migrate',
      event: 'odometer_date',
      message: 'Skipped Odometer Date update because Timestamp is missing.'
    }), true);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'ERROR',
      source: 'sync',
      event: 'sync_error',
      message: 'Configuration error.'
    }), true);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'INFO',
      source: 'migrate',
      event: 'migrate_done',
      message: 'Migration complete. Session dates updated: 8.'
    }), true);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'INFO',
      source: 'sheet',
      event: 'odometer_dedupe',
      message: 'Removed 4 duplicate odometer rows'
    }), true);
    assert.equal(logs.shouldWriteLogToSheet({
      level: 'INFO',
      source: 'tesla',
      event: 'tesla_connected',
      message: 'Tesla account connected. Refresh token stored in Script Properties.'
    }), true);

    const logsSrc = readSrc('logs.js');
    assert.match(logsSrc, /shouldWriteLogToSheet/);
    assert.match(logsSrc, /if \(!shouldWriteLogToSheet\(entry\)\) return;/);
  });
});

describe('wake configuration', () => {
  it('defaults stale wakes to 72 hours and honors the force-wake flag', () => {
    const defaults = config.getConfig({});
    assert.equal(defaults.teslaWakeStaleHours, 72);
    assert.equal(defaults.teslaWakeForOdometer, false);

    const forced = config.getConfig({ TESLA_WAKE_FOR_ODOMETER: 'true' });
    assert.equal(forced.teslaWakeForOdometer, true);

    const legacy = config.getConfig({ TESLA_ALLOW_WAKE: 'true' });
    assert.equal(legacy.teslaWakeForOdometer, true);

    const disabled = config.getConfig({ TESLA_WAKE_STALE_HOURS: '0' });
    assert.equal(disabled.teslaWakeStaleHours, 0);
  });
});
