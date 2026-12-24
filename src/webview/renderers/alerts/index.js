'use strict';
// WP7: GitHub alerts, a block quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]`. Markdown only:
// a renderer override that leaves every quote without the marker to marked (returns false). O(length of the quote).
const { svg } = require('../../../core/panel-icons');

const ICONS = { note: 'info', tip: 'lightbulb', important: 'quote', warning: 'warning', caution: 'error' };
/** The marker, alone on the first line of the quote's source. An escaped `\[!NOTE]` does not match. */
const MARKER = /^ {0,3}> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i;
/** The same marker as marked rendered it, at the start of the quote's HTML. */
const DRAWN = /^<p(?: class="lead-in")?>\[![A-Za-z]+\][ \t]*(?:<\/p>\n|<br>\n?|\n)/;

function alertsMarkdown({ t, escapeHtml }) {
  return {
    renderer: {
      blockquote(token) {
        const found = MARKER.exec(token.raw);
        if (!found) return false;
        const type = found[1].toLowerCase();
        // The children are parsed once: returning false after this would make marked parse them again, 2^depth times for nested quotes.
        const inner = this.parser.parse(token.tokens);
        const quote = `<blockquote>\n${inner}</blockquote>\n`;
        const drawn = DRAWN.exec(inner);
        if (!drawn) return quote;
        const rest = inner.slice(drawn[0].length);
        const body = drawn[0].endsWith('</p>\n') ? rest : `<p>${rest}`;
        // A marker with nothing after it stays a quote, as on GitHub.
        if (!body.trim()) return quote;
        return `<div class="alert alert-${type}" role="note"><p class="alert-title">${svg(ICONS[type])}<span>${escapeHtml(t(`render.alerts.${type}`))}</span></p>\n${body}</div>\n`;
      },
    },
  };
}

module.exports = { name: 'alerts', trust: 'inline', markdown: alertsMarkdown };
