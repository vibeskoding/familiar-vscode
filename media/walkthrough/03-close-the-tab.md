## Close the tab, it keeps working

With the setting `familiar.officialPanel.enabled` turned on (it is off by default), closing a Claude Code chat tab does not end the session. It moves to **Background** under the same id, and a step that was interrupted carries on.

A bullet shows its state: yellow needs input, blue spinning is working, green is completed. A full dot means the process runs; a ring means it has stopped.

Click a background session to open it in the Familiar panel.

[Open the Familiar sidebar](command:workbench.view.extension.familiar)

[Open the settings of Familiar](command:familiar.openSettings)

You can turn this off with the setting `familiar.keepOnClose`.
