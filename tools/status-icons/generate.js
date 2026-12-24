'use strict';
// The one source of the session bullets (owner's sheet, 2026-12-22): `node tools/status-icons/generate.js` writes
// media/status/<name>-<light|dark>.svg for every name `model.iconNameOf` can return. Colour = status, shape = location and fork.
const fs = require('fs');
const path = require('path');

// Each colour is at least 3:1 against the sidebar backgrounds of the default themes (test/core/status-icons.test.js).
const PALETTE = {
  dark: { idle: '#8B6CF0', running: '#F27B21', input: '#EBC000', done: '#40A34D', killed: '#E24C4B', archived: '#8E8E8E' },
  light: { idle: '#6A45D9', running: '#B85A00', input: '#8A6D00', done: '#1E7A32', killed: '#C62828', archived: '#6B6B6B' },
};

// Geometry in a 16 x 16 box: every shape and the arc have the same centre and outer diameter. The glyph sits right of the box's
// middle (owner, 2026-12-23): VS Code draws a group's indent guide on the box's first pixel, and the glyph's left edge at 4
// keeps 3 px clear of it.
const BOX = 16;
const RADIUS = 5.5;
const GUIDE_WIDTH = 1;
const GUIDE_CLEARANCE = 3;
const CENTRE_X = GUIDE_WIDTH + GUIDE_CLEARANCE + RADIUS;
const CENTRE_Y = BOX / 2;
const RING_WIDTH = 1.5;
const CUT_WIDTH = 1.6;
const BREAK_WIDTH = 1.6;
// Angles in degrees, clockwise from 12 o'clock. The diagonal runs from upper left (315) to lower right (135).
const DIAGONAL = [315, 135];
const RING_BREAKS = [310, 130];
const HALF_RING_BREAKS = [325, 118];
// The running mark: a bright arc over three quarters of the circle and a dim track for the last quarter (owner, 2026-12-24: 75:25, it was about 50:50).
// The composer's busy ring uses the same two numbers (media/panel/composer-logic.js BUSY_ARC_PERCENT, BUSY_TRACK_OPACITY; a test holds them equal).
const ARC_SHARE = 0.75;
const ARC_START = 290;
const ARC = [ARC_START, (ARC_START + 360 * ARC_SHARE) % 360];
// The running mark's full circle, faint behind the arc, so that the eye centres it like the other glyphs (owner, 2026-12-23).
const TRACK_OPACITY = 0.3;

/** The point at `degrees` and `radius`, as `[x, y]` with two decimals. */
function at(degrees, radius) {
  const angle = (degrees * Math.PI) / 180;
  const round = (v) => Math.round(v * 100) / 100;
  return [round(CENTRE_X + radius * Math.sin(angle)), round(CENTRE_Y - radius * Math.cos(angle))];
}

const line = (from, to, width) => `<line x1="${from[0]}" y1="${from[1]}" x2="${to[0]}" y2="${to[1]}" stroke="#000" stroke-width="${width}"/>`;
const mask = (cuts) => `<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16"><rect width="16" height="16" fill="#fff"/>${cuts}</mask>`;
const breaks = (angles) => angles.map((a) => line(at(a, RADIUS - 2 * RING_WIDTH), at(a, RADIUS + 1), BREAK_WIDTH)).join('');
const disc = (colour, extra = '') => `<circle cx="${CENTRE_X}" cy="${CENTRE_Y}" r="${RADIUS}" fill="${colour}"${extra}/>`;
const ring = (colour, extra = '') => `<circle cx="${CENTRE_X}" cy="${CENTRE_Y}" r="${RADIUS - RING_WIDTH / 2}" fill="none" stroke="${colour}" stroke-width="${RING_WIDTH}"${extra}/>`;

/** The lower-left half of the disc, cut along the diagonal. */
function half(colour) {
  const [from, to] = [at(DIAGONAL[0], RADIUS), at(DIAGONAL[1], RADIUS)];
  return `<path d="M${from.join(' ')}L${to.join(' ')}A${RADIUS} ${RADIUS} 0 0 1 ${from.join(' ')}Z" fill="${colour}"/>`;
}

const masked = ' mask="url(#m)"';
const SHAPES = {
  root: (c) => disc(c),
  'root-fork': (c) => mask(line(at(DIAGONAL[0], RADIUS + 1), at(DIAGONAL[1], RADIUS + 1), CUT_WIDTH)) + disc(c, masked),
  inside: (c) => ring(c) + half(c),
  'inside-fork': (c) => mask(breaks(HALF_RING_BREAKS)) + ring(c, masked) + half(c),
  outside: (c) => ring(c),
  'outside-fork': (c) => mask(breaks(RING_BREAKS)) + ring(c, masked),
};

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${body}</svg>\n`;

/**
 * The spinning arc over its faint full circle: the circle of the outline glyphs, same centre, diameter and stroke, turned about
 * that centre. It stands still for a user who prefers reduced motion.
 */
function running(colour) {
  const r = RADIUS - RING_WIDTH / 2;
  const style = `<style>@keyframes t{to{transform:rotate(360deg)}}.a{transform-origin:${CENTRE_X}px ${CENTRE_Y}px;animation:t 1.5s steps(30) infinite}@media(prefers-reduced-motion:reduce){.a{animation:none}}</style>`;
  const large = ARC_SHARE > 0.5 ? 1 : 0;
  const arc = `<path class="a" d="M${at(ARC[0], r).join(' ')}A${r} ${r} 0 ${large} 1 ${at(ARC[1], r).join(' ')}" fill="none" stroke="${colour}" stroke-width="${RING_WIDTH}"/>`;
  return `${style}${ring(colour, ` opacity="${TRACK_OPACITY}"`)}${arc}`;
}

/** `{ "<name>-<theme>.svg": text }` for every image. */
function images() {
  const out = {};
  for (const [theme, colours] of Object.entries(PALETTE)) {
    out[`running-${theme}.svg`] = svg(running(colours.running));
    for (const [status, colour] of Object.entries(colours)) {
      if (status === 'running') continue;
      for (const [shape, draw] of Object.entries(SHAPES)) out[`${shape}-${status}-${theme}.svg`] = svg(draw(colour));
    }
  }
  return out;
}

if (require.main === module) {
  const dir = path.join(__dirname, '..', '..', 'media', 'status');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(images())) fs.writeFileSync(path.join(dir, name), text);
}

module.exports = { PALETTE, SHAPES, ARC_SHARE, TRACK_OPACITY, images };
