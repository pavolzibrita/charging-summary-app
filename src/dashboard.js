/**
 * Dashboard tab: a web-style first page with KPI cards and usage charts.
 * Charts show overall usage and trends. They do not split Tesla vs ChargeHub.
 */

var DASHBOARD_HEADER_BG = '#0f172a';
var DASHBOARD_PAGE_BG = '#f8fafc';
var DASHBOARD_CARD_BG = '#ffffff';
var DASHBOARD_ACCENT = '#0369a1';
var DASHBOARD_MUTED = '#64748b';
var DASHBOARD_MONTHLY_ROWS = 12;
var DASHBOARD_TOP_STATION_ROWS = 10;
var DASHBOARD_KPI_LAST_ROW = 19;
var DASHBOARD_CHART_START_ROW = 21;
var DASHBOARD_CHART_ROW_SPAN = 14;
var DASHBOARD_CHART_BLOCK_COUNT = 4;
var DASHBOARD_WEEKLY_MAX_ROWS = 80;
var DASHBOARD_SESSION_MAX_ROWS = 80;
var DASHBOARD_ODOMETER_MAX_ROWS = 120;
var DASHBOARD_BATTERY_MAX_ROWS = 120;
var DASHBOARD_MONTHLY_CHART_MAX_ROWS = 12;
var DASHBOARD_MONTHLY_CHART_DOMAIN_COL = 49;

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
  var pageRows = dashboardPageRowCount_();
  sheet.getRange(1, 1, pageRows, 16).setBackground(DASHBOARD_PAGE_BG);
  sheet.setRowHeights(1, pageRows, 24);
  sheet.setRowHeights(5, 15, 26);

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
  paintTeslaConnectionStatus_(sheet, config);

  var cards = [
    { range: 'A5:B7', label: 'Total Spent', formula: '=Metrics!B3', format: '$#,##0.00' },
    { range: 'C5:D7', label: 'Total Energy (kWh)', formula: '=Metrics!B4', format: '0.0' },
    { range: 'E5:F7', label: 'Distance Driven (km)', formula: '=Metrics!B5', format: '0.0' },
    { range: 'G5:H7', label: 'Avg Cost / km', formula: '=Metrics!B6', format: '$#,##0.000' },
    { range: 'A9:B11', label: 'Avg Cost / kWh', formula: '=Metrics!B7', format: '$#,##0.000' },
    {
      range: 'C9:D11',
      label: 'Tesla Rated Range @ 80%',
      formula: '=Metrics!B8',
      format: '0',
      subtitleFormula: '"@ 100%: "&TEXT(Metrics!B9,"0")&" km"'
    },
    {
      range: 'E9:F11',
      label: 'Real-World Range @ 80%',
      formula: '=Metrics!B40',
      format: '0',
      subtitleFormula: 'IF(ISNUMBER(Metrics!B39),"@ 100%: "&TEXT(Metrics!B39,"0")&" km","")&IF(ISNUMBER(Metrics!B38),IF(ISNUMBER(Metrics!B39)," · ","")&TEXT(Metrics!B38,"0.00")&" kWh/100 km","")'
    },
    { range: 'G9:H11', label: 'Sessions & Locations', formula: '=Metrics!B10&" sessions · "&Metrics!B11&" locations"', format: '@' },
    { range: 'A13:B15', label: 'Billed Efficiency (kWh/100 km)', formula: '=Metrics!B13', format: '0.00' },
    { range: 'C13:D15', label: 'Projected Month-end Spend', formula: '=Metrics!B14', format: '$#,##0.00' },
    { range: 'E13:F15', label: 'Battery Degradation', formula: '=Metrics!B15', format: '0.0%' },
    { range: 'G13:H15', label: 'Usable Pack (kWh)', formula: '=Metrics!B16', format: '0.00' },
    {
      range: 'A17:B19',
      label: 'Parked Drain (%/day)',
      formula: '=Metrics!B41',
      format: '0.00',
      blankText: '—',
      subtitleFormula: 'IF(ISNUMBER(Metrics!B41),IF(ISNUMBER(Metrics!B42),TEXT(Metrics!B42,"0.0")&" km/day · ","")&IF(ISNUMBER(Metrics!B43),TEXT(Metrics!B43,"0")&" h parked",""),"—")'
    }
  ];

  cards.forEach(function (card) {
    paintKpiCard_(sheet, card);
  });

  sheet.getRange('A5:H19').setFontFamily('Arial');

  SpreadsheetApp.flush();
  insertUsageCharts_(sheet);
  paintMonthComparison_(sheet);
  paintSessionAverages_(sheet);
  paintMonthlySummary_(sheet);
  paintTopStations_(sheet);
  sheet.setTabColor('#0f172a');
}

