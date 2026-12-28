/**
 * Tesla Fleet API provider.
 *
 * - Refreshes OAuth tokens and immediately stores any rotated refresh_token.
 * - TESLA_REGION=auto queries both NA and EU and merges sessions by sessionId.
 * - vehicle_data is requested only while the car is online, unless wake is allowed.
 * - Sleeping cars can still contribute a cached snapshot without being woken.
 */

var TESLA_PROVIDER_ID = 'tesla';
var TESLA_TOKEN_URL = 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token';
var TESLA_REGION_BASES = {
  na: 'https://fleet-api.prd.na.vn.cloud.tesla.com',
  eu: 'https://fleet-api.prd.eu.vn.cloud.tesla.com'
};

function teslaRegionBases(region) {
  var key = String(region || 'auto').toLowerCase();
  if (key === 'na') return [TESLA_REGION_BASES.na];
  if (key === 'eu') return [TESLA_REGION_BASES.eu];
  return [TESLA_REGION_BASES.na, TESLA_REGION_BASES.eu];
}

/**
 * Parse one charging-history page or a raw array of history items.
 * @param {Object|Array} payload
 * @return {Array<Object>}
 */
function parseTeslaChargingHistory(payload) {
  var items = [];
  if (Array.isArray(payload)) {
    items = payload;
  } else if (payload && Array.isArray(payload.data)) {
    items = payload.data;
  } else if (payload && payload.response && Array.isArray(payload.response.data)) {
    items = payload.response.data;
  }

  return items.map(parseTeslaHistoryItem).filter(function (session) {
    return !!session;
  });
}

function parseTeslaHistoryItem(item) {
  if (!item) return null;
  var fees = item.fees || [];
  var charging = summarizeFees_(fees, 'CHARGING');
  var parking = summarizeFees_(fees, 'PARKING');
  var other = summarizeOtherFees_(fees);

  var energyKwh = charging.energyKwh;
  var chargingCost = charging.preTax;
  var idleFee = parking.totalDue;
  var tax = charging.tax + parking.tax + other.tax;
  var totalCost = charging.totalDue + parking.totalDue + other.totalDue;
  var start = parseDateTime(item.chargeStartDateTime);
  var stop = parseDateTime(item.chargeStopDateTime || item.unlatchDateTime);
  var invoice = (item.invoices && item.invoices[0]) || {};
  var address = formatTeslaAddress_(item.siteAddress);
  var sessionId = item.sessionId !== undefined && item.sessionId !== null
    ? 'tesla-' + String(item.sessionId)
    : 'tesla-' + stableHash([item.chargeStartDateTime, item.siteLocationName, energyKwh, totalCost].join('|'));

  return {
    sessionId: sessionId,
    provider: TESLA_PROVIDER_ID,
    startTime: start ? start.toISOString() : '',
    date: start ? toIsoDate(start) : '',
    durationMin: durationMinutes(start, stop),
    energyKwh: energyKwh,
    activationFee: other.totalDue,
    chargingCost: chargingCost,
    idleFee: idleFee,
    tax: roundTo(tax, 2) || 0,
    totalCost: roundTo(totalCost, 2) || 0,
    costPerKwh: costPerKwh(totalCost, energyKwh),
    stationName: item.siteLocationName || '',
    address: address,
    sourceRef: invoice.fileName || invoice.contentId || String(item.sessionId || ''),
    currency: charging.currency || parking.currency || other.currency || '',
    vin: item.vin || ''
  };
}

function summarizeFees_(fees, feeType) {
  var summary = { energyKwh: 0, preTax: 0, tax: 0, totalDue: 0, currency: '' };
  (fees || []).forEach(function (fee) {
    if (!fee || String(fee.feeType || '').toUpperCase() !== feeType) return;
    var totalDue = toNumber(fee.totalDue);
    var totalBase = toNumber(fee.totalBase);
    if (totalDue === null) totalDue = toNumber(fee.netDue) || 0;
    if (totalBase === null) totalBase = totalDue;
    summary.totalDue += totalDue;
    summary.preTax += totalBase;
    summary.tax += Math.max(0, totalDue - totalBase);
    if (feeType === 'CHARGING') {
      var usage = toNumber(fee.usageBase) || 0;
      var tier = (toNumber(fee.usageTier1) || 0) + (toNumber(fee.usageTier2) || 0) +
        (toNumber(fee.usageTier3) || 0) + (toNumber(fee.usageTier4) || 0);
      var uom = String(fee.uom || '').toLowerCase();
      if (!uom || uom === 'kwh') {
        summary.energyKwh += usage || tier;
      }
    }
    if (fee.currencyCode) summary.currency = fee.currencyCode;
  });
  summary.energyKwh = roundTo(summary.energyKwh, 3) || 0;
  summary.preTax = roundTo(summary.preTax, 2) || 0;
  summary.tax = roundTo(summary.tax, 2) || 0;
  summary.totalDue = roundTo(summary.totalDue, 2) || 0;
  return summary;
}

