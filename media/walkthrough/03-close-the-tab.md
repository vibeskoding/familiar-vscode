## Close the tab, it keeps working

With the setting `familiar.officialPanel.enabled` turned on (it is off by default), closing a Claude Code chat tab does not end the session. It moves to **Background** under the same id, and a step that was interrupted carries on.

A bullet's colour is the status: purple idle, orange turning running, yellow needs input, green done, red killed, grey archived. Its shape is the folder: a solid disc for a folder open here, a half-filled ring below it, a hollow ring elsewhere; breaks mean the conversation was forked.

Click a background session to open it in the Familiar panel.

[Open the Familiar sidebar](command:workbench.view.extension.familiar)

[Open the settings of Familiar](command:familiar.openSettings)

You can turn this off with the setting `familiar.keepOnClose`.
