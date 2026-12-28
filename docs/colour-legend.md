# Colour legend

What each colour in Familiar means. Only colours that carry meaning are listed. "Dark hex" is the value in a dark theme; where Familiar uses a Visual Studio Code theme colour instead of its own value, the row says so and gives the default of the built-in dark theme (a theme can change it). Colour is never the only signal: every state also has a word, a shape or an accessible name.

## Sessions view (Projects, Background, Archived)

The bullet colour is the status; the shape shows where the folder lies and whether the conversation was forked. See also the [bullet legend](guide.md#bullet-legend).

| Colour | Dark hex | Where | Meaning | Source |
|---|---|---|---|---|
| Purple | `#8B6CF0` (light `#6A45D9`) | Session bullet | Idle | `tools/status-icons/generate.js` |
| Orange, turning arc | `#F27B21` (light `#B85A00`) | Session bullet | Running | `tools/status-icons/generate.js` |
| Yellow | `#EBC000` (light `#8A6D00`) | Session bullet | Needs input | `tools/status-icons/generate.js` |
| Green | `#40A34D` (light `#1E7A32`) | Session bullet | Done | `tools/status-icons/generate.js` |
| Red | `#E24C4B` (light `#C62828`) | Session bullet | Killed | `tools/status-icons/generate.js` |
| Grey | `#8E8E8E` (light `#6B6B6B`) | Session bullet | Archived | `tools/status-icons/generate.js` |
| Blue | `#3794FF` (light `#005FB8`) | Dot on the icon of a Familiar chat panel tab | That session needs input | `media/chat-panel-needs-dark.svg` |
| Blue | theme `list.highlightForeground` (default `#2AAAFF`, light `#0066BF`) | Text of a session row, with an arrow at its end | The session of the active editor tab, on every row it has | `src/vscode/active-session.js` |

## Chat panel tab

| Colour | Dark hex | Where | Meaning | Source |
|---|---|---|---|---|
| Yellow dot on the mascot | `#E8C200` (light `#946B00`) | Tab icon; the title also gets a leading dot and "(needs you)" | The session needs you: a card is open, the session waits for an answer, or a digest question waits. It clears when the need is gone | `media/chat-panel-needs-dark.svg`, `media/chat-panel-needs-light.svg`, same value as `familiar.needsInput`; `src/vscode/panel-badge.js` |
| Amber mascot | `#FF9A1F` | Tab icon | Familiar's own mark (no state) | `media/chat-panel-dark.svg` |

A tab icon is an image, so it cannot follow your theme: the badge uses the declared dark and light values of `familiar.needsInput`. A high-contrast dark theme shows the dark icon.

## Chat panel page

| Colour | Dark hex | Where | Meaning | Source |
|---|---|---|---|---|
| Amber | `#FF9A1F` (light `#BA6C00`) | Working dots, running mark and ring of a tool group, running agent disc and its halo, task in progress | Running or in progress | `src/core/panel-tokens.js:418` (`activity`); `media/panel/transcript.css:1067,1075,2118`, `media/panel/agents.css:386`, `media/panel/composer.css:367` |
| Yellow | `#EBC000` (light `#8A6D00`) | Border of an open permission, question or plan card, the approvals button's pending dot | A request waits for you | `src/core/panel-tokens.js` (`crd-accent`); `media/panel/cards.css`, `media/panel/transcript.css`, `media/panel/panel.css` |
| Green | theme `charts.green` (default `#89D185`) | Done mark and dot, finished task | Done | `src/core/panel-tokens.js:301` (`green`); `media/panel/transcript.css:1046-1058,2122` |
| Red | theme `errorForeground` (default `#F48771`) | Failed dot, failed agent, error text | Failed or error | `src/core/panel-tokens.js:303` (`error`); `media/panel/transcript.css:1210`, `media/panel/agents.css:410` |
| Yellow | theme `editorWarning.foreground` (default `#CCA700`) | Blocked mark, blocked count, warning triangle of the Needs you bar and cards | Blocked, or needs your attention | `src/core/panel-tokens.js:302` (`warning`), `src/core/card-tokens.js:46` (`crd-warn`); `media/panel/transcript.css:1061,1113`, `media/panel/cards.css:547` |
| Red | `#F75C66` (ink `#FFB1B0`, fill `#40282A`) | Message box border, mode label and mode glyph while the mode is Bypass permissions | Permissions are skipped: nothing asks before a tool runs | `src/core/panel-tokens.js:386-389`; `media/panel/composer.css:77,402,417` |
| Red | `#F75C66` | Stop button fill | Stop the running turn | `src/core/panel-tokens.js:392`; `media/panel/composer.css:499` |
| Green and red text | theme `gitDecoration.added/deletedResourceForeground`; the header pill's added figure is fixed `#86C69D` | Lines added and removed in the header pill and tool rows | Added and removed lines | `src/core/panel-tokens.js:283-285,374`; `media/panel/transcript.css:1105,1109`, `media/panel/panel.css:194,198` |
| Green and red tint | theme `diffEditor.insertedLineBackground` and `removedLineBackground` | Rows of an edit's diff | Added and removed lines | `src/core/panel-tokens.js:322-323`; `media/panel/transcript.css:1469,1473` |
| Neutral, then orange, then red | theme progress-bar colour; `charts.orange` (default `#D18616`) from 80 %; `errorForeground` from 95 % | Context ring and popover bar | How full the context window is | `media/panel/composer-logic.js:10-12,143-145`; `src/core/composer-tokens.js:92,99,114`; `media/panel/composer.css:453,457` |
| Grey, then orange | `#989899`; `charts.orange` (default `#D18616`) | Prompt-cache clock | Grey while the cache is warm; orange in the last fifth of its lifetime (cooling) | `src/core/panel-tokens.js:390`; `media/panel/composer.css:388`; `src/core/cache-clock.js:14,112` |

Default values of the theme colours are those of the VS Code source (`chartsColors.ts`, `baseColors.ts`, `editorColors.ts`, read 2026-12-22).
