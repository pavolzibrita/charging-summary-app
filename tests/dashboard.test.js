'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const dashboard = require('../src/dashboard.js');

describe('Dashboard chart range sizing', () => {
  it('keeps a header-plus-one-row range when the domain column is empty', () => {
    assert.equal(dashboard.lastChartDataRow_([[''], [''], ['']], 4), 4);
    assert.equal(dashboard.chartRangeA1_('D', 'E', 4), 'D3:E4');
  });

  it('sizes each chart to the last populated domain row', () => {
    const values = [
      [new Date('2026-01-05')],
      [new Date('2026-01-12')],
      [new Date('2026-01-19')],
      [''],
      ['']
    ];
    assert.equal(dashboard.lastChartDataRow_(values, 4), 6);
    assert.equal(dashboard.chartRangeA1_('D', 'E', 6), 'D3:E6');
    assert.equal(dashboard.chartRangeA1_('I', 'I', 6), 'I3:I6');
    assert.equal(dashboard.chartRangeA1_('AM', 'AM', 6), 'AM3:AM6');
  });

  it('ignores blank and error placeholders when finding the last chart row', () => {
    const values = [['2026-01-05'], [''], ['#DIV/0!'], [null], ['  ']];
    assert.equal(dashboard.lastChartDataRow_(values, 4), 4);
    assert.equal(dashboard.isChartDataValue_(''), false);
    assert.equal(dashboard.isChartDataValue_('#DIV/0!'), false);
    assert.equal(dashboard.isChartDataValue_(12.5), true);
  });
});

describe('Dashboard vertical layout', () => {
  it('places charts directly under the KPI cards and tables below the charts', () => {
    assert.equal(dashboard.DASHBOARD_KPI_LAST_ROW, 15);
    assert.equal(dashboard.DASHBOARD_CHART_START_ROW, 17);
    assert.ok(dashboard.DASHBOARD_CHART_START_ROW <= dashboard.DASHBOARD_KPI_LAST_ROW + 2);
    assert.equal(dashboard.dashboardChartEndRow_(), 72);
    assert.equal(dashboard.dashboardMomTitleRow_(), 74);
    assert.ok(dashboard.dashboardMomTitleRow_() > dashboard.dashboardChartEndRow_());
    assert.equal(dashboard.dashboardMonthlyTitleRow_(), 83);
    assert.ok(dashboard.dashboardMonthlyTitleRow_() > dashboard.dashboardMomTitleRow_());
    assert.ok(dashboard.dashboardPageRowCount_() >= dashboard.dashboardMonthlyTitleRow_() + 13);
  });
});
