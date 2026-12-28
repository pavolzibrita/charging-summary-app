'use strict';

const path = require('path');

function loadSrc(relativePath) {
  return require(path.join(__dirname, '..', 'src', relativePath));
}

const util = loadSrc('util.js');
Object.assign(global, util);

const metrics = loadSrc('metrics.js');
Object.assign(global, metrics);

const logs = loadSrc('logs.js');
Object.assign(global, logs);

const config = loadSrc('config.js');
Object.assign(global, config);

const chargehub = loadSrc('providers/chargehub.js');
const tesla = loadSrc('providers/tesla.js');
const registry = loadSrc('providers/registry.js');
const migrate = loadSrc('migrate.js');

module.exports = {
  util,
  metrics,
  logs,
  config,
  chargehub,
  tesla,
  registry,
  migrate
};
