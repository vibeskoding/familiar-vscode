'use strict';
// The strings of the Agents pane, the inline transcript of an Agent row and the background command output (no `vscode` import), keyed as
// in the contract's copy catalogue 0.3 (section 9.6, keys agt.*). Keys marked "ours" are new here and wait for the catalogue's next version.
// Every key starts with `agt.`, so the transcript page receives all of them (panel-copy.js: TRANSCRIPT_PREFIXES).

const COPY = Object.freeze({
  'agt.title': 'Agents',
  'agt.bg': 'Background tasks',
  'agt.empty': 'No agents are running',
  'agt.prompt': 'Prompt',
  'agt.calls': 'Tool calls',
  'agt.transcript': 'Open transcript',
  'agt.stop': 'Stop agent',
  'agt.stop.off': 'Stopping one agent is not available in this version',
  'agt.earlier': 'Show earlier agents',
  'agt.close': 'Close Agents', // ours
  'agt.list.aria': 'Agents and background tasks', // ours
  'agt.detail.aria': 'Details of the selected agent', // ours
  'agt.main': 'Main agent', // ours
  'agt.main.working': 'Working', // ours
  'agt.main.idle': 'Idle', // ours
  'agt.state.running': 'Running', // ours
  'agt.state.done': 'Done', // ours
  'agt.state.failed': 'Failed', // ours
  'agt.state.stopped': 'Stopped', // ours
  'agt.row.aria': '{label}, {state}', // ours
  'agt.last': 'Last: {text}', // ours
  'agt.last.none': 'No action yet', // ours
  'agt.terminal': 'Stop it in the terminal', // ours
  'agt.calls.earlier': 'Show {n} earlier calls', // ours
  'agt.calls.none': 'No tool calls yet', // ours
  'agt.prompt.none': 'The prompt is not available', // ours
  'agt.output': 'Output', // ours
  'agt.output.none': 'No output yet', // ours
  'agt.output.gone': 'The output file is not available', // ours
  'agt.output.earlier': 'Show earlier output', // ours
  'agt.output.refresh': 'Refresh output', // ours
  'agt.finished': '{label} finished', // ours
  'agt.sub.aria': 'Transcript of the agent', // ours
  'agt.sub.loading': 'Reading the agent transcript', // ours
  'agt.sub.none': 'The agent transcript is not available', // ours
  'agt.sub.earlier': 'Show {n} earlier items', // ours
  'agt.sub.prompt': 'Prompt', // ours
  'agt.sub.call.done': 'done', // ours
  'agt.sub.call.failed': 'failed', // ours
  'agt.sub.call.pending': 'running', // ours
  'agt.sub.more': 'Show the full text', // ours
  'agt.cmd.state.running': 'running', // ours
  'agt.cmd.state.done': 'done', // ours
  'agt.cmd.state.failed': 'failed', // ours
  'agt.cmd.state.stopped': 'stopped', // ours
});

module.exports = { COPY };
