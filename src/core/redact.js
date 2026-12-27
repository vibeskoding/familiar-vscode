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
/** A class of credentials, by which a sign-in is given away: a text it finds something in is not stored on the client either (copy-privacy.js). */
const secret = (id, ...rules) => Object.freeze({ ...fixed(id, ...rules), credential: true });
/** A token shape: the source preview (webview/secrets.js) masks it too. */
const shape = (id, ...rules) => Object.freeze({ ...secret(id, ...rules), shape: true });
/** A class that runs by itself over each form, not in the ordered chain: what it takes never shortens what another rule reads. */
const alone = (each) => Object.freeze({ ...each, alone: true });

const MIN_NAME = 3;
const wholeWord = (name, mark) => (typeof name === 'string' && name.length >= MIN_NAME ? [[new RegExp(`(?<![A-Za-z0-9])${escapeRegex(name)}(?![A-Za-z0-9])`, 'gi'), mark]] : []);

/** `max_tokens=4096` and `tokens: 12000 of 200000` are counts, which reports about this tool often hold. */
const COUNT = /^\d[\d.,]{0,20}(?: (?:of|\/) \d[\d.,]{0,20})?[ \t]{0,8}$/;
const keepCounts = (all, name, value) => (/tokens|max_?token/i.test(name) && COUNT.test(value) ? all : `${name}${HIDDEN}`);

/** The host name as it is written: in full and without its domain. */
const hostForms = (host) => (typeof host === 'string' ? [host, host.split('.')[0]] : []);

/** This machine's home folder in its slash forms. */
function ownHome({ home }) {
  if (typeof home !== 'string' || home.length < MIN_NAME) return [];
  return [...new Set([home.replace(/\\/g, '\\\\'), home, home.replace(/\\/g, '/')])].map((form) => [new RegExp(escapeRegex(form), 'gi'), '~']);
}

/** A prefix of a token that was broken over a space or a line is a token when the pieces together are this long. */
const MIN_SPLIT_BODY = 8;
/** A piece after the break: letters with digits, or 12 or more in both cases, so an ordinary word after `ghp_` stays. */
const PIECE = '(?=[A-Za-z_-]{0,200}\\d)(?=[0-9_-]{0,200}[A-Za-z])|(?=[A-Za-z0-9_-]{12})(?=[A-Z0-9_-]{0,200}[a-z])(?=[a-z0-9_-]{0,200}[A-Z])';
/**
 * Not a piece: the name of the next line, that is an identifier (words, each with at most 3 digits at its end, joined by
 * `_` or `-`) before `:` or `=`. Anything else before them is the rest of the token.
 */
const NAME = '(?![A-Za-z]{1,40}\\d{0,3}(?:[_-][A-Za-z]{1,40}\\d{0,3}){0,8}["\']?[ \\t]{0,8}[:=])';
const SPLIT_TOKEN = new RegExp(`(?<![A-Za-z0-9_])(gh[pousr]_|sk-ant-)[A-Za-z0-9_-]{0,200}(?:[ \\t\\n]{1,8}${NAME}(?:${PIECE})[A-Za-z0-9_-]{4,200}(?![A-Za-z0-9_-])){1,4}`, 'g');
const joinedToken = (run, prefix) => (run.slice(prefix.length).replace(/\s+/g, '').length >= MIN_SPLIT_BODY ? HIDDEN : run);

