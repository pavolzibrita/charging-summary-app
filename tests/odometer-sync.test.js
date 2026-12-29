'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { logs, metrics } = require('./load');

describe('stale-wake decision logic', () => {
  const now = '2026-04-10T12:00:00.000Z';

  it('does not wake an online vehicle', () => {
    const decision = logs.shouldWakeForOdometer({
      vehicleState: 'online',
      wakeForOdometer: true,
      staleHours: 72,
      latestOdometerAt: '2026-04-01T12:00:00.000Z',
      now
    });
    assert.equal(decision.wake, false);
    assert.equal(decision.reason, 'online');
  });

  it('does not wake a sleeping car when the latest odometer row is fresh', () => {
    const decision = logs.shouldWakeForOdometer({
      vehicleState: 'asleep',
      wakeForOdometer: false,
      staleHours: 72,
      latestOdometerAt: '2026-04-09T12:00:00.000Z',
      now
    });
    assert.equal(decision.wake, false);
    assert.equal(decision.reason, 'fresh');
  });

  it('wakes a sleeping car when the latest odometer row is at least 72 hours old', () => {
    const decision = logs.shouldWakeForOdometer({
      vehicleState: 'asleep',
      wakeForOdometer: false,
      staleHours: 72,
      latestOdometerAt: '2026-04-07T12:00:00.000Z',
      now
    });
    assert.equal(decision.wake, true);
    assert.match(decision.reason, /Stale odometer/);
    assert.ok(decision.elapsedHours >= 72);
  });

  it('does not repeat a wake within the 6 hour cooldown', () => {
    const decision = logs.shouldWakeForOdometer({
      vehicleState: 'offline',
      wakeForOdometer: false,
      staleHours: 72,
      latestOdometerAt: '2026-04-01T12:00:00.000Z',
      lastWakeAt: '2026-04-10T08:00:00.000Z',
      now
    });
    assert.equal(decision.wake, false);
    assert.equal(decision.reason, 'wake cooldown');
  });

  it('never wakes for staleness when TESLA_WAKE_STALE_HOURS is 0', () => {
    const decision = logs.shouldWakeForOdometer({
      vehicleState: 'asleep',
      wakeForOdometer: false,
      staleHours: 0,
      latestOdometerAt: '2026-03-01T12:00:00.000Z',
      now
    });
    assert.equal(decision.wake, false);
    assert.equal(decision.reason, 'stale wakes disabled');
  });
});

describe('odometer append skip logic', () => {
  const latest = {
    timestamp: '2026-04-10T10:00:00.000Z',
    odometerKm: 1200.4,
    batteryPct: 64
  };

  it('skips exact repeats even after more than 6 hours', () => {
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(latest, {
        timestamp: '2026-04-11T12:00:00.000Z',
        odometerKm: 1200.4,
        batteryPct: 63.2
      }),
      true
    );
  });

  it('keeps a snapshot when odometer km changes', () => {
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(latest, {
        timestamp: '2026-04-10T12:00:00.000Z',
        odometerKm: 1204.1,
        batteryPct: 63.8
      }),
      false
    );
  });

  it('keeps a snapshot when battery % changes by 1 or more', () => {
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(latest, {
        timestamp: '2026-04-10T12:00:00.000Z',
        odometerKm: 1200.4,
        batteryPct: 63
      }),
      false
    );
  });

  it('treats km values that round to the same 0.1 km as unchanged', () => {
    assert.equal(metrics.odometerKmEquals(1200.44, 1200.4), true);
    assert.equal(metrics.odometerKmEquals(1200.46, 1200.4), false);
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(latest, {
        odometerKm: 1200.44,
        batteryPct: 64.2
      }),
      true
    );
  });

  it('treats Sheets percent fractions as the same battery scale', () => {
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(
        { timestamp: latest.timestamp, odometerKm: 1200.4, batteryPct: 0.64 },
        { timestamp: '2026-04-10T12:00:00.000Z', odometerKm: 1200.4, batteryPct: 64.4 }
      ),
      true
    );
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(
        { timestamp: latest.timestamp, odometerKm: 1200.4, batteryPct: 0.64 },
        { timestamp: '2026-04-10T12:00:00.000Z', odometerKm: 1200.4, batteryPct: 62.9 }
      ),
      false
    );
  });

  it('always keeps the first snapshot when the tab is empty', () => {
    const kept = metrics.filterUnchangedOdometerSnapshots([
      { timestamp: '2026-04-10T12:00:00.000Z', odometerKm: 1200.4, batteryPct: 64 }
    ], null);
    assert.equal(kept.length, 1);
  });

  it('keeps the first telemetry row after a baseline with no battery %', () => {
    assert.equal(
      metrics.shouldSkipUnchangedOdometer(
        { odometerKm: 19, batteryPct: '', source: 'manual' },
        { odometerKm: 19.0, batteryPct: 80 }
      ),
      false
    );
  });
});

