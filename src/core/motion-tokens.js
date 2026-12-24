'use strict';
// The motion tokens of the Familiar chat panel (no `vscode` import): every duration, easing, distance and opacity of an animation or a
// transition lives here and nowhere else; `media/panel/motion.css` is the one stylesheet that uses them. `panel-tokens.js` merges them into
// the one `:root` block.
//
// UNMEASURED: no recording of the reference panel exists yet, so every value below is a conventional Visual Studio Code value (100 to 200 ms,
// ease-out for things that appear, ease-in-out for loops). When panel-spec-diff2 measures one, change that one line; nothing else holds a number.
//
// Reduced motion: `reducedMotionCss()` sets every duration to zero under `prefers-reduced-motion: reduce`, so each transition and each
// enter animation ends at once; the looping animations (the pulses and the flash) are also set to `animation: none` in motion.css, because an
// infinite animation of zero length is not defined to hold still.

/** Durations, easings, distances and opacities. */
const SIZES = Object.freeze({
  // Hover and focus fades of controls that show on hover: the action row, the rewind icon, the table actions, the diff button (UNMEASURED).
  'mo-dur-hover': '100ms',
  // How long the action row of a reply lingers after the pointer leaves it, and how long the check of a copy takes to fade out (UNMEASURED).
  'mo-dur-linger': '150ms',
  'mo-dur-fade': '300ms',
  // The chevron turn and the open of a tool group or tool body (UNMEASURED).
  'mo-dur-toggle': '150ms',
  // A popover, the History list and the composer menus opening (UNMEASURED; was 120 ms in the interim values of polish-menus and the History popover).
  'mo-dur-pop': '120ms',
  // The Bookmarks pane sliding in (UNMEASURED).
  'mo-dur-pane': '200ms',
  // A row, a card or the jump-to-latest button appearing (UNMEASURED).
  'mo-dur-enter': '150ms',
  // A block that arrives live (a reply, a tool row, a card) is revealed over `mo-dur-enter` plus `mo-reveal-per-100-chars` for every 100 characters it holds,
  // and never longer than `mo-reveal-max`, so a long block never waits (UNMEASURED; tune here).
  'mo-reveal-max': '250ms',
  'mo-reveal-per-100-chars': '10ms',
  // The highlight left on a message that was jumped to (UNMEASURED; the interim value of the transcript).
  'mo-dur-flash': '1500ms',
  // One cycle of the working dots and of the agents chip pair (UNMEASURED; the interim value of polish-work and polish-cmp-left).
  'mo-dur-pulse': '1.2s',
  // Delay between neighbouring dots of the working indicator (UNMEASURED).
  'mo-pulse-step': '0.2s',
  // One slide of the wavy line of a compaction in progress, and one turn of the context ring while it compacts (UNMEASURED: no reference capture exists).
  'mo-dur-wave': '1.6s',
  'mo-dur-ring': '1.1s',
  // One cycle of the slow pulse of the agents list mark (UNMEASURED; the interim value of ui-agents).
  'mo-dur-pulse-slow': '1.6s',
  // One pass of the loading bar's segment. NOT a `mo-dur-` token: a zeroed infinite loop is not defined to hold still, so motion.css switches it off.
  'mo-load-turn': '1.2s',
  'mo-ease-out': 'ease-out',
  'mo-ease-loop': 'ease-in-out',
  // How far a thing rises or sinks while it fades in.
  'mo-rise': '4px',
  // The size a small floating surface (the selection toolbar) starts at as it fades in, growing from its caret.
  'mo-pop-scale': '0.96',
  // How far the Bookmarks pane slides in from its edge.
  'mo-pane-shift': '24px',
  // The dimmest opacity of a pulsing dot.
  'mo-pulse-low': '0.3',
  // The dimmest opacity of the agents list mark's slow pulse (UNMEASURED).
  'mo-pulse-soft': '0.55',
  // The turn the chevron makes: the old glyph is shown rotated by this and turns to rest. Right to down is a quarter turn.
  'mo-chev-turn': '90deg',
});

/** The names of the tokens that are durations: the ones that go to zero under reduced motion. */
const DURATIONS = Object.freeze(Object.keys(SIZES).filter((name) => name.startsWith('mo-dur-') || name.startsWith('mo-reveal-') || name === 'mo-pulse-step'));

const PREFIX = '--familiar-';

/** The media block that turns every duration off for a user who asked for reduced motion. O(tokens). */
function reducedMotionCss() {
  const lines = DURATIONS.map((name) => `    ${PREFIX}${name}: 0s;`);
  return `@media (prefers-reduced-motion: reduce) {\n  :root {\n${lines.join('\n')}\n  }\n}\n`;
}

module.exports = { SIZES, DURATIONS, reducedMotionCss };
