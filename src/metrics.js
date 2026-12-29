/**
 * Metric math shared by the dashboard formulas' documentation and Node tests.
 * Spreadsheet formulas remain the source of truth on the Metrics tab; these
 * helpers make the same calculations unit-testable.
 */

function costPerKwh(totalCost, energyKwh) {
  var cost = toNumber(totalCost);
  var energy = toNumber(energyKwh);
  if (cost === null || energy === null || energy === 0) return null;
  return cost / energy;
}

function costPerKm(totalCost, distanceKm) {
  var cost = toNumber(totalCost);
  var km = toNumber(distanceKm);
  if (cost === null || km === null || km === 0) return null;
  return cost / km;
}

function efficiencyKwhPer100Km(energyKwh, distanceKm) {
  var energy = toNumber(energyKwh);
  var km = toNumber(distanceKm);
  if (energy === null || km === null || km === 0) return null;
  return energy / km * 100;
}

/**
 * Normalize a battery % reading to a 0..1 fraction.
 * Tesla API writes 0..100 (80, 29). Google Sheets stores a typed
 * percent such as 80% as 0.8. Values greater than 1 are treated as
 * 0..100; values at or below 1 are already fractions.
 * @param {number} batteryPct
 * @return {number|null}
 */
function normalizeBatteryFraction(batteryPct) {
  var val = toNumber(batteryPct);
  if (val === null) return null;
  return val > 1 ? val / 100 : val;
}

/**
 * Net pack energy implied by the change in battery %.
 * Positive values mean the pack finished lower than it started, so that
 * stored energy was consumed in addition to billed charging.
 * Missing battery % or pack size falls back to 0.
 * Accepts either 0..100 (Tesla) or 0..1 (Sheets percent) inputs.
 * @param {number} firstBatteryPct
 * @param {number} latestBatteryPct
 * @param {number} usablePackKwh
 * @return {number}
 */
function netBatteryDeltaKwh(firstBatteryPct, latestBatteryPct, usablePackKwh) {
  var first = normalizeBatteryFraction(firstBatteryPct);
  var latest = normalizeBatteryFraction(latestBatteryPct);
  var pack = toNumber(usablePackKwh);
  if (first === null || latest === null || pack === null) return 0;
  return (first - latest) * pack;
}

/**
 * Billed charging energy plus net battery state-of-charge change.
 * @param {number} billedKwh
 * @param {number} netDeltaKwh
 * @return {number}
 */
function batteryAdjustedEnergyKwh(billedKwh, netDeltaKwh) {
  var billed = toNumber(billedKwh);
  var delta = toNumber(netDeltaKwh);
  return (billed === null ? 0 : billed) + (delta === null ? 0 : delta);
}

/**
 * Real-world range at 100% from usable pack and battery-adjusted consumption.
 * @param {number} usablePackKwh
 * @param {number} adjustedEnergyKwh
 * @param {number} distanceKm
 * @return {number|null}
 */
function realWorldRangeAt100Km(usablePackKwh, adjustedEnergyKwh, distanceKm) {
  var pack = toNumber(usablePackKwh);
  var energy = toNumber(adjustedEnergyKwh);
  var km = toNumber(distanceKm);
  if (pack === null || energy === null || km === null) return null;
  if (pack <= 0 || energy <= 0 || km <= 0) return null;
  return pack / (energy / km);
}

/**
 * Implied rated range at 100% state of charge.
 * @param {number} ratedRangeKm
 * @param {number} batteryPct
 * @return {number|null}
 */
function impliedHundredPercentRangeKm(ratedRangeKm, batteryPct) {
  var range = toNumber(ratedRangeKm);
  var pct = toNumber(batteryPct);
  if (range === null || pct === null || pct <= 0) return null;
  return range / (pct / 100);
}

/**
 * Estimated range at a target charge limit.
 * @param {number} implied100Km
 * @param {number} targetPct
 * @return {number|null}
 */
function estimatedRangeAtPct(implied100Km, targetPct) {
  var range = toNumber(implied100Km);
  var pct = toNumber(targetPct);
  if (range === null || pct === null) return null;
  return range * (pct / 100);
}

/**
 * Distance driven between the earliest and latest odometer snapshots.
 * @param {number[]} odometerKmValues
 * @return {number}
 */
function distanceDrivenKm(odometerKmValues) {
  var values = (odometerKmValues || []).map(toNumber).filter(function (n) {
    return n !== null;
  });
  if (values.length < 2) return 0;
  return Math.max.apply(null, values) - Math.min.apply(null, values);
}

