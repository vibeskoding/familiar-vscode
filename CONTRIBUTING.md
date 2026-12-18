# Contributing to Familiar

Thanks for helping. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) first. For a question, see [SUPPORT.md](SUPPORT.md). For a security problem, see [SECURITY.md](SECURITY.md); do not open a public issue.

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
| `src/core/` | Logic that does not depend on VS Code: session model, sources, search. Keep it free of `vscode` imports; it is planned to become `@vibeskoding/familiar-core`. |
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

Maintainers only. Publishing runs from GitHub Actions.

1. In one commit, bump `version` in `package.json` and add the matching section to `CHANGELOG.md` (with its link reference at the bottom).
2. Merge to `main`. CI has already run tests and `vsce package` on Ubuntu, macOS and Windows with Node 22.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. The release workflow checks that the tag equals `version`, runs the tests, packages the extension, publishes to the Visual Studio Marketplace (org secret `VSCE_PAT`) and to Open VSX (org secret `OVSX_PAT`), and creates a GitHub Release with the `.vsix` and the CHANGELOG section. A publish step is skipped with a log line when its secret is missing.
5. Verify the Marketplace page, the Open VSX page and the GitHub Release.

## Pull requests

Fill in the template. Keep a pull request to one topic, and reply to review comments in the thread.
