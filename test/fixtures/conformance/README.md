# Pinned conformance corpus

Byte-exact copy of the shared Familiar conformance corpus (data format: `conformance/FORMAT.md` in the source repository).

| | |
|---|---|
| Source | `vibeskoding/familiar-mobile`, folder `conformance/` |
| Commit | `16c10ae9bacd047d8299e1687ae8ebb4f508ba03` (`main`, 16c10ae, merge of PR #28). It replaces the pin of `db93eb9` / `c6ac563d...` |
| `corpusSha256` | `70768806770367dd0dead3f325b2b0d4ef0233d1d0623a57558cbab2ab7573f3` |
| Content | 1213 cases in 17 suites (`cases/`): `transcriptView` 99 (a blank reply draws nothing), `renderDetect` 199 and the 15 other suites unchanged, one fixture (`fixtures/agents/rows-8.json`), `MANIFEST.json` |
| Licence | MIT, copyright Vibeskoding (same owner and licence as this repository) |

Only the data and the manifest are copied here. The node runner and the reference implementation stay in the source
repository. The loader and runner under `test/core/conformance*.js` are our own small code, adapted from that runner
(MIT, Vibeskoding).

- Where we deliberately differ from a case, `DIFFERENCES` in `test/core/conformance.test.js` records our result and why.
- `.gitattributes` marks this folder `-text`: the manifest hashes raw bytes, so a newline conversion would break it.
- `test/core/conformance-pin.test.js` recomputes `corpusSha256` as `FORMAT.md` defines it (SHA-256 over the sorted
  `<sha256>  <path>` lines of `cases/` and `fixtures/`) and fails on a mismatch with the value pinned there.
- Updating: copy the new `cases/`, `fixtures/` and `MANIFEST.json` byte for byte, then update the commit and
  `corpusSha256` here and `PINNED` (digest, suites, cases) in `test/core/conformance-corpus.js`, in one commit. The tests
  recount suites and cases from the files and fail when `PINNED` disagrees with the files.