function paintTeslaConnectionStatus_(sheet, config) {
  sheet.getRange('E3').setValue('Tesla').setFontColor(DASHBOARD_MUTED).setBackground(DASHBOARD_PAGE_BG).setFontSize(10);
  var statusCell = sheet.getRange('F3');
  statusCell.setBackground(DASHBOARD_PAGE_BG).setFontWeight('bold');
  statusCell.clearContent();
  if (!config || !config.teslaEnabled) {
    statusCell.setValue('Off').setFontColor(DASHBOARD_MUTED);
    return;
  }
  var status = typeof teslaConnectionStatus_ === 'function'
    ? teslaConnectionStatus_(config)
    : { ok: true, label: 'Connected', reconnectUrl: '' };
  if (status.ok) {
    statusCell.setValue('Connected').setFontColor('#047857');
    return;
  }
  statusCell.setFontColor('#b45309');
  if (status.reconnectUrl) {
    var safeUrl = String(status.reconnectUrl).replace(/"/g, '');
    statusCell.setFormula('=HYPERLINK("' + safeUrl + '","Reconnect Tesla")');
    return;
  }
  statusCell.setValue('Needs reconnect');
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
    var valueText = card.blankText
      ? 'IF(NOT(ISNUMBER(' + valueExpr + ')),"' + card.blankText + '",TEXT(' + valueExpr + ',"' + card.format + '"))'
      : 'TEXT(' + valueExpr + ',"' + card.format + '")';
    var formula = '=IFERROR("' + card.label + '"&CHAR(10)&' + valueText;
    if (card.subtitleFormula) {
      formula += '&CHAR(10)&' + card.subtitleFormula;
    }
    formula += ',"' + card.label + '")';
    labelCell.setFormula(formula);
  }
  labelCell.setFontColor('#0f172a').setFontSize(11).setFontWeight('bold');
}

function paintSectionTitle_(sheet, a1, title) {
  sheet.getRange(a1).setValue(title).setFontWeight('bold').setFontSize(12).setFontColor('#0f172a').setBackground(DASHBOARD_PAGE_BG);
}

function dashboardChartEndRow_() {
  return DASHBOARD_CHART_START_ROW + (DASHBOARD_CHART_ROW_SPAN * DASHBOARD_CHART_BLOCK_COUNT) - 1;
}

function dashboardMomTitleRow_() {
  return dashboardChartEndRow_() + 2;
}

function dashboardMonthlyTitleRow_() {
  return dashboardMomTitleRow_() + 9;
}

function dashboardPageRowCount_() {
  return dashboardMonthlyTitleRow_() + 1 + DASHBOARD_MONTHLY_ROWS + 8;
}

