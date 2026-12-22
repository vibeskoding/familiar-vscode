# Colour legend

What each colour in Familiar means. Only colours that carry meaning are listed. "Dark hex" is the value in a dark theme; where Familiar uses a Visual Studio Code theme colour instead of its own value, the row says so and gives the default of the built-in dark theme (a theme can change it). Colour is never the only signal: every state also has a word, a shape or an accessible name.

## Sessions view (Projects, Background, Archived)

The bullet colour is the state; the shape shows the process (a full dot runs, a ring has stopped). See also the [bullet legend](guide.md#bullet-legend).

| Colour | Dark hex | Where | Meaning | Source |
|---|---|---|---|---|
| Yellow | `#E8C200` | Session bullet | Needs your input (a permission, question or plan is waiting) | `familiar.needsInput`, `package.json:1200`, `src/core/model.js:23` |
| Amber, turning ring | `#FF9A1F` | Session bullet | Working | `media/working-dark.svg`, `src/core/model.js:25` |
| Blue | theme `charts.blue` (default `#59a4f9`) | Session bullet | Open in the Claude Code panel | `src/core/model.js:22` |
| Green | theme `charts.green` (default `#89D185`) | Session bullet | Completed | `src/core/model.js:26` |
| Red | `#FF3B3B` | Session bullet | Stopped or failed | `familiar.failed`, `package.json:1210`, `src/core/model.js:27` |
| White | theme `foreground` | Session bullet | Saved conversation, or one you interrupted (the word "interrupted" tells them apart) | `src/core/model.js:28-29` |
| Grey | theme `descriptionForeground` | Session bullet | Rewound or forked original | `src/core/model.js:30` |
| Bright orange | `#FF9A1F` | Session bullet (Chat Panel group, Search) | Folder not open in this window | `familiar.otherFolder`, `package.json:1190`, `src/core/model.js:80` |
| Purple | theme `charts.purple` (default `#B180D7`) | Session bullet (Chat Panel group, Search) | Folder contains this window's folder | `src/core/model.js:81` |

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
| Amber | `#FF9A1F` (light `#BA6C00`) | Border of an open permission, question or plan card | A request you can answer | `src/core/panel-tokens.js:419` (`crd-accent`); `media/panel/cards.css:103`, `media/panel/transcript.css:1990` |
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
