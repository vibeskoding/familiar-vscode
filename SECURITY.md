# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

1. **Preferred:** use GitHub private vulnerability reporting. Open the repository's **Security** tab, choose **Report a vulnerability**, and fill in the form: https://github.com/vibeskoding/familiar-vscode/security/advisories/new
2. **Fallback:** email ifundeasy@gmail.com with "Familiar security" in the subject.

Include the Familiar version, VS Code version, OS, steps to reproduce and the impact. Do not include real session transcripts or credentials; redact them.

We aim to acknowledge a report within 7 days and to tell you the plan within 30 days. These are goals, not guarantees.

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | Yes |
| Older | No |

## Scope

In scope: the Familiar extension code in this repository, including how it reads Claude Code's local files, runs the `claude` CLI, moves files to the trash and handles untrusted workspaces.

Out of scope:

- Vulnerabilities in Claude Code, VS Code or other extensions; report those to their owners.
- Anything that needs prior full control of the user's account or machine.
- Social engineering and physical attacks.

Familiar makes no network calls of its own and sends no telemetry.
