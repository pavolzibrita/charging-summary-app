'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const previewPath = path.join(root, 'examples', 'dashboard-preview.html');
const svgPath = path.join(root, 'docs', 'dashboard-preview.svg');
const readmePath = path.join(root, 'README.md');

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

const PERSONAL_DATA_PATTERNS = [
  { name: 'email address', pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  { name: 'VIN-like token', pattern: /\b[A-HJ-NPR-Z0-9]{17}\b/ },
  { name: 'Google spreadsheet id', pattern: /\/spreadsheets\/d\/[a-zA-Z0-9-_]{20,}/ },
  { name: 'Apps Script id assignment', pattern: /script\.google\.com\/d\/[a-zA-Z0-9-_]+/ },
  { name: 'personal mailbox host', pattern: /gmail\.com|googlemail\.com/i }
];

describe('Dashboard preview artifacts', () => {
  it('ships a self-contained synthetic Dashboard preview page', () => {
    assert.equal(fs.existsSync(previewPath), true);
    const html = read(previewPath);
    assert.match(html, /Interactive static preview with synthetic sample data/);
    assert.match(html, /run setupSheet\(\) in Google Sheets to generate this live dashboard automatically/);
    assert.match(html, /Example dataset — 2026 EV, 80% daily target/);
    assert.match(html, /Tesla Rated Range @ 80%/);
    assert.match(html, /Real-World Range @ 80%/);
    assert.match(html, /Billed Efficiency \(kWh\/100 km\)/);
    assert.match(html, /Parked Drain \(%\/day\)/);
    assert.match(html, /Weekly Energy Usage \(kWh\)/);
    assert.match(html, /Cost per kWh Over Time \(\$\/kWh\)/);
    assert.match(html, /Cost per km Over Time \(\$\/km\)/);
    assert.match(html, /Estimated Range Over Time \(km\)/);
    assert.match(html, /Monthly Spend \(\$\) &amp; Energy \(kWh\)/);
    assert.match(html, /Monthly Distance Driven \(km\)/);
    assert.match(html, /Battery Health Trend/);
    assert.match(html, /This Month vs\. Last Month/);
    assert.match(html, /Session Averages &amp; Fees/);
    assert.match(html, /Monthly Summary \(Last 12 Months\)/);
    assert.match(html, /Top Stations by Energy &amp; Cost/);
    assert.match(html, /Maple Mall DC Fast/);
    assert.match(html, /Northgate Supercharger/);
    assert.match(html, /Riverside Plaza Level 2/);
    assert.match(html, /Westfield Hub DC/);
    assert.match(html, /Harborview Supercharger/);
    assert.match(html, /Oakridge Community Charger/);
    assert.match(html, /http:\/\/www\.w3\.org\/2000\/svg/);
    assert.match(html, /createElementNS/);
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    assert.doesNotMatch(html, /<link[^>]+href=/i);
  });

  it('keeps the preview page and README snapshot free of personal data', () => {
    const files = [previewPath, svgPath];
    files.forEach((filePath) => {
      assert.equal(fs.existsSync(filePath), true, filePath + ' should exist');
      const text = read(filePath);
      PERSONAL_DATA_PATTERNS.forEach((rule) => {
        assert.doesNotMatch(text, rule.pattern, filePath + ' contains a ' + rule.name);
      });
    });
  });

  it('documents the preview and sheet template near the top of the README', () => {
    const readme = read(readmePath);
    const previewAt = readme.indexOf('## Dashboard Preview & Sheet Template');
    const whatAt = readme.indexOf('## What it does');
    assert.ok(previewAt !== -1);
    assert.ok(whatAt !== -1);
    assert.ok(previewAt < whatAt);
    assert.match(readme, /!\[Charging Summary App Dashboard Preview \(sample data\)\]\(docs\/dashboard-preview\.svg\)/);
    assert.match(readme, /examples\/dashboard-preview\.html/);
    assert.match(readme, /setupSheet\(\)/);
    assert.match(readme, /`Dashboard`/);
    assert.match(readme, /`Sessions`/);
    assert.match(readme, /`Odometer`/);
    assert.match(readme, /`Metrics`/);
    assert.match(readme, /`Logs`/);
  });
});
