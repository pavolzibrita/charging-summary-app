/**
 * ChargeHub receipt provider.
 *
 * Reads Gmail with GmailApp so a personal Google account does not depend on a
 * 7-day OAuth refresh token. Parsing is pure and unit-tested in Node.
 */

var CHARGEHUB_PROVIDER_ID = 'chargehub';

/**
 * Parse a ChargeHub receipt from plain text and/or HTML.
 * @param {string} plainText
 * @param {string=} html
 * @param {Object=} meta  Optional { messageId, subject, date }
 * @return {Object|null}
 */
function parseChargeHubReceipt(plainText, html, meta) {
  meta = meta || {};
  var text = String(plainText || '').trim();
  if (!text && html) text = htmlToText(html);
  if (!text && !html) return null;
  if (html && looksIncompleteReceipt_(text)) {
    text = (text + '\n' + htmlToText(html)).trim();
  }
  if (!text) return null;

  var sessionId = firstMatch_(text, [
    /(?:receipt|session|transaction|invoice)\s*(?:id|#|number|no\.?)\s*[:#|]?\s*([A-Z0-9][A-Z0-9\-_]{3,})/i,
    /\b(CH[-_]?[A-Z0-9\-]{3,})\b/i
  ]);
  if (/^(receipt|session|invoice|transaction|charging)$/i.test(sessionId)) {
    sessionId = '';
  }

  var startRaw = firstMatch_(text, [
    /(?:start(?:ed)?(?:\s*time)?|session\s*start|charging\s*started)\s*[:\-]?\s*([A-Za-z0-9,:\/\-\sT+]+(?:AM|PM)?)/i,
    /(?:date(?:\s*\/\s*time)?)\s*[:\-]?\s*([A-Za-z0-9,:\/\-\sT+]+(?:AM|PM)?)/i
  ]);
  var dateRaw = firstMatch_(text, [
    /(?:^|\n)\s*date\s*[:\-]?\s*([A-Za-z0-9,\/\-\s]+)/i
  ]);

  var startTime = parseFlexibleDateTime_(startRaw) || parseFlexibleDateTime_(dateRaw) || parseDateTime(meta.date);
  var durationMin = parseDurationMinutes_(text);
  var energyKwh = parseLabeledNumber_(text, [
    /(?:energy(?:\s*(?:delivered|used|charged))?|total\s*energy|kwh)\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?)\s*(?:kwh)?/i,
    /([0-9]+(?:[.,][0-9]+)?)\s*kwh/i
  ]);

  var activationFee = parseLabeledMoney_(text, [
    /activation(?:\s*fee)?/i,
    /roaming(?:\s*fee)?/i,
    /session\s*fee/i
  ]);
  var chargingCost = parseLabeledMoney_(text, [
    /charging\s*(?:cost|fee)/i,
    /energy\s*(?:cost|fee)/i,
    /electricity(?:\s*cost)?/i
  ]);
  var idleFee = parseLabeledMoney_(text, [
    /idle(?:\s*fee)?/i,
    /parking(?:\s*fee)?/i
  ]);
  var tax = parseLabeledMoney_(text, [
    /(?:total\s*)?tax(?:es)?/i,
    /\bgst\b/i,
    /\bhst\b/i,
    /\bqst\b/i,
    /\bpst\b/i,
    /\bvat\b/i
  ]);
  var totalCost = parseLabeledMoney_(text, [
    /(?:grand\s*)?total(?:\s*(?:cost|paid|amount|charged))?/i,
    /amount\s*(?:paid|charged|due)/i
  ]);

  if (totalCost === null) {
    totalCost = sumNullable_([activationFee, chargingCost, idleFee, tax]);
  }
  if (chargingCost === null && totalCost !== null) {
    chargingCost = Math.max(0, totalCost - (activationFee || 0) - (idleFee || 0) - (tax || 0));
  }

  var stationName = firstMatch_(text, [
    /(?:station|location|site|charger)\s*(?:name)?\s*[:\-|]\s*(.+)/i
  ]);
  var address = firstMatch_(text, [
    /(?:address|station\s*address)\s*[:\-|]\s*(.+)/i
  ]);

  if (stationName) stationName = cleanLine_(stationName);
  if (address) address = cleanLine_(address);

  if (!sessionId) {
    sessionId = 'chargehub-' + stableHash([
      startTime ? startTime.toISOString() : '',
      energyKwh,
      totalCost,
      stationName,
      meta.messageId || ''
    ].join('|'));
  }

  if (!startTime && energyKwh === null && totalCost === null) {
    return null;
  }

  var date = startTime ? toIsoDate(startTime) : (dateRaw ? String(dateRaw).trim() : '');
  var costPer = costPerKwh(totalCost, energyKwh);

  return {
    sessionId: String(sessionId),
    provider: CHARGEHUB_PROVIDER_ID,
    startTime: startTime ? startTime.toISOString() : '',
    date: date,
    durationMin: durationMin,
    energyKwh: energyKwh,
    activationFee: activationFee === null ? 0 : activationFee,
    chargingCost: chargingCost,
    idleFee: idleFee === null ? 0 : idleFee,
    tax: tax === null ? 0 : tax,
    totalCost: totalCost === null ? 0 : totalCost,
    costPerKwh: costPer,
    stationName: stationName || '',
    address: address || '',
    sourceRef: meta.messageId || '',
    currency: meta.currency || ''
  };
}

function looksIncompleteReceipt_(text) {
  return !/(kwh|total|receipt|session)/i.test(text || '');
}

