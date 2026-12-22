# Familiar chat panel: dependency records for the transcript (epic E3)

Three runtime dependencies are added for the transcript of the chat panel. Each record compares at least two candidates and
ends in a decision. All registry facts were read on 2026-12-22 (`npm view`, OSV `POST https://api.osv.dev/v1/query`, which
returned an empty body, meaning no known advisory, for every version named below). Sizes are minified and gzipped, esbuild,
each alone; timings are the render spike's (`.cache/20261222_chat-panel/spikes/render/REPORT.md` section 5, one run).
Weights are guidance, not a standard.

## DR-1. Markdown: marked

**Need.** Render assistant text (CommonMark and GFM: nested lists, tables, links, fenced code, blockquotes) in the webview, with
raw HTML never passed through, images never loaded, and links checked. **Must:** GFM tables and fences; a renderer hook for
escaping and link checks; no remote fetch; MIT-compatible licence; no native code. **Should:** under 100 KB, zero dependencies.

| Criterion (weight) | marked 18.4.2 | markdown-it 15.2.0 | own subset renderer |
|---|---|---|---|
| Fit: nested lists, tables, GFM (5) | complete | complete (tables built in, task lists by plugin) | no nested lists, no setext, no reference links |
| Safety hooks (4) | `renderer` and `walkTokens` overrides; `html` token can be escaped | `html: false` option, renderer rules | ours to write and own |
| Size min / gzip (3) | 61.4 KB / 18.7 KB | 103.2 KB / 42.4 KB | 2.3 KB / 1.0 KB |
| Dependencies (3) | 0 | 6 | 0 |
| Speed per block (1) | 0.050 ms | 0.037 ms | 0.011 ms |
| Maintenance (3) | modified 2026-12-15 | modified 2026-12-21 | n/a, we own every bug |

Licence: marked MIT, markdown-it MIT. OSV: none for either version.

**Decision (2026-12-22, frontend-engineer, E3 build):** marked@18.4.2, because it is complete for the output the assistant writes at
a third of the gzip size of markdown-it with no dependencies, and its renderer hooks let us escape raw HTML and drop images.
**Rejected:** markdown-it, 2.3x the gzip size and six dependencies for no feature we use; own renderer, shifts every parsing and
escaping bug onto us (an XSS surface) and lacks nested lists. **Conditions:** exact pin (a devDependency: esbuild bundles it into the page, nothing is installed at run time); `html` tokens are escaped as text, `image`
tokens become their alt text, links are never given an `href` the page follows (the host opens them after validation); review
when marked has a new major.

## DR-2. Code highlighting: highlight.js

**Need.** Colour code blocks and diff snippets from a classification, with the colours taken from the VS Code theme, languages
loaded on demand. **Must:** run offline in the webview; per-language modules so a language loads only when a block needs it;
output is classed spans (we map classes to theme variables); permissive licence. **Should:** compact HTML (fewer DOM nodes in a
virtualised list).

| Criterion (weight) | highlight.js 11.13.0 | Prism 1.30.0 | plain, escape only |
|---|---|---|---|
| Per-language modules (4) | `lib/core` plus `lib/languages/*` | components per language | none |
| Output weight, 1,038 blocks (4) | 1.32 MB HTML | 2.21 MB (1.7x) | 0.28 MB |
| Size core + 6 languages, min / gzip (3) | 45.1 KB / 14.7 KB | 24.1 KB / 9.5 KB | 0 |
| Auto-detect (1) | yes (not used: we only highlight a stated language) | no | no |
| Maintenance (3) | modified 2026-12-15 | modified 2026-09-08 | n/a |
| Licence (3) | BSD-3-Clause (keep the notice) | MIT | n/a |

OSV: none for either version.

**Decision (2026-12-22, frontend-engineer, E3 build):** highlight.js@11.13.0, core only plus language files built as separate
scripts and loaded on the first block that needs them, because it produces 40 % less HTML than Prism, which matters when
every span is a node in a virtualised list. **Rejected:** Prism, 1.7x heavier output and the older last change; plain text, no
colour, which fails the "code colours follow the editor theme" rule (LC-214). **Conditions:** exact pin; the BSD-3-Clause
notice goes in `NOTICE.md`; only languages named in `esbuild.js` ship; unknown languages stay plain text.

## DR-3. Diagrams: @mermaid-js/tiny (Mermaid)

**Need.** FC-TRN-26: preview a fenced `mermaid` block locally, loaded on the first diagram only, `securityLevel: strict`, no
fetches. **Must:** MIT-compatible licence, runs in the webview with no network, a single file we can load with a nonce'd
script. **Should:** smallest VSIX growth. The contract expects about 2.6 MiB minified.

