# Rendering in the chat panel: how to add a format

Every fence, reply and tool result goes **detect → render → fallback**. The fallback is always the escaped source (highlighted
when the language is known). One list of formats: `src/webview/renderers/registry.js`.

## Scope of 2.0.0 (owner, 2026-12-22)
| Treatment | Formats |
|---|---|
| Source only (highlighted) | JavaScript, Go, shell and other scripts, Python, Bash, plain text, Graphviz (security review, 2026-12-23). |
| Source, and a page on request | HTML (owner, 2027-01-01): no script, no network, links go nowhere; chat-panel-decisions.md "D-HTML". |
| Table | CSV, TSV |
| Full render | Mermaid (all diagram types), draw.io, Excalidraw |
| Also in | math, ANSI, images, SVG, JSON, notebooks, GitHub alerts |
| Dropped | PDF, DOCX, XLSX, PPTX |

## Work packages and folders
All folders are under `src/webview/renderers/`; tests under `test/webview/renderers/<folder>/` and `test/page/<folder>-*.test.js`.

| Package | Folder | Kinds | Trust | Host files the package may also edit |
|---|---|---|---|---|
| WP1 math | `math` | `math` fence, `$`, `$$` in Markdown | inline | `src/core/render-csp.js` (font) |
| WP2 all Mermaid types | `mermaid` | `mermaid` | inline | `src/webview/diagram-*.js` |
| WP3 tool-result images | `tool-images` | (tool results) | inline | `src/core/transcript-items.js`, `transcript-images.js` |
| WP4 reply images, SVG | `images` | `image`, `svg` | click | `src/vscode/panel-transcript.js` (local file read) |
| WP5 ANSI | `ansi` | `ansi`, command output | inline | `src/core/visible-text.js` |
| WP6 table and tree | `data` | `csv`, `tsv`, `json` | inline | none |
| WP7 alerts | `alerts` | (Markdown `> [!NOTE]`) | inline | none |
| WP7 notebook | `notebook` | `notebook` | click | none |
| WP8 preview panel | `src/vscode/panel-preview.js`, `src/core/preview-viewer.js`, `src/webview/preview.js`, `zoom-stage.js` | blocks and files, by the same `detect` | - | its own |
| WP10 Graphviz | `graphviz` | `graphviz` | never (source only) | none |
| WP14 draw.io | `drawio` | `drawio` (fence `drawio`, `mxfile` XML, `.drawio`) | inline | none |
| WP15 Excalidraw | `excalidraw` | `excalidraw` (fence `excalidraw` or `json` scene, `.excalidraw`) | inline | none |
| HTML view | `html` | `html` (fence `html`, `htm`, `xhtml`; `.html` files through **Open Preview**) | click | none |

`code` (the fallback box) and `diff` are done. A folder without `preview`, `markdown` or `page` changes nothing.

## A format folder
| File | Holds |
|---|---|
| `index.js` | the definition (below) |
| `detect.js` | pure detection table, listed in `renderers/detect.js` |
| `style.css` | optional; concatenated into `dist/webview/renderers.css`; `--familiar-*` tokens only, no literal colour |
| `build.js` | optional: `{ copy: [[fromNodeModules, fileName]], licenses: [[name, licenseFile]] }` |

Strings live in `src/core/render-strings/<folder>.js`, keys `render.<folder>.*` (merged into the panel copy; core loads nothing outside itself).

```js
module.exports = {
  name: 'drawio',                    // the folder
  detect: require('./detect'),
  trust: 'inline',                   // 'inline' draws by itself; 'click' starts at the source; 'never' no preview
  verbatim: false,                   // true only when every character of the source stays on show (plans; see Rules)
  preview: {                         // a fence of this format becomes a Source | Preview box
    render: async (source, { width, kind, env }) => ({ node }),  // or { url: 'data:image/...' }; throw to show the source and the message
    // optional: prefix, themed, role, size(url), strings, onDemand(source), open(result, source, env)
  },
  fence: ({ text, lang, kind, closed, t, escapeHtml }) => html,  // optional, instead of the preview placeholder
  markdown: ({ t, escapeHtml }) => markedExtension,              // optional: inline or block syntax (math, alerts, images)
  page: (env) => ({ enhance(node, item), themeChanged(), actions: {}, messages: {}, dispose() }),  // optional, all fields optional
};
```

