#!/usr/bin/env node
'use strict';
// End-to-end latency bench of the chat panel: Send pressed to the conversation moving. Stages are described in latency-page.js (the page half:
// T0 to T2 and the draw of an append) and latency-host.js (the host half: T3 to T7).
//
//   nice -n 10 node tools/bench/latency.js --page [--runs 20]
//   nice -n 10 node tools/bench/latency.js --host fake [--runs 20]
//   nice -n 10 node tools/bench/latency.js --host real [--runs 20] [--queued-runs 10]   (Linux and macOS; a temporary HOME and a haiku job)
//
// The 1-minute load average and the core count are printed beside the numbers: a busy machine inflates every time.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');

function findClaude() {
  const dirs = (process.env.PATH || '').split(path.delimiter);
  const hit = dirs.map((d) => path.join(d, 'claude')).find((f) => fs.existsSync(f));
  if (!hit) throw new Error('claude was not found on PATH');
  return hit;
}

async function main() {
  const { values } = parseArgs({ options: { page: { type: 'boolean', default: false }, host: { type: 'string' }, runs: { type: 'string', default: '20' }, 'queued-runs': { type: 'string' }, scenarios: { type: 'string', default: 'idle,queued' }, baseline: { type: 'boolean', default: false }, 'json-out': { type: 'string' } } });
  const out = { machine: { cores: os.cpus().length, load1: Math.round(os.loadavg()[0] * 100) / 100 } };
  const runs = Number(values.runs);
  if (values.page) out.page = await require('./latency-page').run({ runs });
  if (values.host) {
    const { tempDir, cleanup } = require('../../test/core/helpers');
    const { FakeRig, RealRig, run } = require('./latency-host');
    const dir = tempDir('bench-host-');
    const rig = values.host === 'real' ? new RealRig(dir, { claude: findClaude(), signals: !values.baseline }) : new FakeRig(dir, { signals: !values.baseline });
    try {
      out.host = { rig: rig.kind, ...(await run({ rig, runs, queuedRuns: Number(values['queued-runs'] || runs), scenarios: values.scenarios.split(','), baseline: values.baseline })) };
    } finally {
      cleanup();
    }
  }
  if (values['json-out']) fs.writeFileSync(values['json-out'], JSON.stringify(out, null, 2));
  for (const part of Object.values(out)) if (part && part.idle) for (const s of ['idle', 'queued']) if (part[s]) delete part[s].rows;
  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
