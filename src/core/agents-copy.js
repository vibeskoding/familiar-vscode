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
  'agt.earlier': 'Show earlier agents',
  'agt.close': 'Close Agents', // ours
  'agt.list.aria': 'Agents and background tasks', // ours
  'agt.detail.aria': 'Details of the selected agent', // ours
  'agt.main': 'Main agent', // ours
  'agt.main.working': 'Working', // ours
  'agt.main.idle': 'Idle', // ours
  'agt.main.input': 'Needs input', // ours
  'agt.state.running': 'Running', // ours
  'agt.state.done': 'Finished', // ours (the reference's word)
  'agt.state.failed': 'Failed', // ours
  'agt.state.stopped': 'Stopped', // ours
  'agt.state.unknown': 'No result', // ours: no result and no sign of life
  'agt.row.aria': '{label}, {state}', // ours
  'agt.exit': 'exit code {n}', // ours
  'agt.last': 'Last: {text}', // ours
  'agt.terminal': 'Stop in Claude TUI', // ours: the one way to stop it, so no dead Stop button stands beside it
  'agt.terminal.tip': 'Opens the session in Claude TUI. Stopping one agent from here is not available yet', // ours
  'agt.terminal.tip.task': 'Opens the session in Claude TUI. Stopping one background task from here is not available yet', // ours
  'agt.prompt.none': 'The prompt is not available', // ours
  'agt.output': 'Output', // ours
  'agt.output.none': 'No output yet', // ours
  'agt.output.gone': 'The output file is not available', // ours
  'agt.output.earlier': 'Show earlier output', // ours
  'agt.back': 'Back', // ours
  'agt.count': '{n} agents', // ours
  'agt.count.one': '1 agent', // ours
  'agt.run': '{n} agents running', // ours
  'agt.run.one': '1 agent running', // ours
  'agt.run.none': 'No agents running', // ours
  'agt.bg.count': '{n} background tasks running', // ours
  'agt.bg.count.one': '1 background task running', // ours
  'agt.bg.none': 'No background tasks running', // ours
  'agt.done': '{n} finished', // ours
  'agt.done.agents.aria': 'Finished agents', // ours
  'agt.done.tasks.aria': 'Finished background tasks', // ours
  'agt.tokens': '{n} tokens', // ours
  'agt.tokens.ctx': '{n} tokens in context', // ours
  'agt.kind.shell': 'Shell command', // ours
  'agt.mode.background': 'background', // ours
  'agt.report.raw': 'Show as written', // ours (the label after the switch is not observed)
  'agt.report.rendered': 'Show formatted', // ours
  'agt.more': 'Show more', // ours
  'agt.less': 'Show less', // ours
  'agt.calls.n': '{n} tool calls', // ours
  'agt.calls.n.one': '1 tool call', // ours
  'agt.editor': 'Open in editor', // ours
  'agt.trace.aria': 'Tool calls of the agent', // ours
  'agt.trace.earlier': 'Show {n} earlier tool calls', // ours
  'agt.trace.none': 'This agent has made no tool calls', // ours
  'agt.summary.finished': '{n} finished', // ours
  'agt.summary.running': '{n} running', // ours
  'agt.report.aria': 'Report of the agent', // ours
  'agt.report': 'Report', // ours
  'agt.report.wait': 'Still working. The report appears here when it ends', // ours
  'agt.no.report': 'Ended without a report', // ours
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
  'agt.cmd.state.unknown': 'no result', // ours
});

module.exports = { COPY };
