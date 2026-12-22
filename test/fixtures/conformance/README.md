# Pinned conformance corpus

Byte-exact copy of the shared Familiar conformance corpus (data format: `conformance/FORMAT.md` in the source repository).

| | |
|---|---|
| Source | `vibeskoding/familiar-mobile`, folder `conformance/` |
| Commit | `45f90ba1888769acf8f6b71cbe95651064fba054` (`main`, 45f90ba, merge of PR #15). **Provisional**: the corpus moves once more (a `workingClock` function and one more `digestBlock` case are queued); pin only the final one. Earlier pin: `60cfab7`, `577362ac...` |
| `corpusSha256` | `475db32a5c3192f18c11a6de392cbbfed3217133f596686ee806b9cdc0a1149d` |
| Content | 830 cases in 14 suites (`cases/`; the three digest suites `digestBlock`, `digestParse`, `digestRows` are new, the 11 earlier suites are byte-identical), one fixture (`fixtures/agents/rows-8.json`), `MANIFEST.json` |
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
