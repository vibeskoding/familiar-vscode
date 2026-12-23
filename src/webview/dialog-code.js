'use strict';
// Code, copy buttons and addresses of Markdown drawn outside the transcript list (the Agents and Decisions popups, the side panes): the list
// delegates its clicks on its own scroller, so these need one listener and one observer on the document. It is the only one that opens an
// address outside the list: a popup or pane with its own link handler would open it twice. O(nodes added) per change.

/** `actions` are the list's click handlers by `data-act`; only the copy ones are used here. `openLink(anchor)` opens a checked address. */
function watchDialogCode({ scroller, colour, actions, openLink }) {
  const outside = (node) => !scroller.contains(node);
  function colourFigure(figure) {
    const code = figure.querySelector('code');
    if (!code) return;
    const pieces = code.querySelectorAll(':scope > .code-chunk');
    for (const piece of pieces.length ? pieces : [code]) colour(piece, figure.dataset.lang);
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !outside(node)) continue;
        if (node.matches('figure.code')) colourFigure(node);
        for (const figure of node.querySelectorAll('figure.code')) colourFigure(figure);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const onClick = (event) => {
    const target = event.target.closest && event.target.closest('a[data-url], [data-act$="-copy"], [data-act="copy-menu"]');
    if (!target || !outside(target) || event.target.closest('.fpath[data-linked]')) return;
    if (target.matches('a[data-url]')) {
      event.preventDefault();
      openLink(target);
    } else if (actions[target.dataset.act]) {
      actions[target.dataset.act](target);
    }
  };
  // Capture: a dialog may stop the click before it reaches the document. The link gate on the window has already refused a plain click.
  document.addEventListener('click', onClick, true);
  return {
    dispose() {
      observer.disconnect();
      document.removeEventListener('click', onClick, true);
    },
  };
}

module.exports = { watchDialogCode };
