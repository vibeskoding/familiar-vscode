# Familiar chat panel: dependency record for the reply being written

One runtime dependency, `@xterm/headless`, is bundled into `dist/extension.js`. The owner approved it on 2026-12-23, as an
exception to "the bundle ships only our code". Registry facts were read on 2026-12-22 and 2026-12-23 (`npm view`, `npm pack`).

**Need.** Rebuild the text of a terminal screen from the byte stream of `claude attach` (cursor addressing, alternate screen,
colours) in the extension host. **Must:** pure JavaScript (one VSIX for every platform), MIT-compatible licence, no network.
**Should:** no dependencies, small.

| Criterion | `@xterm/headless` 6.0.0 | `ghostty-web` 0.4.0 | own subset parser |
|---|---|---|---|
| Fit | complete VT emulator; the engine of the Visual Studio Code terminal; replayed recorded sessions exactly | VT emulator for the web | scroll regions, line insert and delete and wide characters are where it breaks |
| Size | 182,672 B minified, 46,656 B gzip | 2.2 MB unpacked, with a WASM file | about 200 lines |
| Dependencies | 0 | 0 | 0 |
| Licence | MIT | MIT | ours |
| Maintenance | 6.0.0 published 2026-11-27 | 0.x, published 2026-12-22 | ours to own |

**Decision (2026-12-23):** `@xterm/headless`, pinned to exactly 6.0.0 and loaded by one module (`src/vscode/panel-stream.js`, which hands the emulator to `src/core/attach-screen.js`).
**Rejected:** `ghostty-web`, heavier and pre-1.0; an own parser, where a wrong parse is a wrong preview. `node-pty` is not
needed: the pseudo terminal comes from the system's `script` program, so there is no native module.

**Cost.** `dist/extension.js` grows by about 0.2 MB (about 50 KB in the packaged VSIX). The licence text is in `NOTICE.md`.
