'use strict';

const path = require('path');

function loadSrc(relativePath) {
  return require(path.join(__dirname, '..', 'src', relativePath));
}

const util = loadSrc('util.js');
Object.assign(global, util);

const metrics = loadSrc('metrics.js');
Object.assign(global, metrics);

const config = loadSrc('config.js');
const chargehub = loadSrc('providers/chargehub.js');
const tesla = loadSrc('providers/tesla.js');
const registry = loadSrc('providers/registry.js');

module.exports = {
  util,
  metrics,
  config,
  chargehub,
  tesla,
  registry
};
