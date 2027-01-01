'use strict';
// A race inside VS Code that no test caused and none can wait out: when a list is redrawn while VS Code still opens or selects a row that the
// redraw takes away, VS Code's own tree rejects a promise nobody holds, `TreeError [<view>] Data tree node not found: <row of an earlier test>`
// (stable on Linux and the pinned version on macOS, CI of PR #35, both at the same place). Both runners charge every unhandled rejection to the
// test that runs at that moment. This one is printed instead; every other one still fails the test.
const TREE_RACE = /^TreeError \[familiar\.\w+\] Data tree node not found: /;

const isTreeRace = (reason) => TREE_RACE.test(String((reason && reason.message) || reason));

/** Keep the race above from the listeners of `unhandledRejection` on `target` (a `process`); `say(text)` gets each. Returns the undo. */
function withoutTreeRace(target, say) {
  const { emit } = target;
  target.emit = function emitUnlessRace(event, reason, ...rest) {
    if (event !== 'unhandledRejection' || !isTreeRace(reason)) return emit.call(this, event, reason, ...rest);
    say(`# left out, a race of VS Code's own tree: ${reason.message || reason}`);
    return true;
  };
  return () => { target.emit = emit; };
}

module.exports = { isTreeRace, withoutTreeRace };
