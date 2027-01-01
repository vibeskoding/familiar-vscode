'use strict';
// The `panel` case of the real-CLI contract test (dialog-contract.js): a background session with a plugin that draws a panel above the input
// box (test/fixtures/plugin-panel-mod), read with the product's own reader. The product's keys hide it (`shut: 'keys'`) and bring it back, a
// mouse click written as bytes presses the button it draws and brings a hidden panel back, and the draft in the input box stays. While a turn
// runs the keys still work and the reader gives no cell to click (a click would choose the option of a permission dialog it lands on). No model and no account: the session gets a HOME of its own and an API of this test on 127.0.0.1,
// and nothing of the caller's environment, so no token can reach it. O(frames x screen) time, one screen and one session of memory.
const cp = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { Terminal } = require('@xterm/headless');
const { readScreen, inputBoxTop } = require('../../src/core/screen-reply');
const { readPanel, buttonAt } = require('../../src/core/plugin-panel');
const { KEYS, clickAt } = require('../../src/core/input-frames');
const { countAsCli } = require('../../src/core/cell-widths');

const MOD = path.resolve(__dirname, '..', '..', 'test', 'fixtures', 'plugin-panel-mod');
const SIZE = Object.freeze({ cols: 120, rows: 40 });
const CLI_TIMEOUT_MS = 60000;
/** One wait for the screen or the session: this many looks, this far apart. */
const TRIES = 200;
const LOOK_MS = 100;
/** The CLI takes a second click on a cell sooner than this for a double click, which presses nothing (2.1.357: lost at 300 ms, not at 450). */
const DOUBLE_CLICK_MS = 600;
/** The modes by which the CLI asks for mouse reports in the form `clickAt` writes (SGR). */
const MOUSE_MODES = Object.freeze(['\u001b[?1000h', '\u001b[?1006h']);
const HOLD = 'famspike-hold';
const REPLY = 'famspike ready';
const DRAFT = 'famspike draft words';
const FIRST_ROW = 'famspike panel first row';
const label = (presses) => `pressed ${presses} times`;

/** A step that did not happen; its message is the result of the case. */
class Failed extends Error {}

/** One server-sent reply of the API; `finish()` ends it. */
function reply(res, model) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const usage = { input_tokens: 1, output_tokens: 1 };
  send('message_start', { message: { id: 'msg_famspike', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage } });
  send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: REPLY } });
  return () => {
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
    send('message_stop', {});
    res.end();
  };
}

/**
 * The API of the case, on 127.0.0.1: every request for a message is answered with `REPLY`. One whose last message holds `HOLD` is left
 * unfinished, so its turn runs until `close()`. Resolves `{ url, held(), close() }`.
 */
async function fakeApi() {
  const held = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"input_tokens":1}');
        return;
      }
      const { model, messages } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const finish = reply(res, model);
      if (JSON.stringify(messages[messages.length - 1]).includes(HOLD)) held.push(finish);
      else finish();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    held: () => held.length,
    close: () => {
      held.splice(0).forEach((finish) => finish());
      server.close();
      server.closeAllConnections();
    },
  };
}

/** The whole environment of the session: nothing is taken from the caller's. */
function sandboxEnv(home, url) {
  return {
    PATH: '/usr/local/bin:/usr/bin:/bin', HOME: home, XDG_RUNTIME_DIR: path.join(home, 'run'), SHELL: '/bin/sh', LANG: 'C.UTF-8', COLORTERM: 'truecolor',
    ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'famspike-not-a-token', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
  };
}

/** A HOME with onboarding done, a trusted project of its own and a copy of the plugin (the CLI writes its types beside a plugin it loads). */
function prepare(dir) {
  const [home, project, mod] = ['home', 'project', 'mod'].map((name) => path.join(dir, name));
  for (const folder of [path.join(home, '.claude'), path.join(home, 'run'), project]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.cpSync(MOD, mod, { recursive: true });
  cp.execFileSync('git', ['init', '-q'], { cwd: project, timeout: CLI_TIMEOUT_MS });
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [project]: { hasTrustDialogAccepted: true } } }), { mode: 0o600 });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ worktree: { bgIsolation: 'none' } }), { mode: 0o600 });
  return { home, project, mod };
}