function paintMonthComparison_(sheet) {
  var titleRow = dashboardMomTitleRow_();
  var headerRow = titleRow + 1;
  var firstDataRow = titleRow + 2;
  paintSectionTitle_(sheet, 'A' + titleRow, 'This Month vs. Last Month');
  sheet.getRange(headerRow, 1, 1, 4).setValues([['Metric', 'This Month', 'Last Month', 'Change']]);
  sheet.getRange(headerRow, 1, 1, 4).setFontWeight('bold').setBackground('#e2e8f0');
  var rows = [
    ['Spend', '=Metrics!B23', '=Metrics!B24', '$#,##0.00'],
    ['Energy (kWh)', '=Metrics!B25', '=Metrics!B26', '0.00'],
    ['Sessions', '=Metrics!B27', '=Metrics!B28', '0'],
    ['Distance (km)', '=Metrics!B29', '=Metrics!B30', '0.0'],
    ['Avg $/km', '=Metrics!B31', '=Metrics!B32', '$#,##0.000']
  ];
  sheet.getRange(firstDataRow, 1, rows.length, 1).setValues(rows.map(function (row) { return [row[0]]; }));
  sheet.getRange(firstDataRow, 2, rows.length, 3).setFormulas(rows.map(function (row, index) {
    var dataRow = firstDataRow + index;
    return [row[1], row[2], '=IF(OR(B' + dataRow + '="",C' + dataRow + '=""),"",B' + dataRow + '-C' + dataRow + ')'];
  }));
  for (var i = 0; i < rows.length; i++) {
    sheet.getRange(firstDataRow + i, 2, 1, 3).setNumberFormat(rows[i][3]);
  }
  sheet.getRange(headerRow, 1, rows.length + 1, 4).setBackground(DASHBOARD_CARD_BG);
  sheet.getRange(headerRow, 1, 1, 4).setBackground('#e2e8f0');
}

function paintSessionAverages_(sheet) {
  var titleRow = dashboardMomTitleRow_();
  var headerRow = titleRow + 1;
  var firstDataRow = titleRow + 2;
  paintSectionTitle_(sheet, 'F' + titleRow, 'Session Averages & Fees');
  sheet.getRange(headerRow, 6, 1, 2).setValues([['Metric', 'Value']]);
  sheet.getRange(headerRow, 6, 1, 2).setFontWeight('bold').setBackground('#e2e8f0');
  var rows = [
    ['Avg cost / session', '=Metrics!B17', '$#,##0.00'],
    ['Avg kWh / session', '=Metrics!B18', '0.00'],
    ['Avg duration (min)', '=Metrics!B19', '0.0'],
    ['Avg charging power (kW)', '=Metrics!B20', '0.00'],
    ['Total hours charging', '=Metrics!B21', '0.0'],
    ['Activation + idle fees', '=Metrics!B22', '$#,##0.00']
  ];
  sheet.getRange(firstDataRow, 6, rows.length, 1).setValues(rows.map(function (row) { return [row[0]]; }));
  sheet.getRange(firstDataRow, 7, rows.length, 1).setFormulas(rows.map(function (row) { return [row[1]]; }));
  for (var i = 0; i < rows.length; i++) {
    sheet.getRange(firstDataRow + i, 7).setNumberFormat(rows[i][2]);
  }
  sheet.getRange(headerRow, 6, rows.length + 1, 2).setBackground(DASHBOARD_CARD_BG);
  sheet.getRange(headerRow, 6, 1, 2).setBackground('#e2e8f0');
}

