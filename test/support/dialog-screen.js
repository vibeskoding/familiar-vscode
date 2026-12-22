'use strict';
// A screen that shows the dialog of whatever call is asked about, for tests of the parts around it (the matcher has its own tests). It quotes
// no request, so it never identifies a call by itself: the job file's line still has to.
const shownDialog = async (sessionId, call) => call && { tool: call.name, request: '', options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] };

module.exports = { shownDialog };
