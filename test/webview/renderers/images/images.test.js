'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { tempDir, cleanup } = require('../../../core/helpers');
const { localImageRef, refKey } = require('../../../../src/core/image-ref');
const { imageRefs, sniff, locate, readPicture } = require('../../../../src/vscode/reply-images');
const { withNamespace } = require('../../../../src/webview/renderers/images/svg');
const { createRenderer } = require('../../../../src/webview/markdown');

test.after(() => cleanup());

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpcOwAAAABJRU5ErkJggg==', 'base64');

test('only a path or a file address can name a picture; remote and data addresses cannot', () => {
  for (const good of ['a.png', './a b.png', '/tmp/a.png', '~/a.png', '../x.png', 'C:\\a.png', 'file:///tmp/a.png']) assert.equal(localImageRef(good), good, good);
  for (const bad of ['https://e.test/a.png', 'HTTP://e.test/a', '//e.test/a.png', '\\\\host\\share\\a.png', 'data:image/png;base64,AA', 'javascript:alert(1)', 'mailto:a@b', '#a', '?q', '']) assert.equal(localImageRef(bad), undefined, bad);
});

test('Markdown: a local image is a keyed placeholder with its alt text, a remote one stays alt text only', () => {
  const render = createRenderer((k) => k);
  const local = render('![the "plot"](out/plot.png)');
  assert.match(local, new RegExp(`<span class="reply-image" data-key="${refKey('out/plot.png')}" data-alt="the &quot;plot&quot;">`));
  assert.doesNotMatch(local, /out\/plot\.png|<img|src=/, 'the path is not in the page');
  assert.doesNotMatch(render('![x](https://e.test/p.png)'), /reply-image|<img|e\.test/);
});

test('imageRefs: inline, reference and table images, not code; a hostile nesting is no crash', () => {
  const refs = imageRefs('![a](one.png) `![no](no.png)`\n\n```\n![no](no2.png)\n```\n\n| x |\n|---|\n| ![t](two.png) |\n\n![r][ref]\n\n[ref]: three.png\n\n![w](https://e.test/w.png)');
  assert.deepEqual([...refs.values()], ['one.png', 'two.png', 'three.png']);
  assert.doesNotThrow(() => imageRefs(`${'> '.repeat(20000)}x`));
});

test('sniff: by content, never by name', () => {
  assert.equal(sniff(PNG), 'image/png');
  assert.equal(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniff(Buffer.from('GIF89a....')), 'image/gif');
  assert.equal(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(sniff(Buffer.from('\uFEFF<?xml version="1.0"?>\n<!-- c -->\n<!DOCTYPE svg>\n<svg viewBox="0 0 1 1"/>')), 'image/svg+xml');
  for (const no of ['', '-----BEGIN OPENSSH PRIVATE KEY-----', '<html><svg>', '<svgfoo>', 'text <svg>']) assert.equal(sniff(Buffer.from(no)), undefined, no);
});

test('sniff: an unfinished prolog costs one pass, not one per character', () => {
  const hostile = ['<!DOCTYPE', '<!DOCTYPE [', '<!DOCTYPE []', '<!--', '<?', '<!DOCTYPE>', '<!DOCTYPE '];
  for (const start of hostile) {
    for (const bytes of [Buffer.from(start + 'a'.repeat(65536)), Buffer.from(start.repeat(Math.ceil(65536 / start.length)))]) {
      const began = performance.now();
      assert.equal(sniff(bytes), undefined, start);
      const ms = performance.now() - began;
      assert.ok(ms < 100, `${start}: ${ms} ms`);
    }
  }
  assert.equal(sniff(Buffer.from('<!DOCTYPE svg [ <!ENTITY a "b"> ]>\n<svg/>')), 'image/svg+xml');
});

test('locate: symlinks are resolved before inside or outside is decided; traversal, missing files and folders are handled', async () => {
  const base = tempDir('render-media-');
  const session = path.join(base, 'session');
  const other = path.join(base, 'other');
  fs.mkdirSync(path.join(session, 'sub'), { recursive: true });
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(session, 'sub', 'in.png'), PNG);
  fs.writeFileSync(path.join(other, 'out.png'), PNG);
  fs.writeFileSync(path.join(other, 'secret'), 'key');
  fs.symlinkSync(path.join(other, 'out.png'), path.join(session, 'link.png'));
  fs.symlinkSync(other, path.join(session, 'dirlink'));
  fs.symlinkSync(path.join(session, 'sub', 'in.png'), path.join(other, 'back.png'));
  const places = [{ cwd: session, home: base }];
  const inside = async (href) => {
    const found = await locate(href, places, { current: session, job: session, home: base });
    return found && found.inside;
  };
  assert.equal(await inside('sub/in.png'), true);
  assert.equal(await inside(path.join(session, 'sub', 'in.png')), true);
  assert.equal(await inside(pathToFileURL(path.join(session, 'sub', 'in.png')).href), true);
  assert.equal(await inside('~/session/sub/in.png'), true);
  assert.equal(await inside(path.join(other, 'back.png')), true, 'a link from outside to a file inside is inside');
  assert.equal(await inside('link.png'), false, 'a link inside that leaves the folder is outside');
  assert.equal(await inside('dirlink/out.png'), false);
  assert.equal(await inside('../other/out.png'), false);
  assert.equal(await inside('sub/%2e%2e/%2e%2e/other/out.png'), false, 'percent-encoded traversal is resolved, and outside');
  assert.equal(await inside(path.join(other, 'out.png')), false);
  assert.equal(await inside('nope.png'), undefined);
  assert.equal(await inside('sub'), undefined);
  assert.equal(await inside('//host/share/a.png'), undefined);
  assert.equal(await inside('file://host/share/a.png'), undefined);

  assert.equal((await readPicture(path.join(session, 'sub', 'in.png'))).mime, 'image/png');
  assert.equal(await readPicture(path.join(other, 'secret')), undefined, 'not a picture: no byte leaves');
  assert.equal(await readPicture(path.join(session, 'link.png')), undefined, 'the reader takes the resolved path only');
  assert.equal(await readPicture(path.join(other, 'out.png'), PNG.length - 1), undefined);
  assert.ok(await readPicture(path.join(other, 'out.png'), PNG.length));
});

