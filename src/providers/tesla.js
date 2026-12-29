/**
 * Tesla Fleet API provider.
 *
 * - Reuses a cached access token and refreshes under a script lock when needed.
 * - TESLA_REGION=auto queries both NA and EU and merges sessions by sessionId.
 * - vehicle_data is requested while the car is online.
 * - Sleeping cars are woken only when TESLA_WAKE_FOR_ODOMETER is true, or when
 *   the latest odometer row is older than TESLA_WAKE_STALE_HOURS (default 72).
 * - Sleeping cars can still contribute a cached snapshot without being woken.
 */

var TESLA_PROVIDER_ID = 'tesla';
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

/**
 * Tesla charging-history fees report the pre-tax amount in netDue and the
 * tax-inclusive total in totalDue / totalBase. Older payloads omitted netDue
 * and stored the pre-tax amount in totalBase instead.
 * @param {Object} fee
 * @return {{preTax: number, tax: number, totalDue: number}}
 */
function teslaFeeAmounts_(fee) {
  fee = fee || {};
  var totalDue = toNumber(fee.totalDue);
  var totalBase = toNumber(fee.totalBase);
  var netDue = toNumber(fee.netDue);
  if (totalDue === null) {
    totalDue = netDue !== null ? netDue : (totalBase !== null ? totalBase : 0);
  }
  var preTax;
  if (netDue !== null) {
    preTax = netDue;
  } else if (totalBase !== null) {
    preTax = totalBase;
  } else {
    preTax = totalDue;
  }
  return {
    preTax: roundTo(preTax, 2) || 0,
    tax: roundTo(Math.max(0, totalDue - preTax), 2) || 0,
    totalDue: roundTo(totalDue, 2) || 0
  };
}

