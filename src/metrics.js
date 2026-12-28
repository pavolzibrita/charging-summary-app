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

function sessionDateKey_(session) {
  if (!session) return '';
  if (session.date) return String(session.date).slice(0, 10);
  var parsed = parseDateTime(session.startTime);
  return parsed ? toIsoDate(parsed) : '';
}

function odometerDateKey_(snapshot) {
  if (!snapshot) return '';
  if (snapshot.date) return String(snapshot.date).slice(0, 10);
  var parsed = parseDateTime(snapshot.timestamp);
  return parsed ? toIsoDate(parsed) : '';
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
  return (snapshots || []).map(function (snap) {
    return {
      date: odometerDateKey_(snap),
      km: toNumber(snap && snap.odometerKm)
    };
  }).filter(function (row) {
    return row.date && row.km !== null;
  }).sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.km - b.km;
  });
}

function lastOdometerOnOrBefore_(readings, dateKey) {
  var last = null;
  for (var i = 0; i < readings.length; i++) {
    if (readings[i].date <= dateKey) last = readings[i];
    else break;
  }
  return last;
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
  return toIsoDate(end);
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
    var endReading = lastOdometerOnOrBefore_(readings, end);
    var beforeReading = lastOdometerBefore_(readings, start);
    var distance = 0;
    if (endReading && beforeReading) {
      distance = Math.max(0, endReading.km - beforeReading.km);
    } else if (endReading) {
      var firstInMonth = null;
      for (var i = 0; i < readings.length; i++) {
        if (readings[i].date >= start && readings[i].date <= end) {
          firstInMonth = readings[i];
          break;
        }
      }
      if (firstInMonth) distance = Math.max(0, endReading.km - firstInMonth.km);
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
  var packs = (snapshots || []).map(function (snap) { return snap && snap.usablePackKwh; });
  var ranges = (snapshots || []).map(function (snap) { return snap && snap.implied100RangeKm; });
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
  var stamp = snapshot.timestamp || snapshot.date || '';
  var odo = snapshot.odometerKm;
  if (odo === null || odo === undefined || odo === '') return '';
  return String(stamp) + '|' + String(roundTo(odo, 1));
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
    sortSessionsChronologically: sortSessionsChronologically
  };
}
