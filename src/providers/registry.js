/**
 * Modular charging-network provider registry.
 *
 * Provider interface:
 *   {
 *     id: string,                         // stable key, e.g. "chargehub"
 *     name: string,                       // human label
 *     isEnabled: function(config): boolean,
 *     syncSessions: function(ctx): Array<Session>,
 *     syncOdometer?: function(ctx): Array<OdometerSnapshot>
 *   }
 *
 * Session shape:
 *   sessionId, provider, startTime, date, durationMin, energyKwh,
 *   activationFee, chargingCost, idleFee, tax, totalCost, costPerKwh,
 *   stationName, address, sourceRef, currency
 *
 * To add a network, create src/providers/<network>.js, implement the interface,
 * and call registerProvider(...) at the bottom of that file.
 */

var PROVIDER_REGISTRY_ = [];

function registerProvider(provider) {
  if (!provider || !provider.id) {
    throw new Error('Provider must include an id.');
  }
  for (var i = 0; i < PROVIDER_REGISTRY_.length; i++) {
    if (PROVIDER_REGISTRY_[i].id === provider.id) {
      PROVIDER_REGISTRY_[i] = provider;
      return provider;
    }
  }
  PROVIDER_REGISTRY_.push(provider);
  return provider;
}

function flushPendingProviders_() {
  var pending = [];
  if (typeof PENDING_PROVIDERS_ !== 'undefined' && PENDING_PROVIDERS_) {
    pending = PENDING_PROVIDERS_;
    PENDING_PROVIDERS_ = [];
  }
  for (var i = 0; i < pending.length; i++) {
    registerProvider(pending[i]);
  }
}

function enqueueProvider_(provider) {
  if (typeof registerProvider === 'function' && typeof PROVIDER_REGISTRY_ !== 'undefined') {
    registerProvider(provider);
    return;
  }
  if (typeof PENDING_PROVIDERS_ === 'undefined') {
    PENDING_PROVIDERS_ = [];
  }
  PENDING_PROVIDERS_.push(provider);
}

function getRegisteredProviders() {
  flushPendingProviders_();
  return PROVIDER_REGISTRY_.slice();
}

/**
 * @param {Object} config
 * @return {Array<Object>}
 */
function getEnabledProviders(config) {
  return getRegisteredProviders().filter(function (provider) {
    if (typeof provider.isEnabled === 'function') {
      return provider.isEnabled(config);
    }
    return true;
  });
}

function resetProviderRegistryForTests() {
  PROVIDER_REGISTRY_ = [];
  if (typeof PENDING_PROVIDERS_ !== 'undefined') {
    PENDING_PROVIDERS_ = [];
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    registerProvider: registerProvider,
    getEnabledProviders: getEnabledProviders,
    getRegisteredProviders: getRegisteredProviders,
    enqueueProvider_: enqueueProvider_,
    resetProviderRegistryForTests: resetProviderRegistryForTests
  };
}
