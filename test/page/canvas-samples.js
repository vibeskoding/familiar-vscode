'use strict';
// A reply holding draw.io and Excalidraw fences, opened in the built page under the panel's policy.
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const fence = (lang, text) => `\`\`\`${lang}\n${text}\n\`\`\``;

/** Open a page whose one reply is `fences` (`[lang, text]`). Resolves `{ page, posted, done }`. */
async function openReply(chrome, server, fences, { width = 600, height = 900, theme = 'vscode-dark' } = {}) {
  const t = new Transcript();
  t.user('draw');
  t.text(fences.map(([lang, text]) => fence(lang, text)).join('\n\n'));
  const file = path.join(tempDir('test-canvas-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  const posted = [];
  const answer = stand.attach(page);
  page.onMessage = (message) => {
    posted.push(message);
    return answer(message);
  };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, posted, done: () => page.close() };
}

/** Wait until `n` previews of `format` show a loaded image. */
const drawn = (page, format, n = 1) => page.waitFor(
  `[...document.querySelectorAll('figure[data-format="${format}"] .rnd-box img')].filter((i) => i.complete && i.naturalWidth > 0).length >= ${n}`,
  { what: `${n} drawn ${format}`, ms: 30000 },
);

module.exports = { openReply, drawn };
