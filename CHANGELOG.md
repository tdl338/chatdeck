# Changelog

## Unreleased

### Chat
- Team messages no longer show Claude Code's `<pasted_content>` tags, and messages a member received mid-turn now appear in its chat.
- FYIs show as their own card ("FYI · no reply needed").
- **Switching model from the status bar now takes effect.** Claude Code asks "Switch model?" when a conversation already has history, and nothing answered it, so the agent stayed on its old model. `bin/setmodel.mjs` now sends `/model`, confirms that prompt (after the turn ends if the agent is busy), and updates a team member's model label so Coordination and `team resume` use the new model. Claude Code also saves the choice as your default for new sessions; the switch is for this conversation only, so your default is put back.

### Coordination
- **Task board:** a Graph | Board switch above the team. The board has five columns (To do, Doing, Review, Blocked, Done) and an Add task box. The lead plans with `team task add`, and members take tasks with `team task next` / `take` and finish them with `done`.
- **Members work only on a task they have taken.** A PreToolUse hook (`bin/taskgate.mjs`, passed with `--settings`) blocks anything but reading and `team`/`hc` commands until a member has a task in Doing. It takes an assigned or open task for the member when it can, and otherwise asks the lead for one. `team reload` restarts a member in its own conversation to pick the hook up.
- **Questions for you:** members send questions to the lead, and the lead collects the ones only you can answer with `team ask`. You answer them in Coordination, and the answer goes back to the lead.
- **Usage limits:** `team usage` gives advice (ok, careful, hold). `--after-reset` holds a `team send` or `team start` until the 5-hour limit resets.
- **Watchdog** (`bin/watchdog.mjs`, one per team). It:
  - sends held work after a reset
  - tells members stopped by a usage limit to carry on
  - nudges an idle team
  - reminds a member whose turn ended without a report
  - tells the lead when a member is stuck on a prompt
  - compacts idle members with large contexts
  - hands over FYIs
  - restarts members started before the task-board hook
- **Permissions:** rules proposed from the commands the team ran, with counts, refusals and risk. Nothing is applied until you allow it, in the project's `.claude/settings.local.json`.
- **`team send --fyi`:** a message that needs no reply, delivered with the recipient's next real message.
- **Long commands:** `team ls` and the graph show a member stuck in one long command ("running 6m").
- **An idle lead** shows who it's waiting on, in a label under its circle.
- **Delete or rename a team:** from the ⋯ row or by right-clicking it in the sidebar (`team delete`, `team rename`). Its files move to `chatdeck-data/trash/teams`.
- **Cleaner header:** Questions, Check in, Add member and Permissions, with New goal, Pause and Stop team under ⋯. Questions and Permissions take the place of the graph while open.

- First public version: the Chatdeck layout, the `chatdeck` and `chatdeck-toast` mods, Coordination teams, and an installer.
- Coordination works without Jev: models and effort come from `--model`/`--effort` or defaults by role, and messages between workers go through the lead.
