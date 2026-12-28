# Reports (spec)

One page that says what Claude used, on what, and whether it was worth it. Agreed 2026-12-26 (Q1 to Q3).

## Decided

1. **A budget is a share of the weekly limit**, per project, because a subscription isn't billed by the token. What it would cost at pay-per-use prices
   is one tile and a hover note, "not your bill" beside it (2026-12-28: it used to be on every line, and read as a bill). A budget warns; it never stops anything (a Profile's limits do that for a shift).
2. **A Night Shift is worth it by its kept tasks:** use per kept task, with the use that came to nothing counted in, and next to it the share of the
   use that went to work that was parked, set aside or taken out again.
3. **First version: one page,** by week and by project: tokens, pay-per-use price, tasks finished, kept and not kept, by day and in Night Shifts.
   Trends and advice can come later.

## Where the figures come from

- **Tokens:** Claude Code's own conversation files on this computer, helpers' included. A message counts once, also when a conversation was split off.
  Nothing is sent anywhere. Claude Code deletes these files after a while, so Chatdeck keeps the counts (numbers and ids, no text) for 9 weeks in
  `chatdeck-data/report`, brought up to date once a day and when the page opens.
- **Pay-per-use price:** Anthropic's list prices (`prices.json`). A model without a price counts its tokens, not its value, and the page says so.
- **Project:** the repository the conversation ran in. A second working copy counts for its main one, a shift's folders for the shift's project.
- **Weeks** follow the weekly limit's own reset when it is known, and otherwise begin on Monday. The page shows 8.
- **A project's share of the weekly limit** is an estimate: the limit's use so far, divided over the projects by value. Use elsewhere (the Claude
  app, another computer) can't be told apart, so it is spread over the projects too. The true share can only be lower, so the page says "at most".
- **Night Shift tasks:** the shift's records and what the person chose. The Lead's use is shared out over the tasks by what their workers used. Work
  that waits for a choice counts neither as kept nor as lost. A shift whose conversation files were gone before they were counted shows "use not
  known" and is left out of the averages.
- **Team tasks:** the teams' boards. Conversations without a team have no tasks, so no price per task is given for the day.

## Not in this version

Trends, advice, commits and lines, export, a warning outside this page.
