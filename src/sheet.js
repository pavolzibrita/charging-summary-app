/**
 * Spreadsheet layout, setup, and append-only sync writers.
 *
 * Tabs, in order:
 *   Dashboard, Sessions, Odometer, Metrics, Logs
 */

var SHEET_DASHBOARD = 'Dashboard';
var SHEET_SESSIONS = 'Sessions';
var SHEET_ODOMETER = 'Odometer';
var SHEET_METRICS = 'Metrics';
var SHEET_LOGS = 'Logs';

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
  var names = [SHEET_DASHBOARD, SHEET_SESSIONS, SHEET_ODOMETER, SHEET_METRICS, SHEET_LOGS];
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
 * Create or refresh the sheet tabs, Metrics formulas, and Dashboard chrome.
 * Existing Sessions / Odometer / Logs rows are preserved.
 */
function setupSheet() {
  var ss = getSpreadsheet();
  ensureSheetOrder_(ss);

  var sessions = ss.getSheetByName(SHEET_SESSIONS);
  var odometer = ss.getSheetByName(SHEET_ODOMETER);
  var metrics = ss.getSheetByName(SHEET_METRICS);
  var logs = ss.getSheetByName(SHEET_LOGS);

  writeHeaders_(sessions, SESSION_HEADERS);
  sessions.getRange('Q1').setValue('Week Start');
  sessions.getRange('Q1').setFontWeight('bold').setBackground('#0f172a').setFontColor('#f8fafc');
  sessions.getRange('Q2').setFormula('=ARRAYFORMULA(IF(D2:D="","",D2:D-WEEKDAY(D2:D,2)+1))');
  sessions.getRange('Q2:Q').setNumberFormat('yyyy-mm-dd');
  sessions.getRange('R1').setValue('Month Start');
  sessions.getRange('R1').setFontWeight('bold').setBackground('#0f172a').setFontColor('#f8fafc');
  sessions.getRange('R2').setFormula('=ARRAYFORMULA(IF(D2:D="","",DATE(YEAR(D2:D),MONTH(D2:D),1)))');
  sessions.getRange('R2:R').setNumberFormat('yyyy-mm-dd');
  sessions.getRange('D2:D').setNumberFormat('yyyy-mm-dd');
  writeHeaders_(odometer, ODOMETER_HEADERS);
  odometer.getRange('A2:A').setNumberFormat('@');
  odometer.getRange('B2:B').setNumberFormat('yyyy-mm-dd');
  normalizeAndSortOdometerSheet_(odometer);
  sessions.autoResizeColumns(1, SESSION_HEADERS.length);
  odometer.autoResizeColumns(1, ODOMETER_HEADERS.length);
  writeHeaders_(logs, LOG_HEADERS);
  logs.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  logs.setColumnWidth(1, 170);
  logs.setColumnWidth(2, 80);
  logs.setColumnWidth(3, 110);
  logs.setColumnWidth(4, 130);
  logs.setColumnWidth(5, 360);
  logs.setColumnWidth(6, 280);

  writeMetricsFormulas_(metrics);
  SpreadsheetApp.flush();
  renderDashboard(ss);
  updateLastSynced_(ss, '');
  SpreadsheetApp.flush();
}

