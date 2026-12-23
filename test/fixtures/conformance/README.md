# Pinned conformance corpus

Byte-exact copy of the shared Familiar conformance corpus (data format: `conformance/FORMAT.md` in the source repository).

| | |
|---|---|
| Source | `vibeskoding/familiar-mobile`, folder `conformance/` |
| Commit | `db93eb9d3149f241953ef4c69f06e3bed4f6f62e` (`main`, db93eb9, merge of PR #27). It replaces the pin of `6c4d89c` / `31353f27...` |
| `corpusSha256` | `c6ac563d318987c59d740802304c3921af9728a8d9386ea3246f851f5be56628` |
| Content | 1211 cases in 17 suites (`cases/`): the 15 earlier suites unchanged, plus `renderDetect` 199 and `transcriptView` 97, one fixture (`fixtures/agents/rows-8.json`), `MANIFEST.json` |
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