function dateKeyFromValue_(value) {
  if (value === null || value === undefined || value === '') return '';
  var text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  var parsed = parseDateTime(value);
  return parsed ? toIsoDate(parsed) : '';
}

function sessionDateKey_(session) {
  if (!session) return '';
  var fromDate = dateKeyFromValue_(session.date);
  if (fromDate) return fromDate;
  var parsed = parseDateTime(session.startTime);
  return parsed ? toIsoDate(parsed) : '';
}

function odometerDateKey_(snapshot) {
  if (!snapshot) return '';
  var fields = Array.isArray(snapshot) ? odometerSnapshotFields_(snapshot) : snapshot;
  var fromDate = dateKeyFromValue_(fields && fields.date);
  if (fromDate) return fromDate;
  var parsed = parseDateTime(fields && fields.timestamp);
  return parsed ? toIsoDate(parsed) : '';
}

/**
 * Instant of an odometer snapshot in milliseconds, or null.
 * Prefers Timestamp and falls back to Date. Accepts Date objects, ISO strings,
 * and Sheets display text.
 * @param {Object|Array} snapshot
 * @return {number|null}
 */
function odometerSnapshotTimeMs(snapshot) {
  var fields = odometerSnapshotFields_(snapshot);
  if (!fields && snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    fields = snapshot;
  }
  if (!fields) return null;
  var parsed = parseDateTime(fields.timestamp) || parseDateTime(fields.date);
  return parsed ? parsed.getTime() : null;
}

/**
 * Sort odometer snapshots by parsed timestamp. Equal or missing times keep
 * their original order so same-day rows stay chronological when timestamps match.
 * @param {Array<Object|Array>} snapshots
 * @return {Array<Object|Array>}
 */
function sortOdometerSnapshotsChronologically(snapshots) {
  return (snapshots || []).map(function (snap, index) {
    return { snap: snap, index: index, time: odometerSnapshotTimeMs(snap) };
  }).sort(function (a, b) {
    var ta = a.time === null ? Infinity : a.time;
    var tb = b.time === null ? Infinity : b.time;
    if (ta !== tb) return ta - tb;
    return a.index - b.index;
  }).map(function (row) {
    return row.snap;
  });
}

/**
 * Latest odometer snapshot from mixed sheet rows or objects.
 * @param {Array<Object|Array>} rows
 * @return {Object|null}
 */
function latestOdometerSnapshotFromRows(rows) {
  var latest = null;
  var latestTime = -1;
  (rows || []).forEach(function (row) {
    var fields = odometerSnapshotFields_(row);
    if (!fields) return;
    var time = odometerSnapshotTimeMs(fields);
    var rank = time === null ? -1 : time;
    if (!latest || rank >= latestTime) {
      latestTime = rank;
      latest = {
        timestamp: time === null ? (fields.timestamp || fields.date || '') : new Date(time).toISOString(),
        date: fields.date || '',
        odometerKm: fields.odometerKm,
        batteryPct: fields.batteryPct,
        source: fields.source
      };
    }
  });
  return latest;
}

/**
 * Earliest odometer baseline date (YYYY-MM-DD), or ''.
 * @param {Array<Object>} snapshots
 * @return {string}
 */
function baselineOdometerDate(snapshots) {
  var dates = (snapshots || []).map(odometerDateKey_).filter(Boolean).sort();
  return dates.length ? dates[0] : '';
}

/**
 * Sessions on or after the baseline odometer date. If no baseline exists,
 * every session is kept.
 * @param {Array<Object>} sessions
 * @param {string} baselineDate
 * @return {Array<Object>}
 */
function sessionsOnOrAfterBaseline(sessions, baselineDate) {
  var baseline = baselineDate ? String(baselineDate).slice(0, 10) : '';
  return (sessions || []).filter(function (session) {
    if (!baseline) return true;
    var date = sessionDateKey_(session);
    return date && date >= baseline;
  });
}

function sumSessionField_(sessions, field) {
  var total = 0;
  (sessions || []).forEach(function (session) {
    var value = toNumber(session && session[field]);
    if (value !== null) total += value;
  });
  return total;
}

/**
 * Cost per km using only spend on or after the first odometer baseline date.
 * @param {Array<Object>} sessions
 * @param {Array<Object>} snapshots
 * @return {number|null}
 */
