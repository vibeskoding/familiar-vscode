'use strict';
// The small menu of the other copy formats, under the button that opens it (WAI-ARIA menu button: it opens on its first item; arrows, Home and End
// move; Escape and an outside press close; the focus returns to the button after the keyboard). One menu at a time. O(items).
const { h } = require('./dom');

const MOVES = Object.freeze({ ArrowDown: (at) => at + 1, ArrowUp: (at) => at - 1, Home: () => 0, End: (at, n) => n - 1 });

/** `{ open(button, items), close() }`; `items` are `{ label, run }`. */
function createCopyMenu() {
  let menu;
  let anchor;

  function close(focusBack) {
    if (!menu) return;
    menu.remove();
    menu = undefined;
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    if (focusBack) anchor.focus();
  }

  function onOutside(event) {
    if (!menu.contains(event.target) && !anchor.contains(event.target)) close(false);
  }

  const onScroll = (event) => {
    if (event.target !== menu) close(false);
  };

  /** A new width moves the button from under the menu. */
  const onResize = () => close(false);

  function onKey(event) {
    const items = [...menu.children];
    if (Object.prototype.hasOwnProperty.call(MOVES, event.key)) {
      event.preventDefault();
      items[(MOVES[event.key](items.indexOf(document.activeElement), items.length) + items.length) % items.length].focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') close(true);
  }

  /** Under the button, or above it when there is no room, inside the window. A transformed ancestor offsets fixed boxes: measured and undone. */
  function place() {
    const at = anchor.getBoundingClientRect();
    const size = menu.getBoundingClientRect();
    const left = Math.max(0, Math.min(at.left, window.innerWidth - size.width));
    const top = at.bottom + size.height > window.innerHeight ? Math.max(0, at.top - size.height) : at.bottom;
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
    const got = menu.getBoundingClientRect();
    Object.assign(menu.style, { left: `${2 * left - got.left}px`, top: `${2 * top - got.top}px` });
  }

  return {
    open(button, items) {
      if (menu && anchor === button) {
        close(true);
        return;
      }
      close(false);
      anchor = button;
      menu = h('div', { class: 'copy-menu', role: 'menu', 'aria-label': button.getAttribute('aria-label') }, items.map(({ label, run }) => {
        const item = h('button', { type: 'button', class: 'copy-menu-item', role: 'menuitem', tabindex: '-1', text: label });
        item.addEventListener('click', (event) => {
          event.stopPropagation();
          close(event.detail === 0);
          run();
        });
        return item;
      }));
      menu.addEventListener('keydown', onKey);
      // Inside the dialog of the button, so that a press in the menu does not count as one outside that dialog.
      (button.closest('[role="dialog"]') || document.body).append(menu);
      place();
      button.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onResize);
      menu.firstElementChild.focus();
    },
    close: () => close(false),
  };
}

module.exports = { createCopyMenu };