function summarizeFees_(fees, feeType) {
  var summary = { energyKwh: 0, preTax: 0, tax: 0, totalDue: 0, currency: '' };
  (fees || []).forEach(function (fee) {
    if (!fee || String(fee.feeType || '').toUpperCase() !== feeType) return;
    var amounts = teslaFeeAmounts_(fee);
    summary.totalDue += amounts.totalDue;
    summary.preTax += amounts.preTax;
    summary.tax += amounts.tax;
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
    var amounts = teslaFeeAmounts_(fee);
    summary.totalDue += amounts.totalDue;
    summary.tax += amounts.tax;
    if (fee.currencyCode) summary.currency = fee.currencyCode;
  });
  summary.tax = roundTo(summary.tax, 2) || 0;
  summary.totalDue = roundTo(summary.totalDue, 2) || 0;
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
 * Call a Tesla URL with the current access token. On 401, refresh once and retry.
 * @param {Object} ctx
 * @param {string} url
 * @param {Object=} options
 * @return {{code: number, text: string, json: *}}
 */
function teslaAuthorizedHttp_(ctx, url, options) {
  options = options || {};
  var token = (ctx && ctx.teslaAccessToken) || getTeslaAccessTokenForCtx_(ctx);
  var headers = options.headers || {};
  headers.Authorization = 'Bearer ' + token;
  var result = teslaHttp_(url, {
    method: options.method || 'get',
    headers: headers,
    payload: options.payload,
    contentType: options.contentType
  });
  if (result.code !== 401) return result;

  if (ctx) ctx.teslaAccessToken = null;
  token = getTeslaAccessToken(ctx.config, {
    ctx: ctx,
    forceRefresh: true,
    staleToken: token
  });
  if (ctx) ctx.teslaAccessToken = token;
  headers.Authorization = 'Bearer ' + token;
  result = teslaHttp_(url, {
    method: options.method || 'get',
    headers: headers,
    payload: options.payload,
    contentType: options.contentType
  });
  if (result.code === 401 && typeof markTeslaNeedsReconnect_ === 'function') {
    markTeslaNeedsReconnect_(ctx, 'HTTP 401');
    throw new Error(typeof teslaNeedsReconnectMessage_ === 'function'
      ? teslaNeedsReconnectMessage_()
      : 'Tesla needs reconnecting: open the Reconnect Tesla link (Dashboard/email).');
  }
  return result;
}

function teslaGet_(ctx, base, path, query) {
  var url = base + path;
  if (query) {
    var qs = toFormBody(query);
    if (qs) url += (url.indexOf('?') === -1 ? '?' : '&') + qs;
  }
  return teslaAuthorizedHttp_(ctx, url, { method: 'get' });
}

function fetchTeslaHistoryForRegion_(ctx, base, vin) {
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
    var result = teslaGet_(ctx, base, '/api/1/dx/charging/history', query);
    if (result.code === 403 || result.code === 404) {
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

function listTeslaVehicles_(ctx, base) {
  var result = teslaGet_(ctx, base, '/api/1/vehicles');
  if (result.code < 200 || result.code >= 300 || !result.json) {
    if (typeof emitLog_ === 'function') {
      emitLog_(ctx, {
        level: 'WARN',
        source: 'tesla',
        event: 'sync_error',
        message: 'Tesla vehicle list request failed.',
        details: 'HTTP ' + result.code
      });
    }
    return [];
  }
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

function teslaVehicleKey_(vehicle) {
  if (!vehicle) return '';
  return vehicle.id_s || vehicle.id || vehicle.vin || '';
}

function teslaSleep_(ms) {
  if (typeof Utilities !== 'undefined' && Utilities.sleep) {
    Utilities.sleep(ms);
  }
}

function waitForTeslaOnline_(ctx, base, vehicle, timeoutMs) {
  var key = teslaVehicleKey_(vehicle);
  if (!key) return false;
  var deadline = Date.now() + (timeoutMs || 30000);
  while (Date.now() < deadline) {
    teslaSleep_(2000);
    var result = teslaGet_(ctx, base, '/api/1/vehicles/' + encodeURIComponent(key));
    var state = result.json && result.json.response && result.json.response.state;
    if (String(state || '').toLowerCase() === 'online') return true;
  }
  return false;
}

function wakeTeslaVehicle_(ctx, base, vehicle, decision) {
  var key = teslaVehicleKey_(vehicle);
  var elapsed = decision && decision.elapsedHours != null
    ? roundTo(decision.elapsedHours, 1)
    : null;
  var reason = (decision && decision.reason) || 'odometer sync';
  var message = reason;
  if (elapsed !== null) message += ' after ' + elapsed + 'h';

  var wake = teslaAuthorizedHttp_(ctx, base + '/api/1/vehicles/' + encodeURIComponent(key) + '/wake_up', {
    method: 'post'
  });
  var wakeState = wake.json && wake.json.response && wake.json.response.state;
  var online = String(wakeState || '').toLowerCase() === 'online';
  if (!online && wake.code >= 200 && wake.code < 300) {
    online = waitForTeslaOnline_(ctx, base, vehicle, 30000);
  }

  if (typeof emitLog_ === 'function') {
    emitLog_(ctx, {
      level: online ? 'INFO' : 'WARN',
      source: 'tesla',
      event: 'wake_up',
      message: online ? message : ('Wake failed or timed out: ' + message),
      details: 'HTTP ' + wake.code
    });
  }
  if (ctx) ctx.lastWakeAt = new Date();
  if (online) vehicle.state = 'online';
  return online;
}

function fetchTeslaVehicleData_(ctx, base, vehicle) {
  var key = teslaVehicleKey_(vehicle);
  if (!key) return null;
  var state = String(vehicle.state || '').toLowerCase();
  var config = (ctx && ctx.config) || {};

  if (state !== 'online') {
    var latest = ctx && ctx.latestOdometer;
    var decision = shouldWakeForOdometer({
      vehicleState: state,
      wakeForOdometer: !!config.teslaWakeForOdometer,
      staleHours: config.teslaWakeStaleHours,
      latestOdometerAt: latest && latest.timestamp,
      lastWakeAt: ctx && ctx.lastWakeAt,
      now: (ctx && ctx.now) || new Date()
    });

    if (decision.wake) {
      var woke = wakeTeslaVehicle_(ctx, base, vehicle, decision);
      if (!woke) return null;
    } else {
      var cached = teslaGet_(ctx, base, '/api/1/vehicles/' + encodeURIComponent(key) + '/vehicle_data_cached');
      if (cached.code >= 200 && cached.code < 300 && cached.json) {
        return cached.json;
      }
      return null;
    }
  }

  var live = teslaGet_(ctx, base, '/api/1/vehicles/' + encodeURIComponent(key) + '/vehicle_data', {
    endpoints: 'charge_state;vehicle_state'
  });
  if (live.code >= 200 && live.code < 300) return live.json;
  if (typeof emitLog_ === 'function') {
    emitLog_(ctx, {
      level: 'WARN',
      source: 'tesla',
      event: 'sync_error',
      message: 'Tesla vehicle_data request failed.',
      details: 'HTTP ' + live.code
    });
  }
  return null;
}

function teslaSyncBlocked_(ctx) {
  if (typeof teslaAuthNeedsReconnect_ === 'function' && teslaAuthNeedsReconnect_()) {
    if (typeof remindTeslaReconnectIfNeeded_ === 'function') {
      remindTeslaReconnectIfNeeded_(ctx);
    }
    return true;
  }
  return false;
}

function getTeslaAccessTokenForCtx_(ctx) {
  var config = ctx.config;
  config.logContext = ctx;
  try {
    var accessToken = ctx.teslaAccessToken || getTeslaAccessToken(config, { ctx: ctx });
    ctx.teslaAccessToken = accessToken;
    return accessToken;
  } catch (err) {
    if (typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err)) {
      throw err;
    }
    if (typeof emitLog_ === 'function') {
      emitLog_(ctx, {
        level: 'ERROR',
        source: 'tesla',
        event: 'token_refresh',
        message: 'Tesla token refresh failed.',
        details: redactLogText(err && err.message ? err.message : err)
      });
    }
    throw err;
  }
}

function syncTeslaSessions(ctx) {
  if (teslaSyncBlocked_(ctx)) return [];
  var config = ctx.config;
  try {
    getTeslaAccessTokenForCtx_(ctx);
  } catch (err) {
    if (typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err)) {
      return [];
    }
    throw err;
  }
  var lists = teslaRegionBases(config.teslaRegion).map(function (base) {
    try {
      return fetchTeslaHistoryForRegion_(ctx, base, config.teslaVin);
    } catch (err) {
      if (typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err)) {
        return [];
      }
      if (typeof emitLog_ === 'function') {
        emitLog_(ctx, {
          level: 'WARN',
          source: 'tesla',
          event: 'sync_error',
          message: 'Tesla charging history skipped for one region.',
          details: redactLogText(err && err.message ? err.message : err)
        });
      } else if (typeof Logger !== 'undefined') {
        Logger.log('Tesla history skipped for a region.');
      }
      return [];
    }
  });
  return mergeTeslaSessionsById(lists);
}

function syncTeslaOdometer(ctx) {
  if (teslaSyncBlocked_(ctx)) return [];
  var config = ctx.config;
  try {
    getTeslaAccessTokenForCtx_(ctx);
  } catch (err) {
    if (typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err)) {
      return [];
    }
    throw err;
  }
  var snapshots = [];
  try {
    teslaRegionBases(config.teslaRegion).forEach(function (base) {
      var vehicles = listTeslaVehicles_(ctx, base);
      var vehicle = pickTeslaVehicle_(vehicles, config.teslaVin);
      if (!vehicle) return;
      var data = fetchTeslaVehicleData_(ctx, base, vehicle);
      var snapshot = parseTeslaVehicleSnapshot(vehicle, data, {
        fallbackPackKwh: config.defaultUsablePackKwh
      });
      if (snapshot) snapshots.push(snapshot);
    });
  } catch (err) {
    if (typeof isTeslaNeedsReconnectError_ === 'function' && isTeslaNeedsReconnectError_(err)) {
      return snapshots;
    }
    throw err;
  }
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
    teslaFeeAmounts_: teslaFeeAmounts_,
    parseTeslaVehicleSnapshot: parseTeslaVehicleSnapshot,
    mergeTeslaSessionsById: mergeTeslaSessionsById,
    teslaRegionBases: teslaRegionBases,
    teslaProvider: teslaProvider
  };
}
