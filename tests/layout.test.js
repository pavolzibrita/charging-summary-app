'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function readSrc(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
}

describe('Metrics and Dashboard layout', () => {
  it('keeps each Metrics spill table in dedicated columns', () => {
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /Weekly Usage/);
    assert.match(sheet, /D4:D/);
    assert.match(sheet, /Session Progression/);
    assert.match(sheet, /I4/);
    assert.match(sheet, /Efficiency Over Time/);
    assert.match(sheet, /P4/);
    assert.match(sheet, /Monthly Summary/);
    assert.match(sheet, /X4/);
    assert.match(sheet, /Top Stations/);
    assert.match(sheet, /AG4/);
    assert.match(sheet, /Battery Health/);
    assert.match(sheet, /AM4/);
    assert.doesNotMatch(sheet, /A15'\)\.setValue\('Efficiency Over Time'\)/);
    assert.doesNotMatch(sheet, /getRange\('A16:F16'\)/);
    assert.match(sheet, /setNumberFormat\('yyyy-mm-dd'\)/);
    assert.match(sheet, /setNumberFormat\('\$#,##0\.00'\)/);
    assert.match(sheet, /setNumberFormat\('0\.0%'\)/);
  });

  it('unfreezes Dashboard rows before clearing and merging the header', () => {
    const dashboard = readSrc('dashboard.js');
    const freezeAt = dashboard.indexOf('sheet.setFrozenRows(0)');
    const clearAt = dashboard.indexOf('sheet.clear()');
    const mergeAt = dashboard.indexOf("sheet.getRange('A1:P2').merge()");
    assert.ok(freezeAt !== -1 && clearAt !== -1 && mergeAt !== -1);
    assert.ok(freezeAt < clearAt);
    assert.ok(clearAt < mergeAt);
    assert.match(dashboard, /sheet\.setFrozenColumns\(0\)/);
    assert.match(dashboard, /This Month vs\. Last Month/);
    assert.match(dashboard, /Top Stations by Energy & Cost/);
    assert.match(dashboard, /Battery Health Trend/);
  });

  it('sizes chart ranges from populated Metrics rows and uses numeric blanks', () => {
    const sheet = readSrc('sheet.js');
    const dashboard = readSrc('dashboard.js');
    assert.match(sheet, /IFERROR\(1\/0\)/);
    assert.match(sheet, /ARRAYFORMULA\(IF\(D4:D="",IFERROR\(1\/0\)/);
    assert.match(sheet, /ARRAYFORMULA\(IF\(I4:I="",IFERROR\(1\/0\)/);
    assert.match(sheet, /ARRAYFORMULA\(IF\(P4:P="",IFERROR\(1\/0\)/);
    assert.match(dashboard, /metrics\.getRange\(4, domainCol, maxRows, 1\)\.getValues\(\)/);
    assert.match(dashboard, /useFirstColumnAsDomain/);
    assert.match(dashboard, /treatLabelsAsText/);
    assert.match(dashboard, /ChartMergeStrategy\.MERGE_COLUMNS/);
    assert.match(dashboard, /pointSize/);
    assert.match(dashboard, /SpreadsheetApp\.flush\(\)/);
    assert.doesNotMatch(dashboard, /setOption\('chartArea'/);
    assert.doesNotMatch(dashboard, /setOption\('backgroundColor'/);
    assert.doesNotMatch(dashboard, /D3:E80/);
    assert.doesNotMatch(dashboard, /I3:I80/);
    assert.doesNotMatch(dashboard, /P3:P120/);
    assert.doesNotMatch(dashboard, /AM3:AM120/);
    assert.doesNotMatch(dashboard, /row: 90/);
  });

  it('places charts above month comparison and keeps a compact 12-month summary', () => {
    const dashboard = readSrc('dashboard.js');
    const chartsAt = dashboard.indexOf('insertUsageCharts_(sheet)');
    const momAt = dashboard.indexOf('paintMonthComparison_(sheet)');
    const monthlyAt = dashboard.indexOf('paintMonthlySummary_(sheet)');
    const stationsAt = dashboard.indexOf('paintTopStations_(sheet)');
    assert.ok(chartsAt !== -1 && momAt !== -1 && monthlyAt !== -1 && stationsAt !== -1);
    assert.ok(chartsAt < momAt);
    assert.ok(momAt < monthlyAt);
    assert.ok(monthlyAt < stationsAt);
    assert.match(dashboard, /ARRAY_CONSTRAIN\(SORT\(FILTER\(Metrics!X4:AE,Metrics!X4:X<>""\),1,FALSE\),12,8\)/);
    assert.doesNotMatch(dashboard, /Metrics!X4:AE87/);
    assert.match(dashboard, /DASHBOARD_CHART_START_ROW = 17/);
  });

  it('computes Spend to Date per odometer snapshot with BYROW', () => {
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /getRange\('S4'\)\.setFormula\(/);
    assert.match(sheet, /BYROW\(P4:P120,LAMBDA\(dt,IF\(dt="",IFERROR\(1\/0\),SUMIFS\(Sessions!K2:K/);
    assert.doesNotMatch(sheet, /ARRAYFORMULA\(IF\(P4:P="",IFERROR\(1\/0\),SUMIFS\(Sessions!K2:K/);
  });

  it('spills Range at Target and Range at 100% with ARRAYFORMULA blanks', () => {
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /getRange\('U4'\)\.setFormula\(/);
    assert.match(sheet, /ARRAYFORMULA\(IF\(FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)="",IFERROR\(1\/0\),IF\(FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)<=0,IFERROR\(1\/0\),FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)\*B12\/100\)\)\)/);
    assert.match(sheet, /getRange\('V4'\)\.setFormula\(/);
    assert.match(sheet, /ARRAYFORMULA\(IF\(FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)="",IFERROR\(1\/0\),IF\(FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)<=0,IFERROR\(1\/0\),FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)\)\)\)/);
    assert.doesNotMatch(sheet, /FILTER\(Odometer!G2:G,Odometer!C2:C<>""\)\*B12\/100,\)/);
  });

  it('suppresses the Top Stations QUERY header and computes Avg \\$/kWh', () => {
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /label M \\'\\', count\(A\) \\'\\', sum\(F\) \\'\\', sum\(K\) \\'\\'/);
    assert.match(sheet, /ARRAYFORMULA\(IF\(AG4:AG13="", "", IF\(AI4:AI13=0, "", AJ4:AJ13\/AI4:AI13\)\)\)|ARRAYFORMULA\(IF\(AG4:AG13="","",IF\(AI4:AI13=0,"",AJ4:AJ13\/AI4:AI13\)\)\)/);
    assert.doesNotMatch(sheet, /AJ4:AJ\/AI4/);
  });
});
