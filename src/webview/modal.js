'use strict';
// The modal behaviour of a centred popup of the chat panel, shared by the Manage Directory dialog and the queue's edit popup (the Agents popup has its own copy of the same rules,
// agents.js): the panel's other regions go `inert` while it is open, Tab wraps inside it, Esc closes from anywhere, a click on the backdrop
// closes (a press that started inside the dialog and ended outside does not), and the focus returns to the control that opened it, or to
// `fallback()` when that control left the page or is hidden. One document listener exists only while it is open. O(focusable controls) per Tab.
const FOCUSABLE = 'button:not([disabled]):not([aria-disabled="true"]):not([tabindex="-1"]), [tabindex="0"]';

/**
 * `{ show(), hide(), isOpen() }` for `layer` (the backdrop, hidden at rest) holding `dialog` inside `root` (the panel). `onHide()` runs after
 * the dialog closed, whatever closed it; `fallback()` names the control that takes the focus when the opener cannot.
 */
function createModal({ root, layer, dialog, onHide, fallback }) {
  let open = false;
  let opener;

  const stops = () => [...dialog.querySelectorAll(FOCUSABLE)].filter((node) => !node.hidden && !node.closest('[hidden]'));
  const setInert = (on) => {
    for (const child of root.children) if (child !== layer) child.inert = on;
  };

  function onTab(event) {
    const list = stops();
    if (!list.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const at = document.activeElement;
    if (event.shiftKey && (at === list[0] || at === dialog)) {
      event.preventDefault();
      list[list.length - 1].focus();
    } else if (!event.shiftKey && at === list[list.length - 1]) {
      event.preventDefault();
      list[0].focus();
    }
  }

  // Esc closes even when the focus is on the body (a click on the backdrop's edge); a control that uses Esc itself stops the event first.
  function onDocKey(event) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      hide();
    }
  }

  let pressedBackdrop = false;
  layer.addEventListener('pointerdown', (event) => { pressedBackdrop = event.target === layer; });
  layer.addEventListener('click', (event) => {
    if (event.target === layer && pressedBackdrop) hide();
    pressedBackdrop = false;
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') onTab(event);
  });

  function show() {
    if (open) return;
    opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : undefined;
    open = true;
    layer.hidden = false;
    setInert(true);
    document.addEventListener('keydown', onDocKey);
  }

  function hide() {
    if (!open) return;
    open = false;
    layer.hidden = true;
    setInert(false);
    document.removeEventListener('keydown', onDocKey);
    const target = opener && opener.isConnected && !opener.hidden && !opener.closest('[hidden]') ? opener : fallback && fallback();
    opener = undefined;
    if (onHide) onHide();
    if (target && typeof target.focus === 'function') target.focus();
  }

  return { show, hide, isOpen: () => open };
}

module.exports = { createModal, FOCUSABLE };
