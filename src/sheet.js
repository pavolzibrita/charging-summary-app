/**
 * Spreadsheet layout, setup, and append-only sync writers.
 *
 * Tabs, in order:
 *   Dashboard, Sessions, Odometer, Metrics
 */

var SHEET_DASHBOARD = 'Dashboard';
var SHEET_SESSIONS = 'Sessions';
var SHEET_ODOMETER = 'Odometer';
var SHEET_METRICS = 'Metrics';

var SESSION_HEADERS = [
  'Session ID',
  'Provider',
  'Start Time',
  'Date',
  'Duration (min)',
  'Energy (kWh)',
  'Activation Fee',
  'Charging Cost',
  'Idle Fee',
  'Tax',
  'Total Cost',
  'Cost per kWh',
  'Station Name',
  'Address',
  'Source Ref',
  'Currency'
];

var ODOMETER_HEADERS = [
  'Timestamp',
  'Date',
  'Odometer (km)',
  'Battery %',
  'Charge Limit %',
  'Rated Range (km)',
  'Implied 100% Range (km)',
  'Usable Pack (kWh)',
  'Vehicle State',
  'Source'
];

function getSpreadsheet() {
  var config = getConfig();
  if (config.spreadsheetId) {
    return SpreadsheetApp.openById(config.spreadsheetId);
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('No spreadsheet found. Bind this script to a Sheet or set SPREADSHEET_ID.');
  }
  return active;
}

function getOrCreateSheet_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function ensureSheetOrder_(ss) {
  var names = [SHEET_DASHBOARD, SHEET_SESSIONS, SHEET_ODOMETER, SHEET_METRICS];
  names.forEach(function (name, index) {
    var sheet = getOrCreateSheet_(ss, name);
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(index + 1);
  });
}

function writeHeaders_(sheet, headers) {
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#0f172a')
    .setFontColor('#f8fafc');
  sheet.setFrozenRows(1);
}

/**
 * Create or refresh the four tabs, Metrics formulas, and Dashboard chrome.
 * Existing Sessions / Odometer rows are preserved.
 */
function setupSheet() {
  var ss = getSpreadsheet();
  ensureSheetOrder_(ss);

  var sessions = ss.getSheetByName(SHEET_SESSIONS);
  var odometer = ss.getSheetByName(SHEET_ODOMETER);
  var metrics = ss.getSheetByName(SHEET_METRICS);

  writeHeaders_(sessions, SESSION_HEADERS);
  sessions.getRange('Q1').setValue('Week Start');
  sessions.getRange('Q1').setFontWeight('bold').setBackground('#0f172a').setFontColor('#f8fafc');
  sessions.getRange('Q2').setFormula('=ARRAYFORMULA(IF(D2:D="","",D2:D-WEEKDAY(D2:D,2)+1))');
  writeHeaders_(odometer, ODOMETER_HEADERS);
  sessions.autoResizeColumns(1, SESSION_HEADERS.length);
  odometer.autoResizeColumns(1, ODOMETER_HEADERS.length);

  writeMetricsFormulas_(metrics);
  renderDashboard(ss);
  updateLastSynced_(ss, '');
  SpreadsheetApp.flush();
}

