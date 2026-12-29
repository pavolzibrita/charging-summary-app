'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { migrate, tesla } = require('./load');

function fixtureJson(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
}

function sessionRow(overrides) {
  const row = [
    'tesla-9002001',
    'tesla',
    '2027-01-01T04:30:00.000Z',
    '2027-01-01',
    35,
    42,
    0,
    23.03,
    0,
    0,
    23.03,
    0.548,
    'Sample City Supercharger',
    'Example Road',
    'INV-9002001.pdf',
    'CAD'
  ];
  Object.keys(overrides || {}).forEach((key) => {
    row[Number(key)] = overrides[key];
  });
  return row;
}

describe('data migration planners', () => {
  it('recomputes session dates from Start Time in America/Toronto', () => {
    const rows = [
      sessionRow(),
      sessionRow({
        0: 'chargehub-1',
        1: 'chargehub',
        2: '2026-12-31T23:30:00-05:00',
        3: '2027-01-01'
      })
    ];
    const changes = migrate.planDateFixes(rows, 2, 3, 'America/Toronto');
    assert.equal(changes.length, 2);
    assert.equal(changes[0].to, '2026-12-31');
    assert.equal(changes[1].to, '2026-12-31');

    const again = migrate.planDateFixes(
      rows.map((row, index) => {
        const copy = row.slice();
        copy[3] = changes[index].to;
        return copy;
      }),
      2,
      3,
      'America/Toronto'
    );
    assert.equal(again.length, 0);
  });

  it('skips the manual baseline odometer row and updates later snapshots', () => {
    const rows = [
      ['2026-01-01', '2026-01-01', 19, '', '', '', '', '', '', 'Manual'],
      ['2027-01-01T04:30:00.000Z', '2027-01-01', 1200, 70, 80, 300, 400, 75, 'online', 'tesla']
    ];
    assert.equal(migrate.findManualBaselineOdometerIndex(rows), 0);
    assert.equal(migrate.shouldSkipOdometerDateFix(rows[0], 0, rows), true);
    assert.equal(migrate.shouldSkipOdometerDateFix(rows[1], 1, rows), false);

    const changes = migrate.planDateFixes(rows, 0, 1, 'America/Toronto', migrate.shouldSkipOdometerDateFix);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].index, 1);
    assert.equal(changes[0].to, '2026-12-31');
  });

  it('treats the earliest empty-source odometer row as the manual baseline', () => {
    const rows = [
      ['2026-01-01', '2026-01-01', 19, '', '', '', '', '', '', ''],
      ['2026-01-02T12:00:00.000Z', '2026-01-02', 40, 70, 80, 300, 400, 75, 'online', 'tesla']
    ];
    assert.equal(migrate.findManualBaselineOdometerIndex(rows), 0);
    const changes = migrate.planDateFixes(rows, 0, 1, 'America/Toronto', migrate.shouldSkipOdometerDateFix);
    assert.equal(changes.length, 0);
  });

  it('updates Tesla Charging Cost and Tax from re-fetched history by Session ID', () => {
    const history = tesla.parseTeslaChargingHistory(fixtureJson('tesla-history-netdue.json'));
    const rows = [sessionRow()];
    const changes = migrate.planTeslaCostFixes(rows, migrate.indexTeslaSessionsById(history));
    assert.equal(changes.length, 1);
    assert.equal(changes[0].sessionId, 'tesla-9002001');
    assert.equal(changes[0].chargingCost, 20.38);
    assert.equal(changes[0].tax, 2.65);

    const updated = sessionRow({ 7: 20.38, 9: 2.65 });
    const second = migrate.planTeslaCostFixes([updated], migrate.indexTeslaSessionsById(history));
    assert.equal(second.length, 0);
  });

  it('splits stored Tesla tax only when Charging Cost still includes it', () => {
    const alreadySplit = migrate.splitTeslaCostFromStored({
      chargingCost: 20.38,
      idleFee: 0,
      activationFee: 0,
      tax: 2.65,
      totalCost: 23.03
    });
    assert.equal(alreadySplit, null);

    const inclusive = migrate.splitTeslaCostFromStored({
      chargingCost: 23.03,
      idleFee: 0,
      activationFee: 0,
      tax: 2.65,
      totalCost: 23.03
    });
    assert.deepEqual(inclusive, { chargingCost: 20.38, tax: 2.65 });

    const cannotSplit = migrate.splitTeslaCostFromStored({
      chargingCost: 23.03,
      idleFee: 0,
      activationFee: 0,
      tax: 0,
      totalCost: 23.03
    });
    assert.equal(cannotSplit, null);
  });

  it('does not plan Tesla cost updates for ChargeHub rows', () => {
    const rows = [sessionRow({ 0: 'chargehub-1', 1: 'chargehub' })];
    const history = tesla.parseTeslaChargingHistory(fixtureJson('tesla-history-netdue.json'));
    assert.equal(migrate.planTeslaCostFixes(rows, migrate.indexTeslaSessionsById(history)).length, 0);
  });

  it('recomputes odometer dates from Sheets Date objects and yyyy-MM-dd HH:mm text', () => {
    const rows = [
      ['2026-01-01', '2026-01-01', 19, '', '', '', '', '', '', 'Manual'],
      [new Date('2026-12-28T16:11:00.000Z'), '2026-12-29', 1200, 70, 80, 300, 400, 75, 'online', 'tesla'],
      ['2026-12-28 11:11', '2026-12-29', 1201, 71, 80, 300, 400, 75, 'online', 'tesla']
    ];
    const changes = migrate.planDateFixes(rows, 0, 1, 'America/Toronto', migrate.shouldSkipOdometerDateFix);
    assert.equal(changes.length, 2);
    assert.equal(changes[0].to, '2026-12-28');
    assert.equal(changes[1].to, '2026-12-28');
  });

  it('exposes migrateDataFixes on the Charging Summary menu', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
    assert.match(main, /migrateDataFixes/);
    assert.match(main, /Fix dates and Tesla tax/);
  });
});
