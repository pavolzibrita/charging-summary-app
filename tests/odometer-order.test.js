'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { metrics } = require('./load');

function readSrc(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
}

describe('chronological odometer snapshots', () => {
  const sameDayDrain = [
    { timestamp: '2026-12-01T13:00:00.000Z', date: '2026-12-01', odometerKm: 19, batteryPct: 80, usablePackKwh: 82.10, implied100RangeKm: 410 },
    { timestamp: '2026-12-28T14:00:00.000Z', date: '2026-12-28', odometerKm: 1299.91, batteryPct: 29, usablePackKwh: 82.20, implied100RangeKm: 400 },
    { timestamp: '2026-12-28T16:00:00.000Z', date: '2026-12-28', odometerKm: 1299.91, batteryPct: 28, usablePackKwh: 82.22, implied100RangeKm: 398 },
    { timestamp: '2026-12-28T18:30:00.000Z', date: '2026-12-28', odometerKm: 1299.91, batteryPct: 27, usablePackKwh: 82.25, implied100RangeKm: 396 },
    { timestamp: '2026-12-28T21:35:29.117Z', date: '2026-12-28', odometerKm: 1299.91, batteryPct: 26, usablePackKwh: 82.27, implied100RangeKm: 394 }
  ];

  it('uses the chronologically latest same-day battery reading, not the first', () => {
    assert.equal(metrics.firstOdometerBatteryPct(sameDayDrain), 80);
    assert.equal(metrics.latestOdometerBatteryPct(sameDayDrain), 26);
    assert.notEqual(metrics.latestOdometerBatteryPct(sameDayDrain), 29);

    const sessions = [
      { date: '2026-12-05', energyKwh: 100.00, totalCost: 40 },
      { date: '2026-12-20', energyKwh: 127.18, totalCost: 50 }
    ];
    const result = metrics.realWorldEfficiencyAndRange(sessions, sameDayDrain, 80);
    assert.equal(result.distanceKm, 1280.91);
    assert.equal(result.latestBatteryPct, 26);
    assert.ok(Math.abs(result.netBatteryDeltaKwh - (80 - 26) / 100 * 82.27) < 1e-9);

    const staleFirstOfDay = metrics.realWorldEfficiencyAndRange(
      sessions,
      sameDayDrain.map(function (snap, index) {
        return index === sameDayDrain.length - 1
          ? Object.assign({}, snap, { batteryPct: 29 })
          : snap;
      }),
      80
    );
    assert.notEqual(result.realWorldRangeAtTargetKm, staleFirstOfDay.realWorldRangeAtTargetKm);
  });

  it('keeps mixed Date, ISO, percent, and 0..100 battery formats in time order', () => {
    const mixed = [
      {
        timestamp: new Date('2026-12-01T13:00:00.000Z'),
        date: new Date('2026-12-01T13:00:00.000Z'),
        odometerKm: 19,
        batteryPct: 0.8,
        usablePackKwh: 82.10,
        implied100RangeKm: 410
      },
      {
        timestamp: new Date('2026-12-28T14:00:00.000Z'),
        date: '2026-12-28',
        odometerKm: 1299.91,
        batteryPct: 0.29,
        usablePackKwh: 82.20,
        implied100RangeKm: 400
      },
      {
        timestamp: '2026-12-28T21:35:29.117Z',
        date: '2026-12-28',
        odometerKm: 1299.91,
        batteryPct: 26,
        usablePackKwh: 82.27,
        implied100RangeKm: 394
      }
    ];

    assert.equal(metrics.latestOdometerBatteryPct(mixed), 26);
    assert.equal(metrics.firstOdometerBatteryPct(mixed), 0.8);
    assert.equal(metrics.latestUsablePackKwh(mixed), 82.27);

    const shuffled = [mixed[2], mixed[0], mixed[1]];
    assert.equal(metrics.latestOdometerBatteryPct(shuffled), 26);
    assert.equal(metrics.firstOdometerBatteryPct(shuffled), 0.8);
    assert.equal(metrics.latestUsablePackKwh(shuffled), 82.27);

    const health = metrics.batteryDegradation(shuffled);
    assert.ok(Math.abs(health.degradationPct - (82.10 - 82.27) / 82.10) < 1e-9);

    const latest = metrics.latestOdometerSnapshotFromRows(shuffled);
    assert.equal(latest.timestamp, '2026-12-28T21:35:29.117Z');
    assert.equal(latest.batteryPct, 26);
    assert.equal(latest.odometerKm, 1299.91);
  });

  it('computes parked drain from same-day battery loss while km is unchanged', () => {
    const drain = metrics.parkedDrainFromSnapshots(sameDayDrain, 394);
    assert.equal(drain.pairCount, 3);
    assert.ok(drain.parkedHours > 7);
    assert.ok(drain.avgPctPerDay > 0);

    const mixedPairs = metrics.parkedDrainFromSnapshots([
      { timestamp: new Date('2026-12-28T14:00:00.000Z'), odometerKm: 1299.91, batteryPct: 0.29, implied100RangeKm: 400 },
      { timestamp: '2026-12-28T21:35:29.117Z', odometerKm: 1299.91, batteryPct: 26, implied100RangeKm: 394 }
    ], 394);
    assert.equal(mixedPairs.pairCount, 1);
    assert.ok(mixedPairs.parkedHours > 7);
    assert.ok(Math.abs(mixedPairs.avgPctPerDay - (3 / (mixedPairs.parkedHours / 24))) < 1e-9);
  });

  it('sorts sheet rows by parsed timestamp rather than date or text order', () => {
    const rows = [
      ['2026-12-28T21:35:29.117Z', '2026-12-28', 1299.91, 26],
      [new Date('2026-12-01T13:00:00.000Z'), '2026-12-01', 19, 0.8],
      [new Date('2026-12-28T14:00:00.000Z'), '2026-12-28', 1299.91, 0.29]
    ];
    const sorted = metrics.sortOdometerSnapshotsChronologically(rows);
    assert.equal(sorted[0][2], 19);
    assert.equal(sorted[1][3], 0.29);
    assert.equal(sorted[2][3], 26);

    assert.equal(
      metrics.odometerDedupeKey({ timestamp: new Date('2026-12-28T21:35:29.117Z'), odometerKm: 1299.91 }),
      '2026-12-28T21:35:29.117Z|1299.9'
    );
  });

  it('rewrites Metrics formulas to sort by parsed timestamps after setupSheet', () => {
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /normalizeAndSortOdometerSheet_\(odometer\)/);
    assert.match(sheet, /normalizeOdometerTimestamp\(snapshot\.timestamp \|\| snapshot\.date \|\| ''\)/);
    assert.match(sheet, /sortOdometerSnapshotsChronologically/);
    assert.match(sheet, /odometerChronologicalBatteryFormula_\(true\)/);
    assert.match(sheet, /odometerChronologicalValueFormula_\('Odometer!H2:H', true\)/);
    assert.match(sheet, /odometerChronologicalValueFormula_\('Odometer!G2:G', true\)/);
    assert.match(sheet, /MAP\(Odometer!A2:A,Odometer!B2:B,LAMBDA\(ts,dt,/);
    assert.doesNotMatch(sheet, /SORT\(FILTER\(Odometer!B2:D,Odometer!C2:C<>""\),1,FALSE\)/);
    assert.match(sheet, /latestOdometerSnapshotFromRows/);
    const logs = readSrc('logs.js');
    assert.match(logs, /latestOdometerSnapshotFromRows/);
  });
});
