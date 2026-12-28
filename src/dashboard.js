/**
 * Dashboard tab: a web-style first page with KPI cards and usage charts.
 * Charts show overall usage and trends. They do not split Tesla vs ChargeHub.
 */

var DASHBOARD_HEADER_BG = '#0f172a';
var DASHBOARD_PAGE_BG = '#f8fafc';
var DASHBOARD_CARD_BG = '#ffffff';
var DASHBOARD_ACCENT = '#0369a1';
var DASHBOARD_MUTED = '#64748b';

function renderDashboard(ss) {
  ss = ss || getSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_DASHBOARD) || ss.insertSheet(SHEET_DASHBOARD, 0);
  var config = getConfig();
  var previousSync = '';
  try {
    previousSync = sheet.getRange('B3').getValue();
  } catch (err) {
    previousSync = '';
  }

  removeDashboardCharts_(sheet);
  sheet.setFrozenRows(0);
  sheet.setFrozenColumns(0);
  sheet.clear();
  sheet.setHiddenGridlines(true);
  sheet.getRange('A1:P160').setBackground(DASHBOARD_PAGE_BG);
  sheet.setRowHeights(1, 160, 24);

  for (var col = 1; col <= 16; col++) {
    sheet.setColumnWidth(col, 92);
  }

  // Header banner.
  sheet.getRange('A1:P2').merge();
  sheet.getRange('A1:P2')
    .setBackground(DASHBOARD_HEADER_BG)
    .setFontColor('#f8fafc')
    .setVerticalAlignment('middle')
    .setHorizontalAlignment('left');
  sheet.setRowHeight(1, 32);
  sheet.setRowHeight(2, 32);
  sheet.getRange('A1').setValue('Charging Summary');
  sheet.getRange('A1').setFontSize(22).setFontWeight('bold').setFontColor('#f8fafc');

  sheet.getRange('A3').setValue('Last synced');
  sheet.getRange('A3').setFontColor(DASHBOARD_MUTED).setBackground(DASHBOARD_PAGE_BG).setFontSize(10);
  sheet.getRange('B3').setBackground(DASHBOARD_PAGE_BG).setFontColor('#0f172a');
  if (previousSync) sheet.getRange('B3').setValue(previousSync);
  sheet.getRange('C3').setValue('Target charge limit %');
  sheet.getRange('C3').setFontColor(DASHBOARD_MUTED).setBackground(DASHBOARD_PAGE_BG).setFontSize(10);
  sheet.getRange('D3').setValue(config.targetChargeLimitPct).setBackground('#e0f2fe').setFontWeight('bold');

  var cards = [
    { range: 'A5:B7', label: 'Total Spent', formula: '=Metrics!B3', format: '$#,##0.00' },
    { range: 'C5:D7', label: 'Total Energy (kWh)', formula: '=Metrics!B4', format: '0.0' },
    { range: 'E5:F7', label: 'Distance Driven (km)', formula: '=Metrics!B5', format: '0.0' },
    { range: 'G5:H7', label: 'Avg Cost / km', formula: '=Metrics!B6', format: '$#,##0.000' },
    { range: 'A9:B11', label: 'Avg Cost / kWh', formula: '=Metrics!B7', format: '$#,##0.000' },
    { range: 'C9:D11', label: 'Est. Range at Target (km)', formula: '=Metrics!B8', format: '0' },
    { range: 'E9:F11', label: 'Est. Range at 100% (km)', formula: '=Metrics!B9', format: '0' },
    { range: 'G9:H11', label: 'Sessions & Locations', formula: '=Metrics!B10&" sessions · "&Metrics!B11&" locations"', format: '@' },
    { range: 'A13:B15', label: 'Efficiency (kWh/100 km)', formula: '=Metrics!B13', format: '0.00' },
    { range: 'C13:D15', label: 'Projected Month-end Spend', formula: '=Metrics!B14', format: '$#,##0.00' },
    { range: 'E13:F15', label: 'Battery Degradation', formula: '=Metrics!B15', format: '0.0%' },
    { range: 'G13:H15', label: 'Usable Pack (kWh)', formula: '=Metrics!B16', format: '0.00' }
  ];

  cards.forEach(function (card) {
    paintKpiCard_(sheet, card);
  });

  sheet.getRange('A5:H15').setFontFamily('Arial');

  paintMonthComparison_(sheet);
  paintSessionAverages_(sheet);
  paintMonthlySummary_(sheet);
  paintTopStations_(sheet);

  insertUsageCharts_(sheet);
  sheet.setTabColor('#0f172a');
}