const CLASSES = Object.freeze([
  // First: what is written to slip past a rule (a full-width colon, an invisible character inside a word) is made plain.
  fixed('plain-text', [/\u00A0/g, ' '], [/(?<![ \t])[ \t]{2,}(?=[:=])/g, ' '], [/([:=]>?)[ \t]{2,}/g, '$1 '], [/(?<=[A-Za-z])[\u00AD\u200B-\u200D\u2060\uFEFF]+(?=[A-Za-z])/g, ''], [/\uFF1A/g, ':'], [/\uFF1D/g, '=']),
  secret('private-key', [/-----BEGIN [A-Z0-9 ]{0,40}KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}KEY(?: BLOCK)?-----|$)/g, HIDDEN]),
  // Short and newer token shapes. In a pass of its own, so that taking one never shortens a long run another rule counts.
  alone(shape('short-token', [/\b(?:gh[pousr]_[A-Za-z0-9]{4,}|tskey-[A-Za-z0-9-]{8,}|do[opr]_v1_[A-Za-z0-9]{8,})/g, HIDDEN])),
  // Matched in a pass of its own (see `redactReport`): it sees both halves before a rule takes the first one.
  alone(secret('wrapped-token',
    [SPLIT_TOKEN, joinedToken],
    // A JWT broken at a dot.
    [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,2000}[ \t\n]{0,8}\.[ \t\n]{0,8}[A-Za-z0-9_-]{4,4000}[ \t\n]{0,8}\.(?:[ \t\n]{1,8}(?=[A-Za-z0-9_-]{8}))?[A-Za-z0-9_-]*/g, HIDDEN])),
  // A header, or a name that says "secret": the rest of its line goes, however the value is quoted, escaped or spaced.
  secret('auth-header', [/\b((?:proxy-)?authorization|set-cookie|cookie|x-api-key)(\\{0,8}["']?[ \t]{0,8}(?:[:=]|%3[AD]))[^\r\n]*(?:\r?\n[ \t]{1,64}[^\r\n]*)*/gi, `$1$2 ${HIDDEN}`]),
  secret('bearer', [/\b(bearer|basic)[ \t]{1,8}[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`]),
  // Up to the LAST @ of the run: a password may hold @, / or #.
  secret('url-credentials', [/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s"'<>]{0,512}@/gi, `$1${HIDDEN}@`]),
  secret('webhook', [/\b(hooks\.slack\.com\/services\/|discord(?:app)?\.com\/api\/webhooks\/|api\.telegram\.org\/bot)[^\s"'<>]+/gi, `$1${HIDDEN}`]),
  // Forms of one product each: PHP `define`, XML secret elements, server configs, and tools whose password flag stands alone.
  secret('secret-families',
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
  secret('secret-commands',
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
  secret('secret-forms',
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
  secret('secret-shapes',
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
  secret('named-secret',
    [/((?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential|[_-](?:key|auth|pat|pw)|(?<![A-Za-z0-9])pw(?![A-Za-z0-9_-])|(?<![A-Za-z])salt(?![A-Za-z]))[A-Za-z0-9_-]{0,80}\\{0,8}["'`*]{0,3}[ \t]{0,8}(?:=>|[:=]|%3[AD])[ \t]{0,8})([^\r\n]+)/gi, keepCounts],
    [/(--?(?:password|passwd|token|secret|api-key)[ \t]{1,8})[^\r\n]+/gi, `$1${HIDDEN}`],
    [/((?:^|[ \t])(?:-u|--user)[ \t]{1,8}[^\s:]{1,128}:)[^\s]+/gm, `$1${HIDDEN}`],
    [/(\b(?:mysql|mysqldump|mariadb)\b[^\r\n]{0,200}?[ \t]-p)[^\s]+/g, `$1${HIDDEN}`]),
  shape('known-token', [/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|glpat-[A-Za-z0-9_-]{8,}|npm_[A-Za-z0-9]{8,}|ovsx[a-z]{0,4}_[A-Za-z0-9_-]{8,}|xox[abposr]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{12,}|ASIA[0-9A-Z]{12,}|AIza[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9._-]{8,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|AGE-SECRET-KEY-1[A-Z0-9]+)/g, HIDDEN]),
  shape('jwt', [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, HIDDEN]),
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
  Object.freeze({ id: 'own-host', rules: ({ host }) => hostForms(host).flatMap((name) => wholeWord(name, '[host]')) }),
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

/** Terminal sequences (OSC, CSI, charset): a terminal draws nothing for them. */
const SEQUENCES = /(?:\x1B\]|\x9D)[^\x07\x1B\x9C\n]{0,4096}(?:\x07|\x1B\\|\x9C)?|(?:\x1B\[|\x9B)[0-?]{0,64}[ -/]{0,8}[@-~]|\x1B(?:[()][A-Za-z0-9]|[=>78])/g;
/** C0 and C1 controls but tab and newline. */
const CONTROLS = /[\x00-\x08\x0B-\x1F\x7F-\x9F]/g;
/** The same controls percent-encoded (`%00`, `%C2%85`): matched as noise, never removed from the text that is shown. */
const PERCENT_CONTROLS = /%(?:0[0-8BbCcEeFf]|1[0-9A-Fa-f]|7[Ff]|[Cc]2%[89][0-9A-Fa-f])/g;
const ANY_CONTROLS = new RegExp(`${CONTROLS.source}|${PERCENT_CONTROLS.source}`, 'g');
/** `plain`, the plain form of `run`, unless that would put a space into a value and end it early. */
const unlessSpaced = (run, plain) => (/\s/.test(plain) && !/\s/.test(run) ? run : plain);
/** One character with its combining marks. */
const MARKED = /[^\x00-\x7F]\p{M}{0,32}|[\x00-\x7F]\p{M}{1,32}/gu;
/** A look-alike is made plain (NFKC). */
const LOOK_ALIKES = [MARKED, (run) => unlessSpaced(run, run.normalize('NFKC'))];
/** A letter without its accents, however it is composed: a mark inside a token (an accent, a strike-through) must not end it. */
const ACCENTS = [MARKED, (run) => unlessSpaced(run, run.normalize('NFKD').replace(/\p{M}+/gu, ''))];
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
const IGNORABLES = [IGNORABLE, ''];
/** A mark in a replacement; what stands before and after it is kept text. */
const MARK = /\[[a-z-]{2,20}\]|~/g;

const sharedStart = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
};
const sharedEnd = (a, b, max) => {
  let n = 0;
  while (n < max && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
};

/** `{ with, head, tail }`: what `mark` puts in place of `match`, and how much of both ends it keeps. */
function replacement(match, mark) {
  const expand = (template) => template.replace(/\$(\d)/g, (all, n) => match[n] ?? '');
  const text = typeof mark === 'function' ? mark(...match, match.index, match.input) : expand(mark);
  const source = typeof mark === 'function' ? text : mark;
  const found = [...source.matchAll(MARK)].pop();
  if (!found) return { with: text, head: 0, tail: 0 };
  const read = typeof mark === 'function' ? (part) => part : expand;
  const head = sharedStart(match[0], read(source.slice(0, found.index)));
  return { with: text, head, tail: sharedEnd(match[0], read(source.slice(found.index + found[0].length)), match[0].length - head) };
}

/** A text whose every character knows the range `[from, to)` of the input it stands for. */
const documentOf = (text) => ({ text, from: Int32Array.from({ length: text.length }, (_, i) => i), to: Int32Array.from({ length: text.length }, (_, i) => i + 1) });

/** `doc` with `pattern` replaced by `mark`; what was taken out goes into `hidden` as input ranges. O(length). */
function rewrite(doc, pattern, mark, hidden) {
  const edits = [];
  let length = doc.text.length;
  for (const match of doc.text.matchAll(pattern)) {
    const to = replacement(match, mark);
    if (to.with === match[0]) continue;
    edits.push({ at: match.index, size: match[0].length, ...to });
    length += to.with.length - match[0].length;
  }
  if (!edits.length) return doc;
  const out = { text: '', from: new Int32Array(length), to: new Int32Array(length) };
  const parts = [];
  let read = 0;
  let write = 0;
  const keep = (start, end) => {
    out.from.set(doc.from.subarray(start, end), write);
    out.to.set(doc.to.subarray(start, end), write);
    write += end - start;
  };
  for (const edit of edits) {
    const start = edit.at + edit.head;
    const end = edit.at + edit.size - edit.tail;
    const middle = edit.with.slice(edit.head, edit.with.length - edit.tail);
    const from = start < doc.text.length ? doc.from[start] : doc.to[doc.text.length - 1];
    const until = end > start ? doc.to[end - 1] : from;
    parts.push(doc.text.slice(read, edit.at), edit.with);
    keep(read, start);
    out.from.fill(from, write, write + middle.length);
    out.to.fill(until, write, write + middle.length);
    write += middle.length;
    keep(end, edit.at + edit.size);
    if (hidden && until > from) hidden.push({ from, to: until, mark: middle });
    read = edit.at + edit.size;
  }
  keep(read, doc.text.length);
  parts.push(doc.text.slice(read));
  out.text = parts.join('');
  return out;
}

/** `doc` after every rule of `classes`, in order. */
function apply(classes, doc, context, hidden) {
  let out = doc;
  for (const each of classes) {
    for (const [pattern, mark] of each.rules(context)) out = rewrite(out, pattern, mark, hidden);
  }
  return out;
}

/** How far a rule reads from a seam before it is given the whole rest. */
const SEAM_WINDOW = 4096;

/**
 * A seam is where a character was removed: a token may start there although the joined text shows no boundary. Every rule is
 * tried at every seam on the text from there on, so `\b` and lookbehinds see a start. What a rule matched is not tried again.
 */
function atSeams(classes, doc, context, hidden) {
  const { text, from, to } = doc;
  const seams = [];
  for (let i = 1; i < text.length; i += 1) if (from[i] > to[i - 1]) seams.push(i);
  if (!seams.length) return;
  for (const [pattern, mark] of classes.flatMap((each) => each.rules(context))) {
    const here = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}y`);
    const readAt = (part) => {
      here.lastIndex = 0;
      return here.exec(part);
    };
    let done = 0;
    for (const seam of seams) {
      if (seam < done) continue;
      const part = text.slice(seam, seam + SEAM_WINDOW);
      let match = readAt(part);
      if (match && match[0].length === part.length && seam + SEAM_WINDOW < text.length) match = readAt(text.slice(seam));
      if (!match) continue;
      // Past a match that is kept, too: its suffixes are kept for the same reason, and reading each would be quadratic.
      done = seam + match[0].length;
      const taken = replacement(match, mark);
      const start = seam + taken.head;
      const end = seam + match[0].length - taken.tail;
      if (taken.with === match[0] || end <= start) continue;
      hidden.push({ from: from[start], to: to[end - 1], mark: taken.with.slice(taken.head, taken.with.length - taken.tail) });
    }
  }
}

const WORD = /[A-Za-z0-9]/;
const OCTET = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
const EVERY_IPV4 = new RegExp(`(?=((?:${OCTET}\\.){3}${OCTET}))`, 'g');
/** A port written after a dot (`10.20.30.40.22`), not the fifth part of a longer dotted number. */
const DOT_PORT = /^\.\d{1,5}(?!\.?\d)/;

/**
 * This machine's user and host names, and every IPv4 address, where a seam counts as a boundary at either end: two pieces of
 * noise of one kind can join at one place and have to separate at another, which no form reads. An address may end in a
 * dot port. O(length x length of a name).
 */
function atEdges(doc, { host, user }, hidden) {
  const { text, from, to } = doc;
  const seam = (i) => i <= 0 || i >= text.length || from[i] > to[i - 1];
  const take = (start, end, mark) => hidden.push({ from: from[start], to: to[end - 1], mark });
  for (const [name, mark] of [...hostForms(host).map((each) => [each, '[host]']), [user, '[user]']]) {
    if (typeof name !== 'string' || name.length < MIN_NAME) continue;
    for (const { index, 1: found } of text.matchAll(new RegExp(`(?=(${escapeRegex(name)}))`, 'gi'))) {
      const end = index + found.length;
      if ((seam(index) || !WORD.test(text[index - 1])) && (seam(end) || !WORD.test(text[end]))) take(index, end, mark);
    }
  }
  const ends = (end) => seam(end) || !/^\.?\d/.test(text.slice(end, end + 2)) || DOT_PORT.test(text.slice(end, end + 8));
  for (const { index, 1: found } of text.matchAll(EVERY_IPV4)) {
    // Not inside a number; a dot that ends a word (`ver.`, `v.`) is no part of one.
    if (!seam(index) && /\d\.?$/.test(text.slice(Math.max(0, index - 2), index))) continue;
    // The last part may be shorter than it reads, when a seam is inside its digits.
    const longest = index + found.length;
    for (let end = longest; end > longest - 3 && text[end - 1] !== '.'; end -= 1) {
      if (!ends(end)) continue;
      take(index, end, '[ip]');
      break;
    }
  }
}

const normalised = (doc, steps) => steps.reduce((out, [pattern, mark]) => rewrite(out, pattern, mark), doc);

const folded = (text) => text.replace(IGNORABLES[0], '').normalize('NFKC');
const foldedContext = (context) => Object.fromEntries(Object.entries(context).map(([key, value]) => [key, typeof value === 'string' ? folded(value) : value]));

/** Overlapping ranges as one, under the mark of the longest. */
function merged(hidden) {
  const out = [];
  for (const each of hidden.sort((a, b) => a.from - b.from || b.to - a.to)) {
    const last = out[out.length - 1];
    if (!last || each.from >= last.to) out.push({ ...each, size: each.to - each.from });
    else {
      if (each.to - each.from > last.size) Object.assign(last, { mark: each.mark, size: each.to - each.from });
      last.to = Math.max(last.to, each.to);
    }
  }
  return out;
}

/** `doc` with every range of `hidden` written as its mark. O(length + ranges). */
function masked(doc, hidden) {
  const ranges = merged(hidden);
  let out = '';
  let next = 0;
  let marked = -1;
  for (let i = 0; i < doc.text.length; i += 1) {
    while (next < ranges.length && ranges[next].to <= doc.from[i]) next += 1;
    const range = ranges[next];
    if (!range || range.from >= doc.to[i]) out += doc.text[i];
    else if (marked !== next) {
      marked = next;
      out += range.mark;
    }
  }
  return out;
}

/**
 * `text` without secrets and personal data. Pure: the same input gives the same output. `context` is `{ home, user, host }` of
 * the machine; `extra` is more classes, which run after the secret rules and before the generic runs, names and paths.
 * Every class runs over every form of the text and everything any of them takes out is taken out, so a normalisation can
 * only add redaction. The forms: the text as it is, and its plain form with terminal sequences, controls and invisible
 * characters each removed or turned into a space, in every combination; percent-encoded controls are read both as written
 * (the form shown) and as controls. The joined forms are read once more without accents and other combining marks. A text
 * with nothing to take out keeps its own characters.
 * Anything but a string is ''. O(patterns x length).
 */
function redactReport(text, context = {}, extra = []) {
  if (typeof text !== 'string') return '';
  const [plain, ...all] = CLASSES;
  const chain = all.filter((each) => !each.alone);
  const at = chain.findIndex((each) => each.id === 'base64-run');
  const chains = [[...chain.slice(0, at), ...extra, ...chain.slice(at)], ...all.filter((each) => each.alone).map((each) => [each])];
  const own = foldedContext(context);
  const raw = documentOf(text);
  const lines = normalised(raw, [[/\r\n?/g, '\n']]);
  // Terminal sequences, controls and invisible characters: each kind joins or separates, in every combination (eight forms).
  // A text with percent-encoded controls is read eight more times, with those treated as controls; the first eight keep them.
  const fold = (doc) => apply([plain], normalised(apply([plain], doc, own), [IGNORABLES, LOOK_ALIKES]), own);
  const gaps = [0, 1, 2].reduce((list) => list.flatMap((chosen) => [[...chosen, ''], [...chosen, ' ']]), [[]]);
  const controls = lines.text.search(PERCENT_CONTROLS) < 0 ? [CONTROLS] : [CONTROLS, ANY_CONTROLS];
  const [main, ...others] = controls.flatMap((each) => gaps.map((gap) => fold(normalised(lines, [SEQUENCES, each, IGNORABLES[0]].map((pattern, i) => [pattern, gap[i]])))));
  // The forms where everything is joined: with the encoded bytes (shown), and without them.
  const joinedForms = controls.length > 1 ? [main, others[gaps.length - 1]] : [main];
  const unaccented = joinedForms.map((doc) => normalised(doc, [ACCENTS])).filter((doc, i) => doc.text !== joinedForms[i].text);
  const forms = [[apply([plain], raw, context), context], ...[main, ...others, ...unaccented].map((doc) => [doc, own])];
  const hidden = [];
  const read = new Set();
  for (const [doc, names] of forms) {
    // A form equal to one already read has nothing new to show the rules.
    if (read.has(doc.text)) continue;
    read.add(doc.text);
    for (const each of chains) apply(each, doc, names, hidden);
    atEdges(doc, names, hidden);
  }
  for (const doc of [...joinedForms, ...unaccented]) atSeams(chains.flat(), doc, own, hidden);
  // With nothing to take out, invisible characters stay (an emoji joiner is one).
  return hidden.length ? masked(main, hidden) : apply([plain], normalised(lines, [[SEQUENCES, ''], [CONTROLS, '']]), own).text;
}

module.exports = { redactReport, CLASSES, HIDDEN, SEQUENCES, CONTROLS, IGNORABLE };