function summarizeOtherFees_(fees) {
  var summary = { tax: 0, totalDue: 0, currency: '' };
  (fees || []).forEach(function (fee) {
    var type = String((fee && fee.feeType) || '').toUpperCase();
    if (!fee || type === 'CHARGING' || type === 'PARKING') return;
    var totalDue = toNumber(fee.totalDue);
    var totalBase = toNumber(fee.totalBase);
    if (totalDue === null) totalDue = 0;
    if (totalBase === null) totalBase = totalDue;
    summary.totalDue += totalDue;
    summary.tax += Math.max(0, totalDue - totalBase);
    if (fee.currencyCode) summary.currency = fee.currencyCode;
  });
  return summary;
}

function formatTeslaAddress_(address) {
  if (!address) return '';
  var parts = [
    [address.streetNumber, address.street].filter(Boolean).join(' '),
    address.city,
    address.state,
    address.postalCode,
    address.country
  ].filter(Boolean);
  return parts.join(', ');
}

/**
 * Merge charging sessions from multiple regions, keeping the first sessionId.
 * @param {Array<Array<Object>>} lists
 * @return {Array<Object>}
 */
function mergeTeslaSessionsById(lists) {
  var seen = {};
  var merged = [];
  (lists || []).forEach(function (list) {
    (list || []).forEach(function (session) {
      if (!session || !session.sessionId || seen[session.sessionId]) return;
      seen[session.sessionId] = true;
      merged.push(session);
    });
  });
  return merged;
}

/**
 * Parse /vehicles and /vehicle_data payloads into an odometer snapshot.
 * @param {Object} vehicle  Item from GET /api/1/vehicles
 * @param {Object} vehicleData  response object from vehicle_data
 * @param {Object=} options  { fallbackPackKwh }
 * @return {Object|null}
 */
function parseTeslaVehicleSnapshot(vehicle, vehicleData, options) {
  options = options || {};
  var data = vehicleData && vehicleData.response ? vehicleData.response : vehicleData;
  if (!data) return null;
  var charge = data.charge_state || {};
  var vehicleState = data.vehicle_state || {};
  var odometerMiles = toNumber(vehicleState.odometer);
  if (odometerMiles === null) return null;

  var batteryPct = toNumber(charge.battery_level);
  var ratedRangeKm = milesToKm(charge.battery_range);
  var implied100 = impliedHundredPercentRangeKm(ratedRangeKm, batteryPct);
  var usable = estimateUsablePackKwh(charge, options.fallbackPackKwh);
  var timestamp = null;
  if (vehicleState.timestamp) timestamp = new Date(Number(vehicleState.timestamp));
  if (!timestamp || isNaN(timestamp.getTime())) timestamp = new Date();

  return {
    timestamp: timestamp.toISOString(),
    date: toIsoDate(timestamp),
    odometerKm: roundTo(milesToKm(odometerMiles), 1),
    batteryPct: batteryPct,
    chargeLimitPct: toNumber(charge.charge_limit_soc),
    ratedRangeKm: roundTo(ratedRangeKm, 1),
    implied100RangeKm: roundTo(implied100, 1),
    usablePackKwh: roundTo(usable, 2),
    vehicleState: (vehicle && vehicle.state) || data.state || '',
    source: TESLA_PROVIDER_ID,
    vin: (vehicle && vehicle.vin) || data.vin || ''
  };
}

function teslaHttp_(url, options) {
  options = options || {};
  var response = UrlFetchApp.fetch(url, {
    method: options.method || 'get',
    muteHttpExceptions: true,
    headers: options.headers || {},
    payload: options.payload,
    contentType: options.contentType
  });
  var code = response.getResponseCode();
  var text = response.getContentText();
  return { code: code, text: text, json: tryParseJson(text) };
}

/**
 * Refresh the Tesla access token and persist a rotated refresh token immediately.
 * @param {Object} config
 * @return {string} access token
 */
function refreshTeslaAccessToken(config) {
  var fields = {
    grant_type: 'refresh_token',
    client_id: config.teslaClientId,
    refresh_token: config.teslaRefreshToken
  };
  if (config.teslaClientSecret) fields.client_secret = config.teslaClientSecret;

  var result = teslaHttp_(TESLA_TOKEN_URL, {
    method: 'post',
    payload: toFormBody(fields),
    contentType: 'application/x-www-form-urlencoded'
  });

  if (result.code < 200 || result.code >= 300 || !result.json || !result.json.access_token) {
    throw new Error('Tesla token refresh failed (' + result.code + '). Re-run the OAuth flow and update TESLA_REFRESH_TOKEN.');
  }

  if (result.json.refresh_token && result.json.refresh_token !== config.teslaRefreshToken) {
    setScriptProperty('TESLA_REFRESH_TOKEN', result.json.refresh_token);
    config.teslaRefreshToken = result.json.refresh_token;
  }

  return result.json.access_token;
}

function teslaGet_(base, path, accessToken, query) {
  var url = base + path;
  if (query) {
    var qs = toFormBody(query);
    if (qs) url += (url.indexOf('?') === -1 ? '?' : '&') + qs;
  }
  return teslaHttp_(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + accessToken }
  });
}

