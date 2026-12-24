'use strict';
// The library leaves the loop of a message to oneself out of a sequence diagram's size (it counts only half the label and half the
// smallest actor width, which is 1 here), so the loop of the last actor is cut at the right edge. The view box is widened to hold it.

/** A self message: `M x,y C cx,y1 cx,y2 x2,y3`, both control points at one x to the right of the start. */
const LOOP = /\bd="M\s*([\d.]+),[\d.-]+\s+C\s+([\d.]+),[\d.-]+\s+([\d.]+),[\d.-]+\s+[\d.]+,[\d.-]+"/g;
const VIEW_BOX = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/;
/** A cubic curve whose two control points share an x reaches three quarters of the way to it. */
const REACH = 0.75;
/** Room for the stroke of the loop. */
const STROKE = 2;

/** The SVG text of a sequence diagram with its view box (and the width it asks for) wide enough for every loop. O(length). */
function fitSelfMessages(svg) {
  const box = VIEW_BOX.exec(svg);
  if (!box || !svg.includes('aria-roledescription="sequence"')) return svg;
  const [whole, x, y, width, height] = box;
  let right = Number(x) + Number(width);
  for (const [, start, first, second] of svg.matchAll(LOOP)) {
    if (first === second) right = Math.max(right, Number(start) + REACH * (Number(first) - Number(start)) + STROKE);
  }
  const wider = Math.ceil(right - Number(x));
  if (wider <= Number(width)) return svg;
  return svg.replace(whole, `viewBox="${x} ${y} ${wider} ${height}"`).replace(`max-width: ${width}px`, `max-width: ${wider}px`);
}

module.exports = { fitSelfMessages };
