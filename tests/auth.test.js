'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { auth } = require('./load');

function htmlContent(output) {
  if (!output) return '';
  if (typeof output.getContent === 'function') return output.getContent();
  return String(output.html || output);
}

function createRuntime(overrides) {
  const state = {
    now: Date.parse('2026-06-01T12:00:00.000Z'),
    props: {
      TESLA_CLIENT_ID: 'YOUR_TESLA_CLIENT_ID',
      TESLA_CLIENT_SECRET: 'YOUR_TESLA_CLIENT_SECRET',
      TESLA_REFRESH_TOKEN: 'refresh-old',
      TESLA_REGION: 'na'
    },
    cache: {},
    fetches: [],
    emails: [],
    sleeps: [],
    lockWaits: 0,
    lockHeld: false,
    fetchImpl: null,
    onWaitLock: null
  };

  const runtime = {
    state: state,
    now: function () {
      return state.now;
    },
    getProperties: function () {
      return Object.assign({}, state.props);
    },
    setProperty: function (key, value) {
      state.props[key] = String(value);
    },
    deleteProperty: function (key) {
      delete state.props[key];
    },
    fetch: function (url, options) {
      state.fetches.push({ url: url, options: options });
      if (typeof state.fetchImpl === 'function') {
        return state.fetchImpl(url, options, state.fetches.length);
      }
      throw new Error('unexpected fetch');
    },
    waitLock: function () {
      state.lockWaits += 1;
      state.lockHeld = true;
      if (typeof state.onWaitLock === 'function') state.onWaitLock(state);
      return { id: 'lock' };
    },
    releaseLock: function () {
      state.lockHeld = false;
    },
    cacheGet: function (key) {
      return state.cache[key] || null;
    },
    cachePut: function (key, value) {
      state.cache[key] = value;
    },
    cacheRemove: function (key) {
      delete state.cache[key];
    },
    sleep: function (ms) {
      state.sleeps.push(ms);
    },
    randomState: function () {
      return 'state-fixed-123';
    },
    ownerEmail: function () {
      return 'you@example.com';
    },
    sendEmail: function (to, subject, body) {
      state.emails.push({ to: to, subject: subject, body: body });
    },
    webAppUrl: function () {
      return 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec';
    },
    spreadsheet: function () {
      return null;
    }
  };

  return Object.assign(runtime, overrides || {});
}

function tokenResponse(overrides) {
  const json = Object.assign({
    access_token: 'access-new',
    refresh_token: 'refresh-new',
    expires_in: 28800
  }, overrides || {});
  return {
    code: 200,
    text: JSON.stringify(json),
    json: json
  };
}

