'use strict';
require('node:test')('always fails', () => { throw new Error('red on purpose'); });
