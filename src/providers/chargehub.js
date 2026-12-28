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

  var sessionId = extractChargeHubSessionId_(text, meta);

  var startRaw = extractMarkdownField_(text, 'Session Start Date') || firstMatch_(text, [
    /(?:start(?:ed)?(?:\s*time)?|session\s*start(?:\s*date)?|charging\s*started)\s*[:\-]?\s*([A-Za-z0-9,:\/\-\sT+]+(?:AM|PM)?)/i,
    /(?:date(?:\s*\/\s*time)?)\s*[:\-]?\s*([A-Za-z0-9,\/\-\s]+(?:AM|PM)?)/i
  ]);
  var dateRaw = firstMatch_(text, [
    /(?:^|\n)\s*date\s*[:\-]?\s*([A-Za-z0-9,\/\-\s]+)/i
  ]);
  if (!startRaw && meta.subject) {
    startRaw = firstMatch_(String(meta.subject), [
      /Charging Session Receipt for\s+([0-9]{4}-[0-9]{2}-[0-9]{2}\s+[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?\s*(?:AM|PM)?)/i
    ]);
  }

  var startTime = parseFlexibleDateTime_(startRaw) || parseFlexibleDateTime_(dateRaw) || parseDateTime(meta.date);
  var durationField = extractMarkdownField_(text, 'Session Duration');
  var durationMin = durationField
    ? parseDurationMinutes_('Duration: ' + durationField)
    : parseDurationMinutes_(text);

  var energyField = extractMarkdownField_(text, 'Energy Used');
  var energyKwh = energyField
    ? parseLabeledNumber_(energyField, [/([0-9]+(?:[.,][0-9]+)?)/])
    : parseLabeledNumber_(text, [
      /(?:energy(?:\s*(?:delivered|used|charged))?|total\s*energy|kwh)\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?)\s*(?:kwh)?/i,
      /([0-9]+(?:[.,][0-9]+)?)\s*kwh/i
    ]);

  var activationFee = parseLabeledMoney_(text, [
    /activation(?:\s*fee)?/i,
    /roaming(?:\s*fee)?/i,
    /session\s*fee/i
  ]);
  var chargingCost = parseLabeledMoney_(text, [
    /network\s*fee/i,
    /charging\s*(?:cost|fee)/i,
    /energy\s*(?:cost|fee)/i,
    /electricity(?:\s*cost)?/i
  ]);
  var idleFee = parseLabeledMoney_(text, [
    /idle(?:\s*fee)?/i,
    /parking(?:\s*fee)?/i
  ]);
  var tax = parseLabeledMoney_(text, [
    /taxes\s*total(?:\s*\(see details below\))?/i,
    /(?:total\s*)?tax(?:es)?/i,
    /\bgst\b/i,
    /\bhst\b/i,
    /\bqst\b/i,
    /\bpst\b/i,
    /\bvat\b/i
  ]);
  var totalCost = parseLabeledMoney_(text, [
    /\btotal\s*cost(?!\s*deducted)/i,
    /\b(?:grand\s*)?total(?:\s*(?:cost|paid|amount|charged))?\b/i,
    /\bamount\s*(?:paid|charged|due)\b/i
  ]);

  if (totalCost === null) {
    totalCost = sumNullable_([activationFee, chargingCost, idleFee, tax]);
  }
  if (chargingCost === null && totalCost !== null) {
    chargingCost = Math.max(0, totalCost - (activationFee || 0) - (idleFee || 0) - (tax || 0));
  }

  var stationName = cleanStationName_(
    extractMarkdownField_(text, 'Location') || firstMatch_(text, [
      /(?:station|location|site|charger)\s*(?:name)?\s*[:\-|]\s*(.+)/i
    ])
  );
  var address = cleanLine_(
    extractMarkdownField_(text, 'Address') || firstMatch_(text, [
      /(?:address|station\s*address)\s*[:\-|]\s*(.+)/i
    ])
  );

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
  var currency = parseCurrencyCode_(text) || meta.currency || '';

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
    currency: currency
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