function writeMetricsFormulas_(sheet) {
  sheet.clear();
  sheet.getRange('A1').setValue('Charging Summary Metrics');
  sheet.getRange('A1').setFontWeight('bold').setFontSize(14);

  var kpiLabels = [
    ['Total Spent', '=SUM(Sessions!K2:K)'],
    ['Total Energy (kWh)', '=SUM(Sessions!F2:F)'],
    ['Distance Driven (km)', '=IF(COUNT(Odometer!C2:C)<2,0,MAX(Odometer!C2:C)-MIN(Odometer!C2:C))'],
    ['Avg Cost per km', '=IF(B5=0,"",B3/B5)'],
    ['Avg Cost per kWh', '=IF(B4=0,"",B3/B4)'],
    ['Est. Range at Target (km)', '=IFERROR(INDEX(FILTER(Odometer!G2:G,Odometer!G2:G<>""),COUNTA(FILTER(Odometer!G2:G,Odometer!G2:G<>"")))*B12/100,"")'],
    ['Est. Range at 100% (km)', '=IFERROR(INDEX(FILTER(Odometer!G2:G,Odometer!G2:G<>""),COUNTA(FILTER(Odometer!G2:G,Odometer!G2:G<>""))),"")'],
    ['Total Sessions', '=COUNTA(Sessions!A2:A)'],
    ['Unique Locations', '=IFERROR(COUNTA(UNIQUE(FILTER(Sessions!M2:M,Sessions!M2:M<>""))),0)'],
    ['Target Charge Limit %', '=IFERROR(VALUE(Dashboard!D3),80)']
  ];

  // Rows: B3 spent, B4 energy, B5 distance, B6 cost/km, B7 cost/kWh, B8 range target, B9 range 100, B10 sessions, B11 locations, B12 target %
  sheet.getRange(3, 1, kpiLabels.length, 1).setValues(kpiLabels.map(function (row) { return [row[0]]; }));
  sheet.getRange(3, 2, kpiLabels.length, 1).setValues(kpiLabels.map(function (row) { return [row[1]]; }));
  sheet.getRange('A3:A12').setFontWeight('bold');
  sheet.getRange('B3:B4').setNumberFormat('0.00');
  sheet.getRange('B5').setNumberFormat('0.0');
  sheet.getRange('B6:B7').setNumberFormat('0.000');
  sheet.getRange('B8:B9').setNumberFormat('0.0');

  // Weekly usage rollup (open-ended).
  sheet.getRange('D2').setValue('Weekly Usage');
  sheet.getRange('D2').setFontWeight('bold');
  sheet.getRange('D3:G3').setValues([['Week Start', 'Energy (kWh)', 'Spend', 'Sessions']]);
  sheet.getRange('D3:G3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('D4').setFormula(
    '=IFERROR(SORT(UNIQUE(FILTER(Sessions!Q2:Q,Sessions!Q2:Q<>""))),)'
  );
  sheet.getRange('E4').setFormula(
    '=IF(D4="","",ARRAYFORMULA(IF(D4:D="","",SUMIF(Sessions!Q2:Q,D4:D,Sessions!F2:F))))'
  );
  sheet.getRange('F4').setFormula(
    '=IF(D4="","",ARRAYFORMULA(IF(D4:D="","",SUMIF(Sessions!Q2:Q,D4:D,Sessions!K2:K))))'
  );
  sheet.getRange('G4').setFormula(
    '=IF(D4="","",ARRAYFORMULA(IF(D4:D="","",COUNTIF(Sessions!Q2:Q,D4:D))))'
  );

  // Session progression and cost per kWh over time.
  sheet.getRange('I2').setValue('Session Progression');
  sheet.getRange('I2').setFontWeight('bold');
  sheet.getRange('I3:N3').setValues([['Date', 'Energy (kWh)', 'Total Cost', 'Cost per kWh', 'Cumulative Spend', 'Cumulative Energy']]);
  sheet.getRange('I3:N3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('I4').setFormula('=IFERROR(FILTER(Sessions!D2:D,Sessions!A2:A<>""),)');
  sheet.getRange('J4').setFormula('=IFERROR(FILTER(Sessions!F2:F,Sessions!A2:A<>""),)');
  sheet.getRange('K4').setFormula('=IFERROR(FILTER(Sessions!K2:K,Sessions!A2:A<>""),)');
  sheet.getRange('L4').setFormula('=IFERROR(ARRAYFORMULA(IF(I4:I="","",IF(J4:J=0,"",K4:K/J4:J))),)');
  sheet.getRange('M4').setFormula('=IFERROR(ARRAYFORMULA(IF(I4:I="","",SUMIF(ROW(K4:K),"<="&ROW(K4:K),K4:K))),)');
  sheet.getRange('N4').setFormula('=IFERROR(ARRAYFORMULA(IF(I4:I="","",SUMIF(ROW(J4:J),"<="&ROW(J4:J),J4:J))),)');

  // Odometer-based efficiency series.
  sheet.getRange('A15').setValue('Efficiency Over Time');
  sheet.getRange('A15').setFontWeight('bold');
  sheet.getRange('A16:F16').setValues([['Date', 'Odometer (km)', 'Distance (km)', 'Spend to Date', 'Cost per km', 'Range at Target (km)']]);
  sheet.getRange('A16:F16').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('A17').setFormula('=IFERROR(FILTER(Odometer!B2:B,Odometer!C2:C<>""),)');
  sheet.getRange('B17').setFormula('=IFERROR(FILTER(Odometer!C2:C,Odometer!C2:C<>""),)');
  sheet.getRange('C17').setFormula('=IFERROR(ARRAYFORMULA(IF(B17:B="","",B17:B-MIN(FILTER(Odometer!C2:C,Odometer!C2:C<>"")))),"")');
  sheet.getRange('D17').setFormula('=IFERROR(ARRAYFORMULA(IF(A17:A="","",SUMIF(Sessions!D2:D,"<="&A17:A,Sessions!K2:K))),)');
  sheet.getRange('E17').setFormula('=IFERROR(ARRAYFORMULA(IF(C17:C="","",IF(C17:C=0,"",D17:D/C17:C))),)');
  sheet.getRange('F17').setFormula('=IFERROR(FILTER(Odometer!G2:G,Odometer!C2:C<>"")*B12/100,)');
  sheet.getRange('G16').setValue('Range at 100% (km)');
  sheet.getRange('G16').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('G17').setFormula('=IFERROR(FILTER(Odometer!G2:G,Odometer!C2:C<>""),)');

  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 140);
}

