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
  sheet.clear();
  sheet.setHiddenGridlines(true);
  sheet.getRange('A1:P60').setBackground(DASHBOARD_PAGE_BG);
  sheet.setRowHeights(1, 60, 24);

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
    { range: 'G9:H11', label: 'Sessions & Locations', formula: '=Metrics!B10&" sessions · "&Metrics!B11&" locations"', format: '@' }
  ];

  cards.forEach(function (card) {
    paintKpiCard_(sheet, card);
  });

  sheet.getRange('A5:H11').setFontFamily('Arial');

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
  // The merged card shows a two-line label + value via a formula-friendly layout:
  // keep the label in the row above by writing into the card using rich text.
  var valueExpr = card.formula.replace(/^=/, '');
  if (card.format === '@') {
    labelCell.setFormula('="' + card.label + '"&CHAR(10)&' + valueExpr);
  } else {
    labelCell.setFormula(
      '="' + card.label + '"&CHAR(10)&TEXT(' + valueExpr + ',"' + card.format + '")'
    );
  }
  labelCell.setFontColor('#0f172a').setFontSize(12).setFontWeight('bold');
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
      ranges: ['D3:E40'],
      row: 13,
      col: 1
    },
    {
      title: 'Cost per kWh Over Time ($/kWh)',
      type: Charts.ChartType.LINE,
      ranges: ['I3:I40', 'L3:L40'],
      row: 13,
      col: 8
    },
    {
      title: 'Cost per km Over Time ($/km)',
      type: Charts.ChartType.LINE,
      ranges: ['A16:A80', 'E16:E80'],
      row: 29,
      col: 1
    },
    {
      title: 'Estimated Range Over Time (km)',
      type: Charts.ChartType.LINE,
      ranges: ['A16:A80', 'F16:G80'],
      row: 29,
      col: 8
    },
    {
      title: 'Cumulative Spend ($) & Energy (kWh)',
      type: Charts.ChartType.LINE,
      ranges: ['I3:I40', 'M3:N40'],
      row: 45,
      col: 1
    },
    {
      title: 'Odometer Progression (km)',
      type: Charts.ChartType.LINE,
      ranges: ['A16:B80'],
      row: 45,
      col: 8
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
