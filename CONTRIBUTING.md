# Contributing to Familiar

Help make every session easy to find and pick up again. Bug reports, platform test results and pull requests are all welcome. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) first. For a question, see [SUPPORT.md](SUPPORT.md). For a security problem, see [SECURITY.md](SECURITY.md); do not open a public issue.

## Set up

You need Node 22 or newer and VS Code 1.94 or newer.

```sh
git clone https://github.com/vibeskoding/familiar-vscode.git
cd familiar-vscode
npm install
npm test
npm run build
```

`npm test` runs `node --test "test/**/*.test.js"`. `npm run build` bundles `src/` into `dist/extension.js` with esbuild.

Tests of Remove from Background shorten its 60 s restore window with the environment variable `FAMILIAR_RESTORE_WINDOW_MS` (a plain decimal integer of milliseconds from 1 to 59999, raised to at least 500; anything else is ignored, so it can only shorten the window). It is read only when the extension does not run as a production install (`ExtensionMode` is not `Production`), so the end-to-end tests must run the extension from a development or test host. It is a test hook, not a setting.

### Flaky tests

A test that passes and fails on the same commit is a defect: fix its cause, never skip it or raise a retry count. Prove a
fix with `node tools/flake/rerun.js --runs 20 test/vscode/some.test.js`: it reruns each file one run at a time at low
priority and prints the pass count and the first failure (`--cpus 0,1` pins the runs to two CPUs on Linux to imitate a slow
runner). The rules: wait for a condition with `waitFor` (bounded by the slowest hosted runner, 15 s, never a fixed sleep for
something that must appear); remove a scratch folder with `removeTree` or `removeTreeBestEffort` from
`test/support/remove-tree.js`, which retry the errors Windows gives while another process holds a file; wait a fixed time only
to prove that nothing happens.

## Debug

Open the folder in VS Code and press **F5**. The launch configuration "Run Familiar (Extension Development Host)" (`.vscode/launch.json`) runs the task "familiar: build (dev)" and starts an Extension Development Host with Familiar loaded.

## Package

```sh
npx --yes @vscode/vsce@4.1.1 package
```

This produces a `.vsix` you can install with `code --install-extension <file>.vsix`.

## Layout

| Path | Contents |
|---|---|
| `src/core/` | Logic that does not depend on VS Code: session model, sources, search. Keep it free of `vscode` imports, so it stays testable without VS Code. |
| `src/vscode/` | The extension: commands, views, terminals, state. |
| `test/` | Tests, run with the Node test runner. |
| `media/` | Icons and walkthrough pages. |
| `docs/` | User documentation. |

## Change guidelines

- Change behaviour, tests and docs in the same pull request.
- Add or update tests for what you change, including empty input and boundaries.
- Keep a setting, command or id in sync across `package.json`, the code, the README and the docs.
- Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).

## Commit style

Short imperative subject, 72 characters or fewer, for example `Fix search index cap`. Use a Conventional Commits prefix (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) if you like; the project does not require it. One logical change per commit.

## Trademarks

Familiar is independent and unofficial. Claude and Claude Code are trademarks of Anthropic PBC.

- Never use "Claude", "Claude Code" or "Anthropic" as part of the product name, the icon or any new identifier.
- Plain factual references ("works with Claude Code") are fine.
- Do not imply endorsement. Keep the disclaimer in the README and docs.
- Do not copy Anthropic logos, artwork or product text.

## Releasing

Maintainers only. Publishing runs from GitHub Actions (`.github/workflows/release.yml`) with trusted publishing: no registry token is stored for the normal path, each registry verifies the workflow run's identity (OIDC).

### One-time setup

Do this once per registry before the first tag.

