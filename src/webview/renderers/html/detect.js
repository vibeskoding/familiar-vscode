'use strict';
const { detector } = require('../detect-input');

const OPENING = /^\s*(?:<!--[^]*?-->\s*)?(?:<!doctype\s+html[\s>]|<html[\s>])/i;

module.exports = detector([
  { kind: 'html', langs: ['html', 'htm', 'xhtml'], mimes: ['text/html', 'application/xhtml+xml'], exts: ['html', 'htm', 'xhtml', 'xht'], magic: (head) => OPENING.test(head) },
]);
