# Pinned conformance corpus

Byte-exact copy of the shared Familiar conformance corpus (data format: `conformance/FORMAT.md` in the source repository).

| | |
|---|---|
| Source | `vibeskoding/familiar-mobile`, folder `conformance/` |
| Commit | `6c4d89c3faac3538ca567e1eddcb3ba07f22f52d` (`main`, 6c4d89c, merge of PR #16). Final: it replaces every earlier pin (`60cfab7` / `577362ac...`, and the provisional `45f90ba` / `475db32a...`) |
| `corpusSha256` | `31353f27a290d72dec5611f372d137a3eabf027c32617b697324fdf87deaa355` |
| Content | 915 cases in 15 suites (`cases/`): the 11 earlier suites, `cacheClock` among them, unchanged; `digestBlock` 140, `digestParse` 198, `digestRows` 112; `workingClock` 84), one fixture (`fixtures/agents/rows-8.json`), `MANIFEST.json` |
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
