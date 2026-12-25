# Support

Stuck, curious or have an idea? Start here.

| I want to | Go to |
|---|---|
| Learn how to use Familiar | [README](README.md), the [guide](docs/guide.md) and [docs/](docs/index.md) |
| Fix a problem | [docs/troubleshooting.md](docs/troubleshooting.md) and [docs/faq.md](docs/faq.md) |
| Ask a question | The Q&A tab of the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar) |
| Report a bug | [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues/new/choose) |
| Suggest a feature | [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues/new/choose) |
| Report a vulnerability | [SECURITY.md](SECURITY.md) |
| Contribute | [CONTRIBUTING.md](CONTRIBUTING.md) |

Familiar is free and maintained in spare time. There is no guaranteed response time.

## What is supported

| | |
|---|---|
| Versions | The latest release only; no backports (before 1.0: the latest 0.x release; from 1.0: the latest release). See [SECURITY.md](SECURITY.md). |
| Claude Code CLI | Tested with 2.1.348, 2.1.353 and 2.1.357. There is no hard minimum: with other versions Familiar may show less detail, and it degrades rather than refusing to run. On Linux and macOS, Rewind and the card buttons that type into a waiting session work only with 2.1.348 and 2.1.357, and the line-by-line reply only with the tested versions; with another version Familiar says which are off. A bug that appears only on an untested version is still worth reporting, with the output of `claude --version`. |
| Visual Studio Code | The version range in the `engines.vscode` field of [`package.json`](package.json). |
| Stability and what Familiar promises | [docs/stability.md](docs/stability.md) |
| Known limits | [docs/known-issues.md](docs/known-issues.md) |

### Platform tiers

| Platform | Tier | What it means |
|---|---|---|
| Linux | Verified by a human | Checked end to end by a person, and by CI |
| macOS | Verified by CI | Unit tests, end-to-end tests with a fake `claude`, and a check with the real CLI run on every change; not yet checked by a person |
| Windows | Verified by CI | Same as macOS |

Reports from macOS and Windows are the most useful ones right now: use the [platform test report](https://github.com/vibeskoding/familiar-vscode/issues/new?template=platform-test-report.yml).

### Quick answers

| Question | Where |
|---|---|
| The Background section says agent view is off | [When agent view is off](docs/guide.md#when-agent-view-is-off) |
| Auto-compact, the context ring and its window | [Context and auto-compact](docs/guide.md#context-and-auto-compact) |
| **Esc**, copying links, line height (`familiar.chatLineHeight`) and the needs-input notice | [The guide](docs/guide.md) |

## Where to report

| What | Where |
|---|---|
| A bug or a platform test result | [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues/new/choose); the form asks for the output of **Familiar: Copy Diagnostics** |
| A vulnerability | [SECURITY.md](SECURITY.md), never a public issue |
| A problem in Claude or Claude Code itself | Anthropic's own channels |

## Diagnostics

Run **Familiar: Copy Diagnostics** from the Command Palette and paste the result into the issue form. It copies to your clipboard only (no file, no network): the Familiar, Visual Studio Code and Claude Code CLI versions, your operating system and whether the window is remote, your Familiar settings (the CLI path only as set or unset), how many sessions are in each state, the class of the last CLI error (a code, never its message) and the window heartbeat. It holds no session title, folder path, session id or job id. [docs/privacy.md](docs/privacy.md#what-copy-diagnostics-copies) lists every line. Remove secrets and private text from anything else you paste.

Familiar is not Anthropic software. For problems with Claude or Claude Code themselves, use Anthropic's own channels.