function extractMarkdownField_(text, label) {
  var escaped = String(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var match = String(text).match(new RegExp('(?:^|\\n)\\s*\\*' + escaped + '\\*\\s*\\n+\\s*([^\\n]+)', 'i'));
  return match && match[1] ? String(match[1]).trim() : '';
}

function extractChargeHubSessionId_(text, meta) {
  var transactionId = extractMarkdownField_(text, 'Transaction ID') || firstMatch_(text, [
    /transaction\s*id\s*[:#*]?\s*([0-9]{4,})/i
  ]);
  if (!transactionId && meta && meta.subject) {
    transactionId = firstMatch_(String(meta.subject), [
      /Transaction ID\s+(\d+)/i
    ]);
  }
  if (transactionId) {
    transactionId = String(transactionId).replace(/[^\dA-Za-z\-_]/g, '');
    if (transactionId) return 'chargehub-' + transactionId;
  }

  var legacyId = firstMatch_(text, [
    /(?:receipt|session|invoice)\s*(?:id|#|number|no\.?)\s*[:#|]?\s*([A-Z0-9][A-Z0-9\-_]{3,})/i
  ]);
  if (/^(receipt|session|invoice|transaction|charging|chargehub)$/i.test(legacyId)) {
    return '';
  }
  return legacyId;
}

function cleanLine_(value) {
  if (!value) return '';
  return String(value).split('\n')[0].replace(/\s+\|.*/, '').trim();
}

function cleanStationName_(value) {
  var text = cleanLine_(value);
  if (!text) return '';
  text = text.replace(/^\*+|\*+$/g, '').trim();
  text = text.replace(/\s*\(\s*https?:\/\/[^)]+\)\s*$/i, '').trim();
  text = text.replace(/^\*+|\*+$/g, '').trim();
  return text;
}

function parseLabeledNumber_(text, patterns) {
  var raw = firstMatch_(text, patterns);
  if (!raw) return null;
  return toNumber(String(raw).replace(',', '.'));
}

function parseLabeledMoney_(text, labelPatterns) {
  var lines = String(text).split(/\n/);
  for (var j = 0; j < labelPatterns.length; j++) {
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var labelMatch = labelPatterns[j].exec(line);
      if (!labelMatch) continue;
      // Avoid matching energy quantities or receipt titles as money totals.
      if (/kwh/i.test(line) && !/\$|cad|usd|eur/i.test(line)) continue;
      if (/charging session receipt/i.test(line)) continue;
      // Avoid matching "Total Energy" as a money total.
      if (/total/i.test(labelPatterns[j].source) && /kwh|energy/i.test(line) && !/\$|cad|usd|eur|amount|cost|paid/i.test(line)) {
        continue;
      }
      // "Taxes Total" and "Subtotal" are not the receipt grand total.
      if (!/tax/i.test(labelPatterns[j].source) && /total/i.test(labelPatterns[j].source) && /(taxes\s+total|subtotal)/i.test(line) && !/\btotal\s*cost\b/i.test(line)) {
        continue;
      }
      var afterLabel = line.slice(labelMatch.index + labelMatch[0].length);
      var money = parseMoney(afterLabel);
      if (money !== null) return money;
      if (i + 1 < lines.length) {
        money = parseMoney(lines[i + 1]);
        if (money !== null) return money;
      }
    }
  }
  return null;
}

function parseCurrencyCode_(text) {
  var match = String(text).match(/\b(CAD|USD|EUR|GBP|AUD|NZD)\b/i);
  return match ? match[1].toUpperCase() : '';
}

function parseDurationMinutes_(text) {
  var source = String(text);
  var hoursMinsSecs = source.match(/(?:duration|charging\s*time|elapsed)\s*[:\-]?\s*(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?/i);
  if (hoursMinsSecs && (hoursMinsSecs[1] || hoursMinsSecs[2] || hoursMinsSecs[3])) {
    var hours = toNumber(hoursMinsSecs[1]) || 0;
    var mins = toNumber(hoursMinsSecs[2]) || 0;
    var secs = toNumber(hoursMinsSecs[3]) || 0;
    return hours * 60 + mins + secs / 60;
  }
  var clock = source.match(/(?:duration|charging\s*time)\s*[:\-]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
  if (clock) {
    return (toNumber(clock[1]) || 0) * 60 + (toNumber(clock[2]) || 0) + ((toNumber(clock[3]) || 0) / 60);
  }
  var minsOnly = source.match(/(?:duration|charging\s*time)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(?:minutes?|mins?)/i);
  if (minsOnly) return toNumber(minsOnly[1]);
  return null;
}

function parseFlexibleDateTime_(value) {
  if (!value) return null;
  var text = String(value).trim();

  var ymdAmpm = text.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)/i);
  if (ymdAmpm) {
    var hour = Number(ymdAmpm[4]);
    var ampm = String(ymdAmpm[7]).toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    return new Date(
      Number(ymdAmpm[1]),
      Number(ymdAmpm[2]) - 1,
      Number(ymdAmpm[3]),
      hour,
      Number(ymdAmpm[5] || 0),
      Number(ymdAmpm[6] || 0)
    );
  }

  var iso = parseDateTime(text);
  if (iso) return iso;

  var ymd = text.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (ymd) {
    var isoGuess = ymd[1] + '-' + ('0' + ymd[2]).slice(-2) + '-' + ('0' + ymd[3]).slice(-2);
    if (ymd[4]) isoGuess += 'T' + ('0' + ymd[4]).slice(-2) + ':' + ymd[5] + ':' + (ymd[6] || '00');
    return parseDateTime(isoGuess);
  }

  var mdy = text.match(/([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
  if (mdy) {
    var stamp = mdy[1] + ' ' + mdy[2] + ', ' + mdy[3];
    if (mdy[4]) stamp += ' ' + mdy[4] + ':' + mdy[5] + (mdy[6] ? ' ' + mdy[6] : '');
    return parseDateTime(stamp);
  }
  return null;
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
      } else if (typeof emitLog_ === 'function' && /charging session receipt/i.test(String(message.getSubject() || ''))) {
        emitLog_(ctx, {
          level: 'WARN',
          source: 'chargehub',
          event: 'parse_warn',
          message: 'ChargeHub receipt could not be parsed.'
        });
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
