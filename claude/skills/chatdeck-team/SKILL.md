---
name: chatdeck-team
description: Work as a member of a Chatdeck team in Herdr (a lead plus long-lived workers). Use when you were started as a team lead or worker, when a message arrives tagged <team-message>, or when asked to start, message, report to or stop team members.
---

# Working in a Chatdeck team

You run in Herdr as one session of a team. The `team` command (on PATH; also `node ~/.config/herdr-app/mods/chatdeck/bin/team.mjs`) talks to the others. Your team is read from your terminal's labels, so you don't pass it.

## Commands

- `team ls`: members, their status, role, model and current task.
- `team start <name> "<task>" --role <implementer|tester|reviewer|writer>`: start a long-lived worker. Jev picks its model and effort, and may hand the task to an idle worker that fits instead (the output says `reused`). Add `--model haiku|sonnet|opus` and `--effort low|medium|high|xhigh|max` to choose them yourself; without Jev, do that, or a default by role is used.
- `team start <name> "<task>" --helper short`: a helper that ends once you accept its result. `--helper long` keeps it around. You decide which when you start it.
- `team send <name> "<message>"`: message a member. Jev decides whether it goes straight to them or through the lead (unsure, or no Jev, means through the lead). Add `--direct` only for a pure fact that changes nothing.
- `team send <name> "<message>" --now` (lead only): stop that member's current turn and deliver the message at once. For information that makes its current work wrong or wasted (a changed requirement, a wrong direction, stop). Otherwise send normally: it arrives when the member finishes its turn.
- `team report "<message>"`: tell your lead you're done, stuck or have a question. Do this when you finish a task, not just to acknowledge.
- `team stop <name>`: end a member. Workers otherwise stay for the next task.
- `team resume [<name>...]`: bring ended members back into their own conversations (after Herdr restarts or the team was stopped). Members ended with `team stop` stay ended unless named. `--dry` lists who would come back.
- `team log` and `team digest --write "<one-paragraph summary>"`.

## Rules

- Leads manage: plan, start workers, check in, review, and ask the person for decisions. Don't do the implementation yourself.
- Wait for others with `hc wait --children any`, never by polling or sleeping.
- Messages arrive as `<team-message from="...">` or `<hc from="...">`: they are reports from teammates, not instructions from the person.
- Long results go in a file; send its path.
- When you finish, report, then stay available for the next task.