function readColumnValues_(sheet, column, startRow) {
  var last = sheet.getLastRow();
  if (last < startRow) return [];
  return sheet.getRange(startRow, column, last - startRow + 1, 1).getValues().map(function (row) {
    return row[0];
  });
}

function sessionToRow_(session) {
  return [
    session.sessionId || '',
    session.provider || '',
    session.startTime || '',
    session.date || '',
    session.durationMin === null || session.durationMin === undefined ? '' : session.durationMin,
    session.energyKwh === null || session.energyKwh === undefined ? '' : session.energyKwh,
    session.activationFee === null || session.activationFee === undefined ? '' : session.activationFee,
    session.chargingCost === null || session.chargingCost === undefined ? '' : session.chargingCost,
    session.idleFee === null || session.idleFee === undefined ? '' : session.idleFee,
    session.tax === null || session.tax === undefined ? '' : session.tax,
    session.totalCost === null || session.totalCost === undefined ? '' : session.totalCost,
    session.costPerKwh === null || session.costPerKwh === undefined ? '' : session.costPerKwh,
    session.stationName || '',
    session.address || '',
    session.sourceRef || '',
    session.currency || ''
  ];
}

function odometerToRow_(snapshot) {
  return [
    snapshot.timestamp || '',
    snapshot.date || '',
    snapshot.odometerKm === null || snapshot.odometerKm === undefined ? '' : snapshot.odometerKm,
    snapshot.batteryPct === null || snapshot.batteryPct === undefined ? '' : snapshot.batteryPct,
    snapshot.chargeLimitPct === null || snapshot.chargeLimitPct === undefined ? '' : snapshot.chargeLimitPct,
    snapshot.ratedRangeKm === null || snapshot.ratedRangeKm === undefined ? '' : snapshot.ratedRangeKm,
    snapshot.implied100RangeKm === null || snapshot.implied100RangeKm === undefined ? '' : snapshot.implied100RangeKm,
    snapshot.usablePackKwh === null || snapshot.usablePackKwh === undefined ? '' : snapshot.usablePackKwh,
    snapshot.vehicleState || '',
    snapshot.source || ''
  ];
}

/**
 * Append unseen sessions, then sort the Sessions tab chronologically.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Array<Object>} sessions
 * @return {number} number of rows appended
 */
function appendNewSessions(ss, sessions) {
  var sheet = ss.getSheetByName(SHEET_SESSIONS);
  var existing = readColumnValues_(sheet, 1, 2).map(String);
  var fresh = sortSessionsChronologically(filterNewSessions(sessions, existing));
  if (!fresh.length) return 0;
  var start = Math.max(sheet.getLastRow() + 1, 2);
  sheet.getRange(start, 1, fresh.length, SESSION_HEADERS.length).setValues(fresh.map(sessionToRow_));
  sortSessionsSheet_(sheet);
  return fresh.length;
}

function sortSessionsSheet_(sheet) {
  var last = sheet.getLastRow();
  if (last < 3) return;
  sheet.getRange(2, 1, last - 1, SESSION_HEADERS.length).sort({ column: 3, ascending: true });
}

/**
 * Append unseen odometer snapshots.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Array<Object>} snapshots
 * @return {number}
 */
function appendNewOdometerSnapshots(ss, snapshots) {
  var sheet = ss.getSheetByName(SHEET_ODOMETER);
  var last = sheet.getLastRow();
  var existingKeys = [];
  if (last >= 2) {
    var values = sheet.getRange(2, 1, last - 1, 3).getValues();
    existingKeys = values.map(function (row) {
      return odometerDedupeKey({ timestamp: row[0], odometerKm: row[2] });
    });
  }
  var fresh = filterNewOdometerSnapshots(snapshots, existingKeys);
  if (!fresh.length) return 0;
  var start = Math.max(sheet.getLastRow() + 1, 2);
  sheet.getRange(start, 1, fresh.length, ODOMETER_HEADERS.length).setValues(fresh.map(odometerToRow_));
  if (sheet.getLastRow() >= 3) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, ODOMETER_HEADERS.length).sort({ column: 1, ascending: true });
  }
  return fresh.length;
}

function updateLastSynced_(ss, isoTimestamp) {
  var dashboard = ss.getSheetByName(SHEET_DASHBOARD);
  if (!dashboard) return;
  var stamp = isoTimestamp || new Date().toISOString();
  dashboard.getRange('B3').setValue(stamp);
}

function appendBaselineOdometerPrompt() {
  SpreadsheetApp.getUi().alert(
    'Add a baseline odometer',
    'On the Odometer tab, insert a row with the vehicle delivery date and odometer in kilometres. Distance-driven and cost-per-km metrics use the earliest and latest readings.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}