function paintKpiCard_(sheet, card) {
  var range = sheet.getRange(card.range);
  range.merge();
  range.setBackground(DASHBOARD_CARD_BG);
  range.setBorder(true, true, true, true, false, false, '#e2e8f0', SpreadsheetApp.BorderStyle.SOLID);
  range.setVerticalAlignment('middle');
  range.setHorizontalAlignment('left');
  range.setWrap(true);

  var start = range.getCell(1, 1);
  var labelCell = sheet.getRange(start.getRow(), start.getColumn());
  var valueExpr = card.formula.replace(/^=/, '');
  if (card.format === '@') {
    labelCell.setFormula('=IFERROR("' + card.label + '"&CHAR(10)&' + valueExpr + ',"' + card.label + '")');
  } else {
    labelCell.setFormula(
      '=IFERROR("' + card.label + '"&CHAR(10)&TEXT(' + valueExpr + ',"' + card.format + '"),"' + card.label + '")'
    );
  }
  labelCell.setFontColor('#0f172a').setFontSize(12).setFontWeight('bold');
}

function paintSectionTitle_(sheet, a1, title) {
  sheet.getRange(a1).setValue(title).setFontWeight('bold').setFontSize(12).setFontColor('#0f172a').setBackground(DASHBOARD_PAGE_BG);
}

function paintMonthComparison_(sheet) {
  paintSectionTitle_(sheet, 'A17', 'This Month vs. Last Month');
  sheet.getRange('A18:D18').setValues([['Metric', 'This Month', 'Last Month', 'Change']]);
  sheet.getRange('A18:D18').setFontWeight('bold').setBackground('#e2e8f0');
  var rows = [
    ['Spend', '=Metrics!B23', '=Metrics!B24', '=IF(OR(B19="",C19=""),"",B19-C19)'],
    ['Energy (kWh)', '=Metrics!B25', '=Metrics!B26', '=IF(OR(B20="",C20=""),"",B20-C20)'],
    ['Sessions', '=Metrics!B27', '=Metrics!B28', '=IF(OR(B21="",C21=""),"",B21-C21)'],
    ['Distance (km)', '=Metrics!B29', '=Metrics!B30', '=IF(OR(B22="",C22=""),"",B22-C22)'],
    ['Avg $/km', '=Metrics!B31', '=Metrics!B32', '=IF(OR(B23="",C23=""),"",B23-C23)']
  ];
  sheet.getRange(19, 1, rows.length, 1).setValues(rows.map(function (row) { return [row[0]]; }));
  sheet.getRange(19, 2, rows.length, 3).setFormulas(rows.map(function (row) { return [row[1], row[2], row[3]]; }));
  sheet.getRange('B19:D19').setNumberFormat('$#,##0.00');
  sheet.getRange('B20:D20').setNumberFormat('0.00');
  sheet.getRange('B21:D21').setNumberFormat('0');
  sheet.getRange('B22:D22').setNumberFormat('0.0');
  sheet.getRange('B23:D23').setNumberFormat('$#,##0.000');
  sheet.getRange('A18:D23').setBackground(DASHBOARD_CARD_BG);
}

function paintSessionAverages_(sheet) {
  paintSectionTitle_(sheet, 'F17', 'Session Averages & Fees');
  sheet.getRange('F18:G18').setValues([['Metric', 'Value']]);
  sheet.getRange('F18:G18').setFontWeight('bold').setBackground('#e2e8f0');
  var rows = [
    ['Avg cost / session', '=Metrics!B17', '$#,##0.00'],
    ['Avg kWh / session', '=Metrics!B18', '0.00'],
    ['Avg duration (min)', '=Metrics!B19', '0.0'],
    ['Avg charging power (kW)', '=Metrics!B20', '0.00'],
    ['Total hours charging', '=Metrics!B21', '0.0'],
    ['Activation + idle fees', '=Metrics!B22', '$#,##0.00']
  ];
  sheet.getRange(19, 6, rows.length, 1).setValues(rows.map(function (row) { return [row[0]]; }));
  sheet.getRange(19, 7, rows.length, 1).setFormulas(rows.map(function (row) { return [row[1]]; }));
  for (var i = 0; i < rows.length; i++) {
    sheet.getRange(19 + i, 7).setNumberFormat(rows[i][2]);
  }
  sheet.getRange('F18:G24').setBackground(DASHBOARD_CARD_BG);
}

