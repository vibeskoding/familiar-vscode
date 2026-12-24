# File links in the chat panel

Status: built on `feat/file-links` (2026-12-22, owner request). Code: `src/core/path-scan.js` (scan and display), `src/core/file-target.js` (host
resolution, stat cache), `src/webview/file-links.js` (page), `src/vscode/panel-transcript.js` (`file.open`, `file.stat`, `file.notice`).

A path in the text that exists is a link. **What is shown differs from what is clicked, and what is copied follows the transcript.**

## Opening, and the three looks (owner, 2026-12-22)

| Aspect | Rule |
|---|---|
| Modifier | Ctrl+click on Linux and Windows, Cmd+click on macOS; Alt or Option+click when `editor.multiCursorModifier` is `ctrlCmd`. This is what VS Code does for terminal links (`terminalLinkManager.ts` at tag 1.151.0, read 2026-12-22). A plain click does nothing. Enter on a focused link opens it. Holding the modifier shows the pointer and a solid underline; the tooltip names the modifier. One gate on the window covers every link (`src/webview/link-gesture.js`): paths, addresses, footnotes and tool row file names. |
| Plain inline code | Material pink text on a faint tint (8 % of its own colour, no border), no underline. It flows as text and wraps with a fill on each line (`box-decoration-break: clone`). A glob (`*`, `?`) is never a path. |
| Local path | Material teal, dotted underline (chip when it is inline code). |
| Web address | Material blue, solid underline and an arrow (no arrow inside a code block, which keeps its columns). |
| Existence | The page asks in batches after drawing (`file.stat { paths }`); only a path the host found is a link, `data-linked` `file` or `dir`. Missing paths are asked again when new content arrives, on hover and when the window gets the focus. |
| Code blocks | Paths and `http`/`https` addresses are links after highlighting (`src/webview/code-links.js`); only text nodes are split, so Copy and the text are unchanged. A block of any size is highlighted and linked: in pieces of about 4,000 characters, when on screen, in idle time (`src/webview/colour.js`). |

| Aspect | Rule |
|---|---|
| Shown | A path under the session folder is shown relative to it (`src/core/model.js`); under the user's home but outside the project, `~/...`; any other absolute path as written; a relative path as written. The line suffix stays (`:12:5`, `#L10-20`). |
| Clicked | `file.open { path, line?, col? }` with the path exactly as written. The page never builds an absolute path. |
| Copied | The text the transcript wrote. The link keeps it in `data-orig`; the copy handler and the selection toolbar (Copy, Quote, Side question) put it back for every fully selected link. Copy as Markdown reads the transcript, so it is already the original. |
| Tooltip | The absolute path (a relative one joined to the session folder, lexically) and the line; after a hover, a symlink's real target joins it. |
| Copy link (owner, 2026-12-24) | A found path or a web address shows one floating copy button at its end on hover (after 250 ms) or focus (`src/webview/link-copy.js`, the selection toolbar's surface). It copies the absolute path with `:line` (`:line:col`), or the address in `data-url`, never the label; its tooltip names the target. It never opens anything. Tab from the link reaches it, Tab again goes on past the link, Shift+Tab or Esc goes back; Ctrl or Cmd+C on a focused link with nothing selected copies the target. The link's `data-vscode-context` gives the webview context menu Copy Link (address), or Copy Path and Copy Relative Path (path inside the session folder only), next to VS Code's own Cut, Copy and Paste. |

## Where a path is linked

Assistant text (paragraphs, headings, list items, table cells, bold and italic), inline code that is one path (the chip itself is the link: no extra
element; any one word with a slash is asked about, so a folder such as `src/vscode` links), user bubbles, and tool-row descriptions. Also inside fenced code blocks (below). Never inside an existing link or an image's alt text. One `span` (or the `code`
chip) per path, `role="link"`, `tabindex="0"`, no `href`, no `file:` address.

## The scan (`scanPaths`)

