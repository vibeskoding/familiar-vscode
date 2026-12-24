'use strict';
// The two actions of the session-level states that need Visual Studio Code itself: the welcome's tour link opens Familiar's own
// walkthrough, and the deleted-session state's action focuses Familiar's sessions view (FC-SES-08). Nothing here reads or writes a session.
const vscode = require('vscode');
const { NOOP } = require('./lifecycle');

const WALKTHROUGH = 'vibeskoding.familiar#familiar.gettingStarted';
const SESSIONS_VIEW_FOCUS = 'familiar.projects.focus';

class PanelSessionStates {
  /** Add the handlers to `router` (the panel's message table). */
  attach(router) {
    router
      .on('session.setup', () => Promise.resolve(vscode.commands.executeCommand('familiar.agentViewSetUp')).catch(NOOP))
      .on('session.tour', () => Promise.resolve(vscode.commands.executeCommand('workbench.action.openWalkthrough', WALKTHROUGH, false)).catch(NOOP))
      .on('session.goSessions', () => Promise.resolve(vscode.commands.executeCommand(SESSIONS_VIEW_FOCUS)).catch(NOOP));
    return this;
  }
}

module.exports = { PanelSessionStates, WALKTHROUGH, SESSIONS_VIEW_FOCUS };