function costPerKmSinceBaseline(sessions, snapshots) {
  var baseline = baselineOdometerDate(snapshots);
  var eligible = sessionsOnOrAfterBaseline(sessions, baseline);
  var spend = sumSessionField_(eligible, 'totalCost');
  var distance = distanceDrivenKm((snapshots || []).map(function (snap) {
    return snap && snap.odometerKm;
  }));
  return costPerKm(spend, distance);
}

/**
 * Spend-to-date at an odometer reading, counting only sessions on or after
 * the baseline date and on or before the snapshot date.
 * @param {Array<Object>} sessions
 * @param {string} snapshotDate
 * @param {string} baselineDate
 * @return {number}
 */
function spendToDateSinceBaseline(sessions, snapshotDate, baselineDate) {
  var end = snapshotDate ? String(snapshotDate).slice(0, 10) : '';
  var baseline = baselineDate ? String(baselineDate).slice(0, 10) : '';
  var total = 0;
  (sessions || []).forEach(function (session) {
    var date = sessionDateKey_(session);
    if (!date) return;
    if (baseline && date < baseline) return;
    if (end && date > end) return;
    var cost = toNumber(session.totalCost);
    if (cost !== null) total += cost;
  });
  return total;
}

function monthKeyFromDate_(value) {
  var text = value ? String(value).slice(0, 10) : '';
  if (/^\d{4}-\d{2}/.test(text)) return text.slice(0, 7);
  var parsed = parseDateTime(value);
  if (!parsed) return '';
  return toIsoDate(parsed).slice(0, 7);
}

function odometerReadings_(snapshots) {
  return sortOdometerSnapshotsChronologically(snapshots).map(function (snap) {
    return {
      date: odometerDateKey_(snap),
      km: toNumber(snap && snap.odometerKm),
      batteryPct: toNumber(snap && snap.batteryPct),
      usablePackKwh: toNumber(snap && snap.usablePackKwh),
      timestamp: snap && (snap.timestamp || snap.date || '')
    };
  }).filter(function (row) {
    return row.date && row.km !== null;
  });
}

function sortedOdometerSnapshots_(snapshots) {
  return sortOdometerSnapshotsChronologically(snapshots).filter(function (snap) {
    return snap && toNumber(snap.odometerKm) !== null && odometerDateKey_(snap);
  });
}

/**
 * Battery % on the earliest odometer snapshot, or null.
 * @param {Array<Object>} snapshots
 * @return {number|null}
 */
function firstOdometerBatteryPct(snapshots) {
  var rows = sortedOdometerSnapshots_(snapshots);
  if (!rows.length) return null;
  return toNumber(rows[0].batteryPct);
}

/**
 * Battery % on the latest odometer snapshot, or null.
 * @param {Array<Object>} snapshots
 * @return {number|null}
 */
function latestOdometerBatteryPct(snapshots) {
  var rows = sortedOdometerSnapshots_(snapshots);
  if (!rows.length) return null;
  return toNumber(rows[rows.length - 1].batteryPct);
}

/**
 * Latest non-empty usable pack reading.
 * @param {Array<Object>} snapshots
 * @return {number|null}
 */
function latestUsablePackKwh(snapshots) {
  var rows = sortedOdometerSnapshots_(snapshots);
  return lastNonEmptyNumber_(rows.map(function (snap) {
    return snap && snap.usablePackKwh;
  }));
}

/**
 * Billed session energy on or after the first odometer baseline date.
 * @param {Array<Object>} sessions
 * @param {Array<Object>} snapshots
 * @return {number}
 */
function billedEnergySinceBaseline(sessions, snapshots) {
  var baseline = baselineOdometerDate(snapshots);
  return sumSessionField_(sessionsOnOrAfterBaseline(sessions, baseline), 'energyKwh');
}

/**
 * Battery-adjusted efficiency and range from billed energy, odometer
 * distance, and net pack state-of-charge change.
 * @param {Array<Object>} sessions
 * @param {Array<Object>} snapshots
 * @param {number=} targetPct
 * @return {Object}
 */
