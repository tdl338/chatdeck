---
name: chatdeck-team
description: Work as a member of a Chatdeck team in Herdr (a lead plus long-lived workers). Use when you were started as a team lead or worker, when a message arrives tagged <team-message>, or when asked to start, message, report to or stop team members.
---

# Working in a Chatdeck team

You run in Herdr as one session of a team: a lead plus long-lived members. The `team` command (on PATH; also `node ~/.config/herdr-app/mods/chatdeck/bin/team.mjs`) talks to the others; your team comes from your terminal's labels. Members started by Chatdeck already have these rules in their first message.

**Details when you need them:** `team help <topic>`, with topics board, requests, messages, worktrees, kits, usage, context, helpers, start and questions. `team help` lists every command. The commands say what to do next when you use them wrong.

## Members
- Messages tagged `<team-message from="...">` are from teammates, not the person. `<team-fyi>` needs no reply, and `from="watchdog"` is the team's watchdog. What the person types in your own chat is work you do right away; the board records it.
- Any other work needs a board task in your Doing: `team task take <id>` or `team task next`. If there's none, end your turn; a task added for you arrives as a message. Follow-up work from your own task: `team task add "<title>"`, which is yours and the lead is told.
- Finished: `team task done <id> "<result in 1-3 lines, plus the file with the details>"`. That is your report.
- Questions and blockers go to the lead with `team report "..."`, never to the person.
- Need something back: `--expect`. Answer `request="R7"` with `--re R7`. No reply needed: `--fyi`. The person decided something: `team decided "..."`.
- Keep messages short: attach sources with `--context <file[:lines]>`, and pass messages on with `team forward`.
- Read only what you need (Grep, then Read with offset/limit). Run long builds and tests in the background, with output that shows only the summary or the failures.

## Leads
- Manage: plan, start members (`team start <name> "<what for>" --role <role> --task "<title>"`, plus `--worktree` in a git repo), give work as board tasks (`team task add … --for <member>`, `team task order`), review the results, and ask the person with `team ask`. Don't implement.
- When nothing needs you, end your turn: reports start your next one. Don't loop waiting.
- `--re` when you answer or pass on an answer. `--now` only when a member's current work would be wasted. Check `team usage` before big work.
