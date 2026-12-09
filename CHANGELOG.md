# Changelog

Each version is a tagged release on GitHub (`v0.1.0`); Chatdeck suggests a newer one in its sidebar. New work goes under Unreleased until it is released.

## Unreleased

## 0.1.20 (2026-12-09)

- **Resume members asks which.** The button opens a window listing the ended members with checkboxes (all ticked; Select all, Select none, Cancel); Resume selected brings back only the ticked ones, via `team resume <names>`.
- **Resume window shows context per member.** Each row adds, in small dim text, its role and model, how long ago it was last active, and what it was for (its board task or first assignment) with that task's state. Worked out once when the window opens.
- The `pr-link` transcript record (the pull request the session opened) is now recognised and ignored instead of being logged as unhandled.
- The `session-owner` transcript record (account and organization bookkeeping) is now recognised and ignored instead of being logged as unhandled.
- The `atis-latch` transcript record (an internal Claude Code feature latch) is now recognised and ignored instead of being logged as unhandled.
- The `api-request-route` transcript record (which provider and credential served a request) is now recognised and ignored instead of being logged as unhandled.
- The `last-prompt` transcript record (a copy of the last prompt, already shown as a user message) is now recognised and ignored instead of being logged as unhandled.
- The `mode` transcript record (session mode bookkeeping) is now recognised and ignored instead of being logged as unhandled.
- The `queue-operation` transcript record (a message queued, dequeued or removed while the agent works; nothing to show) is now recognised and ignored instead of being logged as unhandled.
- The `api-request-blob` transcript record (request payload storage for diagnostics) is now recognised and ignored instead of being logged as unhandled.
- Self-heal: a fix session that ends with no commit and no summary is now a failed attempt (the item stays open and is retried) instead of "no change needed". Before, one that never started working could be marked handled and then reopen when the same thing was logged again (seen with `pr-link` and `queue-operation`).
- The `isolation-latch` transcript record (an internal Claude Code isolation latch) is now recognised and ignored instead of being logged as unhandled.
- The `api-request-shape` transcript record (the shape of a request, for diagnostics) is now recognised and ignored instead of being logged as unhandled.
- The `file-history-delta` transcript record (file backup bookkeeping for rewinding) is now recognised and ignored instead of being logged as unhandled.

## 0.1.19 (2026-12-09)

- The sidebar's System section shows only the Chatdeck team row, like Coordination, instead of a row for each of its members. The header still shows the "need you" count and the status dots.

## 0.1.18 (2026-12-09)

- **A System area in the sidebar, and fix sessions you can talk to.** Next to Coordination and Spaces, System holds the agents that work on Chatdeck itself: the **Chatdeck team** (a team marked `system`, with the same board, messages and lead as any team) and each self-heal fix session, which is now one of its members. A fix is an interactive Claude Code session in its own worktree, so you can watch it, answer it when it needs you ("needs you" shows in the sidebar, the chip and the Next banner) and ask for changes after it finishes; the tests run again each time its branch gets a new commit while it is idle. The **+** on System makes the team the first time and starts its lead.
  - Sessions stay open for review until you close them or their branch is merged or deleted (then the session is stopped and the worktree removed); a session that changes nothing or dies leaves no branch. At most 2 are open at once (`max_live`), because each is a resident Claude process. `git push`, `gh`, `curl` and the web are denied to them whatever your own settings allow.
  - Worktrees are now made inside the repository (`.claude/worktrees`), like team members', so Claude Code's trust in the repository covers them. The first session in a repository you have not trusted asks once; answer it from System.
  - Changed from the headless sessions: a fix session's own runs can now be logged as unhandled things (bounded by the daily limit and two attempts per item, not prevented), and fixes start from `main` when the repository has it (else its current branch).
  - **Developer mode only.** Self-heal, System and the Chatdeck team are for people who work on Chatdeck itself, so they are hidden unless `"developer": true` is in `chatdeck-data/config.json` (`team dev on`, `team dev off`, `team dev` shows it; `CHATDECK_DEVELOPER=1` overrides). Off: the tool is not started or listed, `heal.mjs` refuses and a running daemon stops, and the sidebar has no System. Teams, branches and logs are kept. The unhandled log stays on for everyone (a small local file, useful in a bug report). A tool manifest can say `"developer": true` to be hidden the same way.
  - `team new <id> --system --no-lead`, `team start ... --deny <tools> --no-parent` and `heal.mjs lead`/`retest` are the new commands; an events row can name a `tone`.

