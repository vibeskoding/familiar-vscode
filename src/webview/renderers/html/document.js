'use strict';
// The document of the frame an HTML source is shown in: `frameHead`, then the source. Safety rests on what does not read the source as a
// page: the frame is `<iframe sandbox="">` (frame.js: no script, no form, no popup, no meta refresh, an opaque origin); its document
// starts with a policy that loads nothing but `data:` pictures, added to the policy of the page around it, which also refuses every
// navigation of the frame; and the few tags and attributes that open a connection although a policy refuses the request (a preconnect
// hint, a frame of its own, a link's address and `ping`) are written out of the text (`framed`). All of it is string work in front of any
// parser.
//
// `tidy` is not a wall. A `srcdoc` document takes the policy of the page that makes it, which allows a style only with its nonce; a
// page's styles apply only when its `<style>` elements carry it and its `style` attributes are rules of such an element. The browser's
// inert parser is the one reliable way to do that, and it takes out what the walls would refuse anyway, so that nothing is even tried.
// Its result goes into the frame's document and nowhere else. docs/chat-panel-decisions.md "D-HTML".
// O(nodes + attribute and style characters).

/** Elements that run, load, navigate or hold a second document; a `template` is never shown without a script (and may declare a shadow root). */
const REMOVED = 'script, iframe, frame, frameset, object, embed, applet, portal, base, link, template, meta[http-equiv], [attributeName$="href"]';
const DROPPED_ATTRIBUTES = new Set(['srcdoc', 'srcset', 'ping', 'attributionsrc', 'action', 'formaction', 'target', 'autofocus', 'nonce', 'manifest']);
/** Attributes that may name something to load: kept only when the address holds the picture itself. */
const LOADING_ATTRIBUTES = new Set(['src', 'poster', 'background']);
const DATA_PICTURE = /^\s*data:image\//i;
const WEB_ADDRESS = /^\s*(?:https?|mailto):/i;
/** A selector suffix that weighs more than any id a page is likely to use, so a rewritten `style` attribute still wins. */
const BOOST = ':not(#_):not(#_):not(#_)';
const DEFAULTS = ':root{color-scheme:light;background:Canvas;color:CanvasText}a[data-link]{color:LinkText;text-decoration:underline}';
const policyOf = (nonce) => `default-src 'none'; style-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'`;

/** What the frame's document starts with, whatever follows. */
const frameHead = (nonce) => `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policyOf(nonce)}">`
  + `<meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer"><style nonce="${nonce}">${DEFAULTS}</style>`;

/**
 * What connects although the policy then refuses the request, as measured in Chrome (html-preview.test.js): a `link` hint (preconnect), a
 * nested frame, the `href` of a link that is pressed and its `ping`; the other elements that hold a document of their own, and
 * `attributionsrc`, go with them. An `href` that stays inside the page (`#id`) or holds its picture (`data:image/`) is kept.
 */
const CONNECTING_TAGS = /<(link|iframe|frame|fencedframe|portal|object|embed)(?=[\s/>])/gi;
/** An attribute starts after white space, a slash or the quote that closed the one before it; without a value it does nothing. */
const CONNECTING_ATTRIBUTES = /(?<=[\s/"'])(?:ping|attributionsrc)(?=\s*=)/gi;
const CONNECTING_ADDRESSES = /(?<=[\s/"':])href(?=\s*=(?!\s*(?:["']\s*)?(?:#|data:image\/)))/gi;

const inert = (name) => `&#${name.charCodeAt(0)};${name.slice(1)}`;

/**
 * `source` behind the frame's head, with the tags and attributes above made into ones that do nothing: a `link` becomes an empty `meta`,
 * as empty as it was; an attribute name gets its first letter as a character reference, which a name does not decode and which text that
 * only looks like the attribute does, so that it still reads the same. The tokenizer knows a name by its letters only, never by a
 * reference, so none of them can come of the text. O(length).
 */
const framed = (source, nonce) => frameHead(nonce) + source
  .replace(CONNECTING_TAGS, (tag, name) => (name.toLowerCase() === 'link' ? '<meta data-was-link' : `<x-${name}`))
  .replace(CONNECTING_ATTRIBUTES, inert)
  .replace(CONNECTING_ADDRESSES, inert);

/** What a `href` may stay as: a link goes nowhere; a drawing's own reference (`#id`) and an inline picture stay. */
function keepReference(element, name, value) {
  if (element.localName === 'a' || element.localName === 'area') {
    element.setAttribute('data-link', '');
    // The address can still be read; a script address says nothing.
    if (WEB_ADDRESS.test(value) && !element.hasAttribute('title')) element.setAttribute('title', value);
    element.removeAttribute(name);
  } else if (!value.startsWith('#') && !DATA_PICTURE.test(value)) element.removeAttribute(name);
}

function strip(element) {
  for (const { name, value } of [...element.attributes]) {
    const lower = name.toLowerCase();
    if (lower.startsWith('on') || DROPPED_ATTRIBUTES.has(lower)) element.removeAttribute(name);
    else if (lower === 'href' || lower === 'xlink:href') keepReference(element, name, value);
    else if (LOADING_ATTRIBUTES.has(lower) && !DATA_PICTURE.test(value)) element.removeAttribute(name);
  }
}

/**
 * The `style` attributes of `doc` as rules of one sheet, each read and written by the browser so that it stays one declaration block.
 * A class and not an attribute selector, and one rule for equal declarations: the browser finds a class rule by its name, so a page of
 * many styled elements is not matched element by rule.
 */
function styleAttributeRules(doc) {
  const sheet = new CSSStyleSheet();
  sheet.insertRule('x{}');
  const declarations = sheet.cssRules[0].style;
  const classes = new Map();
  for (const element of doc.querySelectorAll('[style]')) {
    declarations.cssText = element.getAttribute('style');
    element.removeAttribute('style');
    // Written into a style element: no text of a value may close it.
    const text = declarations.cssText.replaceAll('<', '\\3c ');
    if (!text) continue;
    if (!classes.has(text)) classes.set(text, `familiar-style-${classes.size}`);
    element.classList.add(classes.get(text));
  }
  return [...classes].map(([text, name]) => `.${name}${BOOST}{${text}}`).join('\n');
}

/** `source` as the page it is, with its styles made to apply and its scripts, addresses and loaders taken out. */
function tidy(source, nonce) {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  for (const element of doc.querySelectorAll(REMOVED)) element.remove();
  for (const element of doc.querySelectorAll('*')) strip(element);
  const rules = styleAttributeRules(doc);
  if (rules) {
    const style = doc.createElement('style');
    style.textContent = rules;
    (doc.body || doc.head).append(style);
  }
  for (const element of doc.querySelectorAll('style')) element.setAttribute('nonce', nonce);
  return doc.documentElement.outerHTML;
}

/** The `srcdoc` of the frame for `source`; `nonce` is the page's own. */
const htmlDocument = (source, nonce) => framed(tidy(source, nonce), nonce);

module.exports = { htmlDocument, framed };
