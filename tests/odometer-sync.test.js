'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { logs } = require('./load');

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

describe('hourly odometer dedupe logic', () => {
  const now = '2026-04-10T12:00:00.000Z';
  const latest = {
    timestamp: '2026-04-10T10:00:00.000Z',
    odometerKm: 1200.4,
    batteryPct: 64
  };

  it('skips near-identical readings within 6 hours', () => {
    assert.equal(
      logs.shouldSkipNearDuplicateOdometer(latest, {
        timestamp: now,
        odometerKm: 1200.4,
        batteryPct: 63.2
      }, now),
      true
    );
  });

  it('keeps a snapshot when odometer km changes', () => {
    assert.equal(
      logs.shouldSkipNearDuplicateOdometer(latest, {
        timestamp: now,
        odometerKm: 1204.1,
        batteryPct: 63.8
      }, now),
      false
    );
  });

  it('keeps a snapshot when battery % changes by 2 or more', () => {
    assert.equal(
      logs.shouldSkipNearDuplicateOdometer(latest, {
        timestamp: now,
        odometerKm: 1200.4,
        batteryPct: 61.9
      }, now),
      false
    );
  });

  it('treats Sheets percent fractions as the same battery scale', () => {
    assert.equal(
      logs.shouldSkipNearDuplicateOdometer(
        { timestamp: latest.timestamp, odometerKm: 1200.4, batteryPct: 0.64 },
        { timestamp: now, odometerKm: 1200.4, batteryPct: 64 },
        now
      ),
      true
    );
  });
});
