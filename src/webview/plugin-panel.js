'use strict';
// The plugin tray: what plugins of the CLI draw above its input box, in a tray that comes out from behind the message box (the host reads it from
// the session's screen, core/plugin-panel.js; plugin-blocks.js draws it), and the button at the corner of the box that shows and hides it. The
// words are untrusted: every one reaches the page as text. A click on a drawn button is pressed by the host, in the session. The user's choice
// holds for every chat, so the host keeps it. While a request waits for an answer in a card the tray is away, so the card has the room, unless
// the user presses the button; afterwards the choice holds again. A panel the CLI hides has the button too: the host then shows it there.
const { blockNodes } = require('./plugin-blocks');

/** The states a step can be in, as core/plugin-panel.js names them; the section carries the word for each. */
const STATES = ['done', 'running', 'waiting', 'failed', 'warning', 'paused'];
/** A card the user can answer (the others are read-only copies). */
const OPEN_CARD = '.crd-card:not(.crd-readonly, .crd-terminal-card)';
const nameOf = (button) => button.getAttribute('aria-label') ?? button.textContent;

/** `old` gives way to `next`, which keeps how far it was scrolled sideways; a line of blocks is renewed block by block. */
function replace(old, next) {
  if (old.matches('.plg-line') && next.matches('.plg-line')) renew(old, [...next.children]);
  else {
    const { scrollLeft } = old;
    old.replaceWith(next);
    next.scrollLeft = scrollLeft;
  }
}

/**
 * Makes the children of `parent` the `nodes`, leaving every one that is there already: a node that is not touched keeps its scroll and the focus
 * in it. One block that came or went does not move the others. Linear in what the nodes hold.
 */
function renew(parent, nodes) {
  nodes.forEach((next, i) => {
    const old = parent.children[i];
    if (!old) parent.append(next);
    else if (!old.isEqualNode(next)) {
      if (parent.children[i + 1]?.isEqualNode(next)) old.remove();
      else if (nodes[i + 1]?.isEqualNode(old)) old.before(next);
      else replace(old, next);
    }
  });
  while (parent.children.length > nodes.length) parent.lastElementChild.remove();
}

/**
 * `root` is the (hidden) section of the tray, `toggle` the button in the message box `box`, `cards` the element the request cards stand in,
 * `focusNext()` what takes the focus when what had it goes, `ensureIcon(name)` adds a sprite symbol. `set(message)` draws what the host sends
 * with `transcript.pluginPanel`.
 */
function mountPluginPanel({ root, toggle, box, cards, post, focusNext, ensureIcon }) {
  const body = root.querySelector('.plg-in');
  const tray = toggle.querySelector('.plg-tray');
  const dial = toggle.querySelector('.plg-dial');
  const arc = dial.querySelector('.plg-dial-arc');
  const page = {
    press: (label, n) => post('plugin.press', { label, n, sign }),
    drawnBy: root.dataset.drawn,
    names: Object.fromEntries(STATES.map((state) => [state, root.dataset[state]])),
    ensureIcon,
  };
  let drawn = '[]';
  let sign = '';
  let present = false;
  let percent;
  let hidden = false;
  let shut = false;
  let opening = false;
  let waiting = false;
  let openedWhileWaiting = false;

  function release(node) {
    if (node.contains(document.activeElement) && focusNext()) focusNext().focus();
  }

  /**
   * Draws the blocks. The focus of a button that is drawn again stays in the tray, on the button of the same name or on the tray itself: in the
   * message box the next Enter would send a draft.
   */
  function draw(blocks) {
    const held = root.contains(document.activeElement) ? document.activeElement : undefined;
    renew(body, blockNodes(blocks, page));
    if (!held || root.contains(held)) return;
    const same = [...body.querySelectorAll('.plg-btn')].find((button) => nameOf(button) === nameOf(held));
    (same || body).focus();
  }

  function paint() {
    const open = !shut && (waiting ? openedWhileWaiting : !hidden);
    if (!present || !open) release(root);
    if (!present) release(toggle);
    root.hidden = !present || !open;
    toggle.hidden = !present;
    toggle.setAttribute('aria-pressed', String(open));
    toggle.setAttribute('aria-busy', String(opening));
    // Hidden with a share done, the button is a ring of it; else the tray's own icon.
    const ring = !open && percent !== undefined;
    tray.toggleAttribute('hidden', ring);
    dial.toggleAttribute('hidden', !ring);
    if (ring) {
      const share = Math.max(0, Math.min(100, percent));
      arc.setAttribute('stroke-dasharray', `${share} 100`);
      dial.toggleAttribute('data-full', share === 100);
    }
    let label = open ? toggle.dataset.hide : toggle.dataset.show;
    if (ring) label += `, ${percent}%`;
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    // The text of the box keeps clear of the button.
    box.toggleAttribute('data-plugin', present);
  }

  // A click must not take the focus from the text being written.
  toggle.addEventListener('mousedown', (event) => event.preventDefault());
  toggle.addEventListener('click', () => {
    if (opening) return;
    if (shut) {
      opening = true;
      post('plugin.fold', { folded: false });
    } else if (waiting) openedWhileWaiting = !openedWhileWaiting;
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
    set({ blocks, brief, folded, shut: isShut, opening: isOpening, sign: words = '' }) {
      sign = words;
      const next = JSON.stringify(blocks);
      if (next !== drawn) {
        drawn = next;
        draw(blocks);
      }
      shut = isShut === true;
      opening = shut && isOpening === true;
      present = blocks.length > 0 || shut;
      percent = brief?.percent;
      hidden = folded === true;
      paint();
    },
  };
}

module.exports = { mountPluginPanel };