function realWorldEfficiencyAndRange(sessions, snapshots, targetPct) {
  var distance = distanceDrivenKm((snapshots || []).map(function (snap) {
    return snap && snap.odometerKm;
  }));
  var billed = billedEnergySinceBaseline(sessions, snapshots);
  var firstPct = firstOdometerBatteryPct(snapshots);
  var latestPct = latestOdometerBatteryPct(snapshots);
  var pack = latestUsablePackKwh(snapshots);
  var delta = netBatteryDeltaKwh(firstPct, latestPct, pack);
  var adjusted = batteryAdjustedEnergyKwh(billed, delta);
  var range100 = realWorldRangeAt100Km(pack, adjusted, distance);
  var target = toNumber(targetPct);
  return {
    firstBatteryPct: firstPct,
    latestBatteryPct: latestPct,
    latestUsablePackKwh: pack,
    netBatteryDeltaKwh: delta,
    billedKwhSinceBaseline: billed,
    batteryAdjustedEnergyKwh: adjusted,
    distanceKm: distance,
    billedEfficiencyKwhPer100Km: efficiencyKwhPer100Km(billed, distance),
    realWorldEfficiencyKwhPer100Km: efficiencyKwhPer100Km(adjusted, distance),
    realWorldRangeAt100Km: range100,
    realWorldRangeAtTargetKm: estimatedRangeAtPct(range100, target === null ? 80 : target)
  };
}

/**
 * Per-snapshot real-world range using billed energy and battery % through
 * each odometer reading.
 * @param {Array<Object>} sessions
 * @param {Array<Object>} snapshots
 * @param {number=} targetPct
 * @return {Array<Object>}
 */
function realWorldRangeSeries(sessions, snapshots, targetPct) {
  var rows = sortedOdometerSnapshots_(snapshots);
  if (!rows.length) return [];
  var baseline = odometerDateKey_(rows[0]);
  var minKm = rows[0].odometerKm;
  var firstPct = toNumber(rows[0].batteryPct);
  var latestPack = latestUsablePackKwh(rows);
  var target = toNumber(targetPct);
  if (target === null) target = 80;

  return rows.map(function (snap) {
    var date = odometerDateKey_(snap);
    var km = toNumber(snap.odometerKm);
    var distance = km === null ? 0 : Math.max(0, km - minKm);
    var billed = 0;
    (sessions || []).forEach(function (session) {
      var sessionDate = sessionDateKey_(session);
      if (!sessionDate) return;
      if (baseline && sessionDate < baseline) return;
      if (date && sessionDate > date) return;
      var energy = toNumber(session.energyKwh);
      if (energy !== null) billed += energy;
    });
    var pack = toNumber(snap.usablePackKwh);
    if (pack === null) pack = latestPack;
    var delta = netBatteryDeltaKwh(firstPct, snap.batteryPct, pack);
    var adjusted = batteryAdjustedEnergyKwh(billed, delta);
    var range100 = realWorldRangeAt100Km(pack, adjusted, distance);
    return {
      date: date,
      odometerKm: km,
      distanceKm: distance,
      billedKwh: billed,
      batteryAdjustedEnergyKwh: adjusted,
      realWorldRangeAt100Km: range100,
      realWorldRangeAtTargetKm: estimatedRangeAtPct(range100, target)
    };
  });
}

function lastOdometerBefore_(readings, dateKey) {
  var last = null;
  for (var i = 0; i < readings.length; i++) {
    if (readings[i].date < dateKey) last = readings[i];
    else break;
  }
  return last;
}

function monthEndDate_(monthKey) {
  var parts = String(monthKey).split('-');
  var year = Number(parts[0]);
  var month = Number(parts[1]);
  var end = new Date(Date.UTC(year, month, 0));
  return toIsoDate(end, 'UTC');
}

/**
 * One summary row per calendar month.
 * @param {Array<Object>} sessions
 * @param {Array<Object>} snapshots
 * @return {Array<Object>}
 */
function monthlySummaries(sessions, snapshots) {
  var months = {};
  (sessions || []).forEach(function (session) {
    var key = monthKeyFromDate_(sessionDateKey_(session) || session.startTime);
    if (!key) return;
    if (!months[key]) {
      months[key] = { month: key, sessions: 0, energyKwh: 0, totalSpend: 0 };
    }
    months[key].sessions += 1;
    months[key].energyKwh += toNumber(session.energyKwh) || 0;
    months[key].totalSpend += toNumber(session.totalCost) || 0;
  });

  var readings = odometerReadings_(snapshots);
  return Object.keys(months).sort().map(function (key) {
    var row = months[key];
    var start = key + '-01';
    var end = monthEndDate_(key);
    var inMonth = readings.filter(function (row) {
      return row.date >= start && row.date <= end;
    });
    var distance = 0;
    if (inMonth.length) {
      var maxInMonth = Math.max.apply(null, inMonth.map(function (row) { return row.km; }));
      var minInMonth = Math.min.apply(null, inMonth.map(function (row) { return row.km; }));
      var beforeReading = lastOdometerBefore_(readings, start);
      var prior = beforeReading ? beforeReading.km : minInMonth;
      distance = Math.max(0, maxInMonth - prior);
    }
    return {
      month: key,
      sessions: row.sessions,
      energyKwh: row.energyKwh,
      totalSpend: row.totalSpend,
      avgCostPerKwh: costPerKwh(row.totalSpend, row.energyKwh),
      distanceKm: distance,
      avgCostPerKm: costPerKm(row.totalSpend, distance),
      efficiencyKwhPer100Km: efficiencyKwhPer100Km(row.energyKwh, distance)
    };
  });
}

