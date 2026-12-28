'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { metrics } = require('./load');

describe('deduplication and sorting', () => {
  it('skips session ids that already exist and duplicates in the same batch', () => {
    const fresh = metrics.filterNewSessions(
      [
        { sessionId: 'A', startTime: '2026-01-02T00:00:00Z' },
        { sessionId: 'B', startTime: '2026-01-01T00:00:00Z' },
        { sessionId: 'A', startTime: '2026-01-03T00:00:00Z' },
        { sessionId: 'C', startTime: '2026-01-04T00:00:00Z' }
      ],
      ['B']
    );

    assert.deepEqual(fresh.map((s) => s.sessionId), ['A', 'C']);
  });

  it('sorts sessions chronologically', () => {
    const sorted = metrics.sortSessionsChronologically([
      { sessionId: 'late', startTime: '2026-02-02T12:00:00Z' },
      { sessionId: 'early', startTime: '2026-02-01T12:00:00Z' }
    ]);
    assert.deepEqual(sorted.map((s) => s.sessionId), ['early', 'late']);
  });

  it('dedupes odometer snapshots by timestamp and reading', () => {
    const fresh = metrics.filterNewOdometerSnapshots(
      [
        { timestamp: '2026-03-01T00:00:00.000Z', odometerKm: 1000 },
        { timestamp: '2026-03-02T00:00:00.000Z', odometerKm: 1040.04 },
        { timestamp: '2026-03-02T00:00:00.000Z', odometerKm: 1040.0 }
      ],
      ['2026-03-01T00:00:00.000Z|1000']
    );

    assert.equal(fresh.length, 1);
    assert.equal(fresh[0].odometerKm, 1040.04);
  });
});