function fetchTeslaHistoryForRegion_(base, accessToken, vin) {
  var pageNo = 1;
  var pageSize = 50;
  var sessions = [];
  var guard = 0;
  while (guard < 40) {
    guard++;
    var query = {
      pageNo: pageNo,
      pageSize: pageSize,
      sortBy: 'start_datetime',
      sortOrder: 'DESC'
    };
    if (vin) query.vin = vin;
    var result = teslaGet_(base, '/api/1/dx/charging/history', accessToken, query);
    if (result.code === 401 || result.code === 403 || result.code === 404) {
      break;
    }
    if (result.code < 200 || result.code >= 300) {
      throw new Error('Tesla charging history failed in region (' + result.code + ').');
    }
    var payload = result.json || {};
    var page = parseTeslaChargingHistory(payload);
    sessions = sessions.concat(page);
    var hasMore = payload.hasMoreData === true || (payload.data && payload.data.length === pageSize);
    if (!hasMore || page.length === 0) break;
    pageNo++;
  }
  return sessions;
}

function listTeslaVehicles_(base, accessToken) {
  var result = teslaGet_(base, '/api/1/vehicles', accessToken);
  if (result.code < 200 || result.code >= 300 || !result.json) return [];
  return result.json.response || [];
}

function pickTeslaVehicle_(vehicles, vin) {
  if (!vehicles || !vehicles.length) return null;
  if (vin) {
    for (var i = 0; i < vehicles.length; i++) {
      if (String(vehicles[i].vin || '').toUpperCase() === String(vin).toUpperCase()) {
        return vehicles[i];
      }
    }
  }
  return vehicles[0];
}

function fetchTeslaVehicleData_(base, accessToken, vehicle, allowWake) {
  var key = vehicle.vin || vehicle.id_s || vehicle.id;
  if (!key) return null;
  var state = String(vehicle.state || '').toLowerCase();

  if (state !== 'online') {
    var cached = teslaGet_(base, '/api/1/vehicles/' + encodeURIComponent(key) + '/vehicle_data_cached', accessToken);
    if (cached.code >= 200 && cached.code < 300 && cached.json) {
      return cached.json;
    }
    if (!allowWake) return null;
    teslaHttp_(base + '/api/1/vehicles/' + encodeURIComponent(key) + '/wake_up', {
      method: 'post',
      headers: { Authorization: 'Bearer ' + accessToken }
    });
  }

  var live = teslaGet_(base, '/api/1/vehicles/' + encodeURIComponent(key) + '/vehicle_data', accessToken, {
    endpoints: 'charge_state;vehicle_state'
  });
  if (live.code >= 200 && live.code < 300) return live.json;
  return null;
}

function syncTeslaSessions(ctx) {
  var config = ctx.config;
  var accessToken = ctx.teslaAccessToken || refreshTeslaAccessToken(config);
  ctx.teslaAccessToken = accessToken;
  var lists = teslaRegionBases(config.teslaRegion).map(function (base) {
    try {
      return fetchTeslaHistoryForRegion_(base, accessToken, config.teslaVin);
    } catch (err) {
      Logger.log('Tesla history skipped for ' + base + ': ' + err);
      return [];
    }
  });
  return mergeTeslaSessionsById(lists);
}

function syncTeslaOdometer(ctx) {
  var config = ctx.config;
  var accessToken = ctx.teslaAccessToken || refreshTeslaAccessToken(config);
  ctx.teslaAccessToken = accessToken;
  var snapshots = [];
  teslaRegionBases(config.teslaRegion).forEach(function (base) {
    var vehicles = listTeslaVehicles_(base, accessToken);
    var vehicle = pickTeslaVehicle_(vehicles, config.teslaVin);
    if (!vehicle) return;
    var data = fetchTeslaVehicleData_(base, accessToken, vehicle, config.teslaAllowWake);
    var snapshot = parseTeslaVehicleSnapshot(vehicle, data, {
      fallbackPackKwh: config.defaultUsablePackKwh
    });
    if (snapshot) snapshots.push(snapshot);
  });
  return snapshots;
}

var teslaProvider = {
  id: TESLA_PROVIDER_ID,
  name: 'Tesla',
  isEnabled: function (config) {
    return !!(config && config.teslaEnabled);
  },
  syncSessions: syncTeslaSessions,
  syncOdometer: syncTeslaOdometer
};

if (typeof registerProvider === 'function') {
  registerProvider(teslaProvider);
} else {
  if (typeof PENDING_PROVIDERS_ === 'undefined') PENDING_PROVIDERS_ = [];
  PENDING_PROVIDERS_.push(teslaProvider);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseTeslaChargingHistory: parseTeslaChargingHistory,
    parseTeslaHistoryItem: parseTeslaHistoryItem,
    parseTeslaVehicleSnapshot: parseTeslaVehicleSnapshot,
    mergeTeslaSessionsById: mergeTeslaSessionsById,
    teslaRegionBases: teslaRegionBases,
    teslaProvider: teslaProvider
  };
}
