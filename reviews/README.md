# Release reviews

Independent reviews done before each release: application security, code review, QA, compliance and UX. Each file says what range it covers and its verdict. Findings are kept as written; only local file paths, user names and names from a private workspace were masked (see "Handling" below).

| File | Kind | Covers | Date |
|---|---|---|---|
| [appsec.md](appsec.md) | Application security | 0.1.0, two rounds | 2026-12-19 |
| [code-review.md](code-review.md) | Code review | 0.1.0, two rounds | 2026-12-19 |
| [compliance.md](compliance.md) | Compliance | 0.1.0 | 2026-12-19 |
| [qa.md](qa.md) | QA | 0.1.0 | 2026-12-19 |
| [2026-12-19-appsec-0.1.1.md](2026-12-19-appsec-0.1.1.md) | Application security | 0.1.1: `3312257...1e2206b` and four delta reviews up to `1b442e4` | 2026-12-19 |
| [2026-12-19-code-review-0.1.1.md](2026-12-19-code-review-0.1.1.md) | Code review | 0.1.1: `c8c2fff..1e2206b` and three closing reviews up to `8659b9f` | 2026-12-19 |
| [2026-12-19-ux-0.1.1.md](2026-12-19-ux-0.1.1.md) | UX, copy and accessibility | 0.1.1 Background view | 2026-12-19 |
| [2026-12-19-appsec-efcd900-66ecef2.md](2026-12-19-appsec-efcd900-66ecef2.md) | Application security | `efcd900...8666215`, re-verified at `66ecef2` | 2026-12-19 |
| [2026-12-19-code-review-efcd900-66ecef2.md](2026-12-19-code-review-efcd900-66ecef2.md) | Code review | `efcd900..8666215`, re-reviewed at `66ecef2` | 2026-12-19 |
| [2026-12-21-code-review-empty-panel-rows.md](2026-12-21-code-review-empty-panel-rows.md) | Code review | `6b52ccb` (hide chat-panel processes without a conversation), base `42bb355` | 2026-12-21 |
| [2026-12-21-accessibility.md](2026-12-21-accessibility.md) | Accessibility (WCAG 2.2 AA) | Projects, Background, Archived and Search results at `7700060`, fixes on `feat/title-overflow-a11y` | 2026-12-21 |

Several files cover a range of commits and contain a verdict per round; read the last section of a file for its final state. A review covers only the range it names.

## Handling

- A review never contains secrets, transcripts or real session data.
- Before a review is added here it is scanned for absolute home paths, user names, host names, session ids, tokens and private IP addresses; the scan of 2026-12-21 found a user name and the names of a private workspace's folders and sessions. A second pass the same day replaced a folder name and the session titles of one wireframe that the first pass missed. All were replaced by neutral names (`work`, `Update docs`, `Fix tests`, `Refactor parser`, `Write changelog`); a final scan for home paths, host names, company and workspace names and e-mail addresses finds only the public sponsor links and the public contact address.
- Commit ids and `.cache/` paths in the reviews refer to the repository and to scratch folders that are not part of it.
