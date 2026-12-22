'use strict';
// Pictures of tool results in a real browser under the panel's policy: drawn under their row, one request each, the viewer on a click and
// by keyboard, a picture that does not decode, and 320 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { png } = require('../support/png');
const { setup } = require('./render-media-hooks');
const { openTranscript, assertClean, openGroups, key } = require('./render-media-open');

const context = setup(test);
const { skip } = context;

const image = (data, type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type: type, data } });

function shots() {
  const t = new Transcript();
  t.user('look at it');
  const read = t.tool('Read', { file_path: '/w/repo/shot.png' });
  t.result(read.id, [image(png(900, 500).toString('base64')), image(png(40, 40).toString('base64'))]);
  const broken = t.tool('mcp__browser__shot', {});
  t.result(broken.id, [{ type: 'text', text: 'done' }, image(Buffer.from('not a picture').toString('base64'))]);
  t.text('There they are.');
  return t;
}

for (const width of [320, 600]) {
  test(`at ${width} px: the pictures show under their row, fit the column, open the viewer, and a broken one says so`, { skip }, async () => {
    const view = await openTranscript(context.chrome, context.server, shots(), { width });
    const { page, stand } = view;
    try {
      await openGroups(page);
      await page.waitFor("document.querySelectorAll('.tool-pic img').length === 2 && document.querySelector('.tool-pic-note')", { what: 'the pictures' });
      const widths = await page.evaluate("[...document.querySelectorAll('.tool-pic img')].map((i) => [i.getBoundingClientRect().right, i.naturalWidth])");
      for (const [right] of widths) assert.ok(right <= width, `inside ${width} px: ${right}`);
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      assert.equal(await page.evaluate("document.querySelector('.tool-pic').getAttribute('aria-label')"), 'Open image 1 of this result');
      await page.evaluate("document.querySelector('.tool-pic').focus()");
      await key(page, 'Enter');
      await page.frames();
      await stand.idle();
      assert.equal(stand.viewed.length, 1);
      assert.equal(stand.viewed[0].count, 2);
      assert.equal((await stand.viewed[0].load(2)).mime, 'image/png');
      assert.equal(stand.received.filter((m) => m.type === 'render.toolImage').length, 3);
      await assertClean(view, context.server);
    } finally {
      await view.done();
    }
  });
}

test('the pictures line up with the row labels, not across the group guide line', { skip }, async () => {
  const view = await openTranscript(context.chrome, context.server, shots(), { width: 320 });
  const { page } = view;
  try {
    await openGroups(page);
    await page.waitFor("document.querySelector('.tool-pic img')", { what: 'a picture' });
    const [pic, label] = await page.evaluate("[document.querySelector('.tool-pic').getBoundingClientRect().left, document.querySelector('.row .kind').getBoundingClientRect().left]");
    assert.ok(Math.abs(pic - label) <= 1, `picture at ${pic}, label at ${label}`);
  } finally {
    await view.done();
  }
});