function firstMatch_(text, patterns) {
  for (var i = 0; i < patterns.length; i++) {
    var match = String(text).match(patterns[i]);
    if (match && match[1]) return String(match[1]).trim();
  }
  return '';
}

function cleanLine_(value) {
  return String(value).split('\n')[0].replace(/\s+\|.*/, '').trim();
}

function parseLabeledNumber_(text, patterns) {
  var raw = firstMatch_(text, patterns);
  if (!raw) return null;
  return toNumber(String(raw).replace(',', '.'));
}

function parseLabeledMoney_(text, labelPatterns) {
  var lines = String(text).split(/\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    for (var j = 0; j < labelPatterns.length; j++) {
      if (!labelPatterns[j].test(line)) continue;
      // Avoid matching energy quantities or receipt titles as money totals.
      if (/kwh/i.test(line) && !/\$|cad|usd|eur/i.test(line)) continue;
      if (/charging session receipt/i.test(line)) continue;
      // Avoid matching "Total Energy" as a money total.
      if (/total/i.test(labelPatterns[j].source) && /kwh|energy|session/i.test(line) && !/\$|cad|usd|eur|amount|cost|paid/i.test(line)) {
        continue;
      }
      var money = parseMoney(line);
      if (money !== null) return money;
      if (i + 1 < lines.length) {
        money = parseMoney(lines[i + 1]);
        if (money !== null) return money;
      }
    }
  }
  return null;
}

function parseDurationMinutes_(text) {
  var hoursMins = String(text).match(/(?:duration|charging\s*time|elapsed)\s*[:\-]?\s*(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?/i);
  if (hoursMins && (hoursMins[1] || hoursMins[2])) {
    return (toNumber(hoursMins[1]) || 0) * 60 + (toNumber(hoursMins[2]) || 0);
  }
  var clock = String(text).match(/(?:duration|charging\s*time)\s*[:\-]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
  if (clock) {
    return (toNumber(clock[1]) || 0) * 60 + (toNumber(clock[2]) || 0) + ((toNumber(clock[3]) || 0) / 60);
  }
  var mins = String(text).match(/(?:duration|charging\s*time)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(?:minutes?|mins?)/i);
  if (mins) return toNumber(mins[1]);
  return null;
}

function parseFlexibleDateTime_(value) {
  if (!value) return null;
  var text = String(value).trim();
  var iso = parseDateTime(text);
  if (iso) return iso;

  var mdy = text.match(/([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
  if (mdy) {
    var stamp = mdy[1] + ' ' + mdy[2] + ', ' + mdy[3];
    if (mdy[4]) stamp += ' ' + mdy[4] + ':' + mdy[5] + (mdy[6] ? ' ' + mdy[6] : '');
    return parseDateTime(stamp);
  }

  var ymd = text.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (ymd) {
    var isoGuess = ymd[1] + '-' + pad2_(ymd[2]) + '-' + pad2_(ymd[3]);
    if (ymd[4]) isoGuess += 'T' + pad2_(ymd[4]) + ':' + ymd[5] + ':' + (ymd[6] || '00');
    return parseDateTime(isoGuess);
  }
  return null;
}

function pad2_(value) {
  return ('0' + String(value)).slice(-2);
}

function sumNullable_(values) {
  var total = 0;
  var seen = false;
  for (var i = 0; i < values.length; i++) {
    if (values[i] === null || values[i] === undefined) continue;
    total += values[i];
    seen = true;
  }
  return seen ? total : null;
}

/**
 * Fetch and parse ChargeHub receipts from Gmail.
 * @param {Object} ctx  { config }
 * @return {Array<Object>}
 */
function syncChargeHubSessions(ctx) {
  var config = ctx.config;
  var query = config.chargeHubGmailQuery;
  var threads = GmailApp.search(query, 0, 100);
  var sessions = [];
  var label = getOrCreateGmailLabel_(config.chargeHubProcessedLabel);

  threads.forEach(function (thread) {
    var alreadyLabeled = threadHasLabel_(thread, config.chargeHubProcessedLabel);
    thread.getMessages().forEach(function (message) {
      var parsed = parseChargeHubReceipt(message.getPlainBody(), message.getBody(), {
        messageId: message.getId(),
        subject: message.getSubject(),
        date: message.getDate(),
        currency: config.currency
      });
      if (parsed) {
        parsed.currency = parsed.currency || config.currency;
        sessions.push(parsed);
      }
    });
    if (!alreadyLabeled && label) {
      thread.addLabel(label);
    }
  });

  return sessions;
}

function getOrCreateGmailLabel_(name) {
  if (!name) return null;
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function threadHasLabel_(thread, name) {
  if (!name) return false;
  var labels = thread.getLabels();
  for (var i = 0; i < labels.length; i++) {
    if (labels[i].getName() === name) return true;
  }
  return false;
}

var chargeHubProvider = {
  id: CHARGEHUB_PROVIDER_ID,
  name: 'ChargeHub',
  isEnabled: function (config) {
    return !!(config && config.chargeHubEnabled);
  },
  syncSessions: syncChargeHubSessions
};

if (typeof registerProvider === 'function') {
  registerProvider(chargeHubProvider);
} else {
  if (typeof PENDING_PROVIDERS_ === 'undefined') PENDING_PROVIDERS_ = [];
  PENDING_PROVIDERS_.push(chargeHubProvider);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseChargeHubReceipt: parseChargeHubReceipt,
    parseDurationMinutes_: parseDurationMinutes_,
    chargeHubProvider: chargeHubProvider
  };
}