| Criterion (weight) | @mermaid-js/tiny 12.4.1 | mermaid 12.4.1 bundled by esbuild | Source view only (do without) |
|---|---|---|---|
| Meets FC-TRN-26 preview (5) | yes: flowchart, sequence, class, state, ER, gantt, pie and others | yes, plus mindmap, architecture, KaTeX | no preview, so the rule is not met |
| Size min / gzip (4) | 3,067,636 B (2.9 MiB) / 843,871 B | 5,603,641 B (5.3 MiB) / 1,623,076 B (measured with esbuild 0.28.2) | 0 |
| Build effort (2) | one prebuilt file, copied | an esbuild entry and a 116-package tree to keep audited | none |
| Dependencies shipped (3) | 0 (everything is inside the file) | 116 packages, 1 for us to audit | 0 |
| Licence (3) | MIT | MIT (and its bundled packages, each to be listed) | n/a |
| Maintenance (3) | modified 2026-12-01; same release line as mermaid | modified 2026-12-01 (12.4.1); 13.0.0 is 6 days old | n/a |

Not supported by tiny: mindmap, architecture, KaTeX, lazy loading of diagram types (README of the package, read 2026-12-22).
A diagram of an unsupported type shows the contract's error state (parse rejected: Source selected). Mermaid 13.0.0 was released
2026-12-16 and split into 38 packages; it was not adopted a week after release (guidance: at least two weeks old).

**Decision (2026-12-22, frontend-engineer, E3 build):** @mermaid-js/tiny@12.4.1, copied to `dist/webview/mermaid.js` at build and
loaded on the first diagram only, because it meets the contract at 55 % of the size of the full bundle with nothing to audit
beyond one file. **Rejected:** full mermaid, 1.8x the size for diagram types the rule does not need; Source only, fails FC-TRN-26;
mermaid 13.0.0, too new. **Conditions:** exact pin; the file is never fetched from a CDN (the package states it is meant for CDN
use; we copy the file from the npm tarball at build); `securityLevel: 'strict'`, `htmlLabels: false`; output is shown as an image
(`data:` URL) so no inline style or script of the diagram reaches the page; the VSIX grows by about 0.8 MiB packed; review at
the next Mermaid major. The page loads it through a nonce'd script element, so the policy gains no script source.

## DR-4. All Mermaid types and Graphviz (supersedes DR-3, 2026-12-23)

**Need.** Owner, 2026-12-22: Mermaid renders every diagram type; Graphviz is in 2.0.0.

| Need | Pick | Alternative | Why |
|---|---|---|---|
| All Mermaid types | `mermaid` 12.4.1, prebuilt `mermaid.min.js` (MIT; 5.76 MB, 1.66 MB gzip) | `@mermaid-js/tiny` 12.4.1 (3.07 MB, 0.84 MB gzip) | tiny has no mindmap and no architecture; 12.4.1 matches the mobile app |
| Graphviz | `@viz-js/viz` 3.32.0 (MIT; Graphviz 16.1.3 is EPL-2.0; 1.33 MB, 0.48 MB gzip) | `@hpcc-js/wasm-graphviz` 1.32.1 (Apache-2.0; 0.83 MB, 0.64 MB gzip) | smaller packed, one classic script the page can load with its nonce; 520,312 and 542,659 downloads in the week to 2026-12-21 |

- **Policy:** Graphviz is WebAssembly, so the chat page's `script-src` gains `'wasm-unsafe-eval'` (compiling WebAssembly only;
  no `eval`, no script without the nonce). Needs a security review.
- **Advisories (OSV, 2026-12-23):** none for `mermaid` 12.4.1 or `@viz-js/viz` 3.32.0. The prebuilt Mermaid file carries its
  own DOMPurify 3.4.17 (GHSA-hrxw-jjj6-2g2j, GHSA-qm7q-q8h9-jg8q): both need `SAFE_FOR_TEMPLATES`, which Mermaid does not
  set, and the drawing is only ever shown as an image. Check again at each Mermaid update.
- **Licences:** `dist/webview/LICENSES.txt` lists every package in the source maps of the Mermaid file (generated by
  `renderers/mermaid/notices.js`; a missing text fails the build and `test/webview/mermaid-notices.test.js`). It includes
  elkjs (EPL-2.0 or GPL-3.0-or-later, used under EPL-2.0) and Graphviz (EPL-2.0, source link in the text).

## Combined effect

| Item | Added to the VSIX (packed, estimate) |
|---|---|
| marked | about 19 KB gzip in the webview bundle |
| highlight.js core and 24 languages | about 45 KB gzip across separate files |
| Mermaid, full (DR-4) | about 1.7 MiB |
| Graphviz (DR-4) | about 0.5 MiB |

## Evidence

| Source | Read |
|---|---|
| `npm view marked highlight.js @mermaid-js/tiny mermaid markdown-it prismjs` (version, licence, `time.modified`) | 2026-12-22 |
| OSV `POST /v1/query`, six name and version pairs: empty bodies | 2026-12-22 |
| `npm view @mermaid-js/tiny readme` (removals, CDN note) | 2026-12-22 |
| Render spike report, sections 5.1 to 5.3 (sizes, timings, output weight) | 2026-12-22 |
| esbuild size run of full mermaid in `.cache/20261222_e3/mm` | 2026-12-22 |
