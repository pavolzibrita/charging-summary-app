'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tesla } = require('./load');

function fixtureJson(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
}

describe('Tesla history and vehicle parsing', () => {
  it('extracts energy, pre-tax cost, tax, idle fees, duration, and invoice ref', () => {
    const sessions = tesla.parseTeslaChargingHistory(fixtureJson('tesla-history.json'));
    assert.equal(sessions.length, 2);

    const first = sessions[0];
    assert.equal(first.sessionId, 'tesla-9001001');
    assert.equal(first.energyKwh, 31.5);
    assert.equal(first.chargingCost, 14.18);
    assert.equal(first.idleFee, 2.26);
    assert.equal(first.tax, 2.1);
    assert.equal(first.totalCost, 18.28);
    assert.equal(first.durationMin, 28);
    assert.equal(first.stationName, 'Sample City Supercharger');
    assert.match(first.address, /Example Road/);
    assert.equal(first.sourceRef, 'INV-9001001.pdf');
    assert.equal(first.currency, 'CAD');
    assert.equal(first.date, '2026-03-16');
  });

  it('splits Tesla tax from netDue when totalDue equals totalBase', () => {
    const sessions = tesla.parseTeslaChargingHistory(fixtureJson('tesla-history-netdue.json'));
    assert.equal(sessions.length, 1);
    const session = sessions[0];
    assert.equal(session.sessionId, 'tesla-9002001');
    assert.equal(session.chargingCost, 20.38);
    assert.equal(session.tax, 2.65);
    assert.equal(session.totalCost, 23.03);
    assert.equal(session.date, '2026-12-31');
    assert.deepEqual(tesla.teslaFeeAmounts_({
      netDue: 20.38,
      totalDue: 23.03,
      totalBase: 23.03
    }), { preTax: 20.38, tax: 2.65, totalDue: 23.03 });
  });

  it('merges NA and EU history by session id', () => {
    const na = tesla.parseTeslaChargingHistory(fixtureJson('tesla-history.json'));
    const eu = tesla.parseTeslaChargingHistory({
      data: [
        fixtureJson('tesla-history.json').data[0],
        {
          sessionId: 9001999,
          siteLocationName: 'Example EU Supercharger',
          chargeStartDateTime: '2026-03-20T10:00:00+01:00',
          chargeStopDateTime: '2026-03-20T10:15:00+01:00',
          fees: [
            {
              feeType: 'CHARGING',
              currencyCode: 'EUR',
              usageBase: 12,
              totalBase: 6,
              totalDue: 6,
              uom: 'kWh'
            }
          ]
        }
      ]
    });

    const merged = tesla.mergeTeslaSessionsById([na, eu]);
    assert.equal(merged.length, 3);
    assert.deepEqual(merged.map((s) => s.sessionId).sort(), [
      'tesla-9001001',
      'tesla-9001002',
      'tesla-9001999'
    ]);
  });

  it('converts odometer miles to km and estimates pack size from counters', () => {
    const snapshot = tesla.parseTeslaVehicleSnapshot(
      { state: 'online', vin: '00000000-0000-0000-0000-000000000000' },
      fixtureJson('tesla-vehicle-data.json'),
      { fallbackPackKwh: 70 }
    );

    assert.equal(snapshot.odometerKm, 20116.8);
    assert.equal(snapshot.batteryPct, 64);
    assert.equal(snapshot.chargeLimitPct, 80);
    assert.ok(Math.abs(snapshot.ratedRangeKm - 180.5 * 1.609344) < 0.05);
    assert.ok(snapshot.implied100RangeKm > snapshot.ratedRangeKm);
    assert.equal(snapshot.usablePackKwh, 75);
    assert.equal(snapshot.source, 'tesla');
  });

  it('queries both Fleet API regions when TESLA_REGION is auto', () => {
    assert.deepEqual(tesla.teslaRegionBases('auto'), [
      'https://fleet-api.prd.na.vn.cloud.tesla.com',
      'https://fleet-api.prd.eu.vn.cloud.tesla.com'
    ]);
    assert.deepEqual(tesla.teslaRegionBases('eu'), [
      'https://fleet-api.prd.eu.vn.cloud.tesla.com'
    ]);
  });
});
