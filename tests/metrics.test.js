'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { metrics, config } = require('./load');

describe('metric math', () => {
  it('computes cost per kWh and cost per km', () => {
    assert.equal(metrics.costPerKwh(15.88, 28.45), 15.88 / 28.45);
    assert.equal(metrics.costPerKm(40, 200), 0.2);
    assert.equal(metrics.costPerKwh(10, 0), null);
    assert.equal(metrics.costPerKm(10, 0), null);
  });

  it('computes implied 100% range and target-limit range', () => {
    const implied = metrics.impliedHundredPercentRangeKm(320, 80);
    assert.equal(implied, 400);
    assert.equal(metrics.estimatedRangeAtPct(implied, 80), 320);
    assert.equal(metrics.estimatedRangeAtPct(implied, 100), 400);
  });

  it('computes distance driven from odometer snapshots', () => {
    assert.equal(metrics.distanceDrivenKm([1200, 1450.5, 1300]), 250.5);
    assert.equal(metrics.distanceDrivenKm([1200]), 0);
  });

  it('estimates usable pack size from remaining energy', () => {
    const usable = metrics.estimateUsablePackKwh({ energy_remaining: 40, battery_level: 50 }, 75);
    assert.equal(usable, 80);
    assert.equal(metrics.estimateUsablePackKwh({}, 72), 72);
  });

  it('ignores charging spend before the first odometer baseline date', () => {
    const sessions = [
      { date: '2026-01-01', totalCost: 20, energyKwh: 40 },
      { date: '2026-02-01', totalCost: 10, energyKwh: 20 },
      { date: '2026-03-01', totalCost: 15, energyKwh: 30 }
    ];
    const snapshots = [
      { date: '2026-02-01', odometerKm: 1000 },
      { date: '2026-03-01', odometerKm: 1200 }
    ];
    assert.equal(metrics.baselineOdometerDate(snapshots), '2026-02-01');
    assert.equal(metrics.costPerKmSinceBaseline(sessions, snapshots), 25 / 200);
    assert.equal(metrics.spendToDateSinceBaseline(sessions, '2026-03-01', '2026-02-01'), 25);
    assert.equal(metrics.efficiencyKwhPer100Km(50, 200), 25);
  });

  it('builds monthly summaries, projections, and station totals', () => {
    const sessions = [
      { date: '2026-02-10', stationName: 'Example Plaza', totalCost: 10, energyKwh: 20, durationMin: 40, activationFee: 1, idleFee: 0 },
      { date: '2026-02-20', stationName: 'Harbourfront DC', totalCost: 8, energyKwh: 16, durationMin: 30, activationFee: 0.5, idleFee: 1 },
      { date: '2026-03-05', stationName: 'Example Plaza', totalCost: 12, energyKwh: 24, durationMin: 50, activationFee: 1, idleFee: 0 }
    ];
    const snapshots = [
      { date: '2026-02-01', odometerKm: 1000, usablePackKwh: 75, implied100RangeKm: 400 },
      { date: '2026-02-28', odometerKm: 1100, usablePackKwh: 74, implied100RangeKm: 396 },
      { date: '2026-03-31', odometerKm: 1250, usablePackKwh: 73.5, implied100RangeKm: 392 }
    ];
    const months = metrics.monthlySummaries(sessions, snapshots);
    assert.equal(months.length, 2);
    assert.equal(months[0].month, '2026-02');
    assert.equal(months[0].sessions, 2);
    assert.equal(months[0].energyKwh, 36);
    assert.equal(months[0].totalSpend, 18);
    assert.equal(months[0].distanceKm, 100);
    assert.equal(months[1].distanceKm, 150);

    const projected = metrics.projectedMonthEndSpend(14, new Date(2026, 1, 14));
    assert.equal(projected, 28);

    const averages = metrics.sessionAverages(sessions);
    assert.equal(averages.avgCostPerSession, 10);
    assert.equal(averages.totalActivationAndIdleFees, 3.5);
    assert.ok(averages.avgChargingPowerKw > 0);

    const stations = metrics.topStationsBySpend(sessions, 10);
    assert.equal(stations[0].stationName, 'Example Plaza');
    assert.equal(stations[0].sessions, 2);
    assert.equal(stations[0].totalSpend, 22);

    const health = metrics.batteryDegradation(snapshots);
    assert.ok(Math.abs(health.degradationPct - (75 - 73.5) / 75) < 1e-9);
    assert.deepEqual(metrics.rollingAverage([75, 74, 73.5], 3).map((n) => Number(n.toFixed(4))), [75, 74.5, 74.1667]);
  });
});

describe('configuration', () => {
  it('applies defaults and validates Tesla requirements', () => {
    const defaults = config.getConfig({});
    assert.equal(defaults.currency, 'CAD');
    assert.equal(defaults.timezone, 'America/Toronto');
    assert.equal(defaults.chargeHubEnabled, true);
    assert.equal(defaults.teslaEnabled, false);
    assert.equal(defaults.teslaAllowWake, false);
    assert.equal(defaults.targetChargeLimitPct, 80);

    const invalid = config.validateConfig({
      CHARGEHUB_ENABLED: 'false',
      TESLA_ENABLED: 'true'
    });
    assert.equal(invalid.ok, false);
    assert.ok(invalid.errors.some((msg) => msg.includes('TESLA_CLIENT_ID')));
    assert.ok(invalid.errors.some((msg) => msg.includes('TESLA_REFRESH_TOKEN')));
  });
});
