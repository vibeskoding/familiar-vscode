'use strict';
// Takes credentials and personal data out of any text before it can leave the machine in a problem report (no `vscode` import).
// The report's own content is built from closed lists (issue-catalogue.js, report.js), so this is the second guard: it covers
// what the user typed or edited. Every pattern is bounded or anchored on a literal, so the pass is O(patterns x length).
const HIDDEN = '[redacted]';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The classes of secrets and personal data, in the order they run: the wider shapes (a key block, a header line, a URL with a
 * password) before the narrower ones inside them. A class is `{ id, rules(context) }`, `rules` returning `[pattern, mark]`
 * pairs; another platform adds its own classes through `redactReport`'s `extra`. docs/report-format.md lists them.
 */
const fixed = (id, ...rules) => Object.freeze({ id, rules: () => rules });

const MIN_NAME = 3;
const wholeWord = (name, mark) => (typeof name === 'string' && name.length >= MIN_NAME ? [[new RegExp(`(?<![A-Za-z0-9])${escapeRegex(name)}(?![A-Za-z0-9])`, 'gi'), mark]] : []);

/** `max_tokens=4096` and `tokens: 12000 of 200000` are counts, which reports about this tool often hold. */
const COUNT = /^\d[\d.,]{0,20}(?: (?:of|\/) \d[\d.,]{0,20})?[ \t]{0,8}$/;
const keepCounts = (all, name, value) => (/tokens|max_?token/i.test(name) && COUNT.test(value) ? all : `${name}${HIDDEN}`);

/** This machine's home folder in its slash forms. */
function ownHome({ home }) {
  if (typeof home !== 'string' || home.length < MIN_NAME) return [];
  return [...new Set([home.replace(/\\/g, '\\\\'), home, home.replace(/\\/g, '/')])].map((form) => [new RegExp(escapeRegex(form), 'gi'), '~']);
}

/** A prefix of a token that was broken over a space or a line is a token when the pieces together are this long. */
const MIN_SPLIT_BODY = 8;
/** A piece after the break: letters with digits, or 12 or more in both cases, so an ordinary word after `ghp_` stays. */
const PIECE = '(?=[A-Za-z_-]{0,200}\\d)(?=[0-9_-]{0,200}[A-Za-z])|(?=[A-Za-z0-9_-]{12})(?=[A-Z0-9_-]{0,200}[a-z])(?=[a-z0-9_-]{0,200}[A-Z])';
const SPLIT_TOKEN = new RegExp(`(?<![A-Za-z0-9_])(gh[pousr]_|sk-ant-)[A-Za-z0-9_-]{0,200}(?:[ \\t\\n]{1,8}(?:${PIECE})[A-Za-z0-9_-]{4,200}){1,4}`, 'g');
const joinedToken = (run, prefix) => (run.slice(prefix.length).replace(/\s+/g, '').length >= MIN_SPLIT_BODY ? HIDDEN : run);