- `env`: `t`, `post`, `assets`, `nonce`, `resized()`, `colour(codeElement, word)`, `copySource(button)`, `queue`, `fullView`,
  `loadAsset(file)` (a script from `dist/webview/`, loaded once, on first use).
- `fence` and `markdown` are pure string functions (they run in Node too): escape every value. A marked `renderer` override that
  returns `false` falls back to the previous renderer.
- "Full view" opens the preview panel: the shell posts `preview.open`, and the panel calls the format's `preview.render` again on its own
  page (same CSP, same `env`; no host message of the chat page is answered there). A format with its own `preview.open` replaces this.
  Clicking a path to a file the format draws opens the same panel; only text files are read (a NUL byte in the head opens the editor).
- `actions` are the page's delegated `data-act` clicks; `messages` receives host messages no other handler knows (declare them in
  `src/core/panel-protocol.js`, appended under a comment naming the package).
- The shell gives the states (source while the fence is open, rendering, drawn, error with source), Source/Preview, full view,
  Copy, the remembered choice and the theme redraw. Do not rebuild them.

## Rules
| Rule | How |
|---|---|
| Content is untrusted | build elements with `h()` (`webview/dom.js`) and text nodes, or return an image `data:` URL; no `innerHTML`, no library HTML in the page. The one exception is the HTML view, whose markup lives only in a sandboxed frame |
| No network, no script | the policy is `default-src 'none'`; widen only in `src/core/render-csp.js`, with a security review |
| No size cap | the context window is the only limit: page rows ("Show all"), use `inSlices` (`queue.js`), never refuse or truncate |
| No freeze | a drawing that is one long synchronous task starts at the source unless it is surely small: `preview.onDemand(source)` and `strings.draw` (Mermaid: `mermaid/auto-draw.js`) |
| Approved text is verbatim | a plan is drawn by `createRenderer(t, { verbatim: true })` (`markdown-verbatim.js`): no format, Markdown extension or file link unless the format says `verbatim: true` |
| Never block | heavy libraries load with `env.loadAsset`; jobs run through `env.queue` (the shell does), one at a time, on screen, idle |
| Libraries | bundled and offline, two candidates compared, licence in `build.js` |
| Detection | prose is never guessed; change `test/fixtures/render/renderDetect.json` only with the mobile app (it ports the same rules) |

## Checklist for a package
- [ ] `detect.js` agrees with `renderDetect.json`
- [ ] `index.js` with `preview`, `markdown` or `page`; its strings file, `style.css`, `build.js` as needed
- [ ] unit tests: valid, invalid, empty, huge, Unicode input
- [ ] page test in Chrome at 320 px: light, dark, high contrast, keyboard
- [ ] hostile case: no request, no script, no markup from the content
- [ ] dependency record (two candidates, licence, advisories), VSIX size delta

## Document cards and copy formats

| Block | Drawn as | Copy button | Menu |
|---|---|---|---|
| Code fence | code box, every line, Wrap on by default | the code as written | none |
| Drawn format (table, diagram and the others) | preview; its source view has Wrap | the source | none |
| `html` fence | source first, with **Show preview**, full view and Open in Editor | the source | none |
| `email`, `letter`, `markdown`, `md` fence; `text`, `txt` or unlabeled prose (`renderers/document`) | card: rendered preview, source on request | formatted HTML; plain text is the Markdown source for Markdown, readable text for a message | Markdown, plain text |
| Markdown table | table | a real table and TSV | Markdown, CSV |
| Reply | Markdown | formatted HTML, the Markdown as plain text | Markdown, plain text |

`text` is a card only when it is prose; unlabeled content only when it opens with a `Subject:` line or a greeting. When unsure it stays a code box.
A person's own message is not Markdown (`webview/own-words.js`): closed fences on lines of their own are the same code box, with no drawn format,
document card or decision card, and backtick spans on one line are inline code; all else, and any mark without its partner, is shown as typed. The
queue, the pinned prompt, the earlier side questions and the rewind confirmation show a block as inline code. Copy gives the typed characters.
A document inside a document stays a code box. In every formatted, TSV, CSV and plain-text copy, a table cell that starts with `=`, `+`, `-` or `@`
(also after blanks or quotes) and is neither a plain number nor one sign alone starts with an apostrophe, so a spreadsheet keeps it as text. Markdown and source copies
are the text as written.
Formatted text is built from a closed list of tags (`webview/rich-copy.js`). A Copy button shows a check mark once the clipboard holds the text,
and "Copy failed" when it does not.

