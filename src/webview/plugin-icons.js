'use strict';
// The icons that stand for a few words a plugin draws: a closed list of button labels and of keys, each compared as a whole word without case.
// Every other word stays text, and so do the words that answer a question (yes, no, cancel): an icon would make a plugin's look like our own. The page's own sprite has most of them; the few it lacks are drawn here from plain shapes, in the same manner.
const { h, markup } = require('./dom');

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"';
const solid = (d) => `<path fill="currentColor" d="${d}"/>`;
const line = (d) => `<path ${STROKE} d="${d}"/>`;

const OWN = Object.freeze({
  prev: solid('M4 3.5h1.4v9H4zM13 3.5v9L6.2 8z'),
  pause: solid('M4.5 3.5h2.4v9H4.5zM9.1 3.5h2.4v9H9.1z'),
  next: solid('M10.6 3.5H12v9h-1.4zM3 3.5v9L9.8 8z'),
  refresh: line('M13 8a5 5 0 1 1-1.5-3.6M12.5 2v3h-3'),
  note: line('M6 12.2V3.6l6.5-1.3v8.6M6 12.2a1.9 1.6 0 1 1-3.8 0a1.9 1.6 0 1 1 3.8 0M12.5 10.9a1.9 1.6 0 1 1-3.8 0a1.9 1.6 0 1 1 3.8 0'),
  person: line('M8 8a2.6 2.6 0 1 0 0-5.2A2.6 2.6 0 0 0 8 8M3 13.5c.3-2.5 2.3-3.9 5-3.9s4.7 1.4 5 3.9'),
  price: line('M8.5 2.5h5v5L7.5 13.5l-5-5zM11 5h.01'),
});

/** Each icon and the words it stands for: a name of OWN, else of the page's sprite. */
const wordMap = (icons) => new Map(Object.entries(icons).flatMap(([icon, words]) => words.split(' ').map((word) => [word, icon])));

const BUTTON_ICONS = wordMap({
  prev: 'prev previous', play: 'play', pause: 'pause', next: 'next', 'stop-fill': 'stop', refresh: 'refresh reload retry', close: 'close dismiss x',
  'link-external': 'open', copy: 'copy', edit: 'edit', trash: 'delete remove', add: 'add new +', gear: 'settings config', search: 'search',
});

const KEY_ICONS = wordMap({
  'git-branch': 'branch', 'arrow-up': 'ahead', 'arrow-down': 'behind', note: 'title track song', person: 'artist author user', clock: 'time duration elapsed eta',
  file: 'file path', folder: 'folder dir cwd', price: 'cost price', robot: 'model',
});

/** The decorative icon `name`; `ensureIcon(name)` adds the sprite's symbol when it is not on the page yet. */
function iconNode(name, ensureIcon) {
  const own = OWN[name];
  if (!own) ensureIcon(name);
  return markup(h('span', { class: 'plg-i', 'aria-hidden': 'true' }), `<svg viewBox="0 0 16 16" width="14" height="14" focusable="false">${own || `<use href="#ci-${name}"/>`}</svg>`);
}

module.exports = { buttonIcon: (word) => BUTTON_ICONS.get(word.toLowerCase()), keyIcon: (word) => KEY_ICONS.get(word.toLowerCase()), iconNode };