function paintMonthlySummary_(sheet) {
  var titleRow = dashboardMonthlyTitleRow_();
  var headerRow = titleRow + 1;
  var firstDataRow = titleRow + 2;
  var lastDataRow = firstDataRow + DASHBOARD_MONTHLY_ROWS - 1;
  paintSectionTitle_(sheet, 'A' + titleRow, 'Monthly Summary');
  sheet.getRange(headerRow, 1, 1, 8).setValues([[
    'Month', 'Sessions', 'Energy (kWh)', 'Total Spend', 'Avg $/kWh', 'Distance (km)', 'Avg $/km', 'Efficiency (kWh/100 km)'
  ]]);
  sheet.getRange(headerRow, 1, 1, 8).setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange(firstDataRow, 1).setFormula(
    '=IFERROR(ARRAYFORMULA(IFERROR(ARRAY_CONSTRAIN(SORT(FILTER(Metrics!X4:AE,Metrics!X4:X<>""),1,FALSE),12,8),"")),"")'
  );
  sheet.getRange(firstDataRow, 1, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('yyyy-mm-dd');
  sheet.getRange(firstDataRow, 2, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('0');
  sheet.getRange(firstDataRow, 3, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('0.00');
  sheet.getRange(firstDataRow, 4, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('$#,##0.00');
  sheet.getRange(firstDataRow, 5, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('$#,##0.000');
  sheet.getRange(firstDataRow, 6, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('0.0');
  sheet.getRange(firstDataRow, 7, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('$#,##0.000');
  sheet.getRange(firstDataRow, 8, DASHBOARD_MONTHLY_ROWS, 1).setNumberFormat('0.00');
  sheet.getRange(headerRow, 1, lastDataRow - headerRow + 1, 8).setBackground(DASHBOARD_CARD_BG);
  sheet.getRange(headerRow, 1, 1, 8).setBackground('#e2e8f0');
}

function paintTopStations_(sheet) {
  var titleRow = dashboardMonthlyTitleRow_();
  var headerRow = titleRow + 1;
  var firstDataRow = titleRow + 2;
  paintSectionTitle_(sheet, 'J' + titleRow, 'Top Stations by Energy & Cost');
  sheet.getRange(headerRow, 10, 1, 5).setValues([['Station Name', 'Sessions', 'Energy (kWh)', 'Total Spend', 'Avg $/kWh']]);
  sheet.getRange(headerRow, 10, 1, 5).setFontWeight('bold').setBackground('#e2e8f0');
  sheet.getRange(firstDataRow, 10).setFormula('=IFERROR(Metrics!AG4:AK13,"")');
  sheet.getRange(firstDataRow, 11, DASHBOARD_TOP_STATION_ROWS, 1).setNumberFormat('0');
  sheet.getRange(firstDataRow, 12, DASHBOARD_TOP_STATION_ROWS, 1).setNumberFormat('0.00');
  sheet.getRange(firstDataRow, 13, DASHBOARD_TOP_STATION_ROWS, 1).setNumberFormat('$#,##0.00');
  sheet.getRange(firstDataRow, 14, DASHBOARD_TOP_STATION_ROWS, 1).setNumberFormat('$#,##0.000');
  sheet.getRange(headerRow, 10, DASHBOARD_TOP_STATION_ROWS + 1, 5).setBackground(DASHBOARD_CARD_BG);
  sheet.getRange(headerRow, 10, 1, 5).setBackground('#e2e8f0');
}

function removeDashboardCharts_(sheet) {
  var charts = sheet.getCharts();
  for (var i = 0; i < charts.length; i++) {
    sheet.removeChart(charts[i]);
  }
}

function isChartDataValue_(value) {
  if (value === '' || value === null || value === undefined) return false;
  if (typeof value === 'string') {
    var text = value.replace(/^\s+|\s+$/g, '');
    if (!text) return false;
    if (text.charAt(0) === '#') return false;
  }
  return true;
}

function lastChartDataRow_(values, startRow) {
  startRow = startRow || 4;
  var last = startRow;
  if (!values || !values.length) return last;
  for (var i = 0; i < values.length; i++) {
    var cell = values[i];
    var value = cell && cell.length ? cell[0] : cell;
    if (isChartDataValue_(value)) last = startRow + i;
  }
  return last;
}

function metricsLastChartRow_(metrics, domainCol, maxRows) {
  var values = metrics.getRange(4, domainCol, maxRows, 1).getValues();
  return lastChartDataRow_(values, 4);
}

function chartRangeA1_(startCol, endCol, lastRow) {
  return startCol + '3:' + endCol + lastRow;
}

function insertUsageCharts_(dashboard) {
  var metrics = dashboard.getParent().getSheetByName(SHEET_METRICS);
  if (!metrics) return;

  SpreadsheetApp.flush();

  var weeklyLast = metricsLastChartRow_(metrics, 4, DASHBOARD_WEEKLY_MAX_ROWS);
  var sessionLast = metricsLastChartRow_(metrics, 9, DASHBOARD_SESSION_MAX_ROWS);
  var odometerLast = metricsLastChartRow_(metrics, 16, DASHBOARD_ODOMETER_MAX_ROWS);
  var batteryLast = metricsLastChartRow_(metrics, 39, DASHBOARD_BATTERY_MAX_ROWS);
  var monthlyChartLast = metricsLastChartRow_(
    metrics,
    DASHBOARD_MONTHLY_CHART_DOMAIN_COL,
    DASHBOARD_MONTHLY_CHART_MAX_ROWS
  );
  var chartStartRow = DASHBOARD_CHART_START_ROW;

  var specs = [
    {
      title: 'Weekly Energy Usage (kWh)',
      type: Charts.ChartType.COLUMN,
      ranges: [chartRangeA1_('D', 'E', weeklyLast)],
      row: chartStartRow,
      col: 1
    },
    {
      title: 'Cost per kWh Over Time ($/kWh)',
      type: Charts.ChartType.LINE,
      ranges: [chartRangeA1_('I', 'I', sessionLast), chartRangeA1_('L', 'L', sessionLast)],
      row: chartStartRow,
      col: 8
    },
    {
      title: 'Cost per km Over Time ($/km)',
      type: Charts.ChartType.LINE,
      ranges: [chartRangeA1_('P', 'P', odometerLast), chartRangeA1_('T', 'T', odometerLast)],
      row: chartStartRow + DASHBOARD_CHART_ROW_SPAN,
      col: 1
    },
    {
      title: 'Estimated Range Over Time (km)',
      type: Charts.ChartType.LINE,
      ranges: [
        chartRangeA1_('P', 'P', odometerLast),
        chartRangeA1_('AT', 'AT', odometerLast),
        chartRangeA1_('U', 'V', odometerLast)
      ],
      row: chartStartRow + DASHBOARD_CHART_ROW_SPAN,
      col: 8
    },
    {
      title: 'Monthly Spend ($) & Energy (kWh)',
      type: Charts.ChartType.COLUMN,
      ranges: [chartRangeA1_('AW', 'AY', monthlyChartLast)],
      row: chartStartRow + (DASHBOARD_CHART_ROW_SPAN * 2),
      col: 1,
      dualAxis: true
    },
    {
      title: 'Monthly Distance Driven (km)',
      type: Charts.ChartType.COLUMN,
      ranges: [chartRangeA1_('AW', 'AW', monthlyChartLast), chartRangeA1_('AZ', 'AZ', monthlyChartLast)],
      row: chartStartRow + (DASHBOARD_CHART_ROW_SPAN * 2),
      col: 8
    },
    {
      title: 'Battery Health Trend',
      type: Charts.ChartType.LINE,
      ranges: [
        chartRangeA1_('AM', 'AM', batteryLast),
        chartRangeA1_('AP', 'AP', batteryLast),
        chartRangeA1_('AR', 'AR', batteryLast)
      ],
      row: chartStartRow + (DASHBOARD_CHART_ROW_SPAN * 3),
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
      .setOption('useFirstColumnAsDomain', true)
      .setOption('treatLabelsAsText', false)
      .setMergeStrategy(Charts.ChartMergeStrategy.MERGE_COLUMNS)
      .setNumHeaders(1);

    if (spec.type === Charts.ChartType.LINE) {
      builder.setOption('pointSize', 5);
    }

    if (spec.dualAxis) {
      builder
        .setOption('series', { 0: { targetAxisIndex: 0 }, 1: { targetAxisIndex: 1 } })
        .setOption('vAxes', { 0: { title: 'kWh' }, 1: { title: 'Spend' } });
    }

    spec.ranges.forEach(function (a1) {
      builder.addRange(metrics.getRange(a1));
    });
    dashboard.insertChart(builder.build());
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DASHBOARD_CHART_START_ROW: DASHBOARD_CHART_START_ROW,
    DASHBOARD_CHART_ROW_SPAN: DASHBOARD_CHART_ROW_SPAN,
    DASHBOARD_KPI_LAST_ROW: DASHBOARD_KPI_LAST_ROW,
    dashboardChartEndRow_: dashboardChartEndRow_,
    dashboardMomTitleRow_: dashboardMomTitleRow_,
    dashboardMonthlyTitleRow_: dashboardMonthlyTitleRow_,
    dashboardPageRowCount_: dashboardPageRowCount_,
    isChartDataValue_: isChartDataValue_,
    lastChartDataRow_: lastChartDataRow_,
    chartRangeA1_: chartRangeA1_,
    DASHBOARD_MONTHLY_CHART_MAX_ROWS: DASHBOARD_MONTHLY_CHART_MAX_ROWS,
    DASHBOARD_MONTHLY_CHART_DOMAIN_COL: DASHBOARD_MONTHLY_CHART_DOMAIN_COL
  };
}
