# GitHub history of tdl338/chatdeck (exported 2026-12-11)

Pull requests and issues from the original repository, which had to be deleted. Code changes (diffs) are deliberately not included. Commit IDs on main are unchanged, so each PR maps to the main commit below.

## #1 README: link the Frugal plugin

- State: merged 2026-11-28T01:34:06Z
- Opened: 2026-11-28T01:33:45Z by tdl338
- Branch: readme-frugal-link -> main
- Main commit: 7342a1a 2026-11-27T17:34:05-08:00
- Commits in the PR: 1

Links the Frugal plugin's new public repo in the optional requirements and adds its install line.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #2 Make your own chat messages selectable

- State: merged 2026-11-28T02:33:23Z
- Opened: 2026-11-28T02:20:19Z by tdl338
- Branch: selectable-messages -> main
- Main commit: 576aced 2026-11-27T18:33:22-08:00
- Commits in the PR: 1

## What changed

Your own messages in a chat can now be selected and copied, like the agent's replies.

- Message bubbles were drawn as plain text, which can't be selected. They now use Herdr's selectable `TextView`. The text is passed as escaped HTML, so it shows exactly as typed: `*`, `_` and `<` stay literal instead of becoming Markdown.
- The same applies to plain-text parts of messages that also contain team relay cards.

## How I tested it

- [x] `herdr-app check` passes for `chatdeck`
- [x] Tried it in the layout: bubbles keep their size, colour and line breaks
- [ ] Dragging to select inside a bubble (not tried yet)

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #4 Choose a new space's folder; rename or delete spaces

- State: merged 2026-11-30T14:54:02Z
- Opened: 2026-11-30T14:36:49Z by tdl338
- Branch: space-folder-and-delete -> main
- Main commit: 297d102 2026-11-30T06:54:01-08:00
- Commits in the PR: 1

## What changed

- **New space asks for its folder.** The + next to Spaces opens a folder picker; the space starts there and is named after it. Cancelling creates nothing.
- **Right-click a space** for New conversation, Rename… and Delete space…. Deleting asks first, says how many running conversations will stop, and closes the space with `space.close`. Chat logs are kept, and search still finds them.
- Hovering a space's header shows its full folder and the right-click hint.

## How I tested it

- [x] `herdr-app check` passes for `chatdeck`
- [ ] Clicked through the folder picker and the space menu (not yet)

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #5 Resume a team's members in their own conversations

- State: merged 2026-11-30T16:28:29Z
- Opened: 2026-11-30T16:27:49Z by tdl338
- Branch: team-resume -> main
- Main commit: 2590c5c 2026-11-30T08:28:28-08:00
- Commits in the PR: 1

## What changed

Teams can now be brought back after Herdr restarts. A core restart ends every program in Herdr's terminals, so a whole team used to be lost except for its log.

- **`team resume [<name>...]`** starts every ended member again in **its own Claude conversation** (`claude --resume`), with its name, role, model, effort and task. Each gets a short note: Herdr restarted, who its lead is now, carry on.
  - The lead comes back first and the others attach to it. A lead that's already running is told who came back.
  - Members ended with `team stop`, and short-lived helpers, stay ended unless named.
  - `--dry` lists who would come back without starting anything.
  - `--old-lead` ends a lead that was started fresh and brings back the previous lead's conversation.
- **Coordination:**
  - **Resume N members** in the team header when some have ended.
  - **Resume team** on the "no live sessions" page, next to **Start a fresh lead**.
  - **Stop team** now says it can be resumed.
- **New members** start with a known conversation ID (`--session-id`, also saved as a `chatdeck.session` label). Older members are found through the status-line bridge's saved session per terminal.
- The `chatdeck-team` skill documents `team resume`.

## How I tested it

- [x] `herdr-app check` passes for `chatdeck`
- [x] `team resume --dry` listed the nine members of a team whose sessions all ended in a Herdr restart
- [x] `team resume --old-lead` brought back all ten, each with the same Claude session ID as before
- [ ] Clicked the new buttons in Coordination (not yet)

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #6 Team task board, questions, usage holds, watchdog and permissions review

- State: merged 2026-11-30T17:46:34Z
- Opened: 2026-11-30T17:44:22Z by tdl338
- Branch: team-autonomy -> main
- Main commit: 617dded 2026-11-30T09:46:33-08:00
- Commits in the PR: 2

## What changed

Teams run with much less hand-holding. Full list in CHANGELOG.md; the main pieces:

- **Task board.** A Graph | Board switch in Coordination, with five columns. The lead plans with `team task add`, and members take and finish tasks.
- **Members only work on a task they've taken.** A PreToolUse hook (`bin/taskgate.mjs`, passed with `--settings`, so project settings are untouched) blocks anything but reading and `team`/`hc` commands until a member has a task in Doing. It takes an assigned or open task for the member when it can, and otherwise asks the lead.
- **Questions for you.** Collected by the lead (`team ask`), answered in Coordination, and sent back to the lead.
- **Usage limits.** `team usage` with advice, and `--after-reset` to hold work until the 5-hour limit resets.
- **Watchdog,** one per team. It sends held work after a reset, unsticks members stopped by a limit, nudges idle or stalled teams, flags prompts only you can answer, compacts large idle contexts, and hands over FYIs.
- **Permissions review.** Rules proposed from what the team ran, applied only when you allow them.
- **FYIs** (`team send --fyi`), long-command status in `team ls` and the graph, and the lead's "waiting on …" label.
- **Chat fixes.** No more `<pasted_content>` tags in team messages; mid-turn messages now show in the receiving member's chat; your own messages keep their line breaks.
- **Coordination header** matches the Board A design.

## How I tested it

- [x] `herdr-app check` passes for `chatdeck`
- [x] Board, questions, holds, FYI and usage commands, on a throwaway team
- [x] Task-board hook: blocks and allows correctly, and takes assigned and open tasks (throwaway team)
- [x] On a live 10-member team:
  - [x] the watchdog restarted 7 idle members with the hook
  - [x] members were blocked and asked the lead for tasks
  - [x] the lead assigned the work on the board
- [x] `<pasted_content>` removal and mid-turn messages, against a real conversation log
- [ ] Usage-limit stop detection (no real limit stop to test against)
- [ ] Board and Permissions views clicked through on screen (Questions confirmed working)

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #7 Confirm Claude Code's prompt when switching model from the status bar

- State: merged 2026-12-04T19:01:16Z
- Opened: 2026-12-03T20:44:15Z by tdl338
- Branch: fix/model-switch-confirm -> main
- Main commit: bdcda40 2026-12-04T14:01:15-05:00
- Commits in the PR: 2

## Problem
The status-bar Model popup only typed `/model x` into the agent. In a conversation with history, Claude Code first asks **"Switch model?"** (the prompt cache is lost). Nothing answered it, so the agent stayed on its old model. Team members also kept their old `chatdeck.model` label, so Coordination showed the old model and `team resume` started them with it again.

## Change
The popup now starts `bin/setmodel.mjs <terminal> <model>` with `hc run --bg`, so it keeps running after the popup closes. Herdr cancels a closed mod copy's pending work, and a busy agent only switches when its turn ends. The script:
- sends `/model` with `HC_TERMINAL_ID` removed. From inside an hc terminal, `hc send` wraps text in `<hc from=…>`, which turns the command into a chat message.
- waits for the agent's turn to end, confirms "Yes, switch", and waits for "Set model to …" (gives up after 30 minutes).
- sets `chatdeck.model` and `chatdeck.picked=you` on team members.
- puts back the default model in `~/.claude/settings.json`, which `/model` overwrites ("saved as your default for new sessions"). The popup is described as "for this conversation".

## Testing
- `herdr-app check` passes.
- Ran against a throwaway Claude Code session:
  - **Sonnet → Haiku, sent while the agent was busy:** the prompt was confirmed and the label changed.
  - **Haiku → Sonnet:** Claude Code saved `sonnet` as the default, and the script put the previous default back.
- Not tested: clicking the model in the popup in the Herdr window.

## Follow-up fixes
- **Switch detection:** the switch is now seen when the status-line bridge (`chatdeck-data/sessions/<terminal>.json`) names the new model, written after `/model` was sent. The on-screen "Set model to" count stays as a second sign. The count alone could miss the switch once an older line scrolled out; the script then waited 30 minutes and exited before putting the default back.
- **Default model:** put back however the script ends, not only when the switch succeeds.
- **A second pick:** a switch still waiting on a busy agent held the helper's terminal name, so picking another model failed and the first pick won. The popup now ends the waiting helper first, so the latest pick wins.
- **Tested:** a throwaway Claude Code session with history, switched from Haiku to Opus. The prompt was confirmed, the status line showed Opus, the script reported success in 13 s, and the default stayed Sonnet. Not tested: two quick picks from the popup in the Herdr window.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #8 Teams: lean tool kits, compaction between tasks, and leaner communication

