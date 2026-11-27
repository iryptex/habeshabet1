'use strict';
const config = require('../config');
// "sample" has its own generator/ticker (providers/sample.js); only real providers are returned here.
function getRealProvider() {
  if (config.providerName === 'api-football') return require('./apiFootball');
  return null;
}
module.exports = { getRealProvider };