function paintMonthlySummary_(sheet) {
  paintSectionTitle_(sheet, 'A26', 'Monthly Summary');
  sheet.getRange('A27:H27').setValues([[
    'Month', 'Sessions', 'Energy (kWh)', 'Total Spend', 'Avg $/kWh', 'Distance (km)', 'Avg $/km', 'Efficiency (kWh/100 km)'
  ]]);
  sheet.getRange('A27:H27').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('A28').setFormula('=IFERROR(Metrics!X4:AE87,"")');
  sheet.getRange('A28:A87').setNumberFormat('yyyy-mm-dd');
  sheet.getRange('B28:B87').setNumberFormat('0');
  sheet.getRange('C28:C87').setNumberFormat('0.00');
  sheet.getRange('D28:D87').setNumberFormat('$#,##0.00');
  sheet.getRange('E28:E87').setNumberFormat('$#,##0.000');
  sheet.getRange('F28:F87').setNumberFormat('0.0');
  sheet.getRange('G28:G87').setNumberFormat('$#,##0.000');
  sheet.getRange('H28:H87').setNumberFormat('0.00');
}

function paintTopStations_(sheet) {
  paintSectionTitle_(sheet, 'J26', 'Top Stations by Energy & Cost');
  sheet.getRange('J27:N27').setValues([['Station Name', 'Sessions', 'Energy (kWh)', 'Total Spend', 'Avg $/kWh']]);
  sheet.getRange('J27:N27').setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange('J28').setFormula('=IFERROR(Metrics!AG4:AK13,"")');
  sheet.getRange('K28:K37').setNumberFormat('0');
  sheet.getRange('L28:L37').setNumberFormat('0.00');
  sheet.getRange('M28:M37').setNumberFormat('$#,##0.00');
  sheet.getRange('N28:N37').setNumberFormat('$#,##0.000');
}

function removeDashboardCharts_(sheet) {
  var charts = sheet.getCharts();
  for (var i = 0; i < charts.length; i++) {
    sheet.removeChart(charts[i]);
  }
}

function insertUsageCharts_(dashboard) {
  var metrics = dashboard.getParent().getSheetByName(SHEET_METRICS);
  if (!metrics) return;

  var specs = [
    {
      title: 'Weekly Energy Usage (kWh)',
      type: Charts.ChartType.COLUMN,
      ranges: ['D3:E80'],
      row: 90,
      col: 1
    },
    {
      title: 'Cost per kWh Over Time ($/kWh)',
      type: Charts.ChartType.LINE,
      ranges: ['I3:I80', 'L3:L80'],
      row: 90,
      col: 8
    },
    {
      title: 'Cost per km Over Time ($/km)',
      type: Charts.ChartType.LINE,
      ranges: ['P3:P120', 'T3:T120'],
      row: 106,
      col: 1
    },
    {
      title: 'Estimated Range Over Time (km)',
      type: Charts.ChartType.LINE,
      ranges: ['P3:P120', 'U3:V120'],
      row: 106,
      col: 8
    },
    {
      title: 'Cumulative Spend ($) & Energy (kWh)',
      type: Charts.ChartType.LINE,
      ranges: ['I3:I80', 'M3:N80'],
      row: 122,
      col: 1
    },
    {
      title: 'Odometer Progression (km)',
      type: Charts.ChartType.LINE,
      ranges: ['P3:Q120'],
      row: 122,
      col: 8
    },
    {
      title: 'Battery Health Trend',
      type: Charts.ChartType.LINE,
      ranges: ['AM3:AM120', 'AP3:AP120', 'AR3:AR120'],
      row: 138,
      col: 1
    }
  ];

  specs.forEach(function (spec) {
    var builder = dashboard.newChart()
      .setChartType(spec.type)
      .setPosition(spec.row, spec.col, 8, 8)
      .setOption('title', spec.title)
      .setOption('legend', { position: 'bottom' })
      .setOption('width', 520)
      .setOption('height', 280)
      .setOption('backgroundColor', '#ffffff')
      .setOption('chartArea', { left: 60, top: 40, width: '80%', height: '70%' })
      .setNumHeaders(1);

    spec.ranges.forEach(function (a1) {
      builder.addRange(metrics.getRange(a1));
    });
    dashboard.insertChart(builder.build());
  });
}
