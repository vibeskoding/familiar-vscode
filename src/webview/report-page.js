'use strict';
// The Report Issue tab (used when no chat tab is open): the same dialog as in the chat panel.
const { mountReport } = require('./report-dialog');

const api = acquireVsCodeApi();
const protocol = Number(document.body.dataset.protocol);
const post = (type, payload) => api.postMessage({ ...payload, v: protocol, type });
mountReport({ root: document.getElementById('panel'), post, protocol, standalone: true });
post('report.ready');
