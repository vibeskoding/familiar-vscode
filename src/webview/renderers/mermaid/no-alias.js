'use strict';
// The YAML loader inside the Mermaid library (front matter, `@{ … }` node data) follows aliases, and a kilobyte of aliases that name each
// other expands without bound: the page hangs. No check of the text holds, because the library rewrites a source before it reads it. So the
// build rewrites the loader's alias reader to refuse every alias, and fails when it does not find exactly one reader. Pure. O(length).

const REFUSAL = 'YAML aliases are not drawn';
/** The start of js-yaml's `readAlias` in the minified library: a function that returns unless the character is `*` (42) and names the alias. */
const READ_ALIAS = /(function [\w$]+\(([\w$]+)\)\{let ([\w$]+)=\2\.input\.charCodeAt\(\2\.position\);if\(\3!==42\)return!1;)(?=[^}]{0,600}?unidentified alias)/g;
/** The words of that reader's own error: one reader in the whole library. */
const READER_WORDS = 'unidentified alias';

/** `library` (the text of mermaid.min.js) with every alias refused. Throws when the one alias reader is not there as expected. */
function refuseAliases(library) {
  const readers = (library.match(READ_ALIAS) || []).length;
  if (readers !== 1 || library.split(READER_WORDS).length !== 2) {
    throw new Error('the alias reader of the YAML loader in the Mermaid library was not found: it is not built without refusing aliases');
  }
  return library.replace(READ_ALIAS, `$1throw new Error(${JSON.stringify(REFUSAL)});`);
}

module.exports = { refuseAliases, REFUSAL };
