'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { util, config, chargehub, tesla } = require('./load');

describe('local timezone dates', () => {
  it('keeps an evening America/Toronto timestamp on the local calendar day', () => {
    const evening = new Date('2026-12-31T23:30:00-05:00');
    assert.equal(util.toIsoDate(evening, 'America/Toronto'), '2026-12-31');
    assert.equal(util.toIsoDate(evening, 'UTC'), '2027-01-01');
  });

  it('honors DST offsets when formatting the same UTC clock time', () => {
    const winterEvening = new Date('2026-01-16T04:30:00Z');
    const summerEvening = new Date('2026-07-16T04:30:00Z');
    assert.equal(util.toIsoDate(winterEvening, 'America/Toronto'), '2026-01-15');
    assert.equal(util.toIsoDate(summerEvening, 'America/Toronto'), '2026-07-16');

    const dstEvening = new Date('2026-07-01T23:30:00-04:00');
    assert.equal(util.toIsoDate(dstEvening, 'America/Toronto'), '2026-07-01');
    assert.equal(util.toIsoDate(dstEvening, 'UTC'), '2026-07-02');
  });

  it('uses TIMEZONE from config when no explicit zone is passed', () => {
    const evening = new Date('2026-12-31T23:30:00-05:00');
    assert.equal(config.getConfig({ TIMEZONE: 'America/Toronto' }).timezone, 'America/Toronto');
    assert.equal(util.toIsoDate(evening), '2026-12-31');
  });

  it('formats Tesla evening sessions and odometer snapshots in America/Toronto', () => {
    const session = tesla.parseTeslaHistoryItem({
      sessionId: 9003001,
      siteLocationName: 'Sample City Supercharger',
      chargeStartDateTime: '2026-12-31T23:30:00-05:00',
      chargeStopDateTime: '2027-01-01T00:10:00-05:00',
      fees: [{ feeType: 'CHARGING', usageBase: 10, netDue: 5, totalDue: 5.65, totalBase: 5.65, uom: 'kwh' }]
    });
    assert.equal(session.date, '2026-12-31');

    const snapshot = tesla.parseTeslaVehicleSnapshot(
      { state: 'online' },
      {
        response: {
          charge_state: { battery_level: 70, charge_limit_soc: 80, battery_range: 180 },
          vehicle_state: { odometer: 1000, timestamp: Date.parse('2026-12-31T23:30:00-05:00') }
        }
      }
    );
    assert.equal(snapshot.date, '2026-12-31');
  });

  it('formats ChargeHub evening receipts in America/Toronto', () => {
    const session = chargehub.parseChargeHubReceipt(
      [
        'Charging Session Receipt',
        'Transaction ID: 5550001',
        'Start Time: 2026-12-31T23:30:00-05:00',
        'Duration: 20 minutes',
        'Energy: 10 kWh',
        'Station: Evening Station',
        'Total: $4.50'
      ].join('\n'),
      '',
      { messageId: 'msg-evening-1' }
    );
    assert.equal(session.date, '2026-12-31');
  });

  it('parses Date objects, ISO strings, and Sheets yyyy-MM-dd HH:mm timestamps', () => {
    const instant = new Date('2026-12-28T16:11:00.000Z');
    assert.equal(util.parseDateTime(instant).getTime(), instant.getTime());
    assert.equal(util.toIsoDate(util.parseDateTime(instant), 'America/Toronto'), '2026-12-28');

    const iso = util.parseDateTime('2026-12-28T16:11:00.000Z');
    assert.equal(iso.toISOString(), '2026-12-28T16:11:00.000Z');

    const sheetMinute = util.parseDateTime('2026-12-28 11:11');
    assert.equal(util.toIsoDate(sheetMinute, 'America/Toronto'), '2026-12-28');
    assert.equal(sheetMinute.toISOString(), '2026-12-28T16:11:00.000Z');

    const sheetSecond = util.parseDateTime('2026-12-28 11:11:00');
    assert.equal(sheetSecond.toISOString(), '2026-12-28T16:11:00.000Z');
  });

  it('normalizes Date objects and ISO timestamps to the same UTC instant', () => {
    const instant = new Date('2026-12-28T21:35:29.117Z');
    assert.equal(util.normalizeOdometerTimestamp(instant), '2026-12-28T21:35:29.117Z');
    assert.equal(util.normalizeOdometerTimestamp('2026-12-28T21:35:29.117Z'), '2026-12-28T21:35:29.117Z');
    assert.equal(util.normalizeOdometerTimestamp('2026-12-28 16:35:29'), '2026-12-28T21:35:29.000Z');
  });
});
