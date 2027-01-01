'use strict';
// A moment in words, in the time zone of whoever runs this: the chat page calls it, so a reset reads as the user's own clock says also when the extension
// runs on another machine (Remote-SSH). No `vscode` import and no copy: names of days and months only. O(1).
const DAY = 24 * 60 * 60000;
/** A time within this many days is named by its weekday alone; a later one with its date, so a weekday is never ambiguous. */
const WEEKDAY_DAYS = 6;
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

const pad = (n) => String(n).padStart(2, '0');
const dateOf = (at) => `${at.getDate()} ${MONTHS[at.getMonth()]}`;

/** "Mon 13:00", "Wed 20 Jan 13:00" a week or more away, or with `day` only "29 Jan 2027". */
function whenText(ms, { now = Date.now(), day = false } = {}) {
  const at = new Date(ms);
  if (day) return `${dateOf(at)} ${at.getFullYear()}`;
  const near = Math.abs(ms - now) < WEEKDAY_DAYS * DAY;
  return `${WEEKDAYS[at.getDay()]} ${near ? '' : `${dateOf(at)} `}${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

module.exports = { whenText };
