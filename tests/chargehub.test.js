'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chargehub } = require('./load');

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
}

describe('ChargeHub receipt parsing', () => {
  it('parses a taxed receipt with fees, energy, and station details', () => {
    const session = chargehub.parseChargeHubReceipt(fixture('chargehub-taxed.txt'), '', {
      messageId: 'msg-taxed-1',
      currency: 'CAD'
    });

    assert.equal(session.sessionId, 'CH-10041');
    assert.equal(session.provider, 'chargehub');
    assert.equal(session.date, '2026-03-15');
    assert.equal(session.durationMin, 42);
    assert.equal(session.energyKwh, 28.45);
    assert.equal(session.activationFee, 1.25);
    assert.equal(session.chargingCost, 12.8);
    assert.equal(session.idleFee, 0);
    assert.equal(session.tax, 1.83);
    assert.equal(session.totalCost, 15.88);
    assert.equal(session.stationName, 'Example Plaza Charger');
    assert.equal(session.address, '100 Example Street, Sample City');
    assert.equal(session.sourceRef, 'msg-taxed-1');
    assert.ok(Math.abs(session.costPerKwh - 15.88 / 28.45) < 1e-9);
  });

  it('parses a $0 free session without dropping the row', () => {
    const session = chargehub.parseChargeHubReceipt(fixture('chargehub-free.txt'), '', {
      messageId: 'msg-free-1'
    });

    assert.equal(session.sessionId, 'CH-FREE-9');
    assert.equal(session.durationMin, 70);
    assert.equal(session.energyKwh, 16.2);
    assert.equal(session.totalCost, 0);
    assert.equal(session.activationFee, 0);
    assert.equal(session.tax, 0);
    assert.equal(session.costPerKwh, 0);
  });

  it('falls back to HTML when the plain-text body is empty', () => {
    const session = chargehub.parseChargeHubReceipt('', fixture('chargehub-receipt.html'), {
      messageId: 'msg-html-1'
    });

    assert.equal(session.sessionId, 'CH-HTML-77');
    assert.equal(session.energyKwh, 22);
    assert.equal(session.idleFee, 2);
    assert.equal(session.totalCost, 14.86);
    assert.equal(session.stationName, 'Harbourfront DC');
  });

  it('builds a deterministic fallback session id when the receipt id is missing', () => {
    const text = [
      'Charging Session Receipt',
      'Start Time: 2026-06-01 10:00',
      'Duration: 20 minutes',
      'Energy: 10 kWh',
      'Station: Fallback Station',
      'Total: $4.50'
    ].join('\n');

    const first = chargehub.parseChargeHubReceipt(text, '', { messageId: 'msg-fallback' });
    const second = chargehub.parseChargeHubReceipt(text, '', { messageId: 'msg-fallback' });
    assert.match(first.sessionId, /^chargehub-[0-9a-f]{8}$/);
    assert.equal(first.sessionId, second.sessionId);
  });

  it('parses markdown ChargeHub receipts with Transaction ID and multi-fee lines', () => {
    const session = chargehub.parseChargeHubReceipt(fixture('chargehub-markdown.txt'), '', {
      messageId: 'msg-markdown-1',
      subject: 'Charging Session Receipt for 2026-12-26 2:08:01 PM - Transaction ID 01234567',
      currency: 'CAD'
    });

    assert.equal(session.sessionId, 'chargehub-01234567');
    assert.notEqual(session.sessionId, 'ChargeHub');
    assert.equal(session.date, '2026-12-26');
    assert.ok(Math.abs(session.durationMin - (110 + 22 / 60)) < 1e-9);
    assert.equal(session.energyKwh, 11.1);
    assert.equal(session.chargingCost, 2.79);
    assert.equal(session.activationFee, 0.66);
    assert.equal(session.idleFee, 0);
    assert.equal(session.tax, 0.09);
    assert.equal(session.totalCost, 3.54);
    assert.equal(session.stationName, '100 Example Drive');
    assert.equal(session.address, '100 Example Drive, Example City, ON, A1A 1A1');
    assert.equal(session.currency, 'CAD');
    assert.equal(session.sourceRef, 'msg-markdown-1');
  });

  it('does not treat the word ChargeHub as a session id', () => {
    const text = [
      'Charging Session Receipt from ChargeHub',
      'Start Time: 2026-06-01 10:00',
      'Duration: 20 minutes',
      'Energy: 10 kWh',
      'Station: Fallback Station',
      'Total: $4.50'
    ].join('\n');
    const session = chargehub.parseChargeHubReceipt(text, '', {
      messageId: 'msg-chargehub-word',
      subject: 'Charging Session Receipt for 2026-06-01 10:00:00 AM - Transaction ID 07654321'
    });
    assert.equal(session.sessionId, 'chargehub-07654321');
  });
});