/**
 * Month-to-date spend extrapolated across the full month.
 * @param {number} mtdSpend
 * @param {Date|string} today
 * @return {number|null}
 */
function projectedMonthEndSpend(mtdSpend, today) {
  var spend = toNumber(mtdSpend);
  var date = today instanceof Date ? today : parseDateTime(today);
  if (spend === null || !date) return null;
  var day = date.getDate();
  if (!day) return null;
  var lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return spend / day * lastDay;
}

function firstNonEmptyNumber_(values) {
  for (var i = 0; i < (values || []).length; i++) {
    var n = toNumber(values[i]);
    if (n !== null) return n;
  }
  return null;
}

function lastNonEmptyNumber_(values) {
  for (var i = (values || []).length - 1; i >= 0; i--) {
    var n = toNumber(values[i]);
    if (n !== null) return n;
  }
  return null;
}

/**
 * Degradation versus the earliest non-empty usable pack or 100% range reading.
 * Positive values mean capacity or range declined.
 * @param {Array<Object>} snapshots
 * @return {{usablePackPct: number|null, rangePct: number|null, degradationPct: number|null}}
 */
function batteryDegradation(snapshots) {
  var ordered = sortOdometerSnapshotsChronologically(snapshots);
  var packs = ordered.map(function (snap) { return snap && snap.usablePackKwh; });
  var ranges = ordered.map(function (snap) { return snap && snap.implied100RangeKm; });
  var firstPack = firstNonEmptyNumber_(packs);
  var lastPack = lastNonEmptyNumber_(packs);
  var firstRange = firstNonEmptyNumber_(ranges);
  var lastRange = lastNonEmptyNumber_(ranges);
  var packPct = (firstPack && lastPack !== null) ? (firstPack - lastPack) / firstPack : null;
  var rangePct = (firstRange && lastRange !== null) ? (firstRange - lastRange) / firstRange : null;
  return {
    usablePackPct: packPct,
    rangePct: rangePct,
    degradationPct: packPct !== null ? packPct : rangePct
  };
}

/**
 * Trailing rolling average. Empty inputs stay empty.
 * @param {Array<number|null>} values
 * @param {number} windowSize
 * @return {Array<number|null>}
 */
function rollingAverage(values, windowSize) {
  var window = Math.max(1, windowSize || 3);
  var series = values || [];
  return series.map(function (_value, index) {
    var start = Math.max(0, index - window + 1);
    var slice = [];
    for (var i = start; i <= index; i++) {
      var n = toNumber(series[i]);
      if (n !== null) slice.push(n);
    }
    if (!slice.length) return null;
    var sum = slice.reduce(function (acc, n) { return acc + n; }, 0);
    return sum / slice.length;
  });
}

/**
 * Compact session averages and fee totals.
 * @param {Array<Object>} sessions
 * @return {Object}
 */
function sessionAverages(sessions) {
  var rows = sessions || [];
  var count = rows.length;
  var totalCost = sumSessionField_(rows, 'totalCost');
  var totalEnergy = sumSessionField_(rows, 'energyKwh');
  var totalDuration = sumSessionField_(rows, 'durationMin');
  var activation = sumSessionField_(rows, 'activationFee');
  var idle = sumSessionField_(rows, 'idleFee');
  var hours = totalDuration / 60;
  return {
    avgCostPerSession: count ? totalCost / count : null,
    avgKwhPerSession: count ? totalEnergy / count : null,
    avgDurationMin: count ? totalDuration / count : null,
    avgChargingPowerKw: hours ? totalEnergy / hours : null,
    totalHoursCharging: hours,
    totalActivationAndIdleFees: activation + idle
  };
}

/**
 * Top stations grouped by Station Name only.
 * @param {Array<Object>} sessions
 * @param {number=} limit
 * @return {Array<Object>}
 */
