'use strict';
// The number of a message to oneself sits where its loop starts, right under the label of the message. It moves down the lifeline to
// the middle of the loop, off the label.

/** Half the height of the library's self loop. */
const DROP = 10;
/** The marker line and the digits of one number: `<line x1 y1 x2 y2 ... marker-start="...-sequencenumber)"></line><text x y ...>`. */
const NUMBER = /(<line x1="[\d.]+" y1=")([\d.-]+)(" x2="[\d.]+" y2=")\2("[^>]*-sequencenumber\)"[^>]*><\/line><text x="[\d.]+" y=")([\d.-]+)/g;
/** The start heights of the self loops. */
const LOOP_START = /\bd="M\s*[\d.]+,([\d.-]+)\s+C\s/g;

/** The SVG text of a sequence diagram with the numbers of its self messages moved off their labels. O(length). */
function placeNumbers(svg) {
  const loops = new Set([...svg.matchAll(LOOP_START)].map((m) => Number(m[1])));
  if (!loops.size) return svg;
  return svg.replace(NUMBER, (whole, x1, y, x2, mid, textY) => (loops.has(Number(y)) ? `${x1}${Number(y) + DROP}${x2}${Number(y) + DROP}${mid}${Number(textY) + DROP}` : whole));
}

module.exports = { placeNumbers };
