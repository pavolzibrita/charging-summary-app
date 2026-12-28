'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { registry } = require('./load');

describe('provider registry', () => {
  it('registers providers and returns only the enabled ones', () => {
    registry.resetProviderRegistryForTests();
    registry.registerProvider({
      id: 'chargehub',
      name: 'ChargeHub',
      isEnabled: (cfg) => cfg.chargeHubEnabled,
      syncSessions: () => []
    });
    registry.registerProvider({
      id: 'tesla',
      name: 'Tesla',
      isEnabled: (cfg) => cfg.teslaEnabled,
      syncSessions: () => []
    });
    registry.registerProvider({
      id: 'example-network',
      name: 'Example Network',
      isEnabled: () => true,
      syncSessions: () => []
    });

    const enabled = registry.getEnabledProviders({
      chargeHubEnabled: true,
      teslaEnabled: false
    });
    assert.deepEqual(enabled.map((p) => p.id), ['chargehub', 'example-network']);
  });

  it('registers a provider when PROVIDER_REGISTRY_ is undefined', () => {
    registry.forceProviderRegistryUndefinedForTests();
    const provider = {
      id: 'late-load',
      name: 'Late Load',
      isEnabled: () => true,
      syncSessions: () => []
    };
    assert.doesNotThrow(() => registry.registerProvider(provider));
    assert.deepEqual(registry.getRegisteredProviders().map((p) => p.id), ['late-load']);
  });
});