function topStationsBySpend(sessions, limit) {
  var groups = {};
  (sessions || []).forEach(function (session) {
    var name = session && session.stationName ? String(session.stationName).trim() : '';
    if (!name) return;
    if (!groups[name]) {
      groups[name] = { stationName: name, sessions: 0, energyKwh: 0, totalSpend: 0 };
    }
    groups[name].sessions += 1;
    groups[name].energyKwh += toNumber(session.energyKwh) || 0;
    groups[name].totalSpend += toNumber(session.totalCost) || 0;
  });
  var rows = Object.keys(groups).map(function (name) {
    var row = groups[name];
    row.avgCostPerKwh = costPerKwh(row.totalSpend, row.energyKwh);
    return row;
  }).sort(function (a, b) {
    if (b.totalSpend !== a.totalSpend) return b.totalSpend - a.totalSpend;
    return b.energyKwh - a.energyKwh;
  });
  var max = limit || 10;
  return rows.slice(0, max);
}

/**
 * Estimate usable pack size from remaining energy and state of charge.
 * Falls back to a configured default when counters are missing.
 * @param {Object} chargeState
 * @param {number|null} fallbackKwh
 * @return {number|null}
 */
function estimateUsablePackKwh(chargeState, fallbackKwh) {
  var state = chargeState || {};
  var remaining = toNumber(state.energy_remaining);
  var batteryPct = toNumber(state.battery_level);
  if (remaining !== null && batteryPct !== null && batteryPct > 0) {
    return remaining / (batteryPct / 100);
  }

  var energyAdded = toNumber(state.charge_energy_added);
  var milesAdded = toNumber(state.charge_miles_added_rated);
  var ratedRangeMiles = toNumber(state.battery_range);
  if (
    energyAdded !== null &&
    energyAdded > 0 &&
    milesAdded !== null &&
    milesAdded > 0 &&
    ratedRangeMiles !== null &&
    ratedRangeMiles > 0
  ) {
    var kwhPerMile = energyAdded / milesAdded;
    return kwhPerMile * ratedRangeMiles / ((batteryPct || 100) / 100);
  }

  return toNumber(fallbackKwh);
}

/**
 * Deduplicate sessions by Session ID, keeping the first occurrence.
 * @param {Array<Object>} sessions
 * @param {Array<string>} existingIds
 * @return {Array<Object>}
 */
function filterNewSessions(sessions, existingIds) {
  var seen = {};
  (existingIds || []).forEach(function (id) {
    if (id) seen[String(id)] = true;
  });
  var fresh = [];
  (sessions || []).forEach(function (session) {
    var id = session && session.sessionId ? String(session.sessionId) : '';
    if (!id || seen[id]) return;
    seen[id] = true;
    fresh.push(session);
  });
  return fresh;
}

/**
 * Deduplicate odometer snapshots by timestamp + odometer reading.
 * @param {Array<Object>} snapshots
 * @param {Array<string>} existingKeys
 * @return {Array<Object>}
 */
function filterNewOdometerSnapshots(snapshots, existingKeys) {
  var seen = {};
  (existingKeys || []).forEach(function (key) {
    if (key) seen[String(key)] = true;
  });
  var fresh = [];
  (snapshots || []).forEach(function (snap) {
    var key = odometerDedupeKey(snap);
    if (!key || seen[key]) return;
    seen[key] = true;
    fresh.push(snap);
  });
  return fresh;
}

function odometerDedupeKey(snapshot) {
  if (!snapshot) return '';
  var fields = odometerSnapshotFields_(snapshot) || snapshot;
  var stamp = fields.timestamp || fields.date || '';
  var parsed = parseDateTime(stamp);
  var stampKey = parsed ? parsed.toISOString() : String(stamp);
  var odo = fields.odometerKm;
  if (odo === null || odo === undefined || odo === '') return '';
  return stampKey + '|' + String(roundTo(odo, 1));
}

var ODOMETER_BATTERY_DELTA_PCT = 1;

/**
 * Convert a battery reading to 0..100 percentage points.
 * Values greater than 1 are already 0..100; values at or below 1 are fractions.
 * @param {*} batteryPct
 * @return {number|null}
 */
function batteryPercentPoints(batteryPct) {
  var fraction = normalizeBatteryFraction(batteryPct);
  return fraction === null ? null : fraction * 100;
}

/**
 * True when two odometer readings match after rounding to 0.1 km.
 * @param {*} left
 * @param {*} right
 * @return {boolean}
 */
function odometerKmEquals(left, right) {
  var a = roundTo(left, 1);
  var b = roundTo(right, 1);
  if (a === null || b === null) return false;
  return a === b;
}

