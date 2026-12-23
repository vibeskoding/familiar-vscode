'use strict';
// Pictures of replies and SVG fences in a real browser under the panel's policy: inline inside the session folder, a click outside it,
// never for a remote address, and hostile SVG that runs nothing and fetches nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir } = require('../core/helpers');
const { png } = require('../support/png');
const { setup } = require('./render-media-hooks');
const { openTranscript, assertClean, key } = require('./render-media-open');

const context = setup(test);
const { skip } = context;

const SVG = '<svg viewBox="0 0 120 60" width="120" height="60"><rect width="120" height="60" fill="#3a7"/></svg>';
const HOSTILE = '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50" onload="window.__ran=1"><script>window.__ran=1</script><image href="https://evil.test/x.png" width="10" height="10"/><style>@import url(https://evil.test/c.css);</style><foreignObject><img src="https://evil.test/y.png"/></foreignObject></svg>';

function folders() {
  const base = tempDir('reply-images-');
  const cwd = path.join(base, 'repo');
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, 'in.png'), png(300, 100));
  fs.writeFileSync(path.join(base, 'out.png'), png(60, 60));
  fs.writeFileSync(path.join(base, 'notes.png'), 'plain text');
  return { base, cwd };
}

/** A path as a Markdown link destination: a backslash before punctuation is an escape there (`\\.cache`), so Windows paths take slashes. */
const inMarkdown = (file) => file.split(path.sep).join('/');

function reply({ base }) {
  const t = new Transcript();
  t.user('show');
  t.text([
    'Inside: ![inside chart](in.png)', `Outside: ![outside](${inMarkdown(path.join(base, 'out.png'))})`, `Not a picture: ![fake](${inMarkdown(path.join(base, 'notes.png'))})`,
    'Remote: ![remote](https://evil.test/p.png)', 'Missing: ![gone](none.png)', `\`\`\`svg\n${SVG}\n\`\`\``, `\`\`\`svg\n${HOSTILE}\n\`\`\``, '```svg\n<svg><nope\n```',
  ].join('\n\n'));
  return t;
}

const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);

for (const width of [320, 600]) {
  test(`at ${width} px: a picture inside the folder shows, one outside asks and shows on a click, a remote one is never loaded`, { skip }, async () => {
    const dirs = folders();
    const view = await openTranscript(context.chrome, context.server, reply(dirs), { width, cwd: dirs.cwd });
    const { page, stand } = view;
    try {
      await page.waitFor("document.querySelector('.reply-pic img') && document.querySelectorAll('[data-act=\"reply-pic-load\"]').length === 2", { what: 'the reply pictures' });
      assert.equal(await count(page, '.reply-pic img'), 1);
      assert.match(await page.evaluate("document.querySelector('.reply-path').textContent"), /out\.png$/);
      await click(page, '[data-act="reply-pic-load"]', 0);
      await click(page, '[data-act="reply-pic-load"]', 1);
      await page.waitFor("document.querySelectorAll('.reply-pic img').length === 2 && document.body.textContent.includes('could not be shown')", { what: 'the clicked pictures' });
      const text = await page.evaluate("document.querySelector('.md').textContent");
      assert.ok(text.includes('remote') && text.includes('gone'), 'alt text stays');
      assert.equal(stand.received.filter((m) => m.type === 'render.replyImage').some((m) => JSON.stringify(m).includes('.png')), false, 'the page names no path');
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      await page.evaluate("document.querySelector('.reply-pic').focus()");
      await key(page, 'Enter');
      await page.waitFor("document.querySelector('.rnd-full img')", { what: 'the full view' });
      await key(page, 'Escape');
      await assertClean(view, context.server);
    } finally {
      await view.done();
    }
  });
}

test('an SVG fence starts at its source; the preview is an <img> that runs nothing and fetches nothing; broken SVG shows the source', { skip }, async () => {
  const dirs = folders();
  const view = await openTranscript(context.chrome, context.server, reply(dirs), { cwd: dirs.cwd });
  const { page } = view;
  try {
    const figures = 'figure.rnd[data-format="images"]';
    await page.waitFor(`document.querySelectorAll('${figures}[data-view="source"]').length === 3`, { what: 'the svg boxes' });
    assert.equal(await count(page, `${figures} img`), 0);
    for (let i = 0; i < 3; i += 1) await click(page, `${figures} .rnd-toggle`, i);
    await page.waitFor(`document.querySelectorAll('${figures} .rnd-box img').length === 2 && document.querySelector('${figures} [data-state="error"]')`, { what: 'the previews' });
    assert.equal(await count(page, `${figures} svg image, ${figures} .rnd-box svg`), 0, 'no SVG in the page DOM');
    assert.match(await page.evaluate(`document.querySelector('${figures} [data-state="error"]').textContent`), /not a valid SVG/);
    assert.equal(await page.evaluate('window.__ran'), undefined);
    await assertClean(view, context.server);
  } finally {
    await view.done();
  }
});