## 0.1.17 (2026-12-09)

- Claude Code's `api-request` transcript records (request diagnostics) are now recognised and ignored instead of being logged as unhandled.
- The `tools-used` transcript record is now recognised and ignored instead of being logged as unhandled.
- The `server_tool_use` transcript block is now recognised and ignored instead of being logged as unhandled.
- The `advisor_tool_result` transcript block is now recognised and ignored instead of being logged as unhandled.
- The `artifact-autoreact-ledger` transcript record is now recognised and ignored instead of being logged as unhandled.
- The `permission-mode` transcript record is now recognised and ignored instead of being logged as unhandled.

## 0.1.16 (2026-12-08)

- **Self-heal: Chatdeck fixes its own gaps, on a branch you review.** A new tool (card "Self-heal", chip "N to review") reads the unhandled log. It shows what was caught (a graph of the last 24 hours, counts by kind, each item and whether it is open, being fixed, has a branch ready or needed no change) and every `heal/*` branch waiting for you with its commits and test result. A macOS notification tells you when something new is caught, when a fix starts, and when a branch is ready or a fix failed.
  - **How a fix works.** `bin/heal.mjs` makes a git worktree on `heal/<kind>-<key>-<date>` from your Chatdeck repository's current branch and runs `claude -p` there with the item, the saved prompt screens and where the handling lives. It may edit, test and commit as the account in `heal/config.json`; it cannot push, open a PR, delete files or use the web. After the session the tests (`scripts/test-*.mjs`, `herdr-app check`) run again outside it and the result is on the branch's row. A session that changes nothing is recorded as "no change needed"; a failed one leaves no branch. Your checkout, the installed Chatdeck and every remote are never touched: merging and reloading stay yours.
  - **Batches.** One session takes the open items of one kind together (up to 10, `batch_size`), decides each (a real gap gets a fix and a test; something harmless is added to the known list), and makes one commit per real fix. A backlog of the same kind becomes one branch to review. Other kinds get their own session. The outcome (review, no change needed, failed) applies to every item of the batch, and merging the branch finishes them all.
  - **Automatic, with limits.** Up to 3 sessions a day (a batch counts once), one working at a time, a 6 hour cool-down after a failure, two attempts per item, nothing while memory is below 35% free (the guard's level), only items that recurred 3 times (one sighting is enough for kinds a Claude Code update causes: unknown records, blocks and tools, and prompts it could not read), never `tool-manifest`, and a fix session's own runs are not logged. Buttons: Fix next now, Pause/Resume auto-heal, Dismiss open items. `team heal` does the same from a terminal (`status`, `now`, `pause`, `resume`, `dismiss`, `reopen`, `set key=value`, `clean`).
  - **Needs self-heal committed on the branch fixes start from** (otherwise the worktree would not have the logger); the card says so until then.
- **A tools bar and a tools hub.** Small tools that watch something now have one home. A row under the title shows one chip per tool (a name over its number, coloured by state; the bar's edge takes the worst state). A chip opens that tool's card with its actions, and **Go to hub** (or the palette's "Tools hub") opens a page that replaces the whole right side of the window (the title row and the chat) until **Back to chat**. Narrow windows drop the chip names, then fold whole chips into "+N"; a chip is never cut. The hub opens as a page that replaces the whole right side, not just the chat.
  - **A tool is a process, a status file and a manifest** (`mods/chatdeck/tools/README.md`). Chatdeck draws the chip, card and hub entry from the manifest, starts the process, restarts it when it stops, goes silent or runs old code, and hides it where it doesn't apply. Your own go in `chatdeck-data/tools/<id>/tool.json`. A manifest is the only source of what runs: a status file can fill in text and numbers, never a command, and every action asks twice.
  - **Memory guard (macOS, needs python3) is the first tool.** One runaway agent command (a `git grep` that grew to tens of GB in seconds) can freeze a Mac. `bin/memguard.py` stops it: 3 GB per tool such as git, grep, find or sort; 8 GB java, 6 GB node and python, only for work started from a Claude Code session; and at 18% memory available it stops the largest agent-run process (a warning at 30%). It measures physical footprint, which includes the compressed pages RSS hides. Your apps, Chatdeck and Claude Code are never touched. Its card shows what can be stopped and how close it is, what was stopped and why, and a dry-run switch. Settings: `team memguard set caps_gb.java=6`. `CHATDECK_NO_MEMGUARD=1`, or `CHATDECK_NO_TOOLS=1` for all, turns it off.
  - **Update your layout to get the bar.** Chatdeck updates never replace your layout, so copy `layouts/chatdeck.json` again (compare it with yours first if you changed it): it adds the `tools` row and the `hub` page. Until you do, the worst tool shows as one piece in the status bar and the hub opens as a popup. Don't keep the new layout with an older mod: its `tools` and `hub` parts would show a chat.
  - Tools start before members resume (and with every team command), and their files are owner-only with tokens masked in command lines. `team micro list` shows what was found and any manifest problem.
- **A log of what Chatdeck doesn't recognise.** Things that used to fail silently are now written to `chatdeck-data/logs/unhandled.jsonl`, so gaps can be found and fixed instead of showing up as something quietly missing: a Claude Code tool, transcript record or content block it has no label for, an agent state it doesn't know (it treats it as idle), a prompt it couldn't read, a tool manifest it rejected. Each distinct thing is written once per 10 minutes (across all Chatdeck processes), the file is capped at 1 MB with one older copy, readable by you alone, and holds only short clipped facts. `team unhandled` summarises it (newest first, counted, with Chatdeck versions); `--json` for data, `--clear` to empty it.
- **A question is never hidden.** When an agent needed you and Chatdeck couldn't read its prompt (it only understood Claude Code's numbered menu), the chat showed no question at all and the notification only its title, so you had to open the terminal. Now both show the terminal's own last lines, with **Open terminal**, **Enter** and **Esc** in the chat. Each prompt Chatdeck couldn't read is also saved (the last ten, in `chatdeck-data/dialog-misses`) so the reader can be fixed from a real one. The chat also reads the screen at most once every 0.8 s while an agent waits, instead of on every pass.
- **Real font weights.** Herdr's bundled Geist has a single weight, so every `font_semibold()` in Chatdeck drew as regular. Chatdeck now ships Geist SemiBold and Bold (`mods/chatdeck/fonts`, SIL Open Font License, licence included), so semibold and bold text actually render; the tool cards' section headers use weight 700. Herdr registers a mod's fonts when it starts: restart Herdr once after updating.
- **Resuming a team no longer starts everyone at once.** After each member comes back, Resume waits for the load and memory to settle (`CHATDECK_RESUME_GAP_S`, default 20, 0 turns it off; at most 200 s in all). Resumed members are told to hold off on builds, tests and installs until the lead hands them work, and the lead to assign heavy jobs one at a time.

## 0.1.15 (2026-12-08)

- **Lighter while agents work.** Measured on this machine:
  - **The chat reads only what it shows.** It read 40 turns and drew 12: for a busy member, 2 MB that Herdr parsed on its UI thread at every reload (37 ms). It reads the shown turns plus two now, and "Show earlier" reads more.
  - **Only changes travel.** While an agent works, a reload sends just the items added or changed since the chat's copy (about 5 KB instead of 720 KB), merged in the chat.
  - **A helper instead of a node process per job.** `bin/helper.mjs` stays running and does the conversation reads, past conversations, usage limits and the long-tool-call check in a worker thread. Each used to start node (about 40 ms of CPU, many times a minute).
  - **Hooks without node.** The task-board gate (every tool call of every team member) and the status line run through `bin/chatdeck-hook`, which hands them to the helper using the shell's own TCP. A gate call takes about 20 ms and 7 ms of CPU, down from about 70 ms and 40 ms. Members started from now on use it; running members keep their current hooks until they next start. The status line switches when `statusLine` in `~/.claude/settings.json` points at it (README).
  - **One watchdog for every team.** Four watchdogs and their supervisors (8 node processes, 67 MB) are now one watchdog and its supervisor.
  - Everything falls back to the scripts whenever the helper isn't running, is restarting on new code, or fails, so nothing depends on it.
- Coordination no longer shows "No teams yet" for a moment while it first loads.
- Self-test: two new checks (one watchdog for several teams; the hook client answers like the gate script through the helper and without it).

- **Permission prompts show what they're about.** The chat's "The agent needs you" card showed only the prompt's question, so a permission request read just "Do you want to proceed?". It now also shows what the terminal shows above the question: the tool, the command or file, and its description (up to 14 lines; the rest is in the terminal).
- Self-test: the `team start --worktree` check passes on macOS. It compared the member's folder with the expected path as written, but macOS's temp folder `/var/…` is a link to `/private/var/…`, and git names worktrees by the resolved path. It now compares both resolved. Chatdeck itself was unaffected.

## 0.1.14 (2026-12-08)

- **Self-test runs leave nothing behind.** Since 0.1.12 the sidebar makes sure every team with live members has its watchdog running, and that included the self-test's throwaway team while its stand-in members ran. The self-test then removed its terminals and folder, but the watchdog lived on for 10 minutes and wrote its state, bringing the folder back: an empty "selftest-…" team stayed in the sidebar for good. The sidebar now leaves self-test teams alone, and a watchdog whose team folder has been removed (a deleted team, or a self-test that cleaned up) stops at once without writing anything.
- Self-test: one new check (a watchdog whose team folder is gone stops at once and leaves no folder).

## 0.1.13 (2026-12-08)

- **Members save memory without asking the lead.** After finishing a task, a member often saves what it learned to Claude Code's memory folder (`~/.claude/projects/<project>/memory/`). With no task in Doing, the task board blocked that and sent the lead "needs a task: it tried to work (Write: project_….md)", and the lead had to answer "no memory file needed", several times a day. Writing in that folder, and read-only commands that look through it (`ls`, `cat`, `grep`…), are now allowed without a task and without telling the lead. A command that also changes anything else is still stopped as before.
- Self-test: one new check (memory writes and reads allowed without a task; a command that also deletes or redirects is still stopped).

## 0.1.12 (2026-12-08)

Fixes "This view could not be rendered" in team members' chats, and makes Chatdeck lighter on Herdr.

- **Long chats no longer fail to draw.** Herdr stops a render that runs longer than about 50 ms and shows "This view could not be rendered" (or "…re-rendered; showing the last version that worked"). Chatdeck's chat parsed every relayed team message and escaped every message's Markdown again on every frame; for a long team chat that took 13–57 ms, depending on how busy the machine was. That work is now kept per message text, done right after each reload rather than in the draw, and the escaping is one pass instead of a split that Herdr's script engine runs one character at a time. The chat draws its latest 12 turns; "Show earlier" adds more. The same members' chats now draw in about 3–15 ms.
- **Steps after a compaction fold on their own.** The steps that come before the next message after each compaction all had the same id, so "Show steps" on one opened all of them (team members are compacted often).
- **No spinners.** Any animation redraws the whole Herdr window about 30 times a second, and the chat showed up to three spinners while an agent worked. A still dot stands in; the "Working… 2m 7s" line still updates.
- **Nothing is polled that nobody sees.** Coordination read its team every 3 seconds even behind a chat; it now reads only while shown, and at once when shown again. The chat, the sidebar's past conversations and team badges, and the status bar wait while the window is hidden. The status bar redraws only when what it shows changes.
- **Far fewer node processes.** Team lists, team logs and file tails are read by Herdr itself instead of a node process each time, and a team's log is parsed only for the lines added since the last read. Chatdeck's UI started about 63 helper processes in 45 seconds; it now starts about 14. Herdr's own CPU went from about 9% to 5% of a core in the same conditions.
- The sidebar checks once that every team with live members has its watchdog running (Coordination did this only for the team it showed).

## 0.1.11 (2026-12-07)

Fixes for team members stalling while they wait on each other. On one day one team lost more than four hours this way, and each stall ended only when the person asked the lead what was going on.

- **The watchdog keeps up with updates.** A watchdog kept running whatever code it started with: one team's had run since Dec 3. That code messaged the lead only when Herdr showed it "idle", but a lead that has finished a turn shows "done", so all 11 of its "team idle" nudges were refused while the log said "nudged the lead". The watchdog now runs under a small supervisor: when Chatdeck's files change, it starts again on the new code within 20 seconds. Any team command (and `team reload`) replaces a watchdog still on older code.
- **Undelivered nudges show.** Every watchdog message is checked: one that could not be delivered is logged as such and tried again two minutes later.
- **A stalled member is noticed whatever the others are doing.** The idle nudge fired only when everyone was idle, so with seven members it almost never did. Now a member idle for 10 minutes with a task in Doing, or with a task assigned to it that it never took, is reminded once (with any FYIs held for it). If it neither works nor answers in another 10 minutes, the lead is told. A member waiting on an answer it asked for (`--expect`) is left to the request reminder.
- **Finishing one task doesn't drop the next.** A member that closed a task and ended its turn with another still in Doing passed the end-of-turn check, because it had reported something. It is now asked once to start the one in Doing. `team task done` says "You still have T37 in Doing: start on it now", `team task take` warns about a second task in Doing, and the board starts a member's tasks in the lead's order (it took them in board order).
- **An FYI reaches a member that is waiting for it.** An FYI starts no turn, so a "stack is up" or "checks passed" sent with `--fyi` to an idle member left it waiting. An FYI to a member at rest with a task in Doing now goes at once, as a plain message.
- **No more MCP prompt on a member's first turn.** A member given some MCP servers in a new folder (a worktree) stopped at Claude Code's "new MCP servers found in this project" prompt, which also lists the servers of each folder above it. Its settings file now approves the project servers its kit gives and turns the rest off. A Claude Code member that shows no status for 3 minutes (stopped at any such prompt) is reported to the lead with the end of its screen; messages sent to it until then land in the prompt.
- Self-test: six new checks (project MCP approvals, closing one task with another in Doing, task order, FYIs to a waiting member, the stalled-member reminder, a member stuck before its first turn).

## 0.1.10 (2026-12-07)

- **Accept or reject a short helper's result.** A short helper's `team task done` now puts its task in Review (the board's Review column) and goes to the lead at once, not with the batched reports. `team accept <T id>` takes the result and ends the helper; `team reject <T id> "<what to fix>"` sends the task back to the same helper, which fixes it in its own conversation instead of a new helper starting over. Only the lead (or you) decides. Before, `--helper short` was documented to end "once its result is accepted", but nothing did: finished helpers stayed until the lead's terminal ended.
- **A lead that forgets is covered.** The watchdog reminds the lead once when a result has waited in Review for 10 minutes, and accepts it (ending the helper) 30 minutes after that.
- **Short helpers no longer die with the lead's terminal.** Reloading or restarting the lead used to kill a short helper in the middle of its task.
- Jev never hands new work to an idle short helper.
- `team accept` also ends a short helper whose task finished before this version.
- Self-test: two new checks (Review, reject, accept, only the lead decides; the watchdog's reminder and accept).

## 0.1.9 (2026-12-07)

- **Usage limits are the account's.** The 5-hour and weekly usage in the status bar is always the newest any session reported, each window on its own, without windows that have reset. In Coordination with no member selected it showed the first live terminal's own last report, which could be days old (5-hour 0%, week 4% when the account was at 49% and 15%); an idle member's bar had the same problem.

## 0.1.8 (2026-12-07)

- **MCP servers one at a time.** The lead gives a member only the MCP servers its work needs, the way it gives tools: `team mcp` lists them (from `claude mcp list` in the team's folder, kept for a day; `--refresh` reads them again), then `team start … --with mcp:Fireflies,mcp:serena` or `team tools <name> +mcp:Fireflies` (`-mcp:<id>` takes one away). A claude.ai connector's id is its name without "claude.ai " (`Acme_Ops`). The member's settings file gets an `allowedMcpServers` list with just those servers and the project's own `.mcp.json` ones. `+mcp` still gives every server.
- **MCP tools stay deferred.** The `mcp` and `artifacts` kits, and any kit with a server, now include ToolSearch. Without it Claude Code can't defer MCP tools and puts every definition in the context: a Live Meeting Tool member given every server carried 790 tool definitions (about 500k tokens) and compacted on every turn. With the same kit narrowed to its two servers, a request starts at about 29k.
- **The artifacts kit has the pages tools.** Its `mcp__claude-artifacts__*` tools load only without `--strict-mcp-config`, so a member with that kit now gets the allowlist instead (no other servers).
- **Claude in Chrome is off for members** (`--no-chrome`) unless given `mcp:claude-in-chrome` or every server. It loaded even in lean kits, and without ToolSearch its 20 tools went into every request in full (about 70 KB on a lead).

## 0.1.7 (2026-12-05)

- **Much shorter team instructions.** A member started with about 3,400 tokens of rules (the lead 3,800), a third of them said twice: the prompt's notes, then the whole team skill pasted in for lean members. Now a member gets about 650 tokens and the lead about 540: only the rules that matter on every turn, per role. The rest is in `team help <topic>` (board, requests, messages, worktrees, kits, usage, context, helpers, start, questions), read when needed. The team skill is the same short text.
- `team reload <names> --reason plugins` restarts members (the lead too) in their own conversations to pick up updated plugins, with a note that nothing else changed.
- Resuming or reloading a member no longer pastes the team skill into its conversation again.
- **Hooks that enforce what the Trader team got wrong** (in each member's `--settings` file):
  - **No branch switching in a shared folder.** `git checkout <branch>` / `git switch` is refused in the team's main folder when the member has its own worktree or others work there, and in another member's worktree, with how to make or use a worktree instead. Restoring files (`git checkout -- <file>`) is fine. (Trader members switched the shared folder's branch 52 times.)
  - **Rules and state back after a compaction.** A SessionStart hook gives a compacted member the short rules plus its Doing task, next tasks, the requests it owes or waits on, and its worktree (`team brief`); the lead gets the board counts, open requests and members.
  - **A turn that ends without a report is asked once.** A Stop hook: a member with a task in Doing that sent the team nothing this turn (and isn't waiting on an answer), or that owes an answer, is asked once to finish with `task done`, report a blocker, or say it is pausing. Never twice in a row, once per task every 20 minutes.
  - **Members compact earlier: at 250k tokens instead of the person's 400k,** since a member's task is usually one long turn the watchdog can't compact in the middle (Trader members reached 282k and 351k). `CHATDECK_MEMBER_COMPACT` sets it; 0 leaves your setting.
  - **Permission rules are the person's.** No team session (lead included) writes `.claude/settings*.json`, and `team perms --apply/--remove` works only from Coordination or a terminal outside the team. A session proposes and asks; you allow it in Coordination › Permissions.
  - Running members get these hooks when they next start or reload.
- **The commands teach at the moment of use.** A message that names an open request without `--re` says how to close it, and removing a task points to `team task order`, on top of the existing hints (refusals with the right command, `task done` naming the next task, `start` without `--task`).

## 0.1.6 (2026-12-04)

- **Start a member with its task.** `team start <name> "…" --task "<board title>"` (or `--task T12`) puts the task in the member's Doing before its first step, so it no longer opens with "I need a task". Without a task, a member ends its turn and waits for one instead of asking the lead.
- **Task order.** `team task order T10 T17 T19`: these tasks are taken first, in this order; `team task next`, `task done`'s next task, `team board` and the Board view follow it. (The Trader lead removed and re-added tasks only to reorder them.)
- **Git worktrees for members.** `team start … --worktree` gives the member its own worktree, `<repo>/.claude/worktrees/<name>`, where it makes its branches, so members no longer wait for the main folder or switch each other's branches. The folder is kept out of `git status`, gets the project's local permission rules, and the member goes back to it on resume. The first time, Claude Code asks the person whether to trust the new folder. `team worktrees [--remove <name>]`.
- **Jev hands work to an idle member less eagerly.** Only to one with nothing else on the board, the role and model asked for, never with `--new` or `--worktree`, and the output says the named member was not started. (Jev gave the Trader planner work meant for a new implementer.)
- **Stale requests close.** Stopping a member closes the requests it asked or owed; `team requests --close <R id>` closes one by hand; a lead passing on an answer is told to add `--re`; `task done` reminds a member of requests it still waits on.
- **`team cost` says why the cache was written:** new content, a start or resume, a pause long enough for the cache to expire, a compaction, or another miss. (For the Trader team, nearly all of it was new content: nothing was written twice.)
- `team selftest` checks task order, `start --task`, `--worktree` and closing requests (22 checks, plus the live one).

## 0.1.5 (2026-12-04)

- **A team member's full-screen chat is a proper page.** Opened with ⤢ from Coordination it used to say "No conversation" with no controls. It now has the member's name, its team, role, model and effort, a **← Coordination** button back to the team, and the Chat / Split / Terminal views (the member's terminal shows in the terminal panel; the panel goes back to normal when you leave).
- **Commands for scripts:** `herdr-app do chatdeck.open-<terminal>` opens any conversation, team members included; `chatdeck.coord` opens Coordination.

## 0.1.4 (2026-12-04)

- **Check for updates** in the sidebar, above Settings: looks for a newer release right away. A newer one opens its note; otherwise the row says "Up to date". It works even with the daily check turned off (and leaves it off), and shows a release you skipped.
- Release notes in the update box are formatted, not shown as raw Markdown.

## 0.1.3 (2026-12-04)

- **Starting a team is its own page.** The "Start a team" form replaces the Coordination panel instead of pushing the graph down; Cancel brings the view back. "Add a member" takes the team's content area the same way, with the team header kept.
- **A new team's folder is always chosen.** There is no default any more: the form says "no folder chosen" until you pick one, with the folder it used to assume offered as a button. Starting without a folder, name or goal says what's missing instead of doing nothing.

## 0.1.2 (2026-12-04)

- **Placeholders show in chats.** Text shaped like an HTML tag, such as `<answer>`, `<title>` or `<id>`, disappeared from team message cards, agents' replies and turn summaries (a request note read `team send reviewer "" --re R4`). It now shows as written; code was already unaffected.

## 0.1.1 (2026-12-04)

- **Updating works on Windows machines where Git's `tar` comes first on PATH.** The update unpacked the release with `tar`, and GNU tar reads `C:\…` as a remote host ("Cannot connect to C:"), so *Update now* stopped before changing anything. On Windows it now unpacks with PowerShell's `Expand-Archive`.

## 0.1.0 (2026-12-04)

The first tagged release.

### Updates
- **Versions and releases.** Chatdeck has a version (`mods/chatdeck/mod.json`), and each one is a tagged GitHub release whose notes are its section here.
- **Update check.** Once a day Chatdeck asks GitHub's public API for the latest release (only tagged releases count). When there's a newer one, "Update to x.y.z" appears at the bottom of the sidebar; click it for what changed, then *Update now*, *Later* or *Skip this version*. It never updates by itself. *Don't check for updates* turns the check off (`node update.mjs on` turns it back on).
- **`install.ps1 -Update`** replaces Chatdeck's own files (its two mods, its skills and the `team` command) and moves the old ones to `chatdeck-data/backups/<time>`. Teams, history and settings are left alone, and so are the layout and keys. Herdr reloads the mod by itself.
- The task-board check no longer blocks a `team` command whose quoted message contains `;` or `&&`.

### Teams: cost and communication
- **Members add tasks for themselves.** `team task add "<title>"` from a member puts the task in its own Doing and tells the lead with an FYI; follow-up or split-off work from its own task only. Work for other members still goes through the lead (`--for <other>` is refused with the command to ask it).
- Member cards fit their width: `83k · lean +1 · ↻12m` (context, kit, last compaction), details in the tooltip; the lead's circle shows its context on its own line.
- **`team cost`.** Tokens and estimated cost per member, at API list prices, from every conversation the team's members had (ended and resumed ones too), and what the context held: thinking (estimated), scripts, script results, the fixed part, reminders, messages. `--since 2d|12h|<date>`, `--json`, and `--session <id|path>` for any one conversation.
- **Member cards** in Coordination show the tool kit, the context size (amber from 300k) and the watchdog's last compaction; the lead's circle shows its context size.
- **Routine reports wait for the lead.** A report or `task done` that asks nothing is held while the lead is idle and goes out together with the next ones: after 5 minutes, at once when the lead is working anyway, or when nobody else has work in progress. Questions, blockers, answers, the person's messages and `--now` go at once and take held reports with them. `task done` names the member's next board task. Coordination shows "N reports queued for the lead". (The drip team's lead spent 71% of its turns, 69% of its context reads, on routine reports.)
- **`team selftest [--live]`.** Checks the team machinery on a throwaway team with dummy members and synthetic conversations (14 checks, no model calls), plus one real Haiku member with `--live`; then removes everything.
- The watchdog's "usage limit reset, carry on" message reached members Herdr shows as "done" (it used `--if idle`, which refuses that state).
- **Lean tool kits.** Members start with shell, files, search and web only; no subagents, skills or MCP servers (a first request drops from about 27k to 15k tokens). Add more with `team start --with agents|artifacts|skills|mcp` or `--all-tools`, or later with `team tools <name> +artifacts` (restarts it in its own conversation). Without the Skill tool the team skill's text goes into the member's instructions. Members started before kits keep every tool until one is set.
- **Compaction between tasks.** The watchdog compacts a member that finished a task and holds over 150k tokens, and now also compacts members Herdr shows as "done" (a finished turn nobody looked at), which it skipped before. Slash commands go out without the sender's terminal id.
- **`task done` is the report.** The result goes to the lead as a message (closing its open request), so no separate `team report`.
- **`team decided "<decision>"`.** A decision the person made in a member's chat is kept in `decisions.json` and reaches the lead as an FYI; `team decisions` lists them.
- **`team forward <name> --from <member>`.** Passes a message on unchanged instead of retyping it; a question keeps its request number.
- **Requests between members.** `--expect` / `--re` work member to member: answers go straight back, Coordination shows any idle member's "waiting on", `team ls` shows `waitingOn`, `owes` and the current task, and the watchdog tells an asker when the member it asked has ended.
- **Shorter messages.** Instructions ask for a 1–3 line result plus a file path, no restating of attached files, and short test output. Long sends get a tip. Task lines in the log are shortened.
- **Re-read guard.** Reading a large file whole a second time is refused once, with how to read just the part needed (only for reads the model makes itself, not reads inside a REPL script).
- **The person can give a member work directly**; the board records it as "From you: …" and tells the lead.
- `--context` files with line hints, `team context <member>`, request IDs, clearer refusals, and held FYIs delivered on resume.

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
