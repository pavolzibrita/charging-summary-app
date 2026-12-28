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
