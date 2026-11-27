'use strict';
const { EventEmitter } = require('events');
// Services emit { type: 'match' | 'odds', ... } on "event"; the WebSocket server forwards them to browsers.
module.exports = new EventEmitter();
