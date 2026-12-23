# Key route release approval, 2.0.0

Approved: 2026-12-23
Owner: ifundeasy
Commit: 64ea5c9b64a86de73020bcc37435e791d580ee4c
CLI range: 2.1.348 to 2.2.0
B5 dialog signatures: accepted
real-CLI contract test: CLI 2.1.348, 8/8 pass
dogfood: waived (D-9c)
Default-on familiar.cards.terminalSessions is accepted for this release.
Close screen (Esc only, on a verified CLI screen) is accepted as part of the key route.
R-6 residual, including the rewind keys (Up, Enter, digit), is accepted, expires 2027-03-22.
F-6 residual (incomplete Report Issue redaction, redact.js sha256 68cd3ca2) is accepted until the next minor release,
including L-15 (a combining mark inside a token can leave half of it visible) and
L-16 (redacting a long terminal-coloured text can stall the extension for a moment).
