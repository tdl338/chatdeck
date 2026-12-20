---
name: improvement-round
description: Run an improvement round for the team: gather what went wrong and slow, propose numbered fixes, let the person pick. Use as a lead when the person says "improvement round", "what should we improve", "retro", "what went badly", or after a long stretch of rework or repeated corrections.
---

# Improvement round

For leads. The command does the gathering and the filing; you check the proposals and answer.

1. **Start it:** `team round "<topic>"`. It gathers the data (corrections from the person, refused and reworked tasks, long waits, usage) into a spec and files the numbered proposals as one `team ask` with multi-select. The topic is a few words ("closing flow", "this week").
2. **Read the spec it names** before the person does. Strike or merge proposals that are guesses; each one needs evidence in the spec (a task, a message, a number), and says how it will be enforced: a gate, hook, command refusal or start-time setting first, a skill or spec second, prompt text last (rule A34: no new always-on prompt text).
3. **Tell the person** in one line that the round is waiting for their pick. Don't ask again in chat.
4. **When the pick comes in**, the picked numbers become board tasks linked to the request: `team task add "<proposal>" --for <member>`. Unpicked ones are dropped, not parked. Say what was dropped in the done note.
5. **Close the loop:** note in the next digest what changed and what to measure ("compare after the next 5 tasks").

If `team round` is not installed yet, do the same by hand: `team digest`, `team usage` and the message log for the data, write the spec in the team's specs folder, file it with `team ask`.

Standing rules the person already gave are not reopened. A rule the person states in the round is recorded with `team rules add` (their words and the A-number required) when that command exists.