describe('odometer row cleanup planner', () => {
  function row(timestamp, km, battery, source) {
    return [timestamp, timestamp.slice(0, 10), km, battery, '', '', '', '', '', source];
  }

  it('removes exact repeats, keeps the earliest of each run, and leaves manual rows', () => {
    const rows = [
      row('2026-04-01T08:00:00.000Z', 19, '', 'manual'),
      row('2026-04-10T10:00:00.000Z', 1200.4, 64, 'tesla'),
      row('2026-04-10T11:00:00.000Z', 1200.4, 64.2, 'tesla'),
      row('2026-04-10T18:00:00.000Z', 1200.4, 62.8, 'tesla'),
      row('2026-04-11T09:00:00.000Z', 1210.0, 60, 'tesla')
    ];
    const plan = metrics.planOdometerDedupe(rows);
    assert.equal(plan.removed, 1);
    assert.equal(plan.kept.length, 4);
    assert.equal(plan.kept[0][9], 'manual');
    assert.equal(plan.kept[1][0], '2026-04-10T10:00:00.000Z');
    assert.equal(plan.kept[2][3], 62.8);
    assert.equal(plan.kept[3][2], 1210.0);
  });

  it('is idempotent and never drops a later manual row', () => {
    const rows = [
      row('2026-04-10T10:00:00.000Z', 1200.4, 64, 'tesla'),
      row('2026-04-10T11:00:00.000Z', 1200.4, 64.1, 'manual'),
      row('2026-04-10T12:00:00.000Z', 1200.4, 64.2, 'tesla')
    ];
    const first = metrics.planOdometerDedupe(rows);
    assert.equal(first.kept[1][9], 'manual');
    const second = metrics.planOdometerDedupe(first.kept);
    assert.equal(second.removed, 0);
    assert.equal(second.kept.length, first.kept.length);
  });
});

describe('parked drain math', () => {
  it('averages % lost per day from parked pairs where battery fell', () => {
    const snapshots = [
      { timestamp: '2026-04-10T00:00:00.000Z', odometerKm: 1200.4, batteryPct: 80, implied100RangeKm: 400 },
      { timestamp: '2026-04-11T00:00:00.000Z', odometerKm: 1200.4, batteryPct: 76, implied100RangeKm: 400 },
      { timestamp: '2026-04-11T06:00:00.000Z', odometerKm: 1250.0, batteryPct: 70, implied100RangeKm: 400 },
      { timestamp: '2026-04-12T06:00:00.000Z', odometerKm: 1250.0, batteryPct: 78, implied100RangeKm: 400 },
      { timestamp: '2026-04-13T06:00:00.000Z', odometerKm: 1250.0, batteryPct: 74, implied100RangeKm: 400 }
    ];
    const drain = metrics.parkedDrainFromSnapshots(snapshots, 400);
    // Pair 1: 4% over 24h. Pair 3 is charging and skipped. Pair 4: 4% over 24h.
    assert.equal(drain.pairCount, 2);
    assert.equal(drain.parkedHours, 48);
    assert.ok(Math.abs(drain.avgPctPerDay - 4) < 1e-9);
    assert.ok(Math.abs(drain.ratedKmLostPerDay - 16) < 1e-9);
  });

  it('normalizes 0..1 battery fractions and returns blanks when there is no parked drain', () => {
    const fraction = metrics.parkedDrainFromSnapshots([
      { timestamp: '2026-04-10T00:00:00.000Z', odometerKm: 100, batteryPct: 0.8 },
      { timestamp: '2026-04-11T00:00:00.000Z', odometerKm: 100, batteryPct: 0.76 }
    ], 500);
    assert.ok(Math.abs(fraction.avgPctPerDay - 4) < 1e-9);
    assert.ok(Math.abs(fraction.ratedKmLostPerDay - 20) < 1e-9);

    const none = metrics.parkedDrainFromSnapshots([
      { timestamp: '2026-04-10T00:00:00.000Z', odometerKm: 100, batteryPct: 80 },
      { timestamp: '2026-04-11T00:00:00.000Z', odometerKm: 140, batteryPct: 70 }
    ], 500);
    assert.equal(none.avgPctPerDay, null);
    assert.equal(none.ratedKmLostPerDay, null);
    assert.equal(none.parkedHours, null);
  });
});
