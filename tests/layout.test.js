'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function readSrc(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
}

describe('Metrics and Dashboard layout', () => {
  it('keeps each Metrics spill table in dedicated columns', () => {
    const sheet = readSrc('sheet.js');
    assert.match(sheet, /Weekly Usage/);
    assert.match(sheet, /D4:D/);
    assert.match(sheet, /Session Progression/);
    assert.match(sheet, /I4/);
    assert.match(sheet, /Efficiency Over Time/);
    assert.match(sheet, /P4/);
    assert.match(sheet, /Monthly Summary/);
    assert.match(sheet, /X4/);
    assert.match(sheet, /Top Stations/);
    assert.match(sheet, /AG4/);
    assert.match(sheet, /Battery Health/);
    assert.match(sheet, /AM4/);
    assert.doesNotMatch(sheet, /A15'\)\.setValue\('Efficiency Over Time'\)/);
    assert.doesNotMatch(sheet, /getRange\('A16:F16'\)/);
    assert.match(sheet, /setNumberFormat\('yyyy-mm-dd'\)/);
    assert.match(sheet, /setNumberFormat\('\$#,##0\.00'\)/);
    assert.match(sheet, /setNumberFormat\('0\.0%'\)/);
  });

  it('unfreezes Dashboard rows before clearing and merging the header', () => {
    const dashboard = readSrc('dashboard.js');
    const freezeAt = dashboard.indexOf('sheet.setFrozenRows(0)');
    const clearAt = dashboard.indexOf('sheet.clear()');
    const mergeAt = dashboard.indexOf("sheet.getRange('A1:P2').merge()");
    assert.ok(freezeAt !== -1 && clearAt !== -1 && mergeAt !== -1);
    assert.ok(freezeAt < clearAt);
    assert.ok(clearAt < mergeAt);
    assert.match(dashboard, /sheet\.setFrozenColumns\(0\)/);
    assert.match(dashboard, /This Month vs\. Last Month/);
    assert.match(dashboard, /Top Stations by Energy & Cost/);
    assert.match(dashboard, /Battery Health Trend/);
  });
});
