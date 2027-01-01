'use strict';
// A race inside VS Code that no test caused: a command that opens or focuses the side bar is refused with `TreeError [<view>] Data tree node not
// found: <row>` when VS Code's tree still has the focus on a row that the same redraw takes away (the session of the test before; Linux, macOS
// and Windows, CI of PR #35). The command works as soon as the redraw is over.
const { waitFor } = require('./wait');

const TREE_RACE = /^TreeError \[familiar\.\w+\] Data tree node not found: /;

const isTreeRace = (reason) => TREE_RACE.test(String((reason && reason.message) || reason));

/** Runs `command()`, again while VS Code's own tree refuses it for that race; any other failure is the caller's at once. */
async function pastTreeRace(what, command) {
  let other;
  const done = await waitFor(`${what}, past a redraw of the tree`, async () => {
    try {
      await command();
      return true;
    } catch (err) {
      if (isTreeRace(err)) throw err;
      other = { err };
      return true;
    }
  });
  if (other) throw other.err;
  return done;
}

module.exports = { isTreeRace, pastTreeRace };