- State: merged 2026-12-04T20:05:34Z
- Opened: 2026-12-04T20:04:53Z by tdl338
- Branch: team-efficiency -> main
- Main commit: 40ccd11 2026-12-04T15:05:32-05:00
- Commits in the PR: 1

## Why
From the drip team's three days (10 members, 972 messages) and the last 14 days of sessions: most of the cost is context re-read on every step, not the messages themselves. Members ran with 400k–960k tokens of context, a fixed ~27k per request, and the lead retyped and relayed messages.

## Change
**Cost**
- **Lean tool kits.** Members start with shell, files, search and web, and `--strict-mcp-config` (the project's `.mcp.json` is kept). A first request measured 27.1k tokens with all tools and 14.6k with the kit. The Skill tool alone was about 6.9k.
  - Extras: `--with agents|artifacts|skills|mcp` or `--all-tools`; `team tools <name> <kit>` changes a kit and restarts the member in its own conversation. Kits are kept in `kits.json`.
  - Without Skill, the team skill's text goes into the instructions.
  - Members started before kits keep every tool.
- **Compaction.** The watchdog compacts after a finished task (over 150k tokens). It also compacts members Herdr shows as "done", which it used to skip because `--if idle` refuses that state.
- **Re-read guard** in the task gate: a direct `Read` (tool_use_id `toolu_…`) of a file over 40 KB already read whole is refused once. Reads inside REPL scripts (`repl_…`) are left alone, since they don't enter the context.

**Communication**
- `task done` is the report.
- `team decided` / `team decisions`.
- `team forward`.
- `--expect` between members; `team ls` shows `waitingOn` and `owes`.
- Brevity rules and a tip on long sends.
- Person-direct work recorded on the board.
- `--context` with line hints, and `team context`.

## Testing
- `herdr-app check` passes.
- Each feature was tested on throwaway teams with dummy terminals: forward, requests, task done, decided, the re-read guard, watchdog compaction once per task, and the "member ended" notice.
- Kits were tested with real Haiku members:
  - A lean member reported with `team report` without the Skill tool.
  - `team tools tester1 +artifacts` restarted it in the same conversation with Artifact and Skill.
- Not tested live with the drip team, which isn't running.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #9 Teams: hold routine reports for an idle lead, and team selftest

- State: merged 2026-12-04T20:47:47Z
- Opened: 2026-12-04T20:47:31Z by tdl338
- Branch: report-batching-selftest -> main
- Main commit: 12f7939 2026-12-04T15:47:46-05:00
- Commits in the PR: 1

## Why
The drip team's lead: 259 of its 366 turns (71%) were started by routine reports, results and task-done messages. Those turns made up 69% of its context reads, at about 373k tokens a wake, on Opus. Delivering routine reports together within a few minutes would have saved at least 173 turns (70M+ tokens).

## Change
- **Held reports.** `deliverToLead` holds a member's routine report or `task done` (no question, blocker, error or request) while the lead is idle (`held-reports.json`). Urgent messages, answers and `--now` go at once with the held ones.
- **Delivery.** The watchdog delivers held reports together once the oldest has waited 5 minutes (`CHATDECK_REPORT_HOLD_MIN`), when the lead is working, or when no other member is busy.
- **Next task.** `task done` names the member's next board task, so the member doesn't wait for the lead.
- **Coordination** header: "N reports queued for the lead".
- **`team selftest [--live] [--cwd <folder>] [--keep] [--json]`** (`bin/selftest.mjs`): 14 checks with dummy terminals and synthetic transcripts against the real team, gate and watchdog code; `--live` adds a real Haiku member.
- **Watchdog:** the usage-limit carry-on message no longer uses `--if idle`, which refused members shown as "done".

## Testing
- `team selftest --live`: all 15 checks pass, and nothing is left behind.
- With report holding switched off (`CHATDECK_NO_REPORT_HOLD=1`), exactly the two hold checks fail, so the checks can fail.
- Before the self-test existed, holding was also checked by hand with a real Haiku lead.
- `herdr-app check` passes.
- Not covered: the 5-minute release path, which needs another member busy.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #10 Teams: team cost report and member cards

- State: merged 2026-12-04T21:05:23Z
- Opened: 2026-12-04T21:04:46Z by tdl338
- Branch: cost-report-cards -> main
- Main commit: 1e14f64 2026-12-04T16:05:22-05:00
- Commits in the PR: 1

## Why
Measuring whether the cost changes work needed one-off scripts. This makes the measurement a command, and puts each member's size in Coordination.

## Change
**`team cost`** (`bin/costreport.mjs`)
- **Per member:** steps, context read, output and estimated cost at API list prices, labelled as an estimate. Cache writes are priced at 1.25x input (5-minute cache) and 2x input (1-hour cache).
- **What the context held:** thinking (estimated from output tokens minus visible text), scripts, script results, the fixed part, reminders, messages, and "other" for what can't be attributed.
- **Which conversations:** the terminals from the team log's start and resume entries, each resolved to a conversation through the status-line bridge or the `chatdeck.session` label.
- **Options:** `--since`, `--json`, and `--session <id|path>` for a single conversation.

**Member cards** in Coordination
- Each card shows the tool kit, the context size (amber from 300k) and the watchdog's last compaction, with details in the tooltip.
- The lead's circle shows its context size.

## Testing
- `team cost` on the drip team: 3,925 steps over 3 days, an estimated $313. Cache writes are $72 of that (23%).
- `--since` and `--session` work, and an unknown session is refused with a clear message.
- `team selftest`: 15 checks pass, including a new one that prices a synthetic conversation exactly.
- `herdr-app check` passes.
- Not seen on screen: the member cards, which only show for live members.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #11 Teams: members add tasks for themselves; member cards fit their width

- State: merged 2026-12-04T21:26:24Z
- Opened: 2026-12-04T21:25:57Z by tdl338
- Branch: self-tasks-card-fix -> main
- Main commit: 22db077 2026-12-04T16:26:22-05:00
- Commits in the PR: 1

## Change
**Members add tasks for themselves.**
- A member's `team task add "<title>"` gives the task to that member and puts it straight into its Doing column, so the board lets it work.
- The lead gets an FYI with the commands to move or remove the task, so it isn't woken up.
- `--for <another member>` from a member is refused, with the command to ask the lead instead.
- The member instructions, the lead's instructions and the team skill say when to use it: follow-up or split-off work from the member's own task. New directions and work for others still go through the lead.
- Why: the Trader lead told the person only the lead can assign tasks. The command never enforced that, but the instructions said so.

**Member cards.**
- The card info line ran past the 160px card.
- It is now `83k · lean +1 · ↻12m`: context, a short kit label, and the last compaction. The kit part is the one that shrinks.
- Hovering shows the full kit and "compacted … ago".
- The lead's model line is cut off if it's too wide, and its context has its own line.

## Testing
- `team selftest`: 16 checks pass, including the new check that a member adds a task for itself but not for others.
- Checked on screen with the live Trader team: the cards fit, for example "83k · lean" and "106k · lean +1", and the lead's circle shows "78k ctx".
- `herdr-app check` passes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #12 Versions, releases and an update check (0.1.0)

- State: merged 2026-12-04T21:33:07Z
- Opened: 2026-12-04T21:32:40Z by tdl338
- Branch: versions-and-updates -> main
- Main commit: 9573345 2026-12-04T16:33:06-05:00
- Commits in the PR: 1

## Change
- **Versions and releases.**
  - `mods/chatdeck/mod.json` has `"version": "0.1.0"`, and CHANGELOG's notes become the `0.1.0` section.
  - `scripts/release.mjs` publishes the version as tag `v<version>`, with its CHANGELOG section as the release notes. It refuses if the working tree is dirty, if it isn't on main or main isn't the same as origin/main, if the section is missing, or if the tag already exists.
- **Update check** (`bin/update.mjs`).
  - Asks GitHub's public API for the latest tagged release, at most once a day, and caches the answer in `chatdeck-data/update.json`.
  - `skip`, `off`, `on`, and `apply`: download the release, unpack it, and run its `install.ps1 -Update`.
- **Sidebar.** "Update to x.y.z" above Settings. Clicking it shows what changed, with *Update now*, *Later*, *Skip this version* and *Don't check for updates*. Nothing updates without a click.
- **`install.ps1 -Update`.** Replaces Chatdeck's mods, skills and the `team` command; the old ones go to `chatdeck-data/backups/<time>`. Layout, keys and `chatdeck-data` are left alone.
- **Fix.** The task gate split `team send x "…; …"` at the `;` inside the quotes and blocked it.

## Testing
- The check runs against the real repo: no releases yet.
- `install.ps1 -Update` worked in a sandbox (separate `HERDR_APP_HOME` and `HOME`).
- The sidebar note was shown on screen with a fake result.
- `team selftest`: 17 checks pass.
- `herdr-app check` passes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #13 Chatdeck 0.1.1: unpack updates with Expand-Archive on Windows

- State: merged 2026-12-04T21:35:12Z
- Opened: 2026-12-04T21:34:45Z by tdl338
- Branch: release-0.1.1 -> main
- Main commit: 96c5151 2026-12-04T16:35:11-05:00
- Commits in the PR: 1

## Change
- `update.mjs apply` unpacks the release with PowerShell's `Expand-Archive` on Windows, and still uses `tar` elsewhere.
- Version 0.1.1 and a CHANGELOG entry.

## Why
Running the real update to v0.1.0 failed with `tar: Cannot connect to C: resolve failed`. Git's GNU tar was first on PATH, and it reads `C:\…` as a remote host. The update stopped before changing anything.

## Testing
- With the fix, `apply 0.1.0` installed the release: it replaced the files, kept a backup, and Herdr reloaded the mod with no errors.
- `team selftest`: 17 checks pass.
- After the 0.1.1 release, the sidebar note on a 0.1.0 copy is the live test.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #14 Chatdeck 0.1.2: show <placeholders> in chats

- State: merged 2026-12-04T21:37:41Z
- Opened: 2026-12-04T21:37:15Z by tdl338
- Branch: release-0.1.2 -> main
- Main commit: 4ec4ea0 2026-12-04T16:37:39-05:00
- Commits in the PR: 1

## Change
- `lib/chat.js`: `keepAngles()` escapes `<` outside fenced blocks and inline code before Markdown rendering. It applies to team message cards, agent replies and turn summaries. Placeholders such as `<answer>` used to disappear, so a request note showed `team send reviewer "" --re R4`.
- Version 0.1.2 and a CHANGELOG entry.

## Testing
- The helper was checked on sample text: `<answer>` is escaped, and inline code and fenced blocks are unchanged.
- `herdr-app check` passes.
- Not yet seen on screen in a live chat.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #15 Chatdeck 0.1.3: team forms as pages, no default folder

- State: merged 2026-12-04T21:41:00Z
- Opened: 2026-12-04T21:40:32Z by tdl338
- Branch: release-0.1.3 -> main
- Main commit: 4294fc1 2026-12-04T16:40:58-05:00
- Commits in the PR: 1

## Change
- **Pages, not pushdowns.** "Start a team" replaces the whole Coordination panel with a centered form page. "Add a member" takes the team's content area, in place of Graph or Board. The header, tabs, message bar and legend no longer shift under them.
- **No default folder.** A new team's folder must be chosen. The form says "no folder chosen" in amber, with **Choose folder…** and a **Use <current folder>** button. Starting without a folder, a name or a goal shows what's missing. The chosen folder resets after each team. The `team new` command from a terminal is unchanged.
- **Why:** teams were started in the wrong folder because the default was easy to miss.

## Testing
- `herdr-app check` passes.
- Not seen on screen: opening the forms needs a click.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #16 Chatdeck 0.1.4: Check for updates button

- State: merged 2026-12-04T21:45:00Z
- Opened: 2026-12-04T21:44:34Z by tdl338
- Branch: release-0.1.4 -> main
- Main commit: 436a4e8 2026-12-04T16:44:59-05:00
- Commits in the PR: 1

## Change
- **Check for updates** row above Settings. It runs `update.mjs check --force`. A newer release opens its note with *Update now*, *Later* and *Skip this version*; otherwise the row reads "Up to date (x.y.z)", or "Couldn't check: …".
- `check --force` runs even with the daily check off, and leaves it off. A new `available` field ignores skip and off, so a check you asked for shows a release you skipped.
- The update box renders release notes as Markdown. They showed as raw text with `**`.

## Testing
- `check --force` reports latest 0.1.3, nothing newer.
- The row was seen in the sidebar.
- `herdr-app check` passes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #17 Chatdeck 0.1.5: team member full-screen chat

- State: merged 2026-12-04T21:52:35Z
- Opened: 2026-12-04T21:52:07Z by tdl338
- Branch: release-0.1.5 -> main
- Main commit: 6c2e184 2026-12-04T16:52:33-05:00
- Commits in the PR: 1

## Change
- **Full-screen chat for a team member.**
  - A team member runs in a background terminal, not a tab, so `convos()` didn't list it. The page said "No conversation" and showed no controls.
  - `memberConvo()` now gives the top bar a title, the member's team, role, model and effort, and the Chat / Split / Terminal views.
  - Split and Terminal show the member's terminal in the terminal panel with `terminal.show`. The panel goes back to normal when another conversation or Coordination opens.
  - **← Coordination** returns to the team. It shows only on the member's page; a first version left it in place after going back, and that is fixed.
  - Coordination's ⤢ now opens the member through `openConvo`.
- **Commands for scripts.** `chatdeck.open-<terminal>` and `chatdeck.coord`.

## Testing
- On screen with the Trader team's planner: the page showed its title, subtitle and views; Split showed its terminal beside the chat; back to Coordination left no stray button.
- `herdr-app check` passes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #18 Chatdeck 0.1.6: start with a task, task order, member worktrees

- State: merged 2026-12-04T22:07:01Z
- Opened: 2026-12-04T22:06:33Z by tdl338
- Branch: release-0.1.6 -> main
- Main commit: af52a1a 2026-12-04T17:07:00-05:00
- Commits in the PR: 1

## Change
From the Trader team's first hour:
- `team start --task` starts a member with its board task in Doing (no "I need a task" round trip); without one a member waits.
- `team task order` sets the order tasks are taken in.
- `team start --worktree`: each member gets its own git worktree under `.claude/worktrees/`. First use shows Claude Code's trust prompt once.
- Jev reuses only idle members with nothing on the board and the asked role/model; `--new` skips reuse.
- Stopping a member closes its requests; `team requests --close`.
- `team cost` breaks cache writes down by cause.

## Testing
- `team selftest --live`: 23/23 pass.
- `herdr-app check` passes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #19 Chatdeck 0.1.7

- State: merged 2026-12-05T18:00:35Z
- Opened: 2026-12-05T18:00:14Z by tdl338
- Branch: release-0.1.7 -> main
- Main commit: ea984ce 2026-12-05T13:00:34-05:00
- Commits in the PR: 1

Shorter team instructions (`team help <topic>`), `team reload --reason plugins`, point-of-use hints, and hooks in each member's settings: no branch switching in a shared folder, rules and state after a compaction (`team brief`), a once-only Stop nudge, 250k member compaction, and permission rules kept for the person. Self-test: 29/29 including live.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #20 MCP servers one at a time, and ToolSearch for MCP kits

- State: merged 2026-12-07T15:40:57Z
- Opened: 2026-12-07T15:40:26Z by tdl338
- Branch: mcp-servers-per-member -> main
- Main commit: b619864 2026-12-07T10:40:57-05:00
- Commits in the PR: 1

## Why

A Live Meeting Tool member given the `mcp` kit compacted on every turn (511k → 32k, three times in three minutes) while doing almost nothing. Its `--tools` list had no `ToolSearch`, so Claude Code couldn't defer MCP tools and put every definition in the context: 790 tools from every server and connector, about 500k tokens, re-added after each compaction (`toolSearchAbsent: true` in the transcript).

## What changed

- **Pick MCP servers per member, like tools.** `team mcp [--refresh]` lists the servers (from `claude mcp list` in the team's folder, cached a day in `mcp-servers.json`). Give them with `team start … --with mcp:Fireflies,mcp:serena` or `team tools <name> +mcp:Fireflies`; `-mcp:<id>` removes one, `+mcp` still means every server, `-mcp` none. Connector ids are the name without `claude.ai ` (`Acme_Ops`), matched case-insensitively.
- **Narrowing** uses `allowedMcpServers` in the member's existing `--settings` file. Servers by `serverName`, claude.ai connectors by `serverUrl`, plus the project's own `.mcp.json` servers. Found by probing Claude Code 2.1.337: a list with only `serverUrl` entries lets no connector through, so a placeholder `serverName` always goes in (commented in the code).
- **ToolSearch** is in the `mcp` and `artifacts` kits and any kit with a server.
- **Artifacts kit** now gets its `mcp__claude-artifacts__*` tools: they don't load under `--strict-mcp-config` (the builder's original "no pages tools" report), so that kit uses the allowlist instead.
- **`--no-chrome`** for members unless given `mcp:claude-in-chrome` or every server: Claude in Chrome loaded even in lean kits and, without ToolSearch, sent its 20 tool definitions (~70 KB) with every request.
- `team tools <name>` shows the member's servers; help text, header comments and CHANGELOG updated.

## Testing

- `herdr-app check` passes.
- Self-test (`node selftest.mjs`): 29 of 30. Two new checks pass (kit parsing for `mcp:<id>`, `+mcp`, `-mcp`, unknown server; a member's settings file allowlist and ToolSearch, none for a lean member). The failing check, `team start --worktree …`, fails the same way on `main` on macOS (`/var` vs `/private/var` paths); not touched here.
- Live: a Haiku session started with exactly the args and settings this produces for `lean+artifacts+mcp:Fireflies` in the Live Meeting Tool folder loaded only `claude-artifacts`, `claude_ai_Fireflies` and the Easel plugin's tool, deferred (nothing surfaced inline); first request 29k tokens instead of ~500k. Probes also confirmed name/URL matching and that an empty allowlist blocks every server.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #21 Chatdeck 0.1.8

- State: merged 2026-12-07T15:42:31Z
- Opened: 2026-12-07T15:42:07Z by tdl338
- Branch: release-0.1.8 -> main
- Main commit: 29127eb 2026-12-07T10:42:30-05:00
- Commits in the PR: 1

Release 0.1.8: version in mod.json and the CHANGELOG section for #20 (MCP servers one at a time, ToolSearch for MCP kits, artifacts pages tools, --no-chrome for members).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #22 Usage limits: the account's newest, not one session's

- State: merged 2026-12-07T16:03:42Z
- Opened: 2026-12-07T16:03:12Z by tdl338
- Branch: usage-limits-account-wide -> main
- Main commit: 92d33c0 2026-12-07T11:03:42-05:00
- Commits in the PR: 1

Coordination with no member selected showed the first live terminal's own last usage report, which could be days old (5h 0%, week 4% while the account was at 49% and 15%). An idle member's bar had the same problem.

- `latestLimits()` takes each window (5-hour, weekly) from the newest session that reported it.
- `loadStatus()` always uses those, dropping windows that have reset.
- Coordination with no member selected uses them directly.

Testing: `herdr-app check` passes; the reader returns 5h 50% / week 15%, matching live sessions; a selected member's bar showed 5h 49% · week 15%.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #23 Chatdeck 0.1.9

- State: merged 2026-12-07T16:04:49Z
- Opened: 2026-12-07T16:04:28Z by tdl338
- Branch: release-0.1.9 -> main
- Main commit: 9236068 2026-12-07T11:04:48-05:00
- Commits in the PR: 1

Release 0.1.9: version in mod.json and the CHANGELOG section for #22 (usage limits are the account's newest).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #24 Chatdeck 0.1.10: accept or reject short helpers' results

- State: merged 2026-12-07T16:17:41Z
- Opened: 2026-12-07T16:17:10Z by tdl338
- Branch: helper-accept-reject -> main
- Main commit: e3ad6c8 2026-12-07T11:17:40-05:00
- Commits in the PR: 1

## Why

`--helper short` was documented to end "once its result is accepted", but nothing implemented it: `short` only meant the helper died with the lead's terminal. In the Live Meeting Tool team, two short helpers finished and reported within a minute and then stayed alive. A lead reload also killed short helpers mid-task.

## What changed

- A short helper's `task done` puts its task in **Review** and goes to the lead at once (not batched). Its prompt says so.
- `team accept <T id>` (lead or person): done, and the helper is stopped. Also ends a short helper whose task finished before this version.
- `team reject <T id> "<what to fix>"`: back to the same helper's Doing with the reason, so it fixes it in its own context.
- Watchdog: reminds the lead once after 10 minutes in Review, auto-accepts (`--auto`) 30 minutes later.
- Short helpers start with `--outlive-parent`; Jev's reuse skips them.
- Lead rules, `team help helpers`, header comment, CHANGELOG; version 0.1.10 (update check compares numerically, so 0.1.10 > 0.1.9).

## Testing

- `herdr-app check` passes.
- Self-test 31/32: two new checks pass (Review, reject, member can't decide, accept stops the helper, not tied to the lead; watchdog reminder then auto-accept). The failing `team start --worktree` check fails the same way on `main` on macOS (`/var` vs `/private/var`).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #25 Chatdeck 0.1.11: catch members stalled waiting on each other

- State: merged 2026-12-07T20:15:26Z
- Opened: 2026-12-07T20:11:41Z by tdl338
- Branch: team-stalls -> main
- Main commit: d0dea4f 2026-12-07T15:15:26-05:00
- Commits in the PR: 2

Fixes for a team's stalls on 2026-12-07, where members sat waiting on each other and each stall ended only when the person asked the lead what was going on.

**What went wrong**
- The team's watchdog had been running Dec 3 code. It messaged the lead with `--if idle`, which Herdr refuses for a lead whose finished turn shows "done", so all 11 "team idle" nudges were dropped while the log said "nudged the lead".
- The "everyone idle" nudge rarely fires with seven members, so one stalled member went unnoticed: backend sat 57 minutes on T31 and about 70 on T37.
- The end-of-turn check passed any turn that reported something, including one that closed T40 and left T37 untouched in Doing. The board had also auto-started T37 ahead of the lead's order.
- "Stack is up" and "checks passed" handoffs sent as FYIs never woke the member waiting for them (15 and 19 minute stalls).
- stackkit sat 3½ hours at Claude Code's "new MCP servers found in this project" prompt after a kit change (a new worktree, plus `nist` from a parent folder's `.mcp.json`). It had no status, so nothing noticed, and the lead's messages were typed into the prompt.

**Changes**
- Watchdog: a supervisor restarts it on new code when Chatdeck's files change, and `ensureWatchdog` (any team command, `team reload`) replaces one still on older code. Every send is checked; a failed one is logged and retried after 2 minutes.
- Watchdog: a per-member stall check. Idle 10 minutes with a task in Doing, or with an assigned task never taken, gets a reminder (with held FYIs); the lead is told if it neither works nor answers for another 10 minutes.
- Watchdog: a Claude Code member with no status for 3 minutes is reported to the lead as stuck at a startup prompt, with the end of its screen.
- Stop hook: a turn that closed a task while another sits in Doing, unnamed, is asked once to start it. Commands are split at `&&`, `;` and `||` (outside quotes), so `task done T8 && task take T9` doesn't count as reporting on T9.
- `task done` points at a task still in Doing; `task take` warns about a second one; the gate auto-starts in rank order.
- `send --fyi` to a member at rest with a task in Doing is delivered at once.
- Kits with MCP servers write `enabledMcpjsonServers` (the project servers the kit gives) and `disabledMcpjsonServers` (every other server in the `.mcp.json` of the folder and the folders above it). An interactive probe confirmed this removes the prompt and that only the given server loads.

**Testing**
- `herdr-app check` passes.
- Self-test: 37 of 38, including six new checks. The one failure is the existing `team start --worktree` check, which also fails on `main` on macOS.
- On the live teams: a team command replaced the old watchdogs, touching `watchdog.mjs` restarted all four within 20 seconds, and killing a watchdog terminal leaves no process behind.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #26 Chatdeck 0.1.12: long chats render within Herdr's limit, lighter polling

- State: merged 2026-12-08T17:46:11Z
- Opened: 2026-12-08T17:45:35Z by tdl338
- Branch: perf-render-polling -> main
- Main commit: 09c10f9 2026-12-08T12:46:11-05:00
- Commits in the PR: 1

## Why

Team members' chats sometimes showed Herdr's "This view could not be rendered" banner. Herdr stops a render that runs longer than about 50 ms. Reproduced in Herdr's own engine (`herdr-app check` on a copy of the chat with real member transcripts): frontend's and backend's chats were interrupted inside `keepAngles`, the regex split that ran on every message on every frame. Render time was 13–57 ms depending on machine load.

## What changes

- **Chat render**: text work (relay parsing, Markdown escaping) cached by message text and prepared in a task after each reload; `keepAngles` is one `replace` pass (same output on 2,240 real strings); checkpoint filter is linear (same output on 82 transcripts); the latest 12 turns are drawn, with "Show earlier". Renders of the same chats now take ~3–15 ms.
- **Duplicate ids**: turns before the first message after a compaction all had id `start`; now unique.
- **No spinners**: `.spin()` redraws the whole window ~30 fps; replaced with still dots.
- **Polling only what's on screen**: Coordination loads only while shown (and at once when shown again); chat, sidebar history and team badges, and status bar pause while the window is hidden; status bar redraws only on change (and once a minute for the reset countdown).
- **Fewer processes**: team list, team logs (parsed incrementally, shared by sidebar and Coordination) and `readTail` read in-process with Herdr's `fs`. The sidebar checks once per team that its watchdog runs.

## Measured (same machine load, back to back, 45 s each)

| | Chatdeck UI helper launches | Herdr CPU |
|---|---|---|
| 0.1.11 | 63 | 9.1% |
| 0.1.12 | 14 | 5.3% |

## Tests

- `herdr-app check` passes.
- New in-process readers match `team.mjs teams` / `team.mjs log --json` on all four live teams; append, half-written line, rewrite and missing-file cases pass.
- Render harness over all live members' transcripts: no invalid children, no duplicate ids.
- Installed and running in the live window; no errors in `herdr-app status`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #27 Chatdeck 0.1.13: members save memory without asking the lead

- State: merged 2026-12-08T18:26:17Z
- Opened: 2026-12-08T18:25:46Z by tdl338
- Branch: memory-without-task -> main
- Main commit: 4b2e816 2026-12-08T13:26:16-05:00
- Commits in the PR: 1

## Why

After finishing a task, team members often save what they learned to Claude Code's memory folder. With no task in Doing, the task board blocked that and sent the lead "needs a task: it tried to work (Write: project_….md)", so the lead had to answer "no memory file needed" (four times in one day on one team).

## What changes

`taskgate.mjs` allows, without a task and without telling the lead:
- `Write` / `Edit` / `MultiEdit` / `NotebookEdit` inside `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<project>/memory/`;
- Bash/PowerShell commands that mention that folder and only read (`ls`, `cat`, `grep`, `find` without `-delete`/`-exec`…, no redirection or command substitution).

A command that also does anything else (e.g. `cat …/memory/x; rm -rf build`, or `echo … > …/memory/x`) is still stopped as before.

## Tests

Self-test: new check passes (memory write and read-only look allowed, lead not asked; mixed and redirecting commands stopped). 38 of 39 pass; the one failure is the existing `team start --worktree` check on macOS.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #28 Chatdeck 0.1.14: self-test runs leave nothing behind

- State: merged 2026-12-08T18:36:54Z
- Opened: 2026-12-08T18:35:31Z by tdl338
- Branch: selftest-leftovers -> main
- Main commit: 073a2e5 2026-12-08T13:36:53-05:00
- Commits in the PR: 1

## Why

Every self-test run since 0.1.12 left an empty `selftest-…` team in the sidebar. The sidebar's once-per-team watchdog check (0.1.12) started a real watchdog for the self-test's throwaway team while its stand-in members were live. The self-test then removed its terminals and folder, but the watchdog ran on for 10 minutes and wrote `watch-state.json` (and a final log line), bringing the folder back.

## What changes

- `rail.js`: the sidebar no longer starts watchdogs for `selftest-*` teams (the self-test runs without one on purpose, via `CHATDECK_NO_WATCHDOG`).
- `watchdog.mjs`: each loop first checks that the team folder exists; if it was removed (deleted team, self-test cleanup), the watchdog exits at once without writing anything.

## Tests

- New self-test check: a watchdog for a team whose folder is gone exits 0 within seconds and leaves no folder.
- Self-test: 39 of 40 pass (the existing `team start --worktree` failure on macOS); after the run, no `selftest-*` folders, watchdogs or terminals remained.
- Removed the three leftover `selftest-*` folders and two orphaned watchdog terminals from today's runs.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #29 Self-test: worktree check passes on macOS

- State: closed 2026-12-08T20:16:29Z
- Opened: 2026-12-08T18:39:49Z by tdl338
- Branch: fix-worktree-selftest -> main
- Main commit: none (not merged into main)
- Commits in the PR: 1

The `team start --worktree` self-test check failed on macOS only because it compared the member's folder (`/private/var/…`, as git names the worktree) with the expected path as written (`/var/…`, a link to it). It now compares both with links resolved. Test-only change: Chatdeck stores and compares the resolved path already.

Self-test: all 40 checks pass on macOS.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

> **tdl338** commented 2026-12-08T20:16:29Z:
> Included in #31 (Chatdeck 0.1.15).

---

## #30 Permission prompts in the chat show what they're about

- State: closed 2026-12-08T20:16:33Z
- Opened: 2026-12-08T18:43:24Z by tdl338
- Branch: dialog-context -> main
- Main commit: none (not merged into main)
- Commits in the PR: 1

The chat's "The agent needs you" card showed only the prompt's question, so permission requests read just "Do you want to proceed?" with no command or file.

- `parseDialog` also returns `context`: the lines between the prompt's top rule and its question (tool name, command or file, description), dedented, at most 14 lines. Prompts without a rule above them get no context, as before.
- The card shows it under the question in a small monospace box.

Tests: sample screens (plain-rule Bash prompt, boxed edit prompt, a long write prompt cut to 14 lines, and a prompt without a rule) all parse as expected; the card renders in `herdr-app check` with a pending prompt.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

> **tdl338** commented 2026-12-08T20:16:32Z:
> Included in #31 (Chatdeck 0.1.15).

---

## #31 Lighter Chatdeck: helper process, change-only reads, hooks without node, one watchdog

- State: merged 2026-12-08T20:16:25Z
- Opened: 2026-12-08T19:51:20Z by tdl338
- Branch: efficiency -> main
- Main commit: 29f8602 2026-12-08T15:16:24-05:00
- Commits in the PR: 10

## What

Five efficiency changes, built and measured in stages. **This branch also contains #29 (self-test worktree fix) and #30 (permission prompt context)**: merging this one makes those two unnecessary.

1. **The chat reads only what it shows.** It read 40 turns and drew 12 (2.1 MB for a busy member, 37 ms to parse on Herdr's UI thread at every reload). Now the shown turns plus two (0.84 MB, 6 ms); `transcript.mjs` reports `earlier` so "Show earlier" stays and reads more.
2. **Only changes travel.** Items carry change numbers; given what the chat holds, the reader returns only items added or changed (tool results arrive later). Replaying two real growing logs: 933 steps, merged result identical to a full read every time, about 5 KB per update instead of 720 KB.
3. **A long-running helper** (`bin/helper.mjs`, terminal `chatdeck-helper`): supervised, 127.0.0.1 + token in a 0600 file, one copy, restarts on new code (answers "stale" so callers run the new code meanwhile), stops after an hour idle. Conversation reads, past conversations, usage limits and the long-tool-call check run in its worker thread. The mod talks to it over Herdr's `net` API and falls back to the scripts whenever it can't. (Herdr has no working `setTimeout`; request time limits use the caller's `cx.sleep`.)
4. **One watchdog for every team** (`watchdog.mjs --all`, terminal `chatdeck-watch`): one terminal listing per round, each team's tick guarded, empty teams left alone without writing, removed folders stay removed, self-test teams skipped. `ensureWatchdog` retires the per-team watchdogs. 8 processes become 2.
5. **Hooks and the status line through the helper** (`bin/chatdeck-hook`, bash): `taskgate.mjs` and `statusline.mjs` become functions with thin CLI wrappers; the client uses bash's `/dev/tcp` and `read` only (on this Mac, starting even `curl` or `cat` costs as much as node), and falls back to the node script on any failure, stale code, timeout, or input over 16 KB. Only where bash exists; Windows unchanged.

## Measured (this machine, live)

| | Before | After |
|---|---|---|
| Node processes per minute for the UI's reads and the status line | 17 (4 conversation reads, 1 history, 2 `node -e`, 10 status line) | 0 (all through the helper: 61 reads and 131 status updates in about 3 minutes, no fallbacks) |
| Gate hook per tool call | `node taskgate.mjs` | Members started from now on: `chatdeck-hook`, about 20 ms and 7 ms CPU instead of about 70 ms and 40 ms (benchmark of 40 calls). Running members keep `node` until they next start. |
| Resident Chatdeck node processes | 8 (4 watchdogs and supervisors) | 4 (one watchdog, one helper, each with its supervisor) |
| Herdr CPU | 8.8% | 5.7–6.9% (noisy; depends on what's on screen) |

`team.mjs` runs (members' own team commands) are unchanged and depend on what the members do.

Running team members keep their current `node taskgate.mjs` hooks until they next start. The status line switches when `statusLine` in `~/.claude/settings.json` points at `chatdeck-hook statusline` (README).

## Tests

- Self-test: 42 of 42 pass (in an isolated app home and on the live install), including new checks for the shared watchdog and the hook client (same answers through the helper and with `CHATDECK_NO_HELPER`).
- Gate equivalence: 9 cases (blocked without a task, allowed with one, memory write, re-read guard both ways, settings write, lead read-only hook, stop hook JSON, session-start context) give identical exit code, stdout and stderr through the old script, the new script and client + helper; also with the helper stopped and with a dead port.
- Status line: same files and output through the client and the script; falls back on stale code.
- Terminal identity: in real hc terminals, a member with no task asking the lead for one through the client (helper in its own terminal) arrives as from the member, exactly like the script. The client forwards every `HC_*`/`HERDR_*`/`CHATDECK_*` variable and the helper drops its own.
- Live: `selftest --live` (a real Haiku member, 43 of 43): its settings use `bash …/chatdeck-hook gate`, and its tool calls went through the helper.
- The shared watchdog ticks all four live teams (each team's state written within 20 s; no tick failures).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #32 Chatdeck 0.1.16: tools bar and hub, memory guard, self-heal, unhandled log

- State: merged 2026-12-08T23:12:57Z
- Opened: 2026-12-08T23:12:34Z by tdl338
- Branch: feat/memguard -> main
- Main commit: 52930b3 2026-12-08T18:12:56-05:00
- Commits in the PR: 1

- **Self-heal: Chatdeck fixes its own gaps, on a branch you review.** A new tool (card "Self-heal", chip "N to review") reads the unhandled log. It shows what was caught (a graph of the last 24 hours, counts by kind, each item and whether it is open, being fixed, has a branch ready or needed no change) and every `heal/*` branch waiting for you with its commits and test result. A macOS notification tells you when something new is caught, when a fix starts, and when a branch is ready or a fix failed.
  - **How a fix works.** `bin/heal.mjs` makes a git worktree on `heal/<kind>-<key>-<date>` from your Chatdeck repository's current branch and runs `claude -p` there with the item, the saved prompt screens and where the handling lives. It may edit, test and commit as the account in `heal/config.json`; it cannot push, open a PR, delete files or use the web. After the session the tests (`scripts/test-*.mjs`, `herdr-app check`) run again outside it and the result is on the branch's row. A session that changes nothing is recorded as "no change needed"; a failed one leaves no branch. Your checkout, the installed Chatdeck and every remote are never touched: merging and reloading stay yours.
  - **Automatic, with limits.** One session a day, a 6 hour cool-down after a failure, two attempts per item, nothing while memory is below 35% free (the guard's level), only items that recurred 3 times (one sighting is enough for kinds a Claude Code update causes: unknown records, blocks and tools, and prompts it could not read), never `tool-manifest`, and a fix session's own runs are not logged. Buttons: Fix next now, Pause/Resume auto-heal, Dismiss open items. `team heal` does the same from a terminal (`status`, `now`, `pause`, `resume`, `dismiss`, `reopen`, `set key=value`, `clean`).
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

Tests: scripts/test-*.mjs (8, 15, 27, 10) and herdr-app check for both mods pass.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #33 Chatdeck 0.1.17: ignore more Claude Code transcript records and blocks

- State: merged 2026-12-09T18:11:57Z
- Opened: 2026-12-09T18:11:26Z by tdl338
- Branch: heal/roundup-1209 -> main
- Main commit: 9363d81 2026-12-09T13:11:56-05:00
- Commits in the PR: 8

Fixes every open self-heal item on one branch: `api-request`, `tools-used`, `artifact-autoreact-ledger` and `permission-mode` records, and `server_tool_use` and `advisor_tool_result` blocks are now known and ignored instead of logged as unhandled. One commit and one test case per item (`scripts/test-transcript.mjs`); all `scripts/test-*.mjs` pass. Version bumped to 0.1.17.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #34 Chatdeck 0.1.18: System area, fix sessions you can talk to, developer mode

- State: merged 2026-12-09T18:18:55Z
- Opened: 2026-12-09T18:18:26Z by tdl338
- Branch: feat/system-team -> main
- Main commit: 4776880 2026-12-09T13:18:54-05:00
- Commits in the PR: 1

Commits work that was only in the local checkout: a System area in the sidebar holding the Chatdeck system team and self-heal fix sessions you can open and talk to, developer-mode gating (`"developer": true`), `devmode.mjs`, and new `team`/`heal.mjs` commands. See CHANGELOG 0.1.18. All `scripts/test-*.mjs` pass and `herdr-app check` passes. Version bumped to 0.1.18.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #35 Chatdeck 0.1.19: System shows only the team row

- State: merged 2026-12-09T18:25:13Z
- Opened: 2026-12-09T18:24:44Z by tdl338
- Branch: fix/system-no-members -> main
- Main commit: 697f23a 2026-12-09T13:25:12-05:00
- Commits in the PR: 2

The sidebar's System section shows only the Chatdeck team row, like Coordination; open the team to see its members. The header keeps its need-you count and dots. All `scripts/test-*.mjs` and `herdr-app check` pass.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #36 Chatdeck 0.1.20: Resume members modal, more transcript records ignored, self-heal fix

- State: merged 2026-12-09T18:59:38Z
- Opened: 2026-12-09T18:59:07Z by tdl338
- Branch: combined/0.1.20 -> main
- Main commit: 40bb9d9 2026-12-09T13:59:37-05:00
- Commits in the PR: 22

- Resume members opens a window with checkboxes and per-member context (role, model, last active, last task); the buttons no longer show a count.
- 11 more bookkeeping transcript records are known and ignored (pr-link, session-owner, atis-latch, api-request-route, last-prompt, mode, queue-operation, api-request-blob, isolation-latch, api-request-shape, file-history-delta), each with a test.
- Self-heal: a fix session that ends with no commit and no summary is a failed attempt, not 'no change needed'.

All scripts/test-*.mjs and herdr-app check pass. See CHANGELOG 0.1.20.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #37 Release v0.1.21

- State: merged 2026-12-11T16:14:40Z
- Opened: 2026-12-11T16:14:13Z by tdl338
- Branch: combined/0.1.21 -> main
- Main commit: a9f63e5 2026-12-11T11:14:39-05:00
- Commits in the PR: 38

- **The Gate button in the command form no longer resets a command that needs several gates.** The built-in Release command (`push`, `pr`, `release`) showed `none` and a click lost the list; it now shows `push+pr+release` and the button cycles through none, each single gate and the original list.

- **Chat commands, and a Commands button in the reply bar.** A button next to the paperclip (and typing `/cd-`; ours are prefixed so they never clash with Claude Code's own slash commands) lists built-in and your own commands. Built-ins: *Verify this* and *Catch me up* (a prompt goes into the reply box), *Summarise since I left* (the digest card), and *Install this branch* and *Release* (team commands: refused unless the person allowed that kind with `team decided "allow install"` / `"allow release"`, and a dialog shows the exact command before it runs). Your own are files in `chatdeck-data/commands/<id>.json` (`name`, `description`, `kind` prompt or team, `text` or `argv`, `gate`, `needs_confirm`; placeholders `{cwd}`, `{file}`, `{home}`), added, edited and deleted in a form (New command / Manage in the menu). `bin/commands.mjs`, `bin/commandsio.mjs`, `lib/cmds.js`, `scripts/test-commands.mjs`.
- **A message with an attached file is submitted, once.** The `@path` left Claude Code's file menu open, which swallowed the Enter: the text stayed typed in the terminal, and clicking the "Suggested" box (which was that text) typed it again. Now a message ending in an attachment gets a trailing space, "Sending…" lasts until the input box no longer holds the message (Enter is pressed again, up to twice, if it does), one that still will not go is kept in the queue as "typed in the terminal but was not submitted" (Send now presses only Enter), the Suggested box presses only Enter for text Chatdeck just sent, and the same text sent twice within 5 seconds is ignored (`lib/sendguard.js`, `scripts/test-sendguard.mjs`).

- **Smaller models for mechanical work.** Jev's model criteria and effort rubric now name mechanical work (running a named script or command, re-running tests, changelog or version edits, install or verify, renames, formatting): haiku at the lowest effort, with the rule "when unsure, the smaller model for mechanical work and the larger for ambiguous". When Jev is off or unsure, a task that leads with a mechanical verb (run, re-run, bump, rename, format, install, verify ...), is short and asks for no fixing, implementing or judgement gets haiku at low effort instead of the role default (never for the lead or a reviewer); helpers default to low effort. The lead prompt and `team help start` say it. `team jev stats` (and `--json`, and the Developer panel's Jev section) warns when a model has more than 25% of at least 5 tasks sent back or blocked.

- **Coordination fixes.** (a) Work sent with `team send` to a member that has nothing on the board is also put on the board as a task for it (named in the message; `--no-task` for plain information), so the message no longer wakes it to a gate that lets it do nothing; (b) a message that cannot be delivered now fails with a non-zero exit and the reason (it used to say `sent`), `team task add` refuses a stray flag such as a misspelt `--contxt` (it became part of the title) and finds a relative `--context` path from the folder you are in or the team's own folder, saying where it looked; (c) members' git reaches a private repository as the gh account set in `chatdeck-data/config.json` (`gh_user`, or per repository under `repos`) through a credential helper in git's own environment config (`bin/ghcred.mjs`; the token is fetched with `gh auth token --user` when git asks, for github.com only, never stored, and the global gh login is not switched); (d) a member at rest with an empty board is no longer reported to the lead as needing a task: the gate says the board is empty and to wait. Tests: `scripts/test-coord.mjs`.

- **Self-heal risk tiers.** Each fix branch is classified from its diff: **LOW** (only adds names to the lists in `known.mjs`, plus lines in a `scripts/test-*.mjs` and in `CHANGELOG.md`, nothing removed or changed), **HIGH** (touches the gate, rules, heal, team code, install/release, hooks, manifests or CI), **MEDIUM** (anything else). A LOW branch whose tests pass is merged into the local branch `heal/auto` (git plumbing: no checkout is touched, never `main`, never a remote) and its items are handled; MEDIUM and HIGH wait for review as before. `team heal set tier_merge=off` turns the merge off. Installing such a branch with `team install-dev` is OFF by default: `team heal set tier_install=on` (with a narrow one-hour policy for that branch; tests, backup and rollback as for any install-dev). The tier shows on the branch row and in the Developer panel's Self-heal section. Tests: `scripts/test-healtier.mjs`, `scripts/test-heal.mjs`.

- **The Developer panel's Gate section shows approvals.** Prompts in the last 7 days (per task, answered by the person or in the terminal), approval rate, median wait, the gate's outcomes, classes that are candidates for allow rules and classes ever denied, from the same rollup as `team stats approvals`. Counts and normalised classes only; suggestions only.

- **Approvals and denials are tracked.** Every permission prompt that a Chatdeck chat card shows (answered there, or resolved in the terminal; only the terminal the card is showing is seen) and every outcome of the gate's fixed rules is logged to `chatdeck-data/approvals.jsonl` as a normalised class (`git push`, `npm test`; never the command, its arguments, a path or file contents), the outcome, who decided, team, member and time waited. `team stats approvals [--days N] [--team <id>|--all] [--json]` (also shown under `team stats`) rolls up prompts per task, approval rate, median wait, the gate's outcomes, classes always approved (5+ times, never denied) as *candidates* for allow rules, and classes ever denied (never suggested; interpreters, `rm` and `sudo` are never suggested either). Suggestions only: nothing is added to anyone's rules. The rollup is also written to `chatdeck-data/stats/<team or all>/approvals.json` for the Developer panel (the panel itself is in `feat/developer-panel`, not wired here). Tests: `scripts/test-approvals.mjs`.

- **Standing authorizations and better-scoped questions.** `team policy add|list|revoke|propose` keeps narrow, expiring, revocable permissions in `chatdeck-data/policy.json` (a path prefix and/or a branch pattern, a team, conditions `tests-green` / `backup-made`, up to 90 days). The gate reads them after its fixed rules and can only relax `install` and `rm` for a path a policy names; `push`, `pr`, `merge` and `release` are never covered by a policy, and a hand-written one for them is ignored. `team install-dev` accepts a policy for the branch in place of `allow install` (and then does not write the ban back); `--skip-tests` is not covered. Every use is logged (`chatdeck-data/policy-uses.jsonl` and the team log). Only the lead or the person adds one. `team policy propose` prints the first policy (install a tested branch with a backup) as the exact `team ask` to put to the person; nothing is enabled. `team ask` now needs `--options` (two or more), `--default`, `--reversible yes|no` and `--deadline`: after the deadline a reversible question takes its default (the watchdog tells the lead to go ahead and say so), an irreversible one waits and shows as overdue. The lead's prompt says so.

- **`team install-dev <branch>` and `team release <version>`.** `install-dev` runs the branch's tests in a copy of it (no checkout), compares each changed file with the install (new, clean, same, or *differs*, which is refused unless `--force`; `--base` names the branch the install came from), does a dry run with `herdr-app check` in a scratch app home, backs up every file it will replace under `chatdeck-data/backups/<time>-<branch>`, copies (new folders and the executable bit included), runs `herdr-app check` on the install and puts the backup back by itself if anything fails. It needs the person's `allow install` and the ban comes back afterwards; `--dry-run` needs none. `release` bumps `mod.json` and the CHANGELOG heading, commits, pushes, opens the PR, waits for its checks, squash-merges and tags and releases, stopping with a clear message at the step that fails; it needs `allow push`, `allow pr` and `allow release`. `--as <gh user>` takes that account's token for each command from `gh auth token --user` (the global login is never switched). Neither command can be started with no task in Doing.

- Evidence instead of claims: `team check <command...>` runs a check (test, build, grep) and records command, exit code, output tail and the state of the files; `team task done` attaches the git head, the diffstat since the task began, files outside the task's `--context` and the checks run, flagging failing or missing checks, security/data paths and big diffs (kept in an `evidence` field, not in the result). `team verify <T>` re-runs the recorded checks in the member's folder (never ones the gate would ask about) and prints pass/fail and flags. The gate reads `team check` as the command it runs and gives it no no-task pass. Members are told to say "not verified" for what they did not check.

- **`team smoke` and `team help verify`: members can show evidence, not just tests.** `team smoke` copies the mod to a scratch home, runs `herdr-app check`, and renders every part (header, rail, top, chat, status, coord, search, pop, digest, rowmenu, tools, toolpop, hub) in its first frame, reporting errors and what each drew (elements, depth, text); non-zero if any part throws. `team help verify` says what each way of checking shows and what cannot be automated (pixels of a worktree build, clicks, timers, live data, element geometry). `bin/smoke.mjs`, `scripts/test-smoke.mjs`.
- **The efficiency panel is much shorter (developer mode).** The hub card and the popover showed about 70 lines: a block of text, eleven rows, a team list with a second line each, four charts with a big number over each, and a long note. The short view is now one headline line (`All teams · 209 tasks (11 before) · $2.33/task · cheaper`, with `too few tasks` or `no trend yet` as the badge), five rows (cost per task, your time, agent time and the two savings), the markers (one line each, naming the bar they fall in), two charts (cost and your time per task, a caption of the values only) and a one-line footnote on list prices. **More** (a card button, kept in `stats-tool/select.json` beside the team; `statstool.mjs view [more|less]`) adds the median, waiting, questions, Jev fallbacks, rework, reuse, the other two charts, the teams that are too few to judge or have no earlier week, and the longer notes. Estimated from the renderer's constants (not rendered): the hub card about 990 px tall before and about 570 now, the popover about 890 before and about 530 now; `scripts/measure-tool-layout.mjs` prints both and a test keeps the short view under a ceiling. The per-team list and the team switcher ("Next team", "All teams", the `select` command) are gone: the chip, the card and the charts are always the numbers of all teams together, and the headline says how many teams are in (`All 6 teams · ...`); one team at a time stays `team stats --team <id>`. "Mark now" marks every team. The short view is then about 445 px (popover about 355). The chip and its colour are unchanged. Not checked on screen.
- **Efficiency stats for every team, with an all-teams roll-up.** `team stats --team <id>` shows another team and `team stats --all` the roll-up followed by one block per team (each with its own folder for the git figures; two worktrees of one repository count once), then which teams had too few tasks to judge or nothing to compare with. `team stats mark "<label>" --team <id>|--all` marks one team or all, and `compare ... --all` compares the roll-up. Routing now has two baselines side by side: everything on the team's own lead model, and everything on one fixed Opus (`claude-opus-5-5`, the same tokens at its list prices), so a Sonnet lead with Opus workers shows a negative saving against its lead (printed `-$0.50`) and the Opus lead teams stay comparable. The efficiency chip is now the all-teams number (`$2.33/task`), coloured by the trend of only the teams that have 5 or more tasks in both weeks (muted when they did under half of this week's tasks, so a team that is new this week does not make it look cheaper); `team stats compare` prints percentage rows (savings, rework, reuse) as a change in points; the card lists each team with its figure and trend, and "Next team" / "All teams" choose which team the rows and the hub charts show (the framework has no picker, so it cycles); "Mark now" marks the shown team, or every team when all are shown. One parsed-transcript cache per team under `chatdeck-data/stats/<team>/`, counts and ids only; developer mode as before. (The card's team switcher added here was removed again the same day; the card shows all teams.)
- **The approval card's command box no longer overprints long commands.** Each row of the command (and the title, description and command above a permission prompt) keeps its own height instead of being squeezed, so a long line that wraps in the narrow card stays readable; Claude Code's dotted rule between the title and the command is left out of the box.
- **The approval card reads a permission prompt that sits beside a diff, and its buttons stay inside the card.** On a wide terminal Claude Code draws the prompt next to a side-by-side diff; the card mixed the two columns into one question ("...from = m.t } Do you want to proceed?"). It now reads only the column that holds the selector (found from the `│` separators beside it), drops diff rows (line number then `+`/`-`) and, if a line still carries code before it, keeps just the question ("Do you want to…?"). The answer buttons are full-width, one per row, and their text wraps instead of running past the card's edge (also in the digest). `parseDialog` moved to `bin/dialog.mjs` (shared with the toast, which carries its copy), so it is tested.
- **The gate no longer asks before `rm -r` of a temp folder.** `rm -rf $TMPDIR/x`, `${TMPDIR:-/tmp}/x`, `D=$(mktemp -d); ...; rm -rf "$D"` (and a path variable the same command set) are read for what they delete: inside the temp folder, `/tmp` or `/private/tmp` or the worktree they pass, anything else is still put to the person. The temp folder itself and a glob straight under it (`rm -rf /tmp/*`) are asked about too.
- **Efficiency chip, card and charts (developer mode).** A new tool, `tools/stats`, shows the cost per completed task of the last 7 days as a chip (`$0.50/task`), green when it is at least 5% below the 7 days before, amber when 5% above, and dimmed (the "dry run" colour) when either window has fewer than 5 tasks. Its card sets this week beside the week before per task (cost, median, your time, agent time, time waiting for you), with the routing saving, Jev fallback, rework and reuse rates, questions to you and how long they waited (read from `team ask`/`answer`), and the markers; "Mark now" and "Refresh" are its buttons. The hub card adds a bar chart per metric over 8 windows; the chart widget has no marker line, so markers are listed and named under each chart. `bin/statstool.mjs` is the process: it looks only at file sizes and times every few seconds and works the numbers out at most once a minute, from the same `bin/stats.mjs` (and cache) as `team stats`. It sends nothing anywhere and holds counts, money and times only.
- **A Developer button and modal in the sidebar (developer mode only).** Above Settings (also in the folded sidebar): sections for what Chatdeck handles (every known record, block and tool, when it was added, how often it was logged, a filter), what is unhandled (with Dismiss and Reopen), self-heal (status, config, runs, Fix next now, Pause or Resume, Doctor, fixes per day), Jev (on or off, whether a key is present, never the key, last picks, fallback rate), this week's stats, the gate rules and decisions, and the system (version, install path, helper, tools, memory guard, team folders and log files with Reveal and Copy). Each section is read once when shown and again on Refresh (`bin/devinfo.mjs`, JSON; `scripts/test-devinfo.mjs`); read-only except what self-heal's commands already change. Nothing is sent anywhere.
- **`team stats`: cost and time per completed task, over time.** Weekly (or daily, or between-marker) windows of what the team spent and how long people and agents worked, divided by the board tasks completed in the window, so doing more work never looks like saving: cost per task (and its median, with the number of tasks behind it; windows under 5 tasks are marked thin), per 1k changed lines, the cost had everything run on the lead's model (so routing savings show on their own), spend on reading and searching versus editing, rework, reuse and Jev fallback rates; person minutes per task (gaps over 10 minutes count as away), messages and words typed, agent minutes per task, parallelism and time waiting for the person. `team stats mark "<label>"` adds a marker (a Chatdeck version change marks itself), `--since <marker>` starts there, `team stats compare <markerA> <markerB>` puts the period after A beside the period after B. It reads the team log, the board and the members' transcripts, keeps a small cache under `chatdeck-data/stats/<team>/` (counts and ids, no message text) and sends nothing anywhere. The price table moved to `bin/prices.mjs`, shared with `team cost`.
- **The lead's guidance carries the efficiency habits.** In its prompt and `team help start`: no `--new` by default (an idle related member keeps its context), batch related tasks onto one member, exact files and line ranges in `--context` (or a `team scout` file), trust a member's report (diffstat and test result) and spot-check only on a risk signal instead of re-reading every diff and re-running every suite, read-only exploration to haiku, and how to record the person's go-ahead for push, pull request, release, install or `rm -r` (`team decided "allow push"`).
- **`team scout "<topic>"`: one cheap read-only pass for a whole round (opt-in).** The lead starts a short haiku helper (Edit tools denied, told to change nothing else) that writes one file with the files, line ranges, symbols, entry points and gotchas for the topic; later members get it with `--context <file>` instead of each exploring the same code. Use it when two or more members will work in the same unfamiliar area. `team scout list` shows the files; `team help scout` says when to use it.
- **`team start` takes `--context`.** Files (with optional line hints) the new member starts from, as `team send` and `team task add` already did.
- **Self-heal does not fix the same thing twice.** An item that a running fix session, or a fix branch still waiting for review, already covers (it came back after the log was cleared or its state was lost, or was seen again) is attached to that run instead of getting a second session and branch. `heal now` skips it too, and `heal doctor` reports it.
- **The task-board gate has fixed rules.** Every tool call of every member (the lead too) is checked, with no Jev call and no network (`bin/gaterules.mjs`): `git push`, `gh pr create`/`merge`, `gh release` and writes under `~/.config/herdr-app` or `~/.local/bin` are refused unless the person said so, which the lead records with `team decided "allow push"` (kinds: push, pr, release, install, rm, or all; `forbid <kind>` takes it back). `rm -r` of anything outside the member's worktree (and the temp folder) is put to the person as a permission question. Everything else is unchanged.
- **`team jev stats` shows how Jev's picks turned out.** Counts by model and effort, how often the model pick fell back to the role default (and how many of those were low confidence), and per model how its tasks ended, read from the board history: done first time, sent back (rejected), blocked or still open (`--json` for the numbers).
- **Jev's effort score no longer flips at x.5.** 1.48 and 1.52 used to land on different levels; within 0.06 of a half the score now rounds down (the cheaper level) unless Jev's confidence is 0.8 or more.
- **A model choice just under the bar is used when it clearly leads.** At 0.45 or more and at least 0.15 ahead of the runner-up, Jev's favourite is used instead of the role default (it is marked as a lean in the pick's reason).
- **Jev can hand work to an idle member that has a worktree.** `team start --worktree` no longer always makes a new member: an idle worker with its own clean worktree on the same repository can take the task on a new branch there (its earlier branch keeps its commits). Jev's reuse question now also gets each idle member's context size (KB, turns) and how many of the files it changed the new task names, and is told to prefer a new member over one with a large, stale context. Only counts and sizes are sent, no paths or code.
- **Self-heal closes what is already done.** Every cycle (and `team heal doctor`, which runs it now without starting a fix) marks an open item "handled in <version>" when the code already handles it (the known transcript records, blocks and tools now live in `bin/known.mjs`, shared by the reader and self-heal); seen again afterwards it stays open.
- **Squash-merged fix branches are recognised.** A `heal/*` branch counts as landed when it is merged or when the base branch already holds all its changes; its item is handled, its session stopped, its worktree removed and the local branch deleted (never a remote, never one checked out elsewhere).
- **The Self-heal chip and card say what is left.** The chip reads e.g. "3 open, 1 branch to review" or "all clear" instead of one sum, and the item list shows "+N more" instead of cutting at 8.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## #38 Release v0.1.22

- State: merged 2026-12-11T17:04:10Z
- Opened: 2026-12-11T17:03:44Z by tdl338
- Branch: sendfix/quoted-path-transcript -> main
- Main commit: 854db45 2026-12-11T12:04:09-05:00
- Commits in the PR: 5

- **"Sending…" ends for a message with an attached file whose path has spaces.** It is sent as `@"a b.png"` but the transcript keeps `@a b.png`, so it never matched; the quotes are now ignored when comparing (`inTranscript`).
- **No `setTimeout` in the mod.** Herdr has none: the chat threw on every render once a sent message showed in the transcript, and the send flow's wait threw too. Now `cx.timer.after` clears the state and the send wait is `cx.sleep` of the newest live context (`useCx` in `lib/common.js`). `scripts/test-notimers.mjs` fails when `lib/*.js` calls `setTimeout`/`setInterval`.
- **"Sending… waiting for the terminal" no longer stays up after the message was delivered.** The notice ended only when delivery finished in the background, so anything that held that up (the terminal's own wait, a grey suggestion in the input box taken for a draft) left it showing, and the queued messages behind it waiting, for up to 3 minutes, while the agent had already answered. Now a user message in the transcript that came after the send and matches what was sent ends it at once (`inTranscript` in `lib/sendguard.js`, `scripts/test-sendguard.mjs`).
- **The watchdog stops nudging an idle lead over and over.** Each "everyone is idle" nudge starts a lead turn, which ended the idleness and re-armed the next nudge, so a finished team was woken every few minutes. Now the wait doubles after each nudge that led to no board change (todo, doing, review, blocked and done counts unchanged): 5, 10, 20, 40 minutes, at most 1 hour, and a board change starts over. With an empty board, no further nudge comes once `team digest --write` was written after the last nudge and after the last board change. Open tasks still get nudged, with the back-off. `idleNudgeDue` in `bin/teamkit.mjs`, `scripts/test-idlenudge.mjs`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## Issue #3 Add Skills

- State: open, opened 2026-11-30T01:56:27Z by jdlee77

### What you're trying to do

The ability to add skills would be great! 

### What you'd like

_No response_

### Anything else

_No response_