A hand scan, linear in the text, no regular expression over untrusted text. It cuts the text at spaces, quotes, backticks, `<>`, `,`, `;`, `|`, `()`
and `{}`, trims `. , ; : ! ? ) ] } > " '` at the end and `[ * @` at the front, strips a `:line[:col]` or `#L10[-20]` suffix, and judges the rest.

Links: `./x`, `../x`, `~/x`; absolute `/a/b`, `C:\a\b`, `C:/a/b`; a trailing `/` (`src/core/`); a word with a slash and a file extension (a known one, or 1 to 8
letters and digits with a letter); a word with a slash and no extension that starts with a well-known folder (`src/core`) or a dot; a bare name with a
known extension (`model.js`) or a well-known file name (`Dockerfile`, `Makefile`, `README.md`, `.gitignore`).

| Not linked | Why |
|---|---|
| `1.2.3`, `v2.0`, `3.14` | a number: the last segment is only digits and dots; an extension needs a letter |
| `example.com`, `github.com/a/b` | a host: no known extension; a first segment that looks like a host is refused |
| `https://x/a.js`, `localhost:3000`, `git@h:a/b.git` | a colon that is not a drive letter or a line suffix |
| `me@example.com` | an `@` before the first slash |
| `e.g.`, `i.e.`, `and/or`, `I/O`, `TCP/IP`, `24/7`, `1/2` | no extension, no known folder |
| `Node.js`, `Next.js`, `Vue.js` | a short list of product names written with a dot |
| `/clear`, `/help`, `/` | an absolute path needs two segments or a known extension |
| `\\host\share`, `\\?\C:\x`, `\\.\pipe\x`, `//host/share` | network and device forms are never opened |
| a word with a control, NUL, bidirectional or zero-width character | plain text |
| a word longer than 32,767 characters | longer than any operating system accepts |

Limits of the judgement: a name with a dot and a known extension is a link even when it is not a file (`config.json` in prose); a path with spaces is not
found unless it is in backticks and is one path. A false positive costs one stat call and stays plain text.

## The host (`file.open`)

1. Refuse a non-string, an empty or over-long path, a control or bidi character, a NUL, a network or device form: a `refused` notice, nothing opens.
2. `~` against the home; an absolute path as it is; a relative path against the **session folder** (`entry.state.cwd`, which can be nested or outside every
   workspace folder; without one, the first workspace folder); `..` normalised.
3. `realpath` then `stat`, async. A symlink that leaves the project opens its target. Metadata only; no contents are read.
4. A file opens with `vscode.open` (it streams large files and asks about binary ones) at the line and column, in an editor group that already shows a text
   editor, else beside the chat, so the chat tab is never replaced. A folder is revealed in the Explorer when it lies inside a workspace folder, else in the
   operating system's file manager. Anything else is "not found".
5. A path that does not exist gives an inline notice (not a dialog): `Not found: <display path>`, or `Not created yet: <display path>` when a Write, Edit,
   MultiEdit or NotebookEdit call of this session names it.

`file.stat { paths }` (sent after drawing, at most 100 paths a message and not again for a path within 4 seconds) answers one `{ path, state, real? }` for each, `state` being `exists`, `dir` or `missing`. The
host caches answers 4 seconds, keeps 2,000 entries, and runs 4 lookups at a time.

Security: the page can ask the host to open only through `file.open` with a string path (and positive integers); the host validates type and size. No `command:`
URI, no `file:` link in the HTML, no execution. The user's own click opens a text document for reading; Workspace Trust is VS Code's to enforce. The tool-row
file button (`transcript.file`) goes through the same resolver.

## Convention note for the assistant (proposal; no CLAUDE.md or configuration file was changed)

> Write file paths relative to the session's working directory (`src/core/model.js:12`), in backticks or plain text. The panel shows and links them
> as written; an absolute path under the working directory is shown relative to it, but the relative form is the one the user can copy and reuse.

## Unverified

Windows (drive letters, backslashes, case folding) is covered by unit tests of the scan and the display rules only; Remote-SSH, WSL and dev containers
use the extension host's `fs` and `path`, which is where the files are, but were not run.