1. Visual Studio Marketplace: open [the publisher management page](https://marketplace.visualstudio.com/manage), choose the publisher `vibeskoding`, select **Trusted Publishing**, expand **Create** and enter: repository owner `vibeskoding`, repository `familiar-vscode`, workflow `release.yml`, environment `marketplace`. The environment field is optional; if you set it, it must match exactly.
2. Open VSX: sign in at open-vsx.org, accept the Publisher Agreement and claim the namespace `vibeskoding`. Open VSX needs a token for the first publish of an extension, so create an access token and store it as the repository (or organisation) secret `OVSX_PAT`. After the first version is live, go to [Trusted Publishers](https://open-vsx.org/user-settings/trusted-publishers), select the namespace `vibeskoding`, choose GitHub Actions and enter: organisation `vibeskoding`, repository `familiar-vscode`, workflow filename `release.yml`, environment `marketplace`. Then delete the `OVSX_PAT` secret: a token in the environment takes precedence over trusted publishing.
3. GitHub: create the environment `marketplace` (Settings, Environments). Optionally add required reviewers and a deployment rule that allows only `v*` tags. The workflow works without rules.

### Each release

1. In one commit, bump `version` in `package.json` and `package-lock.json` and add the matching dated section to `CHANGELOG.md` (with its link reference at the bottom). The heading selects the channel: `## [X.Y.Z] - YYYY-MM-DD` is a regular release; `## [0.9.N] - YYYY-MM-DD - pre-release: <stage label>` (for example `release candidate 1`) is a pre-release.
2. Merge to `main`. CI has already run tests and `vsce package` on Ubuntu, macOS and Windows with Node 22. Wait for the `ci.yml` push run on the merged commit to finish green.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. The `gate` job (`actions: read` and `contents: read` only) runs first and fails with a message unless: `version` is plain `major.minor.patch` (checked before it reaches any job output) and the tag equals it; the commit is on `main`; the CHANGELOG heading is valid for the version; a `1.0.0` has a published pre-release candidate behind it and differs from it only in the files named below; and the `ci.yml` push run on `main` for this commit is green with no later failed `ci.yml` run (it waits up to 30 minutes for a run that is still going). Then the `package` job (read-only) runs the tests and builds the `.vsix` once, with `--pre-release` for the pre-release channel. The `publish` job (environment `marketplace`, `id-token: write` only) publishes that file to the Marketplace and to Open VSX with `vsce` and `ovsx` installed from the lockfile in `tools/release/`. The `release` job (`contents: write` only, no npm) creates a GitHub Release with the `.vsix` and the CHANGELOG section; a pre-release is marked as such and its title carries the stage label. If Open VSX trusted publishing fails, `publish` falls back to `OVSX_PAT` when that secret exists, and the run ends red if Open VSX still has no new version.
5. Verify the Marketplace page, the Open VSX page and the GitHub Release. After a partial failure, fix the cause and re-run the workflow: publishing skips versions that already exist.

#### Pre-release channel and 1.0.0

The Marketplace takes only `major.minor.patch`, so the stage is not in the version. Stages are `0.7.x` (alpha), `0.8.x` (beta) and `0.9.x` (release candidate); each is published with the marker above, which packages with `vsce package --pre-release` (the flag is stored in the `.vsix`, which both registries read). The regular channel is untouched, so regular users never receive a pre-release, and a later higher regular version (`1.0.0`) replaces the pre-release for everyone.

The release workflow refuses: the marker on a version `>= 1.0.0` or `< 0.7.0`; a version from `0.7.0` up to `1.0.0` without the marker; any other heading suffix; a `1.0.0` for which no `v0.9.N` tag exists, or none of them has a published GitHub Release marked as a pre-release (a tag whose release run was refused, a draft or a regular release does not count, and neither does a release that cannot be looked up), or whose changes since the newest such `v0.9.N` include anything but `CHANGELOG.md`, `README.md`, files under `docs/`, the root `version` of `package.json` and the two root version fields (`version` and `packages[""].version`) of `package-lock.json`; a changed dependency in either file counts, because the bundle ships dependency code. If the last candidate needs a code change, publish a new candidate (`0.9.N+1`) and let it soak first.

To rehearse the workflow without a tag, run it by hand: Actions, **Release**, **Run workflow**, choose the branch. A dispatch runs only the `gate`, `package` and `page-tests` jobs and never `publish` or `release`, so it requests no environment, no `id-token` and no write access. The version comes from `package.json` and the channel from that version's CHANGELOG entry; the tag and on-`main` checks are skipped; the CI check reports whether it would pass, wait or fail without failing the run; the pre-release flag of the packaged `.vsix` is verified; the `.vsix` is kept as the `release` artifact for 14 days. The release preflight still runs in release mode, so a version that is already on the Marketplace fails there by design.

The rules live in `tools/release/ci-gate.js`, `channel.js` and `rc-to-final.js`; `test/release/` covers them. Run `npm run preflight` with `FAMILIAR_PREFLIGHT_RELEASE=1` before tagging: it applies the same heading rules.

## Pull requests

Fill in the template. Keep a pull request to one topic, and reply to review comments in the thread.