const CLASSES = Object.freeze([
  // First: what is written to slip past a rule (a full-width colon, an invisible character inside a word) is made plain.
  // Terminal sequences (OSC, CSI, charset) and every other C0 or C1 control but tab and newline go.
  fixed('plain-text', [/\r\n?/g, '\n'],
    [/(?:\x1B\]|\x9D)[^\x07\x1B\x9C\n]{0,4096}(?:\x07|\x1B\\|\x9C)?/g, ''],
    [/(?:\x1B\[|\x9B)[0-?]{0,64}[ -/]{0,8}[@-~]/g, ''],
    [/\x1B(?:[()][A-Za-z0-9]|[=>78])/g, ''],
    [/[\x00-\x08\x0B-\x1F\x7F-\x9F]/g, ''],
    [/ /g, ' '], [/(?<![ \t])[ \t]{2,}(?=[:=])/g, ' '], [/([:=]>?)[ \t]{2,}/g, '$1 '], [/(?<=[A-Za-z])[\u00AD\u200B-\u200D\u2060\uFEFF]+(?=[A-Za-z])/g, ''], [/\uFF1A/g, ':'], [/\uFF1D/g, '=']),
  fixed('private-key', [/-----BEGIN [A-Z0-9 ]{0,40}KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}KEY(?: BLOCK)?-----|$)/g, HIDDEN]),
  // Before every rule that takes the rest of a line, which would take the first half only and leave the second.
  fixed('wrapped-token',
    [SPLIT_TOKEN, joinedToken],
    // A JWT broken at a dot.
    [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,2000}[ \t\n]{0,8}\.[ \t\n]{0,8}[A-Za-z0-9_-]{4,4000}[ \t\n]{0,8}\.(?:[ \t\n]{1,8}(?=[A-Za-z0-9_-]{8}))?[A-Za-z0-9_-]*/g, HIDDEN]),
  // A header, or a name that says "secret": the rest of its line goes, however the value is quoted, escaped or spaced.
  fixed('auth-header', [/\b((?:proxy-)?authorization|set-cookie|cookie|x-api-key)(\\{0,8}["']?[ \t]{0,8}(?:[:=]|%3[AD]))[^\r\n]*(?:\r?\n[ \t]{1,64}[^\r\n]*)*/gi, `$1$2 ${HIDDEN}`]),
  fixed('bearer', [/\b(bearer|basic)[ \t]{1,8}[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`]),
  // Up to the LAST @ of the run: a password may hold @, / or #.
  fixed('url-credentials', [/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s"'<>]{0,512}@/gi, `$1${HIDDEN}@`]),
  fixed('webhook', [/\b(hooks\.slack\.com\/services\/|discord(?:app)?\.com\/api\/webhooks\/|api\.telegram\.org\/bot)[^\s"'<>]+/gi, `$1${HIDDEN}`]),
  // Forms of one product each: PHP `define`, XML secret elements, server configs, and tools whose password flag stands alone.
  fixed('secret-families',
    [/(\bdefine[ \t]{0,8}\([ \t]{0,8}(["'])[A-Za-z0-9_.-]{0,60}?(?:PASSWORD|PASSWD|PWD|PASS|SECRET|TOKEN|KEY|SALT)[A-Za-z0-9_.-]{0,60}\2[ \t]{0,8},[ \t]{0,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/(<(?:[A-Za-z0-9_.-]{0,40}:)?[A-Za-z0-9_.-]{0,40}(?:password|passwd|pwd|passcode|secret|token|api[_.-]?key)[A-Za-z0-9_.-]{0,40}(?:[ \t\r\n][^<>]{0,200})?>(?:<!\[CDATA\[)?)[^<\r\n]+/gi, `$1${HIDDEN}`],
    [/(\b(?:requirepass|masterauth)[ \t=]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    // Redis: `AUTH [user] password` as a whole command, so a sentence that starts with AUTH stays.
    [/((?:^|>)[ \t]{0,8}AUTH[ \t]{1,8})\S+(?:[ \t]{1,8}\S+)?[ \t]{0,8}$/gm, `$1${HIDDEN}`],
    [/(\bredis-cli\b[^\r\n]{0,200}?[ \t]AUTH[ \t]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?<![A-Za-z0-9])psk["']?[ \t]{0,8}[:=][ \t]{0,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?<![A-Za-z0-9])pre[_-]?shared[_-]?key["']?[ \t:=]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/(\bmosquitto_[a-z]{2,8}\b[^\r\n]{0,300}?[ \t](?:-P|--pw)[ \t=]{0,8})[^\s]+/g, `$1${HIDDEN}`],
    [/(\bmosquitto_passwd[ \t]{1,8}-b[ \t][^\r\n]{0,200}[ \t])[^\s]+/g, `$1${HIDDEN}`],
    [/(\b(?:sqlcmd|bcp|osql)\b[^\r\n]{0,300}?[ \t]-P[ \t]{0,8})[^\s]+/g, `$1${HIDDEN}`],
    [/(\bmongo(?:sh|dump|restore|export|import)?\b[^\r\n]{0,300}?[ \t]-p[ \t=]{0,8})(?![-\s])[^\s]+/g, `$1${HIDDEN}`],
    [/((?:^|[ \t])-(?:src|dest)?(?:store|key)pass(?:word)?[ \t=]{1,8})[^\s]+/gm, `$1${HIDDEN}`],
    [/(\bkeytool\b[^\r\n]{0,300}?[ \t]-new[ \t]{1,8})[^\s]+/g, `$1${HIDDEN}`],
    [/(\bvault[ \t]{1,8}login[ \t]{1,8}(?:-[^\s]{1,60}[ \t]{1,8}){0,8})(?![-\s])[^\s]+/g, `$1${HIDDEN}`],
    // The share, the password and the user are all private.
    [/(\bnet[ \t]{1,8}use[ \t]{1,8})(?=[^\r\n]{0,200}(?:\\\\|\/user:))[^\r\n]+/gi, `$1${HIDDEN}`]),
  // More ways a command, a connection string or SQL carries a password.
  fixed('secret-commands',
    [/((?<![A-Za-z0-9._-])[A-Za-z0-9._-]{1,64}:)[^\s@]{1,128}@(?=(?:tcp|unix)\()/g, `$1${HIDDEN}@`],
    [/(?<![A-Za-z0-9_./-])[A-Za-z][A-Za-z0-9_$]{0,30}\/[^\s/@]{1,64}@(?=[A-Z][A-Z0-9_]{1,30}(?![A-Za-z0-9_.-]))/g, `${HIDDEN}@`],
    [/(\bidentified[ \t]{1,8}by[ \t]{1,8})[^\r\n;]+/gi, `$1${HIDDEN}`],
    [/(\bset[ \t]{1,8}password[ \t]{1,8}to[ \t]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?:^|[ \t])(?:-u|--user)[^\s:]{1,128}:)[^\s]+/gm, `$1${HIDDEN}`],
    [/(\baz[ \t]{1,8}login\b[^\r\n]{0,200}?[ \t](?:-p|--password)[ \t=]{0,8})[^\s]+/g, `$1${HIDDEN}`],
    [/(\bhtpasswd[ \t]{1,8}-[A-Za-z]{0,8}b[A-Za-z]{0,8}[ \t][^\r\n]{0,200}[ \t])[^\s]+/g, `$1${HIDDEN}`],
    [/(\bldap[a-z]{0,12}\b[^\r\n]{0,200}?[ \t]-w[ \t]{0,8})[^\s]+/g, `$1${HIDDEN}`],
    [/((?:^|[ \t])-U[ \t]{0,8}[^\s%]{1,64}%)[^\s]+/gm, `$1${HIDDEN}`],
    [/(--passphrase[ \t=]{1,8})[^\s]+/g, `$1${HIDDEN}`],
    [/(\becho[ \t]{1,8})[^|\r\n]{1,200}(?=\|[ \t]{0,8}sudo[ \t]{1,8}-S)/g, `$1${HIDDEN} `],
    // `name=` or `name:` with the value on the next line, and a lone `:` or `=` line after the name.
    [/((?:password|passwd|pwd|secret|token|api[_-]?key)["']?[ \t]{0,8}=[ \t]{0,8}\r?\n)[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?:password|passwd|pwd|secret|token|api[_-]?key)["']?[ \t]{0,8}\r?\n[ \t]{0,8}[:=])[^\r\n]+/gi, `$1${HIDDEN}`],
    [/(\b[A-Za-z]{0,30}_(?:secret|token|password|access_key)[A-Za-z_]{0,30}[ \t]{1,8})(?=[^\s\d]{0,64}\d)[^\s=:]+/gi, `$1${HIDDEN}`]),
  // Forms that name the secret without `name=value`: netrc, command flags, markup attributes, the next line, a list.
  fixed('secret-forms',
    [/(\b(?:machine|login)\b[^\r\n]{0,200}?[ \t]password[ \t]{1,8})\S+/g, `$1${HIDDEN}`],
    [/(\bredis-cli\b[^\r\n]{0,200}?[ \t](?:-a|--pass)[ \t=]{0,8})\S+/g, `$1${HIDDEN}`],
    [/(\b(?:zip|unzip)\b[^\r\n]{0,200}?[ \t]-P[ \t]{0,8})\S+/g, `$1${HIDDEN}`],
    [/(--pass[ \t=]{1,8})\S+/g, `$1${HIDDEN}`],
    [/((?:^|[ \t])-p)(?=\S{0,64}\d)(?=\S{0,64}[A-Za-z])[^\s=]{6,}/gm, `$1${HIDDEN}`],
    [/(\b(?:[A-Z_]{0,30}(?:PASSWORD|PASSWD|TOKEN|SECRET)|pwd|PWD)[ \t]{1,8})(?=[^\s\d]{0,64}\d)\S+/g, `$1${HIDDEN}`],
    [/((?:key|name|type|id)=["'][^"'>\r\n]{0,40}(?:password|passwd|pwd|secret|token|key)[^"'>\r\n]{0,40}["'][^>\r\n]{0,200}?value=["'])[^"'\r\n]+/gi, `$1${HIDDEN}`],
    [/([?&](?:code|key)=)[^&\s"']+/gi, `$1${HIDDEN}`],
    [/(\b(?:secrets|passwords|tokens|credentials):[ \t]{0,8}\r?\n)(?:[ \t]{0,16}-[^\r\n]*(?:\r?\n)?)+/gi, `$1${HIDDEN}`],
    [/((?:password|passwd|pwd|secret|token|api[_-]?key)["']?[ \t]{0,8}:[ \t]{0,8}\r?\n)[^\r\n]+/gi, `$1${HIDDEN}`],
    [/(\b(?:passwordnya|sandinya|kata[ \t]sandi(?:nya|[ \t](?:saya|ku))|password[ \t](?:saya|ku))\b[ \t]{0,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?<![A-Za-z0-9._*-])[A-Za-z0-9._*-]{1,128}:(?:\d{2,5}|\*):[^:\s]{1,128}:[^:\s]{1,128}:)\S+/g, `$1${HIDDEN}`],
    [/((?:password|passwd|secret|token|api[_-]?key)%22%3A(?:%20)?(?:%22)?)[^&\s]+/gi, `$1${HIDDEN}`]),
  fixed('secret-shapes',
    // Said in words, or in a table cell.
    [/(\b(?:password|passwd|passphrase|pwd|kata[ \t]sandi)[ \t]{1,8}(?:is|adalah)(?:[ \t]{0,8}:)?[ \t]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?:password|passwd|passphrase|secret|token|api[_-]?key|sandi)[ \t]{0,8}\|)[^\r\n]+/gi, `$1${HIDDEN}`],
    [/(?:PuTTY-User-Key-File|---- BEGIN SSH2 [A-Z ]{0,40}KEY)[\s\S]*/g, HIDDEN],
    [/(<(?:password|passwd|pwd|secret|token|api[_-]?key)\b[^>\r\n]{0,80}>)[^<\r\n]+/gi, `$1${HIDDEN}`],
    [/((?:pass(?:word|wd|phrase)?|secret|token|key)["']?[ \t]{0,8}[:=][ \t]{0,8})(?:[|>][+-]?)?(?:\r?\n[ \t]{1,64}[^\r\n]*)+/gi, `$1${HIDDEN}`],
    [/(\b(?:sshpass|docker[ \t]{1,8}login|podman[ \t]{1,8}login)\b[^\r\n]{0,200}?[ \t](?:-p|--password)[ \t=]{0,8})[^\s]+/g, `$1${HIDDEN}`],
    [/((?:["']auth(?=["'])|\bauth(?==)|sessionid|session_id|signing[_-]?key|account[_-]?key|\bsig|\botp|\bpin|\bsandi)["']?[ \t]{0,8}(?:[:=]|%3[AD])[ \t]{0,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/(:\/\/)[^\s:/?#@]{1,128}:[^\s]{1,256}@/g, `$1${HIDDEN}@`],
    [/(?<![A-Za-z0-9._-])([A-Za-z0-9._-]{1,64}:)[^\s:@/]{1,128}@(?=localhost\b|[A-Za-z0-9-]{1,63}:\d)/g, `$1${HIDDEN}@`]),
  fixed('named-secret',
    [/((?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential|[_-](?:key|auth|pat|pw)|(?<![A-Za-z0-9])pw(?![A-Za-z0-9_-])|(?<![A-Za-z])salt(?![A-Za-z]))[A-Za-z0-9_-]{0,80}\\{0,8}["'`*]{0,3}[ \t]{0,8}(?:=>|[:=]|%3[AD])[ \t]{0,8})([^\r\n]+)/gi, keepCounts],
    [/(--?(?:password|passwd|token|secret|api-key)[ \t]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?:^|[ \t])(?:-u|--user)[ \t]{1,8}[^\s:]{1,128}:)[^\s]+/gm, `$1${HIDDEN}`],
    [/(\b(?:mysql|mysqldump|mariadb)\b[^\r\n]{0,200}?[ \t]-p)[^\s]+/g, `$1${HIDDEN}`]),
  fixed('known-token', [/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{4,}|tskey-[A-Za-z0-9-]{8,}|do[opr]_v1_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|glpat-[A-Za-z0-9_-]{8,}|npm_[A-Za-z0-9]{8,}|ovsx[a-z]{0,4}_[A-Za-z0-9_-]{8,}|xox[abposr]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{12,}|ASIA[0-9A-Z]{12,}|AIza[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9._-]{8,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|AGE-SECRET-KEY-1[A-Z0-9]+)/g, HIDDEN]),
  fixed('jwt', [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, HIDDEN]),
  // A bare base64 key with slashes (an AWS secret key has no prefix): a long run holding digits and both cases.
  fixed('base64-run', [/(?<![A-Za-z0-9/+])[A-Za-z0-9/+]{28,}={0,2}/g, (run) => (/\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run) ? HIDDEN : run)]),
  // user@host:path of a git or copy remote: host and repository both say who and what.
  fixed('remote', [/(?<![A-Za-z0-9._-])[A-Za-z0-9._-]{1,64}@[A-Za-z0-9.-]{1,255}:(?=[^\s\d])[^\s"'<>]+/g, '[remote]']),
  fixed('email', [/[\p{L}\p{N}._%+-]{1,64}(?:@|%40)[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/gu, '[email]']),
  // Card, national id and phone numbers.
  fixed('number', [/(?<![\w.])\d(?:[ -]?\d){12,18}(?![\w.])/g, '[number]'], [/(?<![\w.+])(?:\+\d{1,3}|0)[ -]?8\d{1,3}(?:[ -]?\d{3,4}){2}(?!\d)/g, '[phone]'], [/(?<![\w.+])\+\d{1,3}(?:[ -]?\(?\d{2,4}\)?){2,5}(?!\d)/g, '[phone]']),
  // A network card address, a tax number and a landline number.
  fixed('identifier', [/(?<![\w:])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![\w:])/gi, '[mac]'], [/(?<![\d.])\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}(?!\d)/g, '[number]'], [/\(0\d{2,3}\)[ -]?\d{3,4}[ -]?\d{3,4}(?!\d)/g, '[phone]']),
  fixed('ipv4', [/(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\.?\d)/g, '[ip]']),
  fixed('ipv6', [/(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})(?:%[\w.]{1,20})?(?![\w:])/gi, '[ip]']),
  // The CLI's folder name of a project (`-home-name-work-app`) holds the user and the project names.
  fixed('project-dir', [/(\bprojects[\\/]{1,2})-[^\\/\s"']{1,255}/g, `$1[project]`], [/(?<![A-Za-z0-9])-(?:home|Users)-[^\\/\s"']{1,255}/g, '[project]']),
  Object.freeze({ id: 'own-home', rules: ownHome }),
  Object.freeze({ id: 'own-host', rules: ({ host }) => (typeof host === 'string' ? [...wholeWord(host, '[host]'), ...wholeWord(host.split('.')[0], '[host]')] : []) }),
  Object.freeze({ id: 'own-user', rules: ({ user }) => wholeWord(user, '[user]') }),
  // A home folder of some user that is not this machine's own (a pasted log).
  // A name may hold spaces: with a separator after it, everything up to that separator is the name.
  fixed('any-home', [/(?:[\\/](?:home|Users)[\\/]|\b[A-Za-z]:[\\/]{1,2}[Uu]sers[\\/]{1,2})(?:[^\\/\r\n"':]{1,64}(?=[\\/])|[^\\/\s"':]{1,64})/g, '~']),
  // Any other absolute path of three parts or more: folder and file names of a project are not for a public issue. A URL's path is not one.
  fixed('abs-path', [/(?<![\w~.:\/\\])(?:[A-Za-z]:)?[\\\/](?:[^\\\/\s"'<>|]{1,255}[\\\/]){2,}[^\\\/\s"'<>|]{0,255}/g, '[path]']),
  // A share on another machine, and the folders and files under a home: they name a server, a client or a project.
  fixed('private-path',
    [/(?<![\\\w])\\\\[A-Za-z0-9._$-]{1,255}\\[^\s"'<>|]*/g, '[path]'],
    [/~(?![\\/]\.claude[\\/](?:settings(?:\.local)?\.json|CLAUDE\.md)(?![\w.\\/]))(?:[\\/]{1,2}[^\\/\s"'<>|]{1,255}){1,64}[\\/]?/g, '~/[path]']),
  // Last: any other long run of key characters (a token of a shape not listed, a hash, an id): 28 or more mixing letters
  // and digits, or 32 or more holding a letter. A very long word is lost with it, which is the safe side.
  fixed('long-run', [/[A-Za-z0-9_+=-]{28,}/g, (run) => (/[A-Za-z]/.test(run) && (run.length >= 32 || /\d/.test(run)) ? HIDDEN : run)]),
]);

/** `text` after every rule of `classes`, in order. */
function apply(classes, text, context) {
  let out = text;
  for (const each of classes) {
    for (const [pattern, mark] of each.rules(context)) out = out.replace(pattern, mark);
  }
  return out;
}

/** The form matched on: no character that is drawn as nothing, and each look-alike (full-width and the like) made plain (NFKC). */
const folded = (text) => text.replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKC');

const foldedContext = (context) => Object.fromEntries(Object.entries(context).map(([key, value]) => [key, typeof value === 'string' ? folded(value) : value]));

/**
 * `text` without secrets and personal data. Pure: the same input gives the same output. `context` is `{ home, user, host }` of
 * the machine; `extra` is more classes, which run after the secret rules (a word they hide can be the name a secret rule
 * needs) and before the generic runs, names and paths. Matching is on the folded form; a text with nothing to take out keeps
 * its own characters. Anything but a string is ''. O(patterns x length).
 */
function redactReport(text, context = {}, extra = []) {
  if (typeof text !== 'string') return '';
  const [plain, ...rules] = CLASSES;
  const own = foldedContext(context);
  const kept = apply([plain], text, own);
  const matched = apply([plain], folded(kept), own);
  const at = rules.findIndex((each) => each.id === 'base64-run');
  const out = apply([...rules.slice(0, at), ...extra, ...rules.slice(at)], matched, own);
  return out === matched ? kept : out;
}

module.exports = { redactReport, CLASSES, HIDDEN };
