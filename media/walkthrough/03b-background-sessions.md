## Turn on agent view

Familiar runs each chat of its panel as a Claude Code background session, the sessions Claude Code's agent view (`claude agents`) lists. On this computer agent view is off.

With it on:

- Chats keep running after their tab closes.
- Several chats run at once.
- You chat and approve requests in the Familiar panel.

Without it, Projects, Search and every transcript still work, and Open in Terminal continues a chat as a normal Claude Code session.

The **Background** section says what turns it off and who can change it. When it is your own user settings file, **Turn On Agent View** changes only that one setting (`disableAgentView`), after a backup, and only when you click it. A file Familiar cannot edit safely (a link out of the Claude Code folder, a byte order mark) is opened for you instead. **Keep It Off** is remembered in every window; **Familiar: Set Up Agent View** brings the choice back.

[Set Up Agent View](command:familiar.agentViewSetUp)
