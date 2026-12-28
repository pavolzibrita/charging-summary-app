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
    .addSeparator()
    .addItem('Set up sheet', 'setupSheet')
    .addItem('Install daily trigger', 'installTriggers')
    .addItem('Remove triggers', 'removeTriggers')
    .addItem('How to add a baseline odometer', 'appendBaselineOdometerPrompt')
    .addToUi();
}

function syncAll() {
  return runSync_({ chargehub: true, tesla: true });
}

function syncChargeHub() {
  return runSync_({ chargehub: true, tesla: false });
}

function syncTesla() {
  return runSync_({ chargehub: false, tesla: true });
}

function runSync_(selection) {
  var validation = validateConfig();
  if (!validation.ok) {
    throw new Error('Configuration error: ' + validation.errors.join(' '));
  }

  var ss = getSpreadsheet();
  if (!ss.getSheetByName(SHEET_SESSIONS) || !ss.getSheetByName(SHEET_DASHBOARD)) {
    setupSheet();
  }

  var config = validation.config;
  var ctx = { config: config, spreadsheet: ss };
  var sessions = [];
  var snapshots = [];

  getEnabledProviders(config).forEach(function (provider) {
    if (provider.id === 'chargehub' && !selection.chargehub) return;
    if (provider.id === 'tesla' && !selection.tesla) return;

    if (typeof provider.syncSessions === 'function') {
      sessions = sessions.concat(provider.syncSessions(ctx) || []);
    }
    if (typeof provider.syncOdometer === 'function') {
      snapshots = snapshots.concat(provider.syncOdometer(ctx) || []);
    }
  });

  var addedSessions = appendNewSessions(ss, sessions);
  var addedSnapshots = appendNewOdometerSnapshots(ss, snapshots);
  renderDashboard(ss);
  updateLastSynced_(ss, new Date().toISOString());

  var summary = 'Sync complete. New sessions: ' + addedSessions + '. New odometer snapshots: ' + addedSnapshots + '.';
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
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    var handler = trigger.getHandlerFunction();
    if (handler === 'syncAll' || handler === 'syncChargeHub' || handler === 'syncTesla') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}