test('locate: no form of a network address in a reply reaches the file system', async (t) => {
  const session = tempDir('render-media-unc-');
  const asked = [];
  const real = fs.promises.realpath;
  t.mock.method(fs.promises, 'realpath', (file) => {
    asked.push(file);
    return real(file);
  });
  const forms = [
    '//host/share/a.png', '\\\\host\\share\\a.png', '%2F%2Fhost%2Fshare%2Fa.png', '%5C%5Chost%5Cshare%5Ca.png', '~///host/share/a.png', '~%2F%2F%2Fhost%2Fshare%2Fa.png',
    'file://host/share/a.png', 'file:////host/share/a.png',
  ];
  for (const href of forms) assert.equal(await locate(href, [{ cwd: session, home: session }], { current: session, job: session, home: path.dirname(session) }), undefined, href);
  assert.deepEqual(asked.filter((file) => file !== session && /host/.test(file) && /^[\\/]{2}/.test(file)), []);
});

test('locate: a link to a network share is read as a link and never followed there', async (t) => {
  const session = tempDir('render-media-share-');
  // On this platform `//host/share` is written like a share; the link only has to name it.
  // The link type is named: without it Windows looks at the target (the share) to choose one.
  fs.symlinkSync('//host/share/a.png', path.join(session, 'direct.png'), 'file');
  fs.symlinkSync('direct.png', path.join(session, 'chain.png'), 'file');
  fs.symlinkSync('//host/share', path.join(session, 'folder'), 'dir');
  const asked = [];
  for (const name of ['realpath', 'stat', 'lstat', 'open']) {
    const real = fs.promises[name];
    t.mock.method(fs.promises, name, (file, ...rest) => {
      asked.push(String(file));
      return real(file, ...rest);
    });
  }
  for (const href of ['direct.png', 'chain.png', 'folder/a.png']) assert.equal(await locate(href, [{ cwd: session, home: session }], { current: session, job: session, home: path.dirname(session) }), undefined, href);
  assert.ok(asked.includes(path.join(session, 'direct.png')), 'the link itself was looked at');
  assert.deepEqual(asked.filter((file) => /^[\\/]{2}/.test(file)), []);
});

test('locate: a root, the home folder, a folder that holds it and a folder above the job never count as the session folder', async () => {
  const base = tempDir('render-media-wide-');
  const home = path.join(base, 'users', 'me');
  const job = path.join(base, 'work', 'team', 'repo');
  const worktree = path.join(base, 'elsewhere');
  for (const dir of [home, job, worktree, path.join(home, 'project')]) fs.mkdirSync(dir, { recursive: true });
  const pictures = [path.join(home, 'private.png'), path.join(job, 'own.png'), path.join(worktree, 'tree.png'), path.join(home, 'project', 'p.png')];
  for (const file of pictures) fs.writeFileSync(file, PNG);
  fs.symlinkSync(home, path.join(base, 'home-link'));
  const [secret, own, tree, project] = pictures;
  const inside = async (file, current, started = job) => (await locate(file, [{ cwd: current, home }], { current, job: started, home })).inside;
  for (const current of [path.parse(base).root, home, path.join(base, 'home-link'), path.join(base, 'users'), base, path.join(base, 'work'), path.join(base, 'work', 'team')]) {
    assert.equal(await inside(secret, current), false, `cd ${current}`);
    assert.equal(await inside(own, current), true, `the job folder still counts after cd ${current}`);
  }
  assert.equal(await inside(tree, worktree), true, 'a folder beside the job (a worktree) counts');
  assert.equal(await inside(project, path.join(home, 'project'), path.join(home, 'project')), true, 'a project below the home folder counts');
  assert.equal(await inside(secret, home, home), false, 'a job started in the home folder has no folder that counts');
});

test('readPicture: a file that is not a picture is never read whole', async (t) => {
  const dir = tempDir('render-media-head-');
  const other = path.join(dir, 'big.bin');
  const picture = path.join(dir, 'p.png');
  fs.writeFileSync(other, Buffer.alloc(1 << 20, 'a'));
  fs.writeFileSync(picture, PNG);
  const open = fs.promises.open;
  const whole = [];
  t.mock.method(fs.promises, 'open', async (file, ...rest) => {
    const handle = await open(file, ...rest);
    const readFile = handle.readFile.bind(handle);
    handle.readFile = (...args) => {
      whole.push(file);
      return readFile(...args);
    };
    return handle;
  });
  assert.equal(await readPicture(other), undefined);
  assert.equal((await readPicture(picture)).data, PNG.toString('base64'));
  assert.deepEqual(whole, [picture]);
});

test('withNamespace: added once, only on the root', () => {
  assert.equal(withNamespace('<svg viewBox="0 0 1 1"/>'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');
  const has = '<svg xmlns="http://www.w3.org/2000/svg"><svg/></svg>';
  assert.equal(withNamespace(has), has);
  assert.equal(withNamespace('not svg'), 'not svg');
});