function odometerSnapshotFields_(snapshot) {
  if (!snapshot) return null;
  if (Array.isArray(snapshot)) {
    return {
      timestamp: snapshot[0],
      date: snapshot[1],
      odometerKm: snapshot[2],
      batteryPct: snapshot[3],
      implied100RangeKm: snapshot[6],
      usablePackKwh: snapshot[7],
      source: snapshot[9]
    };
  }
  return snapshot;
}

/**
 * True when a row is a user-entered baseline that cleanup must leave in place.
 * Empty Source is treated as manual so a delivery reading without telemetry is kept.
 * @param {Array|Object} row
 * @return {boolean}
 */
function isProtectedOdometerRow(row) {
  var fields = odometerSnapshotFields_(row) || {};
  var source = String(fields.source || '').trim().toLowerCase();
  return source === 'manual' || source === '';
}

/**
 * Skip a snapshot when km is unchanged (0.1 km) and battery % moved by < 1 point.
 * Elapsed time never keeps a repeat. Missing latest battery with a new battery
 * reading is treated as a change so the first telemetry row after a baseline is kept.
 * @param {Object|Array} latest
 * @param {Object|Array} snapshot
 * @return {boolean}
 */
function shouldSkipUnchangedOdometer(latest, snapshot) {
  var previous = odometerSnapshotFields_(latest);
  var next = odometerSnapshotFields_(snapshot);
  if (!previous || !next) return false;
  if (!odometerKmEquals(previous.odometerKm, next.odometerKm)) return false;

  var latestBatt = batteryPercentPoints(previous.batteryPct);
  var snapBatt = batteryPercentPoints(next.batteryPct);
  if (latestBatt === null && snapBatt !== null) return false;
  if (latestBatt === null || snapBatt === null) return true;
  return Math.abs(latestBatt - snapBatt) < ODOMETER_BATTERY_DELTA_PCT;
}

/**
 * Keep snapshots that change km or battery % versus the previous kept reading.
 * The first snapshot is kept when latest is empty.
 * @param {Array<Object>} snapshots
 * @param {Object|Array=} latest
 * @return {Array<Object>}
 */
function filterUnchangedOdometerSnapshots(snapshots, latest) {
  var kept = [];
  var previous = latest || null;
  (snapshots || []).forEach(function (snap) {
    if (shouldSkipUnchangedOdometer(previous, snap)) return;
    kept.push(snap);
    previous = snap;
  });
  return kept;
}

/**
 * Plan removal of exact-repeat odometer rows, keeping the earliest of each run.
 * Manual / empty-Source rows are never removed. Input order is preserved.
 * @param {Array<Array|Object>} rows
 * @return {{kept: Array, removed: number}}
 */
function planOdometerDedupe(rows) {
  var kept = [];
  var previous = null;
  var removed = 0;
  (rows || []).forEach(function (row) {
    if (isProtectedOdometerRow(row)) {
      kept.push(row);
      previous = row;
      return;
    }
    if (previous && shouldSkipUnchangedOdometer(previous, row)) {
      removed += 1;
      return;
    }
    kept.push(row);
    previous = row;
  });
  return { kept: kept, removed: removed };
}

function odometerPairTime_(snapshot) {
  var fields = odometerSnapshotFields_(snapshot) || {};
  var parsed = parseDateTime(fields.timestamp) || parseDateTime(fields.date);
  return parsed ? parsed.getTime() : null;
}

/**
 * Parked drain from consecutive odometer pairs where km did not change and
 * battery % decreased. Charging pairs (battery increased) are excluded.
 * Average %/day is total drop divided by sampled parked days.
 * @param {Array<Object|Array>} snapshots
 * @param {number=} implied100RangeKm
 * @return {{avgPctPerDay: number|null, ratedKmLostPerDay: number|null, parkedHours: number|null, pairCount: number}}
 */
