'use strict';
// The plugin tray: what plugins of the CLI draw above its input box, in a tray that comes out from behind the message box (the host reads it from
// the session's screen, core/plugin-panel.js; plugin-blocks.js draws it), and the button at the corner of the box that shows and hides it. The
// words are untrusted: every one reaches the page as text. Nothing here works a plugin: its drawn buttons open the terminal. The user's choice
// holds for every chat, so the host keeps it. While a request waits for an answer in a card the tray is away, so the card has the room, unless
// the user presses the button; afterwards the choice holds again.
const { blockNodes } = require('./plugin-blocks');

/** A card the user can answer (the others are read-only copies). */
const OPEN_CARD = '.crd-card:not(.crd-readonly, .crd-terminal-card)';

/**
 * `root` is the (hidden) section of the tray, `toggle` the button in the message box `box`, `cards` the element the request cards stand in,
 * `focusNext()` what takes the focus when what had it goes. `set(message)` draws what the host sends with `transcript.pluginPanel`.
 */
function mountPluginPanel({ root, toggle, box, cards, post, focusNext }) {
  const body = root.querySelector('.plg-in');
  const share = toggle.querySelector('.plg-share');
  const button = { title: root.dataset.button, press: () => post('plugin.terminal') };
  let drawn = '[]';
  let present = false;
  let percent;
  let hidden = false;
  let waiting = false;
  let openedWhileWaiting = false;

  function release(node) {
    if (node.contains(document.activeElement) && focusNext()) focusNext().focus();
  }

  function paint() {
    const open = waiting ? openedWhileWaiting : !hidden;
    if (!present || !open) release(root);
    if (!present) release(toggle);
    root.hidden = !present || !open;
    toggle.hidden = !present;
    toggle.setAttribute('aria-pressed', String(open));
    const label = open ? toggle.dataset.hide : toggle.dataset.show;
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    share.textContent = !open && percent !== undefined ? `${percent}%` : '';
    share.hidden = share.textContent === '';
    // The text of the box keeps clear of the button, by as much as the button takes.
    if (present) box.dataset.plugin = share.hidden ? 'icon' : 'share';
    else delete box.dataset.plugin;
  }

  // A click must not take the focus from the text being written.
  toggle.addEventListener('mousedown', (event) => event.preventDefault());
  toggle.addEventListener('click', () => {
    if (waiting) openedWhileWaiting = !openedWhileWaiting;
    else {
      hidden = !hidden;
      post('plugin.fold', { folded: hidden });
    }
    paint();
  });
  new MutationObserver(() => {
    const now = Boolean(cards.querySelector(OPEN_CARD));
    if (now === waiting) return;
    waiting = now;
    openedWhileWaiting = false;
    paint();
  }).observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });

  return {
    set({ blocks, brief, folded }) {
      const next = JSON.stringify(blocks);
      if (next !== drawn) {
        drawn = next;
        body.replaceChildren(...blockNodes(blocks, button));
      }
      present = blocks.length > 0;
      percent = brief?.percent;
      hidden = folded === true;
      paint();
    },
  };
}

module.exports = { mountPluginPanel };
