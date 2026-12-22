'use strict';
// Prints the `feature:<id>` label of an issue event, or nothing. Only an id of src/core/report-features.js is ever printed,
// so the untrusted body cannot name a label. Usage: node tools/issues/feature-label.js <event.json>
const fs = require('fs');
const { FEATURES } = require('../../src/core/report-features');

/** The label for the body of a submitted bug form: the first line under "### Feature". */
function featureLabel(body) {
  const found = /^### Feature[ \t]*\r?\n\s*([^\r\n]{1,80})/m.exec(typeof body === 'string' ? body : '');
  const feature = found && FEATURES.find((f) => f.label === found[1].trim());
  return feature ? `feature:${feature.id}` : '';
}

if (require.main === module) {
  const event = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  process.stdout.write(featureLabel(event.issue && event.issue.body));
}

module.exports = { featureLabel };