function parkedDrainFromSnapshots(snapshots, implied100RangeKm) {
  var rows = sortOdometerSnapshotsChronologically(snapshots).map(odometerSnapshotFields_).filter(function (snap) {
    return snap && toNumber(snap.odometerKm) !== null && odometerPairTime_(snap) !== null;
  });

  var totalDrop = 0;
  var totalHours = 0;
  var pairCount = 0;
  for (var i = 1; i < rows.length; i++) {
    var previous = rows[i - 1];
    var current = rows[i];
    if (!odometerKmEquals(previous.odometerKm, current.odometerKm)) continue;
    var prevBatt = batteryPercentPoints(previous.batteryPct);
    var currBatt = batteryPercentPoints(current.batteryPct);
    if (prevBatt === null || currBatt === null) continue;
    if (currBatt >= prevBatt) continue;
    var hours = (odometerPairTime_(current) - odometerPairTime_(previous)) / 3600000;
    if (!(hours > 0)) continue;
    totalDrop += prevBatt - currBatt;
    totalHours += hours;
    pairCount += 1;
  }

  if (!(totalHours > 0) || pairCount === 0) {
    return {
      avgPctPerDay: null,
      ratedKmLostPerDay: null,
      parkedHours: null,
      pairCount: 0
    };
  }

  var avgPctPerDay = totalDrop / (totalHours / 24);
  var range100 = toNumber(implied100RangeKm);
  if (range100 === null) {
    for (var j = rows.length - 1; j >= 0; j--) {
      range100 = toNumber(rows[j].implied100RangeKm);
      if (range100 !== null) break;
    }
  }
  return {
    avgPctPerDay: avgPctPerDay,
    ratedKmLostPerDay: range100 !== null && range100 > 0 ? avgPctPerDay * range100 / 100 : null,
    parkedHours: totalHours,
    pairCount: pairCount
  };
}

/**
 * Sort sessions chronologically by start time, then session id.
 * @param {Array<Object>} sessions
 * @return {Array<Object>}
 */
function sortSessionsChronologically(sessions) {
  return (sessions || []).slice().sort(function (a, b) {
    var ta = parseDateTime(a.startTime);
    var tb = parseDateTime(b.startTime);
    var na = ta ? ta.getTime() : 0;
    var nb = tb ? tb.getTime() : 0;
    if (na !== nb) return na - nb;
    return String(a.sessionId || '').localeCompare(String(b.sessionId || ''));
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    costPerKwh: costPerKwh,
    costPerKm: costPerKm,
    efficiencyKwhPer100Km: efficiencyKwhPer100Km,
    impliedHundredPercentRangeKm: impliedHundredPercentRangeKm,
    estimatedRangeAtPct: estimatedRangeAtPct,
    normalizeBatteryFraction: normalizeBatteryFraction,
    netBatteryDeltaKwh: netBatteryDeltaKwh,
    batteryAdjustedEnergyKwh: batteryAdjustedEnergyKwh,
    realWorldRangeAt100Km: realWorldRangeAt100Km,
    firstOdometerBatteryPct: firstOdometerBatteryPct,
    latestOdometerBatteryPct: latestOdometerBatteryPct,
    latestUsablePackKwh: latestUsablePackKwh,
    odometerSnapshotTimeMs: odometerSnapshotTimeMs,
    sortOdometerSnapshotsChronologically: sortOdometerSnapshotsChronologically,
    latestOdometerSnapshotFromRows: latestOdometerSnapshotFromRows,
    billedEnergySinceBaseline: billedEnergySinceBaseline,
    realWorldEfficiencyAndRange: realWorldEfficiencyAndRange,
    realWorldRangeSeries: realWorldRangeSeries,
    distanceDrivenKm: distanceDrivenKm,
    baselineOdometerDate: baselineOdometerDate,
    sessionsOnOrAfterBaseline: sessionsOnOrAfterBaseline,
    costPerKmSinceBaseline: costPerKmSinceBaseline,
    spendToDateSinceBaseline: spendToDateSinceBaseline,
    monthlySummaries: monthlySummaries,
    projectedMonthEndSpend: projectedMonthEndSpend,
    batteryDegradation: batteryDegradation,
    rollingAverage: rollingAverage,
    sessionAverages: sessionAverages,
    topStationsBySpend: topStationsBySpend,
    estimateUsablePackKwh: estimateUsablePackKwh,
    filterNewSessions: filterNewSessions,
    filterNewOdometerSnapshots: filterNewOdometerSnapshots,
    odometerDedupeKey: odometerDedupeKey,
    ODOMETER_BATTERY_DELTA_PCT: ODOMETER_BATTERY_DELTA_PCT,
    batteryPercentPoints: batteryPercentPoints,
    odometerKmEquals: odometerKmEquals,
    isProtectedOdometerRow: isProtectedOdometerRow,
    shouldSkipUnchangedOdometer: shouldSkipUnchangedOdometer,
    filterUnchangedOdometerSnapshots: filterUnchangedOdometerSnapshots,
    planOdometerDedupe: planOdometerDedupe,
    parkedDrainFromSnapshots: parkedDrainFromSnapshots,
    sortSessionsChronologically: sortSessionsChronologically
  };
}