describe('Tesla access token cache and reconnect', () => {
  let runtime;

  beforeEach(() => {
    runtime = createRuntime();
    auth.setTeslaAuthRuntimeForTests(runtime);
  });

  afterEach(() => {
    auth.setTeslaAuthRuntimeForTests(null);
  });

  it('reuses a cached access token until five minutes before expiry', () => {
    runtime.state.props.TESLA_ACCESS_TOKEN = 'access-cached';
    runtime.state.props.TESLA_ACCESS_TOKEN_EXPIRES_AT = String(runtime.state.now + 30 * 60 * 1000);

    const token = auth.getTeslaAccessToken({
      teslaClientId: 'YOUR_TESLA_CLIENT_ID',
      teslaRefreshToken: 'refresh-old'
    });

    assert.equal(token, 'access-cached');
    assert.equal(runtime.state.fetches.length, 0);
    assert.equal(runtime.state.lockWaits, 0);
    assert.equal(auth.teslaAccessTokenIsFresh_(runtime.state.props, runtime.state.now), true);

    runtime.state.props.TESLA_ACCESS_TOKEN_EXPIRES_AT = String(runtime.state.now + 4 * 60 * 1000);
    runtime.state.fetchImpl = function () {
      return tokenResponse({ access_token: 'access-refreshed' });
    };
    const refreshed = auth.getTeslaAccessToken({
      teslaClientId: 'YOUR_TESLA_CLIENT_ID',
      teslaRefreshToken: 'refresh-old'
    });
    assert.equal(refreshed, 'access-refreshed');
    assert.equal(runtime.state.fetches.length, 1);
    assert.equal(runtime.state.props.TESLA_REFRESH_TOKEN, 'refresh-new');
  });

  it('refreshes under a lock and re-reads properties in case another run already rotated tokens', () => {
    runtime.state.props.TESLA_ACCESS_TOKEN = 'access-stale';
    runtime.state.props.TESLA_ACCESS_TOKEN_EXPIRES_AT = String(runtime.state.now - 1000);
    runtime.state.onWaitLock = function (state) {
      state.props.TESLA_ACCESS_TOKEN = 'access-from-other-run';
      state.props.TESLA_ACCESS_TOKEN_EXPIRES_AT = String(state.now + 60 * 60 * 1000);
      state.props.TESLA_REFRESH_TOKEN = 'refresh-from-other-run';
    };

    const token = auth.getTeslaAccessToken({
      teslaClientId: 'YOUR_TESLA_CLIENT_ID',
      teslaRefreshToken: 'refresh-old'
    });

    assert.equal(token, 'access-from-other-run');
    assert.equal(runtime.state.lockWaits, 1);
    assert.equal(runtime.state.fetches.length, 0);
    assert.equal(runtime.state.props.TESLA_REFRESH_TOKEN, 'refresh-from-other-run');
    assert.equal(runtime.state.lockHeld, false);
  });

  it('retries token refresh on 503 and network errors, then stores the rotated refresh token first', () => {
    runtime.state.fetchImpl = function (url, options, attempt) {
      if (attempt === 1) {
        return { code: 503, text: 'unavailable', json: null };
      }
      if (attempt === 2) {
        throw new Error('socket hang up');
      }
      return tokenResponse();
    };

    const token = auth.getTeslaAccessToken({
      teslaClientId: 'YOUR_TESLA_CLIENT_ID',
      teslaClientSecret: 'YOUR_TESLA_CLIENT_SECRET',
      teslaRefreshToken: 'refresh-old'
    });

    assert.equal(token, 'access-new');
    assert.equal(runtime.state.fetches.length, 3);
    assert.deepEqual(runtime.state.sleeps, [400, 1200]);
    assert.equal(runtime.state.props.TESLA_REFRESH_TOKEN, 'refresh-new');
    assert.equal(runtime.state.props.TESLA_ACCESS_TOKEN, 'access-new');
    assert.ok(Number(runtime.state.props.TESLA_ACCESS_TOKEN_EXPIRES_AT) > runtime.state.now);
  });

  it('sets needs_reconnect on invalid_grant, logs once, and emails the owner at most once per 24h', () => {
    runtime.state.fetchImpl = function () {
      return {
        code: 401,
        text: '{"error":"invalid_grant"}',
        json: { error: 'invalid_grant' }
      };
    };

    assert.throws(() => {
      auth.getTeslaAccessToken({
        teslaClientId: 'YOUR_TESLA_CLIENT_ID',
        teslaRefreshToken: 'refresh-old'
      });
    }, /Tesla needs reconnecting: open the Reconnect Tesla link \(Dashboard\/email\)\./);

    assert.equal(runtime.state.props.TESLA_AUTH_STATUS, 'needs_reconnect');
    assert.equal(runtime.state.emails.length, 1);
    assert.equal(runtime.state.emails[0].to, 'you@example.com');
    assert.match(runtime.state.emails[0].body, /Reconnect Tesla/);
    assert.doesNotMatch(runtime.state.emails[0].body, /refresh-old/);
    assert.equal(runtime.state.fetches.length, 1);

    assert.throws(() => {
      auth.getTeslaAccessToken({
        teslaClientId: 'YOUR_TESLA_CLIENT_ID',
        teslaRefreshToken: 'refresh-old'
      });
    }, /Tesla needs reconnecting/);
    assert.equal(runtime.state.fetches.length, 1);
    assert.equal(runtime.state.emails.length, 1);

    runtime.state.now += 23 * 60 * 60 * 1000;
    assert.throws(() => {
      auth.getTeslaAccessToken({
        teslaClientId: 'YOUR_TESLA_CLIENT_ID',
        teslaRefreshToken: 'refresh-old'
      });
    }, /Tesla needs reconnecting/);
    assert.equal(runtime.state.emails.length, 1);

    runtime.state.now += 2 * 60 * 60 * 1000;
    assert.throws(() => {
      auth.getTeslaAccessToken({
        teslaClientId: 'YOUR_TESLA_CLIENT_ID',
        teslaRefreshToken: 'refresh-old'
      });
    }, /Tesla needs reconnecting/);
    assert.equal(runtime.state.emails.length, 2);
    assert.equal(runtime.state.fetches.length, 1);
  });

  it('verifies OAuth state before exchanging the authorization code', () => {
    const connect = htmlContent(auth.doGet({ parameter: { action: 'connect' } }));
    assert.match(connect, /Connect Tesla/);
    assert.match(connect, /<base target="_top">/);
    assert.match(connect, /target="_top"/);
    assert.match(connect, /https:\/\/auth\.tesla\.com\/oauth2\/v3\/authorize/);
    assert.match(connect, /state-fixed-123/);
    assert.doesNotMatch(connect, /refresh-old/);
    assert.doesNotMatch(connect, /<form/i);
    assert.equal(runtime.state.cache.tesla_oauth_state, 'state-fixed-123');

    runtime.state.fetchImpl = function () {
      throw new Error('token exchange should not run for a bad state');
    };
    const rejected = htmlContent(auth.doGet({
      parameter: { code: 'AUTH_CODE', state: 'wrong-state' }
    }));
    assert.match(rejected, /state value did not match|expired/i);
    assert.equal(runtime.state.fetches.length, 0);
    assert.equal(runtime.state.props.TESLA_REFRESH_TOKEN, 'refresh-old');

    runtime.state.cache.tesla_oauth_state = 'state-fixed-123';
    runtime.state.fetchImpl = function (url, options) {
      assert.match(options.payload, /grant_type=authorization_code/);
      assert.match(options.payload, /code=AUTH_CODE/);
      assert.match(options.payload, /audience=/);
      return tokenResponse({
        access_token: 'access-connected',
        refresh_token: 'refresh-connected'
      });
    };

    const success = htmlContent(auth.doGet({
      parameter: { code: 'AUTH_CODE', state: 'state-fixed-123' }
    }));
    assert.match(success, /Tesla connected/);
    assert.doesNotMatch(success, /access-connected/);
    assert.doesNotMatch(success, /refresh-connected/);
    assert.equal(runtime.state.props.TESLA_REFRESH_TOKEN, 'refresh-connected');
    assert.equal(runtime.state.props.TESLA_ACCESS_TOKEN, 'access-connected');
    assert.equal(runtime.state.props.TESLA_AUTH_STATUS, 'ok');
    assert.equal(runtime.state.cache.tesla_oauth_state, undefined);
    assert.equal(runtime.state.lockWaits, 1);
    assert.equal(runtime.state.lockHeld, false);
    assert.equal(runtime.state.props.TESLA_FLEET_API_BASE, 'https://fleet-api.prd.na.vn.cloud.tesla.com');
  });

  it('honors explicit TESLA_REGION=eu for the authorization-code audience', () => {
    runtime.state.props.TESLA_REGION = 'eu';
    runtime.state.cache.tesla_oauth_state = 'state-fixed-123';
    runtime.state.fetchImpl = function (url, options) {
      assert.match(String(options.payload || ''), /audience=https%3A%2F%2Ffleet-api\.prd\.eu\.vn\.cloud\.tesla\.com/);
      return tokenResponse({
        access_token: 'access-eu',
        refresh_token: 'refresh-eu'
      });
    };

    const success = htmlContent(auth.doGet({
      parameter: { code: 'AUTH_CODE', state: 'state-fixed-123' }
    }));
    assert.match(success, /Tesla connected/);
    assert.equal(runtime.state.fetches.length, 1);
    assert.equal(runtime.state.props.TESLA_FLEET_API_BASE, 'https://fleet-api.prd.eu.vn.cloud.tesla.com');
    assert.equal(auth.teslaFleetAudience_({ teslaRegion: 'eu' }), 'https://fleet-api.prd.eu.vn.cloud.tesla.com');
    assert.equal(auth.teslaFleetAudience_({ teslaRegion: 'na' }), 'https://fleet-api.prd.na.vn.cloud.tesla.com');
  });

  it('resolves TESLA_REGION=auto via users/region and refreshes with the EU audience', () => {
    runtime.state.props.TESLA_REGION = 'auto';
    runtime.state.cache.tesla_oauth_state = 'state-fixed-123';
    runtime.state.fetchImpl = function (url, options) {
      if (String(url).indexOf('/oauth2/v3/token') !== -1) {
        const payload = String(options.payload || '');
        if (payload.indexOf('grant_type=authorization_code') !== -1) {
          assert.match(payload, /audience=https%3A%2F%2Ffleet-api\.prd\.na\.vn\.cloud\.tesla\.com/);
          return tokenResponse({
            access_token: 'access-na',
            refresh_token: 'refresh-na'
          });
        }
        assert.match(payload, /grant_type=refresh_token/);
        assert.match(payload, /refresh_token=refresh-na/);
        assert.match(payload, /audience=https%3A%2F%2Ffleet-api\.prd\.eu\.vn\.cloud\.tesla\.com/);
        return tokenResponse({
          access_token: 'access-eu',
          refresh_token: 'refresh-eu'
        });
      }
      assert.match(String(url), /\/api\/1\/users\/region$/);
      assert.equal(options.headers.Authorization, 'Bearer access-na');
      return {
        code: 200,
        text: '{"response":{"region":"eu","fleet_api_base_url":"https://fleet-api.prd.eu.vn.cloud.tesla.com"}}',
        json: {
          response: {
            region: 'eu',
            fleet_api_base_url: 'https://fleet-api.prd.eu.vn.cloud.tesla.com'
          }
        }
      };
    };

    const success = htmlContent(auth.doGet({
      parameter: { code: 'AUTH_CODE', state: 'state-fixed-123' }
    }));
    assert.match(success, /Tesla connected/);
    assert.equal(runtime.state.fetches.length, 3);
    assert.equal(runtime.state.props.TESLA_FLEET_API_BASE, 'https://fleet-api.prd.eu.vn.cloud.tesla.com');
    assert.equal(runtime.state.props.TESLA_REFRESH_TOKEN, 'refresh-eu');
    assert.equal(runtime.state.props.TESLA_ACCESS_TOKEN, 'access-eu');
    assert.equal(runtime.state.lockWaits, 1);
    assert.equal(runtime.state.lockHeld, false);
    assert.equal(
      auth.teslaFleetAudience_({ teslaRegion: 'auto' }),
      'https://fleet-api.prd.eu.vn.cloud.tesla.com'
    );
  });

  it('updates the Dashboard Tesla status cell after a successful reconnect', () => {
    const painted = [];
    global.paintTeslaConnectionStatus_ = function (sheet, config) {
      painted.push({ sheet: sheet, enabled: !!(config && config.teslaEnabled) });
    };
    runtime.state.props.TESLA_ENABLED = 'true';
    runtime.spreadsheet = function () {
      return {
        getSheetByName: function (name) {
          return name === 'Dashboard' ? { id: 'dashboard-sheet' } : null;
        }
      };
    };
    runtime.state.cache.tesla_oauth_state = 'state-fixed-123';
    runtime.state.fetchImpl = function () {
      return tokenResponse({
        access_token: 'access-connected',
        refresh_token: 'refresh-connected'
      });
    };

    try {
      const success = htmlContent(auth.doGet({
        parameter: { code: 'AUTH_CODE', state: 'state-fixed-123' }
      }));
      assert.match(success, /Tesla connected/);
      assert.equal(painted.length, 1);
      assert.equal(painted[0].sheet.id, 'dashboard-sheet');
      assert.equal(painted[0].enabled, true);
    } finally {
      delete global.paintTeslaConnectionStatus_;
    }
  });

  it('treats login_required as a fatal reconnect and 429 as transient', () => {
    assert.equal(auth.isTeslaFatalAuthFailure_({
      code: 401,
      json: { error: 'login_required' },
      text: 'login_required'
    }), true);
    assert.equal(auth.isTeslaTransientAuthFailure_({ code: 429 }, null), true);
    assert.equal(auth.isTeslaTransientAuthFailure_({ code: 500 }, null), true);
    assert.equal(auth.isTeslaFatalAuthFailure_({ code: 503, json: null, text: '' }), false);
  });
});
