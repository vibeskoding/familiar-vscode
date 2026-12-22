'use strict';
// The wavy line of a compaction (the divider in the transcript and the row shown while it runs): inline SVG, a repeating 12 by 6 wave drawn with
// the current text colour (the CSS sets the colour and the opacity from tokens); no data URL, so the page's content policy needs no exception.
const { h, markup } = require('./dom');

const PERIOD = 12;
const HEIGHT = 6;
const MIDDLE = HEIGHT / 2;
const HALF = PERIOD / 2;
const QUARTER = PERIOD / 4;
let serial = 0;

/** A span holding the wave. Each wave has its own pattern id, so no wave depends on another being in the page. O(1). */
function waveSpan(cls) {
  serial += 1;
  const id = `tx-wave-${serial}`;
  const path = `M0 ${MIDDLE} Q${QUARTER} 0 ${HALF} ${MIDDLE} T${PERIOD} ${MIDDLE}`;
  return markup(h('span', { class: cls, 'aria-hidden': 'true' }),
    `<svg class="wave" width="100%" height="${HEIGHT}" focusable="false"><defs><pattern id="${id}" width="${PERIOD}" height="${HEIGHT}" patternUnits="userSpaceOnUse"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1"/></pattern></defs><rect class="wave-fill" width="100%" height="${HEIGHT}" fill="url(#${id})"/></svg>`);
}

module.exports = { waveSpan, PERIOD, HEIGHT };