function writeMetricsFormulas_(sheet) {
  sheet.clear();
  sheet.getRange('A1').setValue('Charging Summary Metrics');
  sheet.getRange('A1').setFontWeight('bold').setFontSize(14);

  // Cost-per-km uses spend on or after the first odometer baseline date so
  // receipts logged before that reading cannot inflate $/km.
  var baselineSpend = 'SUMIFS(Sessions!K2:K,Sessions!D2:D,">="&MIN(Odometer!B2:B))';
  var baselineEnergy = 'SUMIFS(Sessions!F2:F,Sessions!D2:D,">="&MIN(Odometer!B2:B))';
  var thisMonthStart = 'DATE(YEAR(TODAY()),MONTH(TODAY()),1)';
  var lastMonthStart = 'EDATE(' + thisMonthStart + ',-1)';
  var nextMonthStart = 'EDATE(' + thisMonthStart + ',1)';

  var kpiLabels = [
    ['Total Spent', '=SUM(Sessions!K2:K)'],
    ['Total Energy (kWh)', '=SUM(Sessions!F2:F)'],
    ['Distance Driven (km)', '=IF(COUNT(Odometer!C2:C)<2,0,MAX(Odometer!C2:C)-MIN(Odometer!C2:C))'],
    ['Avg Cost per km', '=IF(OR(B5=0,COUNT(Odometer!B2:B)=0),"",IFERROR(' + baselineSpend + '/B5,""))'],
    ['Avg Cost per kWh', '=IF(B4=0,"",B3/B4)'],
    ['Est. Range at Target (km)', '=IFERROR(' + odometerChronologicalValueFormula_('Odometer!G2:G', true) + '*B12/100,"")'],
    ['Est. Range at 100% (km)', '=IFERROR(' + odometerChronologicalValueFormula_('Odometer!G2:G', true) + ',"")'],
    ['Total Sessions', '=COUNTA(Sessions!A2:A)'],
    ['Unique Locations', '=IFERROR(COUNTA(UNIQUE(FILTER(Sessions!M2:M,Sessions!M2:M<>""))),0)'],
    ['Target Charge Limit %', '=IFERROR(VALUE(Dashboard!D3),80)'],
    ['Efficiency (kWh/100 km)', '=IF(OR(B5=0,COUNT(Odometer!B2:B)=0),"",IFERROR(' + baselineEnergy + '/B5*100,""))'],
    ['Projected Month-end Spend', '=IFERROR(B23/DAY(TODAY())*DAY(EOMONTH(TODAY(),0)),"")'],
    ['Battery Degradation %', '=IFERROR(IF(COUNT(Odometer!H2:H)>0,(' + odometerChronologicalValueFormula_('Odometer!H2:H', false) + '-' + odometerChronologicalValueFormula_('Odometer!H2:H', true) + ')/' + odometerChronologicalValueFormula_('Odometer!H2:H', false) + ',IF(COUNT(Odometer!G2:G)>0,(' + odometerChronologicalValueFormula_('Odometer!G2:G', false) + '-' + odometerChronologicalValueFormula_('Odometer!G2:G', true) + ')/' + odometerChronologicalValueFormula_('Odometer!G2:G', false) + ',"")),"")'],
    ['Latest Usable Pack (kWh)', '=IFERROR(' + odometerChronologicalValueFormula_('Odometer!H2:H', true) + ',"")'],
    ['Avg Cost / Session', '=IF(B10=0,"",B3/B10)'],
    ['Avg Energy / Session (kWh)', '=IF(B10=0,"",B4/B10)'],
    ['Avg Duration (min)', '=IF(B10=0,"",IFERROR(AVERAGE(Sessions!E2:E),""))'],
    ['Avg Charging Power (kW)', '=IF(B21=0,"",B4/B21)'],
    ['Total Hours Charging', '=IFERROR(SUM(Sessions!E2:E)/60,0)'],
    ['Activation + Idle Fees', '=SUM(Sessions!G2:G)+SUM(Sessions!I2:I)'],
    ['This Month Spend', '=SUMIFS(Sessions!K2:K,Sessions!D2:D,">="&' + thisMonthStart + ',Sessions!D2:D,"<"&' + nextMonthStart + ')'],
    ['Last Month Spend', '=SUMIFS(Sessions!K2:K,Sessions!D2:D,">="&' + lastMonthStart + ',Sessions!D2:D,"<"&' + thisMonthStart + ')'],
    ['This Month Energy (kWh)', '=SUMIFS(Sessions!F2:F,Sessions!D2:D,">="&' + thisMonthStart + ',Sessions!D2:D,"<"&' + nextMonthStart + ')'],
    ['Last Month Energy (kWh)', '=SUMIFS(Sessions!F2:F,Sessions!D2:D,">="&' + lastMonthStart + ',Sessions!D2:D,"<"&' + thisMonthStart + ')'],
    ['This Month Sessions', '=COUNTIFS(Sessions!D2:D,">="&' + thisMonthStart + ',Sessions!D2:D,"<"&' + nextMonthStart + ')'],
    ['Last Month Sessions', '=COUNTIFS(Sessions!D2:D,">="&' + lastMonthStart + ',Sessions!D2:D,"<"&' + thisMonthStart + ')'],
    ['This Month Distance (km)', '=IFERROR(IF(COUNTIFS(Odometer!B2:B,">="&' + thisMonthStart + ',Odometer!B2:B,"<"&' + nextMonthStart + ',Odometer!C2:C,">0")=0,"",MAXIFS(Odometer!C2:C,Odometer!B2:B,">="&' + thisMonthStart + ',Odometer!B2:B,"<"&' + nextMonthStart + ')-IF(COUNTIFS(Odometer!B2:B,"<"&' + thisMonthStart + ',Odometer!C2:C,">0")=0,MINIFS(Odometer!C2:C,Odometer!B2:B,">="&' + thisMonthStart + ',Odometer!B2:B,"<"&' + nextMonthStart + '),MAXIFS(Odometer!C2:C,Odometer!B2:B,"<"&' + thisMonthStart + '))),"")'],
    ['Last Month Distance (km)', '=IFERROR(IF(COUNTIFS(Odometer!B2:B,">="&' + lastMonthStart + ',Odometer!B2:B,"<"&' + thisMonthStart + ',Odometer!C2:C,">0")=0,"",MAXIFS(Odometer!C2:C,Odometer!B2:B,">="&' + lastMonthStart + ',Odometer!B2:B,"<"&' + thisMonthStart + ')-IF(COUNTIFS(Odometer!B2:B,"<"&' + lastMonthStart + ',Odometer!C2:C,">0")=0,MINIFS(Odometer!C2:C,Odometer!B2:B,">="&' + lastMonthStart + ',Odometer!B2:B,"<"&' + thisMonthStart + '),MAXIFS(Odometer!C2:C,Odometer!B2:B,"<"&' + lastMonthStart + '))),"")'],
    ['This Month Avg $/km', '=IF(OR(B29="",B29=0),"",IFERROR(B23/B29,""))'],
    ['Last Month Avg $/km', '=IF(OR(B30="",B30=0),"",IFERROR(B24/B30,""))'],
    ['First Battery %', '=IFERROR(' + odometerChronologicalBatteryFormula_(false) + ',"")'],
    ['Latest Battery %', '=IFERROR(' + odometerChronologicalBatteryFormula_(true) + ',"")'],
    ['Net Battery Delta (kWh)', '=IF(OR(NOT(ISNUMBER(B33)),NOT(ISNUMBER(B34)),NOT(ISNUMBER(B16))),0,(IF(B33>1,B33/100,B33)-IF(B34>1,B34/100,B34))*B16)'],
    ['Billed Energy Since Baseline (kWh)', '=IF(COUNT(Odometer!B2:B)=0,0,' + baselineEnergy + ')'],
    ['Battery-Adjusted Energy (kWh)', '=B36+B35'],
    ['Real-World Efficiency (kWh/100 km)', '=IF(OR(B5<=0,B37<=0),IFERROR(1/0),B37/B5*100)'],
    ['Real-World Range at 100% (km)', '=IF(OR(B5<=0,B37<=0,NOT(ISNUMBER(B16)),B16<=0),IFERROR(1/0),IFERROR(B16/(B37/B5),IFERROR(1/0)))'],
    ['Real-World Range at Target (km)', '=IF(OR(NOT(ISNUMBER(B39)),B39<=0),IFERROR(1/0),B39*B12/100)'],
    ['Parked Drain (%/day)', '=IF(COUNT(BB4:BB202)=0,"",SUM(BC4:BC202)/(SUM(BB4:BB202)/24))'],
    ['Parked Drain Rated km/day', '=IF(OR(NOT(ISNUMBER(B41)),NOT(ISNUMBER(B9)),B9<=0),"",B41*B9/100)'],
    ['Parked Hours Sampled', '=IF(COUNT(BB4:BB202)=0,"",SUM(BB4:BB202))']
  ];

  // Rows: B3 spent ... B12 target %, B13 billed efficiency, B14 projected spend, B15 degradation,
  // B16 usable pack, B17-B22 session averages, B23-B32 month comparison,
  // B33-B40 battery-adjusted real-world efficiency and range,
  // B41-B43 parked drain from consecutive same-km odometer pairs.
  sheet.getRange(3, 1, kpiLabels.length, 1).setValues(kpiLabels.map(function (row) { return [row[0]]; }));
  sheet.getRange(3, 2, kpiLabels.length, 1).setFormulas(kpiLabels.map(function (row) { return [row[1]]; }));
  sheet.getRange(3, 1, kpiLabels.length, 1).setFontWeight('bold');

  // Weekly usage rollup. Columns D-G are reserved for this spill only.
  sheet.getRange('D2').setValue('Weekly Usage');
  sheet.getRange('D2').setFontWeight('bold');
  sheet.getRange('D3:G3').setValues([['Week Start', 'Energy (kWh)', 'Spend', 'Sessions']]);
  sheet.getRange('D3:G3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('D4').setFormula(
    '=IFERROR(SORT(UNIQUE(FILTER(Sessions!Q2:Q,Sessions!Q2:Q<>""))),)'
  );
  sheet.getRange('E4').setFormula(
    '=IF(D4="",IFERROR(1/0),ARRAYFORMULA(IF(D4:D="",IFERROR(1/0),SUMIF(Sessions!Q2:Q,D4:D,Sessions!F2:F))))'
  );
  sheet.getRange('F4').setFormula(
    '=IF(D4="",IFERROR(1/0),ARRAYFORMULA(IF(D4:D="",IFERROR(1/0),SUMIF(Sessions!Q2:Q,D4:D,Sessions!K2:K))))'
  );
  sheet.getRange('G4').setFormula(
    '=IF(D4="",IFERROR(1/0),ARRAYFORMULA(IF(D4:D="",IFERROR(1/0),COUNTIF(Sessions!Q2:Q,D4:D))))'
  );

  // Session progression. Columns I-N are reserved for this spill only.
  sheet.getRange('I2').setValue('Session Progression');
  sheet.getRange('I2').setFontWeight('bold');
  sheet.getRange('I3:N3').setValues([['Date', 'Energy (kWh)', 'Total Cost', 'Cost per kWh', 'Cumulative Spend', 'Cumulative Energy']]);
  sheet.getRange('I3:N3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('I4').setFormula('=IFERROR(FILTER(Sessions!D2:D,Sessions!A2:A<>""),)');
  sheet.getRange('J4').setFormula('=IFERROR(FILTER(Sessions!F2:F,Sessions!A2:A<>""),)');
  sheet.getRange('K4').setFormula('=IFERROR(FILTER(Sessions!K2:K,Sessions!A2:A<>""),)');
  sheet.getRange('L4').setFormula('=IFERROR(ARRAYFORMULA(IF(I4:I="",IFERROR(1/0),IF(J4:J=0,IFERROR(1/0),K4:K/J4:J))),)');
  sheet.getRange('M4').setFormula('=IFERROR(ARRAYFORMULA(IF(I4:I="",IFERROR(1/0),SUMIF(ROW(K4:K),"<="&ROW(K4:K),K4:K))),)');
  sheet.getRange('N4').setFormula('=IFERROR(ARRAYFORMULA(IF(I4:I="",IFERROR(1/0),SUMIF(ROW(J4:J),"<="&ROW(J4:J),J4:J))),)');

  // Odometer-based efficiency series. Columns P-V are reserved for this spill only.
  sheet.getRange('P2').setValue('Efficiency Over Time');
  sheet.getRange('P2').setFontWeight('bold');
  sheet.getRange('P3:V3').setValues([['Date', 'Odometer (km)', 'Distance (km)', 'Spend to Date', 'Cost per km', 'Rated @ Target', 'Rated @ 100%']]);
  sheet.getRange('P3:V3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('P4').setFormula('=IFERROR(FILTER(Odometer!B2:B,Odometer!C2:C<>""),)');
  sheet.getRange('Q4').setFormula('=IFERROR(FILTER(Odometer!C2:C,Odometer!C2:C<>""),)');
  sheet.getRange('R4').setFormula('=IFERROR(ARRAYFORMULA(IF(Q4:Q="",IFERROR(1/0),Q4:Q-MIN(FILTER(Odometer!C2:C,Odometer!C2:C<>"")))),IFERROR(1/0))');
  sheet.getRange('S4').setFormula(
    '=IF(COUNT(Odometer!B2:B)=0,IFERROR(1/0),IFERROR(BYROW(P4:P120,LAMBDA(dt,IF(dt="",IFERROR(1/0),SUMIFS(Sessions!K2:K,Sessions!D2:D,">="&MIN(Odometer!B2:B),Sessions!D2:D,"<="&dt)))),IFERROR(1/0)))'
  );
  sheet.getRange('T4').setFormula('=IFERROR(ARRAYFORMULA(IF(P4:P="",IFERROR(1/0),IF(NOT(ISNUMBER(R4:R)),IFERROR(1/0),IF(R4:R=0,IFERROR(1/0),S4:S/R4:R)))),)');
  sheet.getRange('U4').setFormula(
    '=IFERROR(ARRAYFORMULA(IF(FILTER(Odometer!G2:G,Odometer!C2:C<>"")="",IFERROR(1/0),IF(FILTER(Odometer!G2:G,Odometer!C2:C<>"")<=0,IFERROR(1/0),FILTER(Odometer!G2:G,Odometer!C2:C<>"")*B12/100))),)'
  );
  sheet.getRange('V4').setFormula(
    '=IFERROR(ARRAYFORMULA(IF(FILTER(Odometer!G2:G,Odometer!C2:C<>"")="",IFERROR(1/0),IF(FILTER(Odometer!G2:G,Odometer!C2:C<>"")<=0,IFERROR(1/0),FILTER(Odometer!G2:G,Odometer!C2:C<>"")))),)'
  );

  // Monthly summary. Columns X-AE are reserved for this spill only.
  sheet.getRange('X2').setValue('Monthly Summary');
  sheet.getRange('X2').setFontWeight('bold');
  sheet.getRange('X3:AE3').setValues([[
    'Month', 'Sessions', 'Energy (kWh)', 'Total Spend', 'Avg $/kWh', 'Distance (km)', 'Avg $/km', 'Efficiency (kWh/100 km)'
  ]]);
  sheet.getRange('X3:AE3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('X4').setFormula(
    '=IFERROR(SORT(UNIQUE(FILTER(Sessions!R2:R,Sessions!R2:R<>""))),)'
  );
  sheet.getRange('Y4').setFormula(
    '=IF(X4="","",ARRAYFORMULA(IF(X4:X="","",COUNTIF(Sessions!R2:R,X4:X))))'
  );
  sheet.getRange('Z4').setFormula(
    '=IF(X4="","",ARRAYFORMULA(IF(X4:X="","",SUMIF(Sessions!R2:R,X4:X,Sessions!F2:F))))'
  );
  sheet.getRange('AA4').setFormula(
    '=IF(X4="","",ARRAYFORMULA(IF(X4:X="","",SUMIF(Sessions!R2:R,X4:X,Sessions!K2:K))))'
  );
  sheet.getRange('AB4').setFormula(
    '=IFERROR(ARRAYFORMULA(IF(X4:X="","",IF(Z4:Z=0,"",AA4:AA/Z4:Z))),)'
  );
  sheet.getRange('AC4').setFormula(
    '=IF(X4="",IFERROR(1/0),BYROW(X4:X87,LAMBDA(m,IF(m="",IFERROR(1/0),IFERROR(LET(maxIn,MAXIFS(Odometer!C:C,Odometer!B:B,">="&m,Odometer!B:B,"<"&EDATE(m,1),Odometer!C:C,">0"),minIn,MINIFS(Odometer!C:C,Odometer!B:B,">="&m,Odometer!B:B,"<"&EDATE(m,1),Odometer!C:C,">0"),prior,IF(COUNTIFS(Odometer!B:B,"<"&m,Odometer!C:C,">0")=0,minIn,MAXIFS(Odometer!C:C,Odometer!B:B,"<"&m,Odometer!C:C,">0")),dist,maxIn-prior,IF(OR(maxIn<=0,dist<=0),1/0,dist)),1/0)))))'
  );
  sheet.getRange('AD4').setFormula(
    '=IFERROR(ARRAYFORMULA(IF(X4:X="","",IF(NOT(ISNUMBER(AC4:AC)),"",IF(AC4:AC<=0,"",AA4:AA/AC4:AC)))),"")'
  );
  sheet.getRange('AE4').setFormula(
    '=IFERROR(ARRAYFORMULA(IF(X4:X="","",IF(NOT(ISNUMBER(AC4:AC)),"",IF(AC4:AC<=0,"",Z4:Z/AC4:AC*100)))),"")'
  );

  // Top stations grouped by Station Name only. Columns AG-AK reserved.
  sheet.getRange('AG2').setValue('Top Stations');
  sheet.getRange('AG2').setFontWeight('bold');
  sheet.getRange('AG3:AK3').setValues([['Station Name', 'Sessions', 'Energy (kWh)', 'Total Spend', 'Avg $/kWh']]);
  sheet.getRange('AG3:AK3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('AG4').setFormula(
    '=IFERROR(QUERY(Sessions!A2:P,"select M, count(A), sum(F), sum(K) where M is not null and M <> \'\' group by M order by sum(K) desc limit 10 label M \'\', count(A) \'\', sum(F) \'\', sum(K) \'\'",0),)'
  );
  sheet.getRange('AK4').setFormula(
    '=IFERROR(ARRAYFORMULA(IF(AG4:AG13="","",IF(AI4:AI13=0,"",AJ4:AJ13/AI4:AI13))),)'
  );

  // Battery health trend. Columns AM-AR reserved.
  sheet.getRange('AM2').setValue('Battery Health');
  sheet.getRange('AM2').setFontWeight('bold');
  sheet.getRange('AM3:AR3').setValues([[
    'Date', 'Odometer (km)', 'Usable Pack (kWh)', 'Rolling Pack (kWh)', 'Range at 100% (km)', 'Rolling Range (km)'
  ]]);
  sheet.getRange('AM3:AR3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('AM4').setFormula(
    '=IFERROR(FILTER(Odometer!B2:B,(Odometer!H2:H<>"")+(Odometer!G2:G<>"")),)'
  );
  sheet.getRange('AN4').setFormula(
    '=IFERROR(FILTER(Odometer!C2:C,(Odometer!H2:H<>"")+(Odometer!G2:G<>"")),)'
  );
  sheet.getRange('AO4').setFormula(
    '=IFERROR(FILTER(Odometer!H2:H,(Odometer!H2:H<>"")+(Odometer!G2:G<>"")),)'
  );
  sheet.getRange('AQ4').setFormula(
    '=IFERROR(FILTER(Odometer!G2:G,(Odometer!H2:H<>"")+(Odometer!G2:G<>"")),)'
  );
  writeBoundedRollingAverages_(sheet, 'AO', 'AP', 4, 200);
  writeBoundedRollingAverages_(sheet, 'AQ', 'AR', 4, 200);

  // Real-world range series aligned to Efficiency Over Time dates. Columns AT-AU reserved.
  // SUMIFS does not expand inside ARRAYFORMULA, so each snapshot uses BYROW.
  sheet.getRange('AT2').setValue('Real-World Range');
  sheet.getRange('AT2').setFontWeight('bold');
  sheet.getRange('AT3:AU3').setValues([['Real-World Range at Target (km)', 'Real-World Range at 100% (km)']]);
  sheet.getRange('AT3:AU3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('AU4').setFormula(
    '=IF(COUNT(Odometer!B2:B)=0,IFERROR(1/0),IFERROR(BYROW(SEQUENCE(117),LAMBDA(i,IF(INDEX(P4:P120,i)="",IFERROR(1/0),IFERROR(LET(dt,INDEX(P4:P120,i),dist,INDEX(R4:R120,i),batt,INDEX(FILTER(Odometer!D2:D,Odometer!C2:C<>""),i),packRaw,INDEX(FILTER(Odometer!H2:H,Odometer!C2:C<>""),i),pack,IF(ISNUMBER(packRaw),packRaw,B16),billed,SUMIFS(Sessions!F2:F,Sessions!D2:D,">="&MIN(Odometer!B2:B),Sessions!D2:D,"<="&dt),delta,IF(OR(NOT(ISNUMBER(B33)),NOT(ISNUMBER(batt)),NOT(ISNUMBER(pack))),0,(IF(B33>1,B33/100,B33)-IF(batt>1,batt/100,batt))*pack),energy,billed+delta,IF(OR(NOT(ISNUMBER(dist)),dist<=0,energy<=0,NOT(ISNUMBER(pack)),pack<=0),1/0,pack/(energy/dist))),1/0)))),IFERROR(1/0)))'
  );
  sheet.getRange('AT4').setFormula(
    '=IFERROR(BYROW(AU4:AU120,LAMBDA(rng,IF(NOT(ISNUMBER(rng)),IFERROR(1/0),rng*B12/100))),IFERROR(1/0))'
  );

  // Last 12 monthly rows for Dashboard bar charts. Columns AW-AZ reserved.
  sheet.getRange('AW2').setValue('Monthly Chart (Last 12)');
  sheet.getRange('AW2').setFontWeight('bold');
  sheet.getRange('AW3:AZ3').setValues([['Month', 'Energy (kWh)', 'Spend ($)', 'Distance (km)']]);
  sheet.getRange('AW3:AZ3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('AW4').setFormula(
    '=IFERROR(SORT(ARRAY_CONSTRAIN(SORT(FILTER(HSTACK(X4:X87,Z4:Z87,AA4:AA87,AC4:AC87),X4:X87<>""),1,FALSE),12,4),1,TRUE),)'
  );

  // Parked-drain pair samples. Columns BB-BC reserved.
  // Consecutive Odometer rows qualify when km is unchanged (0.1 km) and battery % fell.
  sheet.getRange('BB2').setValue('Parked Drain Pairs');
  sheet.getRange('BB2').setFontWeight('bold');
  sheet.getRange('BB3:BC3').setValues([['Parked Hours', 'Battery Drop %']]);
  sheet.getRange('BB3:BC3').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('BB4').setFormula(parkedDrainPairFormula_('hours'));
  sheet.getRange('BC4').setFormula(parkedDrainPairFormula_('drop'));

  applyMetricsNumberFormats_(sheet);
  sheet.setColumnWidth(1, 240);
  sheet.setColumnWidth(2, 140);
}

function odometerTimestampExpr_(cell) {
  return 'IF(' + cell + '="","",IF(ISNUMBER(' + cell + '),' + cell +
    ',IFERROR(DATEVALUE(LEFT(' + cell + ',10))+IFERROR(TIMEVALUE(MID(SUBSTITUTE(SUBSTITUTE(' + cell +
    ',"T"," "),"Z",""),12,8)),0),IFERROR(DATEVALUE(' + cell + '),""))))';
}

function odometerParsedTimestampExpr_(tsCell, dateCell) {
  return 'IF(AND(LEN(' + tsCell + '&"")=0,LEN(' + dateCell + '&"")=0),"",' +
    'IF(LEN(' + tsCell + '&"")=0,' + odometerTimestampExpr_(dateCell) + ',' +
    odometerTimestampExpr_(tsCell) + '))';
}

function odometerParsedTimesFormula_() {
  return 'MAP(Odometer!A2:A,Odometer!B2:B,LAMBDA(ts,dt,' +
    odometerParsedTimestampExpr_('ts', 'dt') + '))';
}

function odometerChronologicalValueFormula_(fieldA1, latest) {
  var times = odometerParsedTimesFormula_();
  var order = latest ? 'FALSE' : 'TRUE';
  return 'INDEX(SORT(FILTER(HSTACK(' + times + ',' + fieldA1 + '),' +
    fieldA1 + '<>"",' + times + '<>""),1,' + order + '),1,2)';
}

function odometerChronologicalBatteryFormula_(latest) {
  var times = odometerParsedTimesFormula_();
  var order = latest ? 'FALSE' : 'TRUE';
  return 'INDEX(SORT(FILTER(HSTACK(' + times + ',Odometer!D2:D),Odometer!C2:C<>"",Odometer!D2:D<>"",' +
    times + '<>""),1,' + order + '),1,2)';
}

function parkedDrainPairFormula_(kind) {
  var valueExpr = kind === 'drop' ? 'p1-p2' : '(t2-t1)*24';
  return '=IFERROR(BYROW(SEQUENCE(199),LAMBDA(i,IFERROR(LET(' +
    'ts1,INDEX(Odometer!A:A,i+1),' +
    'ts2,INDEX(Odometer!A:A,i+2),' +
    'km1,INDEX(Odometer!C:C,i+1),' +
    'km2,INDEX(Odometer!C:C,i+2),' +
    'b1,INDEX(Odometer!D:D,i+1),' +
    'b2,INDEX(Odometer!D:D,i+2),' +
    't1,IF(LEN(ts1&"")=0,' + odometerTimestampExpr_('INDEX(Odometer!B:B,i+1)') + ',' + odometerTimestampExpr_('ts1') + '),' +
    't2,IF(LEN(ts2&"")=0,' + odometerTimestampExpr_('INDEX(Odometer!B:B,i+2)') + ',' + odometerTimestampExpr_('ts2') + '),' +
    'p1,IF(LEN(b1&"")=0, "", IF(b1>1, b1, b1*100)),' +
    'p2,IF(LEN(b2&"")=0, "", IF(b2>1, b2, b2*100)),' +
    'IF(OR(ts1="",ts2="",LEN(km1&"")=0,LEN(km2&"")=0,t1="",t2="",p1="",p2="",ROUND(km1,1)<>ROUND(km2,1),p2>=p1,t2<=t1),IFERROR(1/0),' +
    valueExpr + ')' +
    '),IFERROR(1/0)))),IFERROR(1/0))';
}

function writeBoundedRollingAverages_(sheet, sourceCol, destCol, startRow, endRow) {
  var formulas = [];
  for (var row = startRow; row <= endRow; row++) {
    var windowStart = Math.max(startRow, row - 2);
    formulas.push([
      '=IF(' + sourceCol + row + '="",IFERROR(1/0),IFERROR(AVERAGE(' + sourceCol + windowStart + ':' + sourceCol + row + '),IFERROR(1/0)))'
    ]);
  }
  sheet.getRange(startRow, columnIndex_(destCol), formulas.length, 1).setFormulas(formulas);
}

function columnIndex_(letter) {
  var index = 0;
  var text = String(letter).toUpperCase();
  for (var i = 0; i < text.length; i++) {
    index = index * 26 + (text.charCodeAt(i) - 64);
  }
  return index;
}

function applyMetricsNumberFormats_(sheet) {
  sheet.getRange('B3').setNumberFormat('$#,##0.00');
  sheet.getRange('B4').setNumberFormat('0.00');
  sheet.getRange('B5').setNumberFormat('0.0');
  sheet.getRange('B6:B7').setNumberFormat('$#,##0.000');
  sheet.getRange('B8:B9').setNumberFormat('0.0');
  sheet.getRange('B10:B11').setNumberFormat('0');
  sheet.getRange('B12').setNumberFormat('0.0');
  sheet.getRange('B13').setNumberFormat('0.00');
  sheet.getRange('B14').setNumberFormat('$#,##0.00');
  sheet.getRange('B15').setNumberFormat('0.0%');
  sheet.getRange('B16').setNumberFormat('0.00');
  sheet.getRange('B17').setNumberFormat('$#,##0.00');
  sheet.getRange('B18').setNumberFormat('0.00');
  sheet.getRange('B19:B21').setNumberFormat('0.0');
  sheet.getRange('B22:B24').setNumberFormat('$#,##0.00');
  sheet.getRange('B25:B26').setNumberFormat('0.00');
  sheet.getRange('B27:B28').setNumberFormat('0');
  sheet.getRange('B29:B30').setNumberFormat('0.0');
  sheet.getRange('B31:B32').setNumberFormat('$#,##0.000');
  sheet.getRange('B33:B34').setNumberFormat('0.0');
  sheet.getRange('B35:B37').setNumberFormat('0.00');
  sheet.getRange('B38:B40').setNumberFormat('0.00');
  sheet.getRange('B41').setNumberFormat('0.00');
  sheet.getRange('B42').setNumberFormat('0.0');
  sheet.getRange('B43').setNumberFormat('0.0');
  sheet.getRange('BB4:BB').setNumberFormat('0.00');
  sheet.getRange('BC4:BC').setNumberFormat('0.00');

  sheet.getRange('D4:D').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('E4:E').setNumberFormat('0.00');
  sheet.getRange('F4:F').setNumberFormat('$#,##0.00');
  sheet.getRange('G4:G').setNumberFormat('0');

  sheet.getRange('I4:I').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('J4:J').setNumberFormat('0.00');
  sheet.getRange('K4:K').setNumberFormat('$#,##0.00');
  sheet.getRange('L4:L').setNumberFormat('$#,##0.000');
  sheet.getRange('M4:M').setNumberFormat('$#,##0.00');
  sheet.getRange('N4:N').setNumberFormat('0.00');

  sheet.getRange('P4:P').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('Q4:R').setNumberFormat('0.0');
  sheet.getRange('S4:S').setNumberFormat('$#,##0.00');
  sheet.getRange('T4:T').setNumberFormat('$#,##0.000');
  sheet.getRange('U4:V').setNumberFormat('0.0');

  sheet.getRange('X4:X').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('Y4:Y').setNumberFormat('0');
  sheet.getRange('Z4:Z').setNumberFormat('0.00');
  sheet.getRange('AA4:AA').setNumberFormat('$#,##0.00');
  sheet.getRange('AB4:AB').setNumberFormat('$#,##0.000');
  sheet.getRange('AC4:AC').setNumberFormat('0.0');
  sheet.getRange('AD4:AD').setNumberFormat('$#,##0.000');
  sheet.getRange('AE4:AE').setNumberFormat('0.00');

  sheet.getRange('AH4:AH').setNumberFormat('0');
  sheet.getRange('AI4:AI').setNumberFormat('0.00');
  sheet.getRange('AJ4:AJ').setNumberFormat('$#,##0.00');
  sheet.getRange('AK4:AK').setNumberFormat('$#,##0.000');

  sheet.getRange('AM4:AM').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('AN4:AN').setNumberFormat('0.0');
  sheet.getRange('AO4:AP').setNumberFormat('0.00');
  sheet.getRange('AQ4:AR').setNumberFormat('0.0');

  sheet.getRange('AT4:AU').setNumberFormat('0.0');
  sheet.getRange('AW4:AW').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('AX4:AX').setNumberFormat('0.00');
  sheet.getRange('AY4:AY').setNumberFormat('$#,##0.00');
  sheet.getRange('AZ4:AZ').setNumberFormat('0.0');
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
    normalizeOdometerTimestamp(snapshot.timestamp || snapshot.date || '') || '',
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
 * Latest stored odometer row, including battery %, for append comparisons.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @return {Object|null}
 */
function readLatestOdometerRow_(sheet) {
  if (!sheet) return null;
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var values = sheet.getRange(2, 1, last - 1, ODOMETER_HEADERS.length).getValues();
  return latestOdometerSnapshotFromRows(values);
}

/**
 * Append odometer snapshots only when km or battery % changed versus the latest row.
 * The first row on an empty tab is always written. Existing rows are never modified.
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
      return odometerDedupeKey(row);
    });
  }
  var fresh = filterNewOdometerSnapshots(snapshots, existingKeys);
  fresh = filterUnchangedOdometerSnapshots(fresh, readLatestOdometerRow_(sheet));
  if (!fresh.length) return 0;
  var start = Math.max(sheet.getLastRow() + 1, 2);
  sheet.getRange(start, 1, fresh.length, ODOMETER_HEADERS.length).setValues(fresh.map(odometerToRow_));
  sortOdometerSheet_(sheet);
  return fresh.length;
}

/**
 * Rewrite parseable Odometer timestamps as ISO UTC and sort rows by that instant.
 * Battery % values are left unchanged so 0..1 and 0..100 readings both survive.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 */
function normalizeAndSortOdometerSheet_(sheet) {
  if (!sheet) return;
  var last = sheet.getLastRow();
  if (last < 2) return;
  var range = sheet.getRange(2, 1, last - 1, ODOMETER_HEADERS.length);
  var values = range.getValues();
  values.forEach(function (row) {
    if (row[0] !== '' && row[0] !== null && row[0] !== undefined) {
      var normalized = normalizeOdometerTimestamp(row[0]);
      if (normalized) row[0] = normalized;
      return;
    }
    if (row[1] !== '' && row[1] !== null && row[1] !== undefined) {
      var fromDate = normalizeOdometerTimestamp(row[1]);
      if (fromDate) row[0] = fromDate;
    }
  });
  range.setValues(sortOdometerSnapshotsChronologically(values));
}

function sortOdometerSheet_(sheet) {
  if (!sheet) return;
  var last = sheet.getLastRow();
  if (last < 3) return;
  var range = sheet.getRange(2, 1, last - 1, ODOMETER_HEADERS.length);
  range.setValues(sortOdometerSnapshotsChronologically(range.getValues()));
}

/**
 * Remove exact-repeat odometer rows, keeping the earliest of each run.
 * Manual baseline rows are never removed. Safe to run more than once.
 * @return {{removed: number, kept: number}}
 */
function dedupeOdometerRows() {
  var ss = getSpreadsheet();
  if (typeof ensureSyncSheets_ === 'function') {
    ensureSyncSheets_(ss);
  }
  var sheet = ss.getSheetByName(SHEET_ODOMETER);
  var last = sheet ? sheet.getLastRow() : 0;
  var rows = last >= 2 ? sheet.getRange(2, 1, last - 1, ODOMETER_HEADERS.length).getValues() : [];
  var plan = planOdometerDedupe(rows);
  if (plan.removed && sheet) {
    sheet.getRange(2, 1, rows.length, ODOMETER_HEADERS.length).clearContent();
    if (plan.kept.length) {
      sheet.getRange(2, 1, plan.kept.length, ODOMETER_HEADERS.length).setValues(plan.kept);
    }
  }
  if (sheet) sortOdometerSheet_(sheet);
  if (typeof renderDashboard === 'function') {
    renderDashboard(ss);
  }
  var summary = 'Removed ' + plan.removed + ' duplicate odometer rows';
  if (typeof emitLog_ === 'function') {
    emitLog_({ spreadsheet: ss }, {
      level: 'INFO',
      source: 'sheet',
      event: 'odometer_dedupe',
      message: summary
    });
  }
  if (typeof Logger !== 'undefined') Logger.log(summary);
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(summary, 'Charging Summary', 8);
  } catch (err) {
    // Editor runs and triggers have no spreadsheet toast.
  }
  return { removed: plan.removed, kept: plan.kept.length };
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