/** `(args)` runs the CLI without blocking this process, which serves the session's API; resolves what it printed, also when it failed. */
const runner = (bin, env, cwd) => (args) => new Promise((resolve) => {
  cp.execFile(bin, args, { env, cwd, encoding: 'utf8', timeout: CLI_TIMEOUT_MS }, (error, stdout, stderr) => resolve({ error, text: `${stdout}${stderr}`, stdout })).stdin.end();
});

/** What the session's terminal shows, and the keys and clicks written to it. */
function screenOf(attachTo, until) {
  const term = countAsCli(new Terminal({ ...SIZE, allowProposedApi: true }));
  let output = '';
  const attach = attachTo({
    size: SIZE,
    onData: (data) => {
      // The modes are asked for in the first frames.
      if (output.length < 65536) output += data.toString('latin1');
      term.write(data);
    },
  });
  const rows = () => readScreen(term).rows;
  const screen = {
    write: attach.write,
    end: () => {
      attach.end();
      term.dispose();
    },
    asked: (mode) => output.includes(mode),
    rows,
    text: () => rows().map((row) => row.text).join('\n'),
    panel: () => readPanel(rows(), term),
    button: (name) => buttonAt(rows(), term, name, 0),
    /** The first row of the input box, undefined while the screen shows no box. */
    draft: () => {
      const shown = rows();
      const box = inputBoxTop(shown, term.cols);
      return box < 0 ? undefined : shown[box + 1].text;
    },
    /** Waits until `read()` gives something; else the case fails with `failure`, and what the reader made of the screen. */
    wait: async (read, failure) => {
      const found = await until(read, TRIES, LOOK_MS);
      if (!found) throw new Failed(`${failure} (the reader read ${JSON.stringify(screen.panel())})`);
      return found;
    },
  };
  return screen;
}

const blocksOf = (screen) => JSON.stringify((screen.panel() || {}).blocks || []);
/** The panel is read as blocks, with its first row and its button after `presses` presses. */
const isOpen = (screen, presses) => blocksOf(screen).includes(FIRST_ROW) && blocksOf(screen).includes(label(presses));

/** A click on a cell, not sooner after the last one than the CLI tells two clicks apart. */
function clicker(screen) {
  let last = 0;
  return async (cell) => {
    const wait = last + DOUBLE_CLICK_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    screen.write(clickAt(cell));
    last = Date.now();
  };
}

async function hide(screen) {
  screen.write(KEYS.pluginPanel);
  await screen.wait(() => (screen.panel() || {}).shut === 'keys', "the keys gave no `shut: 'keys'`");
}

/** With `DRAFT` in the input box: the keys hide the panel and show it, then `work(kept)`; the draft is as it was after each. */
async function round({ screen, presses, when, work }) {
  screen.write(DRAFT);
  await screen.wait(() => (screen.draft() || '').includes(DRAFT), `${when}: the draft did not appear`);
  const draft = screen.draft();
  const kept = (after) => {
    if (screen.draft() !== draft) throw new Failed(`${when}: the draft changed after ${after}: ${JSON.stringify(screen.draft())}`);
  };
  await hide(screen);
  kept('the keys hid the panel');
  screen.write(KEYS.pluginPanel);
  await screen.wait(() => isOpen(screen, presses), `${when}: the keys did not bring the panel back`);
  kept('the keys brought the panel back');
  await work(kept);
}

/** At an idle prompt one click presses the button, and one on the hidden row brings the panel back. */
async function clicks(screen, kept) {
  const click = clicker(screen);
  await click(await screen.wait(() => screen.button(label(0)), 'no cell for the button'));
  await screen.wait(() => isOpen(screen, 1), 'the click did not press the button');
  kept('the click');
  await hide(screen);
  const { at } = screen.panel();
  if (!at) throw new Failed('the hidden panel names no cell to click');
  await click(at);
  await screen.wait(() => isOpen(screen, 1), 'a click on the hidden row did not bring the panel back');
  kept('the click on the hidden row');
}

