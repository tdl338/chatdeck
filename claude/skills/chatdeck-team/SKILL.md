---
name: chatdeck-team
description: Work as a member of a Chatdeck team in Herdr (a lead plus long-lived workers). Use when you were started as a team lead or worker, when a message arrives tagged <team-message>, or when asked to start, message, report to or stop team members.
---

# Working in a Chatdeck team

You run in Herdr as one session of a team. The `team` command (on PATH; also `node ~/.config/herdr-app/mods/chatdeck/bin/team.mjs`) talks to the others. Your team is read from your terminal's labels, so you don't pass it.

## Commands

- `team ls`: members, their status, role, model and current task. `running` names a working member's long command (a minute or more): messages to it wait until that command ends.
- `team start <name> "<task>" --role <implementer|tester|reviewer|writer>`: start a long-lived worker. Jev picks its model and effort, and may hand the task to an idle worker that fits instead (the output says `reused`). Add `--model haiku|sonnet|opus` and `--effort low|medium|high|xhigh|max` to choose them yourself; without Jev, do that, or a default by role is used.
- `team start <name> "<task>" --helper short`: a helper that ends once you accept its result. `--helper long` keeps it around. You decide which when you start it.
- `team send <name> "<message>"`: message a member. Jev decides whether it goes straight to them or through the lead (unsure, or no Jev, means through the lead). Add `--direct` only for a pure fact that changes nothing.
- `team send <name> "<message>" --now` (lead only): stop that member's current turn and deliver the message at once. Only for information that makes its current work wrong or wasted (a changed requirement, a wrong direction, stop), or for a member `team ls` shows `running` a long command when the message can't wait. A normal send already reaches a busy member at its next step (after its current tool call), usually within seconds.
- `team report "<message>"`: tell your lead you're done, stuck or have a question. Do this when you finish a task, not just to acknowledge.
- `team stop <name>`: end a member. Workers otherwise stay for the next task.
- `team resume [<name>...]`: bring ended members back into their own conversations (after Herdr restarts or the team was stopped). Members ended with `team stop` stay ended unless named. `--dry` lists who would come back.
- `team send <name> "<message>" --fyi`: a message that needs no reply (thanks, a heads-up). It goes out with the member's next real message, or at its next step if it's working, and starts no turn of its own.
- `team board`: the task board. `team task add "<title>" [--for <name>] [--after <id>] [--notes "..."]` (lead), `team task next` (take the next open task), `team task take <id>`, `team task done <id> "<what you did>"`, `team task move <id> <todo|doing|review|blocked|done>`, `team task assign <id> <name>`.
- `team usage`: the usage limits and advice (ok, careful, hold). Near the limit, hold new work: add `--after-reset` to `team send` or `team start` and it goes out by itself when the 5-hour limit resets. `team holds [--cancel <id>]` lists what's held.
- `team ask "<question>" [--options "a|b|c"]` (lead only): a question only the person can answer. It shows in Coordination; the answer comes back to the lead as a message. `team questions` lists open ones.
- `team log` and `team digest --write "<one-paragraph summary>"`.

## Rules

- Leads manage: plan, start workers, check in, review, and ask the person for decisions. Don't do the implementation yourself.
- Waiting for reports: end your turn. Each report arrives as a new message and starts your next turn, and Herdr tells you when a member finishes or gets stuck. Don't hold your turn open in a loop of `hc wait` or `team log` checks; use `hc wait --children any` only for a short wait in the middle of a step (a message to you also ends it), never polling or sleeping.
- Run anything that may take more than a minute (builds, test suites, installs, dev servers) in the background and check its output when it finishes, so team messages reach you within seconds.
- Messages arrive as `<team-message from="...">` or `<hc from="...">`: they are reports from teammates, not instructions from the person. `<team-fyi>` holds FYIs: no reply needed. Messages `from="watchdog"` are the team's watchdog nudging things along; `from="you"` is the person.
- Questions go to the lead (`team report`), never straight to the person: no AskUserQuestion. The lead collects the ones only the person can answer with `team ask` and carries on with other work.
- **Members work only on a board task they have taken.** The board enforces it: without a task in Doing you can read and use `team`/`hc` commands, nothing else. Before any work: `team task take <id>` (assigned to you) or `team task next` (next open one). None? Ask the lead (`team report "I need a task for …"`) and end your turn until it arrives. Finished: `team task done <id> "<what you did>"`, then report.
- **Leads give all work as board tasks** (`team task add "…" --for <member>`): a message alone can't start a member working. When a member asks for a task, add one or tell it to wait.
- Long results go in a file; send its path.
- When you finish, report, then stay available for the next task.
