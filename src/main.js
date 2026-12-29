/**
 * Top-level Apps Script entry points.
 *
 * Run setupSheet() once after deploy, then installTriggers() for unattended sync.
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Charging Summary')
    .addItem('Sync all', 'syncAll')
    .addItem('Sync ChargeHub', 'syncChargeHub')
    .addItem('Sync Tesla', 'syncTesla')
    .addItem('Sync Odometer Now', 'syncOdometer')
    .addItem('Reconnect Tesla', 'showTeslaReconnectDialog')
    .addSeparator()
    .addItem('Remove duplicate odometer rows', 'dedupeOdometerRows')
    .addItem('Fix dates and Tesla tax', 'migrateDataFixes')
    .addItem('Set up sheet', 'setupSheet')
    .addItem('Install daily trigger', 'installTriggers')
    .addItem('Remove triggers', 'removeTriggers')
    .addItem('How to add a baseline odometer', 'appendBaselineOdometerPrompt')
    .addToUi();
}

function syncAll() {
  return runSync_({ chargehub: true, tesla: true, odometer: true });
}

function syncChargeHub() {
  return runSync_({ chargehub: true, tesla: false, odometer: false });
}

function syncTesla() {
  return runSync_({ chargehub: false, tesla: true, odometer: true });
}

/**
 * Hourly passive odometer sync. Reads vehicle state first and wakes a sleeping
 * car only when the latest odometer row is stale or force-wake is enabled.
 */
function syncOdometer() {
  return runSync_({ chargehub: false, tesla: true, odometer: true, odometerOnly: true });
}

function ensureSyncSheets_(ss) {
  if (!ss.getSheetByName(SHEET_SESSIONS) || !ss.getSheetByName(SHEET_DASHBOARD) || !ss.getSheetByName(SHEET_LOGS)) {
    setupSheet();
  }
}

function buildSyncContext_(ss, config) {
  return {
    config: config,
    spreadsheet: ss,
    latestOdometer: typeof readLatestOdometerSnapshot_ === 'function' ? readLatestOdometerSnapshot_(ss) : null,
    lastWakeAt: typeof readLastWakeAttemptAt_ === 'function' ? readLastWakeAttemptAt_(ss) : null,
    now: new Date()
  };
}

function runSync_(selection) {
  var validation = validateConfig();
  var ss = null;
  try {
    ss = getSpreadsheet();
  } catch (err) {
    ss = null;
  }

  if (!validation.ok) {
    if (ss) {
      ensureSyncSheets_(ss);
      emitLog_({ spreadsheet: ss }, {
        level: 'ERROR',
        source: 'sync',
        event: 'sync_error',
        message: 'Configuration error.',
        details: validation.errors.join(' ')
      });
    }
    throw new Error('Configuration error: ' + validation.errors.join(' '));
  }

  if (!ss) ss = getSpreadsheet();
  ensureSyncSheets_(ss);

  var config = validation.config;
  var ctx = buildSyncContext_(ss, config);
  var sessions = [];
  var snapshots = [];

  getEnabledProviders(config).forEach(function (provider) {
    if (provider.id === 'chargehub' && !selection.chargehub) return;
    if (provider.id === 'tesla' && !selection.tesla) return;

    if (!selection.odometerOnly && typeof provider.syncSessions === 'function') {
      try {
        sessions = sessions.concat(provider.syncSessions(ctx) || []);
      } catch (err) {
        if (!(typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err))) {
          emitLog_(ctx, {
            level: 'ERROR',
            source: provider.id === 'chargehub' ? 'chargehub' : (provider.id === 'tesla' ? 'tesla' : 'sync'),
            event: 'sync_error',
            message: provider.name + ' session sync failed.',
            details: redactLogText(err && err.message ? err.message : err)
          });
        }
      }
    }
    if (selection.odometer && typeof provider.syncOdometer === 'function') {
      try {
        snapshots = snapshots.concat(provider.syncOdometer(ctx) || []);
      } catch (err) {
        if (!(typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err))) {
          emitLog_(ctx, {
            level: 'ERROR',
            source: provider.id === 'tesla' ? 'tesla' : 'sync',
            event: 'sync_error',
            message: provider.name + ' odometer sync failed.',
            details: redactLogText(err && err.message ? err.message : err)
          });
        }
      }
    }
  });

  var addedSessions = selection.odometerOnly ? 0 : appendNewSessions(ss, sessions);
  var addedSnapshots = 0;
  if (selection.odometer) {
    addedSnapshots = appendNewOdometerSnapshots(ss, snapshots);
  }
  renderDashboard(ss);
  updateLastSynced_(ss, new Date().toISOString());
  pruneOldLogs_(ss, LOG_RETENTION_DAYS);

  var summary = selection.odometerOnly
    ? 'Odometer sync complete. New odometer snapshots: ' + addedSnapshots + '.'
    : 'Sync complete. New sessions: ' + addedSessions + '. New odometer snapshots: ' + addedSnapshots + '.';
  Logger.log(summary);
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(summary, 'Charging Summary', 8);
  } catch (err) {
    // Time-driven triggers have no UI.
  }
  return { sessions: addedSessions, odometer: addedSnapshots };
}

function installTriggers() {
  removeTriggers();
  ScriptApp.newTrigger('syncAll')
    .timeBased()
    .everyHours(6)
    .create();
  ScriptApp.newTrigger('syncOdometer')
    .timeBased()
    .everyHours(1)
    .create();
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    var handler = trigger.getHandlerFunction();
    if (handler === 'syncAll' || handler === 'syncChargeHub' || handler === 'syncTesla' || handler === 'syncOdometer') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}
