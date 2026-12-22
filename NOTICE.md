# Notice

Familiar for Visual Studio Code (extension id `vibeskoding.familiar`, repository `familiar-vscode`).

## Copyright and licence

Copyright (c) 2026 Vibeskoding.

Familiar is open-source software released under the MIT License. The full licence text is in the
[`LICENSE`](LICENSE) file, which ships with every copy of the extension (as `LICENSE.txt` inside the package).

## Trademarks

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by
Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.

Familiar is not affiliated with, endorsed by, or sponsored by Microsoft. Visual Studio Code, Open VSX, and other
product names belong to their respective owners and are used only to describe compatibility.

## Interoperability

Familiar works with Claude Code, which the user installs, signs in to, and uses under Anthropic's own terms. Familiar
refers to the following identifiers of Anthropic's software only so that it can interoperate with it:

| Identifier | What it is | Why Familiar uses it |
|---|---|---|
| `anthropic.claude-code` | Extension id of Anthropic's Claude Code extension for VS Code | To detect whether that extension is installed |
| `claude-vscode.renameSessionTab` | A command that extension registers | To ask it to rename a chat tab after a session is renamed |
| `claudeVSCodePanel` | View type of that extension's chat panel | To recognise its chat tabs (menus, hand-off to background) |
| `vscode://anthropic.claude-code/open` | URI handler of that extension | To open a session in its chat panel |
| `claude` | Anthropic's command-line program | Familiar starts the locally installed program to run, list, and resume sessions; the setting `familiar.claudePath` points to it |
| `~/.claude` (or `CLAUDE_CONFIG_DIR`) | Claude Code's local data folder | Familiar reads session files there to list and search sessions; **Delete…** moves a session's files to `~/.claude/trash/` and **Restore Deleted Session…** moves them back |

- Familiar contains no code, images, or other material from Anthropic.
- The code of Anthropic's Claude Code extension is proprietary. It is never read, copied, decompiled, or bundled by
  Familiar or its developers; Familiar uses only the public identifiers above.
- Familiar runs the `claude` program as installed by the user, unmodified, and never uses, stores, or forwards Claude
  account credentials or session tokens. Where a Claude Code state file that Familiar reads could hold such a value,
  Familiar keeps only its status fields and discards the rest. Sign-in always happens in Claude Code itself.

## Third-party software

### Shipped in the extension package

The extension host bundle (`dist/extension.js`) contains Familiar's own code and one library, the terminal emulator that reads the
reply being written ([`docs/dependencies-streaming.md`](docs/dependencies-streaming.md)), plus marked (same version and licence as in the table below), which
finds the pictures a reply names; the `vscode` API is provided by the editor
at run time and is not bundled.

| Library | Version | Licence | Used for |
|---|---|---|---|
| [@xterm/headless](https://github.com/xtermjs/xterm.js) | 6.0.0 | MIT, © 2017-2019 The xterm.js authors, © 2014-2016 SourceLair Private Company, © 2012-2013 Christopher Jeffrey | Rebuilding the text of a session's screen |

MIT licence of @xterm/headless:

```text
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

The chat panel's page (`dist/webview/`) bundles these libraries, each pinned in
`package.json` and compared in [`docs/dependencies-transcript.md`](docs/dependencies-transcript.md):

| Library | Version | Licence | Used for |
|---|---|---|---|
| [marked](https://github.com/markedjs/marked) | 18.4.2 | MIT, © the marked authors | Markdown of assistant messages |
| [highlight.js](https://github.com/highlightjs/highlight.js) | 11.13.0 | BSD-3-Clause, © the highlight.js contributors; the licence text ships in `dist/webview/LICENSES.txt` | Code colouring, language files loaded on demand |
| [mermaid](https://github.com/mermaid-js/mermaid) | 12.4.1 | MIT, © Knut Sveidqvist and the Mermaid contributors; the packages inside its file (d3, cytoscape, KaTeX, DOMPurify and the rest; elkjs under EPL-2.0) are listed with their licence texts in `dist/webview/LICENSES.txt` | Diagram preview, loaded on the first diagram only |
| [roughjs](https://github.com/rough-stuff/rough) | 4.6.6 | MIT, © Preet Shihn | Excalidraw preview, loaded on the first drawing only ([`docs/dependencies-canvas.md`](docs/dependencies-canvas.md)) |
| [perfect-freehand](https://github.com/steveruizok/perfect-freehand) | 1.2.3 | MIT, © Stephen Ruiz Ltd | Excalidraw freehand strokes, loaded with it |

The Excalidraw preview also ships, unchanged, the font files Excalidraw draws with (Virgil, Excalifont, Nunito, Lilita One and Cascadia Code under the
SIL Open Font License 1.1, Comic Shanns under MIT); their notices are in `dist/webview/LICENSES.txt`. The draw.io preview is Familiar's
own code and ships no draw.io code, shapes or icons.

One third-party asset ships: the path data of 24 icons of the chat panel (the header: `bookmark`, `history`, `add`,
`new-folder`, `close`; the transcript: `arrow-down`, `chevron-right`, `chevron-down`, `copy`, `error`, `info`, `check`, `file`,
`edit`, `new-file`, `terminal`, `search`, `globe`, `hubot`, `tools`, `lightbulb`, `go-to-file`, `warning`, `discard`), copied into `src/core/panel-icons.js` from
[vscode-codicons](https://github.com/microsoft/vscode-codicons), © Microsoft Corporation, licensed under the
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) licence (the codicons
source code is MIT; the icons are CC BY 4.0). The paths are unchanged, except three that Familiar drew itself from plain shapes: `clock`, `stop-fill` (a solid square) and `shield-off` (the codicon `shield` with a diagonal bar added). Familiar draws them in the theme's icon colour. One more glyph, the solid bookmark of a bookmarked reply, is Familiar's own: the outer outline of the codicon `bookmark`, filled.

### Used to build and publish, not shipped

| Tool | Version | Licence | Used for |
|---|---|---|---|
| [esbuild](https://github.com/evanw/esbuild) | as pinned in `package.json` | MIT | Bundling the source into `dist/extension.js` |
| [@vscode/vsce](https://github.com/microsoft/vscode-vsce) | as pinned in `tools/release/package.json` | MIT | Packaging the extension and publishing it to the Visual Studio Marketplace |
| [ovsx](https://github.com/eclipse-openvsx/openvsx) | as pinned in `tools/release/package.json` | EPL-2.0 | Publishing the packaged extension to Open VSX, in CI only |
| [actions/checkout](https://github.com/actions/checkout) | as pinned in `.github/workflows/` | MIT | CI only |
| [actions/setup-node](https://github.com/actions/setup-node) | as pinned in `.github/workflows/` | MIT | CI only |
| [actions/upload-artifact](https://github.com/actions/upload-artifact) | as pinned in `.github/workflows/` | MIT | CI only |
| [actions/download-artifact](https://github.com/actions/download-artifact) | as pinned in `.github/workflows/` | MIT | CI only (release workflow) |

These tools run on the developer's machine or in CI. None of their code is included in the extension package, so their
licence notices are not reproduced here; each tool's licence is in its own repository.

## Privacy

Familiar has no telemetry and makes no network connections of its own. It reads Claude Code's local files on the
machine where the workspace runs and keeps its own state locally. The `claude` program that Familiar starts
communicates with Anthropic, or the provider you configured, under your own account and terms. Details are in
[`docs/privacy.md`](docs/privacy.md).
