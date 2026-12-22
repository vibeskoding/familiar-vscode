# Pinned conformance corpus

Byte-exact copy of the shared Familiar conformance corpus (data format: `conformance/FORMAT.md` in the source repository).

| | |
|---|---|
| Source | `vibeskoding/familiar-mobile`, folder `conformance/` |
| Commit | `60cfab7fa33378d55b3c541d034ada20ad072c3d` (`main`, 60cfab7, merge of PR #10) |
| `corpusSha256` | `577362acde8e9d61f85c419318209a81e80f8a0b5507964da37d501acfb65cd5` |
| Content | 381 cases in 11 suites (`cases/`), one fixture (`fixtures/agents/rows-8.json`), `MANIFEST.json` |
| Licence | MIT, copyright Vibeskoding (same owner and licence as this repository) |

Only the data and the manifest are copied here. The node runner and the reference implementation stay in the source
repository. The loader and runner under `test/core/conformance*.js` are our own small code, adapted from that runner
(MIT, Vibeskoding).

- `.gitattributes` marks this folder `-text`: the manifest hashes raw bytes, so a newline conversion would break it.
- `test/core/conformance-pin.test.js` recomputes `corpusSha256` as `FORMAT.md` defines it (SHA-256 over the sorted
  `<sha256>  <path>` lines of `cases/` and `fixtures/`) and fails on a mismatch with the value pinned there.
- Updating: copy the new `cases/`, `fixtures/` and `MANIFEST.json` byte for byte, then update the commit and
  `corpusSha256` here and `PINNED` (digest, suites, cases) in `test/core/conformance-corpus.js`, in one commit. The tests
  recount suites and cases from the files and fail when `PINNED` disagrees with the files.
