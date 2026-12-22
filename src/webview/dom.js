'use strict';
// A tiny element builder: every string reaches the page as text (textContent), never as markup. The one place that sets markup is
// `markup()`, used only for the output of the Markdown renderer (which escapes) and for the inline icons (fixed path data).

/** `<tag class=...>` with attributes (`undefined` and `false` skipped, `true` as an empty value) and children (strings become text nodes). */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || value === false || value === null) continue;
      if (name === 'class') el.className = value;
      else if (name === 'text') el.textContent = value;
      else el.setAttribute(name, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    el.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

/** Set the markup of `el` from a string a trusted renderer made (escaped Markdown output, a fixed icon). */
function markup(el, html) {
  el.innerHTML = html;
  return el;
}

module.exports = { h, markup };
