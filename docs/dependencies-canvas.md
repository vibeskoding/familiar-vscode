# Dependencies of the draw.io and Excalidraw previews

Checked 2026-12-23. Constraints: MIT distribution, offline, the panel's policy unchanged (`default-src 'none'`, scripts by nonce, no
`eval`, no network), file content is hostile.

## draw.io: our own drawing code (no dependency)

| Candidate | Licence | Size | Policy and safety | Verdict |
|---|---|---|---|---|
| Official viewer (`viewer-static.min.js`, jgraph/drawio) | Apache-2.0 code; its README restricts the icon and stencil libraries (not for use in Atlassian products), which MIT distribution cannot pass on | 5.4 MB, 1.2 MB gzipped, plus stencil files fetched at run time | contains `eval(` (7 places), writes label HTML into the page, names remote hosts (fonts, stencils) | rejected |
| `@maxgraph/core` 0.25.3 | Apache-2.0 | 7.2 MB unpacked | draws into the live DOM; none of draw.io's shape libraries | rejected |
| Own renderer to SVG | MIT (ours) | 26 KB, 10 KB gzipped | no script, request or HTML; shown as an image | chosen |

The cost of the choice: it is not draw.io's renderer. Cloud-vendor and other stencil icons show as a coloured box with the icon's name;
rich text inside a label shows as plain text; edge routing is simpler than the editor's. A one-page `.drawio.svg` or `.drawio.png`
shown as a picture keeps draw.io's exact rendering; one with several pages is redrawn with a page picker.

Crash guards, not size limits (security review, 2026-12-23): coordinates and sizes are held at 1,000,000; hatch fills past a
per-scene budget are drawn solid; a compressed page or PNG chunk past 32 MB or 5 s, or past 400,000 elements, shows the source.
A drawing that would add more than 24 million characters to what the file holds (paths, label lines, cells), or take over 5 s to
draw, shows the source; a picture used many times is written once.

## Excalidraw: roughjs and perfect-freehand

| Candidate | Licence | Size | Policy and safety | Verdict |
|---|---|---|---|---|
| `@excalidraw/utils` 0.1.10 | MIT | 19.7 MB bundle, 14 MB gzipped, 33 MB of fonts beside it | uses `new Function` and WebAssembly, falls back to fetching assets from esm.sh | rejected |
| `roughjs` 4.6.6 + `perfect-freehand` 1.2.3 (the libraries Excalidraw draws with) and our own SVG code | MIT, MIT | with fonts 342 KB, 241 KB gzipped | no eval, no network, no DOM | chosen |

`npm audit` on 2026-12-23: 0 vulnerabilities. Both are development dependencies bundled into `dist/webview/excalidraw.js`.

Fonts (from `@excalidraw/excalidraw` 0.18.1, unchanged): Virgil, Excalifont, Nunito, Lilita One, Cascadia Code under OFL-1.1, Comic Shanns under MIT;
notices in `dist/webview/LICENSES.txt`. Excalidraw's Chinese font (13 MB) is not bundled: Chinese text uses the
machine's fonts.

## Size added to the VSIX

About 254 KB compressed: `excalidraw.js` 241 KB, `drawio.js` 10 KB, page script, style and licence texts 3 KB (gzip -9 of the
production build). Both libraries load on the first diagram only.