/** While a turn runs the reader names no cell, neither for the button nor for the hidden row. */
async function noClicks(screen) {
  await screen.wait(() => screen.button(label(1)) === null, 'while a turn runs the button has a cell to click');
  await hide(screen);
  if (screen.panel().at) throw new Failed('while a turn runs the hidden panel has a cell to click');
}

/** The whole of the case on a screen that has just attached; throws `Failed` at the first step that does not happen. */
async function drive(screen, api) {
  await screen.wait(() => screen.text().includes(REPLY) && isOpen(screen, 0), 'the panel was not read as blocks');
  if (blocksOf(screen).includes('/effort')) throw new Failed("a notice of the CLI's own is in the panel");
  const missing = MOUSE_MODES.filter((mode) => !screen.asked(mode));
  if (missing.length) throw new Failed(`the CLI did not ask for mouse reports: no ${missing.map((mode) => mode.slice(1)).join(' ')}`);
  await round({ screen, presses: 0, when: 'at an idle prompt', work: (kept) => clicks(screen, kept) });
  screen.write(KEYS.clearLine);
  await screen.wait(() => !(screen.draft() || '').includes(DRAFT), 'the draft was not cleared');
  screen.write(HOLD);
  await screen.wait(() => (screen.draft() || '').includes(HOLD), 'the prompt did not appear');
  screen.write(KEYS.enter);
  await screen.wait(() => api.held() && !(screen.draft() || '').includes(HOLD), 'no turn started');
  await round({ screen, presses: 1, when: 'while a turn runs', work: () => noClicks(screen) });
}

/** Removes the sessions of this case, which are the only ones in its HOME with this name. */
async function removeSessions(run, name) {
  for (const row of (await rowsOf(run)).filter((r) => r.name === name && r.id)) {
    await run(['stop', row.id]);
    await run(['rm', row.id]);
  }
}

async function rowsOf(run) {
  const listed = await run(['agents', '--json', '--all']);
  try {
    return JSON.parse(listed.stdout);
  } catch {
    return [];
  }
}

/**
 * Runs the case with the CLI `bin` of `version` under `base`. `attach(jobId, cwd, env, { size, onData })` is the typing attach of the test,
 * `until` its bounded wait, `ranOn(home)` why the session's transcript is no run of `version`. Resolves `pass`, `skipped: <why>` where the
 * CLI loads no plugin that draws, or what failed; the folder of a failed run is kept, with the screen in it.
 */
async function panelCase({ bin, version, base, attach, until, ranOn }) {
  const dir = path.join(base, `panel-${process.pid}`);
  const name = `famspike-contract-panel-${process.pid}`;
  const { home, project, mod } = prepare(dir);
  const api = await fakeApi();
  const env = sandboxEnv(home, api.url);
  const run = runner(bin, env, project);
  let screen;
  let result;
  try {
    // A CLI that loads hooks modules names what the module hooks.
    if (!(await run(['plugin', 'validate', mod])).text.includes('ui.render')) {
      result = `skipped: CLI ${version} has no plugin panel (\`plugin validate\` names no ui.render hook of the plugin)`;
      return result;
    }
    const started = await run(['--bg', '--name', name, '--model', 'haiku', '--plugin-dir', mod, 'Say that you are ready.']);
    if (started.error) throw new Failed(`the session did not start: ${started.text.slice(0, 300)}`);
    const row = await until(async () => (await rowsOf(run)).find((r) => r.name === name && r.id), TRIES, LOOK_MS);
    if (!row) throw new Failed('the session is not listed');
    screen = screenOf((options) => attach(row.id, project, env, options), until);
    await drive(screen, api);
    result = ranOn(home) || 'pass';
    return result;
  } catch (error) {
    if (!(error instanceof Failed)) throw error;
    const file = path.join(dir, 'screen.txt');
    if (screen) fs.writeFileSync(file, `${screen.text()}\n`);
    result = `${error.message}${screen ? `; screen: ${path.relative(process.cwd(), file)}` : ''}`;
    return result;
  } finally {
    if (screen) screen.end();
    await removeSessions(run, name);
    api.close();
    if (result === 'pass' || String(result).startsWith('skipped: ')) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

module.exports = { panelCase, fakeApi, sandboxEnv };
