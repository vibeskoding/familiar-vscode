'use strict';
// A synthetic transcript for the render budgets: `records` jsonl lines in the shape of a real session (user prompts, assistant text with
// Markdown and code, tool calls and their results, a compaction now and then), seeded so a run is repeatable. About 3 KB a record on
// average, like the 10,000-turn file of the render spike (30.6 MB). Invented text only.
const fs = require('fs');

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A 8 x 4 PNG for the `rich` fixture. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';
const WORDS = ['parser', 'index', 'window', 'tail', 'offset', 'commit', 'branch', 'render', 'height', 'anchor', 'cache', 'chain', 'record', 'entry', 'group', 'token'];
const sentence = (rand, n) => Array.from({ length: n }, () => WORDS[Math.floor(rand() * WORDS.length)]).join(' ');
const paragraph = (rand, sentences) => Array.from({ length: sentences }, () => `${sentence(rand, 8 + Math.floor(rand() * 10))}.`).join(' ');

/** Write `records` lines to `file`; resolves `{ bytes, lastUuid, records }`. Streams in chunks so the file is never held whole. */
function writeSynthetic(file, { records = 10000, seed = 11, resultChars = 7000, rich = false } = {}) {
  const rand = rng(seed);
  const fd = fs.openSync(file, 'w');
  let n = 0;
  let parent = null;
  let clock = Date.parse('2026-12-01T10:00:00.000Z');
  let bytes = 0;
  let buffer = [];
  const flush = () => {
    if (!buffer.length) return;
    const text = `${buffer.join('\n')}\n`;
    fs.writeSync(fd, text);
    bytes += Buffer.byteLength(text);
    buffer = [];
  };
  const add = (type, message, extra = {}) => {
    n += 1;
    const uuid = `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
    clock += 1500;
    buffer.push(JSON.stringify({ parentUuid: parent, isSidechain: false, userType: 'external', cwd: '/w/repo', sessionId: '00000000-0000-4000-8000-0000000000bb', version: '2.1.348', uuid, timestamp: new Date(clock).toISOString(), type, message, ...extra }));
    parent = uuid;
    if (buffer.length >= 200) flush();
    return uuid;
  };
  let toolId = 0;
  while (n < records) {
    const slot = n % 10;
    if (slot === 0) {
      const prompt = `${sentence(rand, 6 + Math.floor(rand() * 20))}?`;
      // `rich`: every 5th prompt carries a picture, so the list also draws and decodes images.
      add('user', { role: 'user', content: rich && n % 50 === 0 ? [{ type: 'text', text: prompt }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] : prompt });
    } else if (slot === 1 || slot === 8 || slot === 9) {
      // `rich`: every 4th reply also carries a table.
      const table = rich && n % 40 === 1 ? `\n\n| ${WORDS[0]} | ${WORDS[1]} | ${WORDS[2]} |\n| --- | --- | --- |\n${Array.from({ length: 6 }, () => `| ${sentence(rand, 2)} | ${sentence(rand, 3)} | ${sentence(rand, 1)} |`).join('\n')}\n` : '';
      const code = rand() < 0.3 ? `\n\n\`\`\`js\nfunction ${WORDS[Math.floor(rand() * 16)]}(a, b) {\n  return a + b; // ${sentence(rand, 4)}\n}\n\`\`\`\n` : '';
      add('assistant', { role: 'assistant', content: [{ type: 'text', text: `${paragraph(rand, 3 + Math.floor(rand() * 6))}\n\n- ${sentence(rand, 6)}\n- ${sentence(rand, 6)}${code}${table}` }] });
    } else if (slot % 2 === 0) {
      // Slots 2, 4 and 6 call a tool; slots 3, 5 and 7 answer it.
      toolId += 1;
      add('assistant', { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${toolId}`, name: slot === 2 ? 'Read' : 'Bash', input: slot === 2 ? { file_path: `/w/repo/src/${WORDS[toolId % 16]}.js` } : { command: `ls ${WORDS[toolId % 16]}` } }] });
    } else {
      add('user', { role: 'user', content: [{ tool_use_id: `toolu_${toolId}`, type: 'tool_result', content: `${paragraph(rand, 4)}\n`.repeat(Math.max(1, Math.floor(resultChars / 250))).slice(0, resultChars) }] });
    }
  }
  flush();
  fs.closeSync(fd);
  return { bytes, records: n, lastUuid: parent };
}

module.exports = { writeSynthetic, rng };
