# Decision digest: shared test vectors

File: `test/fixtures/digest/vectors.json` (branch `feat/digest-ui`; both products must pass it). It pins the state of the digest for a session given as a list of events, so the desktop panel and the mobile app agree on states, sections, order, counts and the texts a click would send. Every expectation is written from `decision-digest.md` sections 4, 6 and 9.

## Format

A list of cases: `{ name, events, expect }`.

| Field | Meaning |
|---|---|
| `events[]` | In transcript order. `{ role: "assistant", id, at, text }` is a reply (`at` in epoch milliseconds, `id` the reply's uuid); `{ role: "user", id, at, text, own }` is a prompt (`own` is true when this client sent it by a click, false for the terminal or another client); `{ sent: { key, msg } }` records a click of this client that is still on its way (`msg` is the reply whose revision the user clicked); `{ seen: [{ key, rev }] }` marks decisions Seen on this client (`rev` is the id of the reply that carried the revision, the row's `msg`) |
| `expect.counts` | `{ waiting, decided }`: open questions, and standing decisions that are not Seen (the chip) |
| `expect.rows[]` | Newest reply first, the items of one reply in the order of their block (section 5.3) |

A row pins: `key` (`q:<id>` or `d:<n>`), `kind`, `section` (`waiting`, `decided`, `earlier`), `state` (`open`, `answered`, `elsewhere`, `undone`, `seen`, `superseded`), `msg` (the id of the reply that carried the revision), `text`, `answer` (only when answered: the text after the id, or the undo prompt), `tag` (`text` for an item read from a "Decided for you" list). A question also pins `safe[]` (per option: false when the label holds a hidden character), `rec[]` (the recommended mark, first one only, never on an option that is not clickable) and `sends[]` (the exact text a click on each option sends, `{id}: {label}`, empty for an option that is not clickable). A decision pins `undoText` (`undo #{n}`, empty when the decision is not undoable).

## Running it

Desktop: `test/core/digest-vectors.test.js` feeds each case through `DigestIndex` and `wireRow` and compares. Mobile: build the same events into your index, take the rows newest first, and compare field by field. Delivery states (sending, queued, failed) and `canSend` are local to a client and are not in the vectors.

Related: the parse cases (a reply's text to items and notes) are in `test/fixtures/digest/parse.json` and `schema.json`.

A click is bound to the revision the user read: every action message carries the row's `rev` (the reply id plus a fingerprint of the item, made by the host), and the host acts only when that is still the latest revision of the key. `rev` is client-local (each client hashes its own serialisation of the item and never compares it with another product's): the vectors do not pin it, they pin `msg`, the state and the sent text. A row also pins `stale: true` when a send recorded by a `sent` event landed after a newer revision had replaced the item (the prompt then does not answer the newer revision and the row stays open).
