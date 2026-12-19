'use strict';
// How many times the suite runs inside one VS Code window (FAMILIAR_E2E_REPEAT, default 1): the flake check of the
// end-of-unit run repeats the journeys without paying for a new window each time.
const REPEAT = Math.max(1, Math.floor(Number(process.env.FAMILIAR_E2E_REPEAT)) || 1);

module.exports = { REPEAT };
