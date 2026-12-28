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
    impliedHundredPercentRangeKm: impliedHundredPercentRangeKm,
    estimatedRangeAtPct: estimatedRangeAtPct,
    distanceDrivenKm: distanceDrivenKm,
    estimateUsablePackKwh: estimateUsablePackKwh,
    filterNewSessions: filterNewSessions,
    filterNewOdometerSnapshots: filterNewOdometerSnapshots,
    odometerDedupeKey: odometerDedupeKey,
    sortSessionsChronologically: sortSessionsChronologically
  };
}
