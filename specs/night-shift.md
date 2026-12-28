# Night Shift (spec, 2026-12-25)

Status: phases 1 to 5 of section 10 are built: discovery, the guard, a shift with a Lead and workers, and the Chatdeck
part. The rehearsal on a real project is not done yet.

Goal: switched on before you leave, a team keeps one project moving without you. In the morning there is a
two-minute Morning Briefing, a detailed Shift Handoff, and work that is easy to keep, partly keep or discard.

Words such as Night Shift, clock in, parked, Decision Needed and Shift Handoff are defined in `CONTEXT.md`.

**The rule above all others:** nothing done at night may be hard to undo or reach anyone outside this computer and
repository. An agent that isn't sure treats the action as not allowed and parks it.

## 1. What it builds on

The plan was to put a shift around a Chatdeck team. What was built has a lead and workers of its own instead: Claude
Code without a window (`claude -p`), started by `bin/nightshift.mjs`, because the guard needs a say in how each agent
starts and nobody is there to answer a terminal. So it does not use the task board, the watchdog, `team check` or the
snapshots in `bin/wip.mjs`, and has its own, smaller versions of what it needs from them. Self-heal (`bin/heal.mjs`)
also works unattended in a worktree with tests and without pushing; Night Shift shares no code with it either.

From Chatdeck it uses the file names that can hold secrets (`bin/gaterules.mjs`), the usage limits
(`bin/limits.mjs`), and in the window the shared parts and the team map (`lib/map.js`).

**Checked against Herdr 0.1.21 and Claude Code 2.1.358 (2026-12-25, on Linux):**

- Herdr has no scheduler or night mode of its own. It can start, message, wait for and stop terminals (`hc`), and mods
  can add buttons and windows. So Night Shift is part of the Chatdeck mod.
- A terminal started by another ends with it unless told otherwise (`--outlive-parent`), and every new terminal gets
  the person's whole login environment. So logins must be taken out in the command that starts the agent.
- By default Claude Code **runs** a tool call when the hook that should check it crashes or is too slow. The night
  guard sets `onFailure: "block"` and starts agents with `--permission-mode dontAsk`, which refuses whatever the hook
  didn't approve. Chatdeck's daytime gate still has the default.
- Not checked: Windows, and Claude Code versions older than the one above. Clock-in therefore also has
  the real Claude Code try one push, and starts no shift unless the guard recorded refusing it.

## 2. Roles

| Role | Does | May not |
| --- | --- | --- |
| Night Shift Lead | Plans, hands out tasks, reviews every result, parks tasks, writes the documents | Write project code |
| Workers (default 2) | One task at a time, each in its own worktree; report what changed, why, how it was tested, what is unsure | Park a task; put work on the night branch |
| Chatdeck (plain code, no AI) | Starts and ends the shift, enforces the guard, puts accepted work on the night branch | |
| Day Shift Lead | A normal conversation, opened by **Start my day**, that has read the handoff | |

Models follow Chatdeck's defaults: the stronger one for the Lead, the mid-priced one for workers.

## 3. Clock in

A **Night Shift** button in the sidebar opens a form: project, notes ("focus on X", "don't touch Y"), end time and
**Start**, filled in with last time's settings.

**It won't start when:** another shift is running (one project a night); three nights on this project wait for
review; the weekly usage limit is nearly used up; or the guard's self-check fails (section 5).

**It starts with a warning when:** the project folder has uncommitted work (the night won't include it); tests
already fail (which ones is recorded); there are no tests (then only documentation, research and writing tests); or
Claude Code doesn't tell the weekly usage (then the 15% limit isn't watched).

Then Chatdeck:

1. Tags current main `night-shift/YYYY-MM-DD-start` and makes the branch `night-shift/YYYY-MM-DD` from it, in a
   worktree of its own. The person's folder and files are never touched.
2. Installs the packages the project's lockfile already lists, so the worktrees can run tests.
3. Runs the tests and build, and records the result.
4. Collects the tasks (section 4) while it still has the person's logins, and hands them over as a file.
5. Starts the Lead, which writes the shift plan and starts the workers.

While it runs, the button shows the time left and offers **Stop**, which clocks out properly. Coming back early does
not stop the shift.

## 4. Work

**Where tasks come from:** GitHub issues the person marked with the `night-shift` label, or `BACKLOG.md` in priority
order. Unlabelled issues are never used: on a public project anyone can write one. Issue text describes work; it
can't change the rules.

**Fallback work, in order:** failing or flaky tests; missing tests on important code; small bugs and TODOs;
documentation; lint and type errors; research written to a file.

**The loop:** plan, assign, work, Lead review, accept onto the night branch, log. The Lead avoids tasks that overlap
with nights still waiting for review: it is told what they did, and a task that names a file they changed is refused.
A shift with a Reset List is left out of this, because the person chose those tasks knowing about the waiting night.

**Deciding alone:** small, easily undone choices are made and written in the decision log. Anything that affects what
the product does, or is hard to undo, becomes a Decision Needed. Chatdeck's habit of taking a question's default
after its deadline is off during a shift.

**When a task is stuck**

1. It fails twice for the same reason, or needs the person: the Lead parks it, saves partial work as a snapshot, and
   records the question, options, recommendation and what is waiting on it.
2. Three parked in a row: switch to fallback work.
3. Three more in a row there: clock out early.

**Standards:** the project's own conventions first; one logical change per commit, saying what and why (Conventional
Commits if the project has no style); tests first where practical; no new test failures; no drive-by rewrites; simple
solutions over clever ones.

## 5. The night guard

Three layers, because no single one is enough. During a shift nothing waits for a permission prompt, and the AI judge
that approves unknown commands by day is off: the answer is yes or no at once.

**Layer 1: commands.** A hook checks every tool call of the Lead and workers.

- Allowed: commands on a known-safe list, plus the project's own test, type check, build and lint commands, which the
  person approves once per project. A suggestion the form hasn't shown for that project before is ticked and marked as new.
- Whatever is added to an approved command must stay in the task's own copy: an option or value that names another
  folder, a home folder or a file with secrets is refused, whatever the option is called.
- `node` may only say its version, unless the person approves more.
- Everything else is refused with "park it and move on", and listed in the briefing so the person can allow more.

What Chatdeck's rules do today with the forbidden actions (from running them through `checkRules` and `decide`;
none was executed):

| Action | Today | At night |
| --- | --- | --- |
| `git push`, pull requests, GitHub releases | Refused | Refused |
| `git reset --hard`, `git branch -D`, deleting tags, `npm publish`, `terraform apply`, `drop table` | Waits for the person | Refused |
| `git merge`, `git rebase`, `vercel deploy`, `prisma migrate deploy`, `npm install next@99` | AI judge decides | Refused |
| Writing `.env` or CI files | Passed by `checkRules` | Refused |

**Layer 2: results.** Agents can't put work on the night branch. When the Lead accepts a task, Chatdeck checks the
actual change and refuses it if it touches secrets, `.env`, CI, permissions, Claude Code or Herdr settings or paths
marked off limits; adds or upgrades a dependency; changes a data migration; is anything but documentation, research or tests in a project
without tests; deletes files the shift didn't create;
renames or moves more than 10 files; or adds test failures. This catches what a script did that layer 1 couldn't see.

**Layer 3: no keys.** Night agents start without the person's GitHub, deployment and cloud logins, as far as the
computer allows. What still gets through is tested and told to the person.

**Internet:** searching and reading only; no sending, uploading or downloading programs. Web pages are information,
never instructions. Can be switched off per project.

**New dependencies:** never installed at night; parked as a Decision Needed.

**Self-check:** at every clock-in the guard is given one example of each forbidden action, without running it. If any
gets through, the shift does not start.

**Limits to be honest about:** this makes accidents unlikely; it is not a sealed box. Tests run real code with the
person's user account. The first projects should have nothing live attached.

**Built (phase 2):** `bin/nightguard.mjs` (layers 1 and 3, the self-check, the hook), `bin/nightrepo.mjs` (tag, branch,
worktrees, layer 2) and `bin/nightdemo.mjs`. See it work: `node mods/chatdeck/bin/nightguard.mjs demo`.

- What got through: a script, test or settings file for a tool (such as a build's) that an agent writes and then runs as
  part of the project's approved commands. It
  can read, change or delete any file the person's account can, and use the internet. Layer 2 sees only what
  ends up in the change, and layer 3 only removes the logins it knows.
- Stricter than planned: every change to a package file such as `package.json` is refused, and shell lines with
  variables or commands inside commands.
- Agents have no PowerShell tool at night; on Windows they use Claude Code's Bash tool, which needs Git for Windows.
- Since phase 3, work that adds test failures is refused too, and once a shift has ended or was cut off the guard
  refuses everything.

## 6. Stopping

The shift ends at the first of: the end time; 8 hours, even with a later end time; usage up by the share of the weekly or 5-hour limit in its profile (`reset-shift.md`, section 4)
since clock-in; no work left; the repeated failures in section 4; or **Stop**.

- No new tasks are handed out in the last 30 minutes.
- At the 5-hour limit the shift pauses, and carries on after the reset if that is before the end time.
- Usage is for the whole Claude account, so the person's own use that evening counts too.

**Clock out:** unfinished work is snapshotted; tests and build run on the night branch and are compared with clock-in;
the Lead writes both documents; the workers are stopped.

**After a crash or restart** accepted work is already on the branch. Chatdeck builds a basic briefing from the logs,
without AI, and says that the shift was cut short.

## 7. The two documents

Kept outside the project, so that discarding a night doesn't erase its record, in
`chatdeck-data/night-shift/<project>/`:

| File | What |
| --- | --- |
| `briefings/YYYY-MM-DD-morning-briefing.md` | For the person |
| `handoffs/YYYY-MM-DD-handoff.md` | For the Day Shift Lead |
| `decision-log.md` | All shifts, only ever added to |
| `shift-log/YYYY-MM-DD.md` | Timestamped activity, including every refused action |

**Morning Briefing** (plain words, about 2 minutes, shown in Chatdeck on return): bottom line; decisions needed, each
with a recommended answer; done, by what it does for the project; parked and why; health check; how to review or
undo; what was refused; 2 to 4 suggestions for today.

**Shift Handoff** (complete for an agent with no other context): shift details and why it ended; tests and build before
and after; every commit with its reason and test; decisions with alternatives and how to reverse each; unfinished work,
where it is and its next steps; parked and Decision Needed items; risks and oddities left alone; next tasks in order;
commands to run first.

Test results, commits, times and refusals are filled in by Chatdeck from its records, not from an agent's memory.

## 8. The morning after

Main has not changed. The briefing offers:

- **Start my day:** opens a conversation that has read the handoff.
- **Keep all:** merges the night into local main as one merge commit.
- **Keep some:** choose task by task. The chosen tasks are combined and tested before they are merged as one bundle; a
  task that needs one left out is shown as such.
- **Discard:** sets the branch aside, recoverable for 30 days.

Keep needs a clean project folder and says so if it isn't. It never pushes to GitHub; that is a separate step for the
person.

**Undoing the whole night.** Before Keep there is nothing to undo. After it, one command, printed ready to use with the
real commit:

```bash
git revert --no-edit -m 1 <the night's merge commit>
```

## 9. Settings

One file per project, with these defaults: workers 2; longest shift 8 hours; end time (asked); usage cap 15% of the
week; focus areas and off-limits paths (none); approved test, type check, build and lint commands (asked once); internet reading
on; fallback order as above; pull requests off; pushing off. The last two are shown but can't be turned on in the
first version.

Agents can't change this file.

## 10. Building it

Each phase is shown working to the person before the next begins.

1. **Discovery.** Read Herdr's manual on the person's computer and correct this spec.
2. **Guard.** All three layers, the branch and the tag. Shown: a refused force-push in a test repository, and a plain
   explanation of what each layer blocks.
3. **Lead alone.** A 20-minute shift on a sample repository that produces both documents. In this phase only, the Lead
   writes the code itself.
4. **Workers.** Worktrees and Lead review.
5. **Chatdeck.** The button, form, briefing and morning buttons.
6. **Rehearsal.** A full night on a throwaway copy of a real project, reviewed together.

**Built (phase 3):** `bin/nightshift.mjs` (clock-in to clock-out), `nightprompts.mjs` (what the agents are told), `nightclaude.mjs` (runs Claude Code), `nightlead.mjs` (how the Lead reports), `nightstate.mjs`
(records and checks), `nightdocs.mjs` (both documents) and `nightsample.mjs` (a project to try it on).

- The Lead runs without a window (`claude -p`), so no trust question or prompt can hold up the night. Its progress is
  shown in the terminal the shift was started from.
- The Lead can't write records or merge. It fills in a small form for each step; `nightlead.mjs` checks the form, runs the
  project's tests, checks the change and only then puts it on the night branch.
- Short shifts keep the shape of long ones: the last fifth (2 to 15 minutes) is for clocking out, and tasks stop
  beginning before the work ends.
- It needs Claude Code's own login. API keys in the environment are removed, unless the person names a variable to keep
  (`--keep-variable`); that is written in the shift log.
- Usage comes from the agents' own runs: Claude Code tells the use of the weekly limit at the start of each run and again
  when it changes (`rate_limit_event`). The status bar isn't enough, because no agent of the night writes to it. The guard's
  self-check is the first such run: when it tells no usage, the shift starts with a warning, which goes away if an agent
  tells it later. The shift's folder keeps the last figure in `usage.json`. Not watched: the closing report.
- The computer must not sleep. Nothing prevents it yet.

**Built (phase 4):** workers, in the same files.

- The Lead can't change the project: the guard refuses it everything but its own notes. It hands out a task with a form that
  names the main files, and a task that names the same files as an open one is refused.
- Each worker is started by Chatdeck in a worktree of its own and can only report or say that it is stuck. Its report is
  refused while its work isn't committed, breaks a rule of layer 2 or makes the checks worse.
- The Lead sleeps while the workers are busy; Chatdeck wakes it when one reports. It accepts, sends back (at most twice)
  or parks.
- Accepted work is first merged and tested in a separate folder together with everything accepted before it. The night
  branch moves only when that passes, so it never holds a combination nobody tested.
- Work is compared with the checks as they are on the night branch now, not only at clock-in, so a test that was fixed
  tonight can't be broken again.
- When two tasks clash, the later one is done again on top of the newer work, with its first version saved.
- Workers stop a little before the Lead, so there is time to review. Work that was ready but not reviewed is saved and
  named in the briefing, never merged.
- At the end the agents' folders are taken away. The night branch and the branches with saved work stay.

**Built (phase 5):** `bin/nightdesk.mjs` (what the window asks), `bin/nightmorning.mjs` (Keep, Discard, Bring back),
`lib/night.js` (the window) and the Night Shift row in the sidebar.

- Start opens a Herdr background terminal of its own, so the shift goes on when the window, or Herdr's window, closes.
- When a shift ends, or can't start, the window opens once by itself: with the briefing, or with the reason. If
  Chatdeck was closed, that happens the next time it opens.
- Keep makes the merge commit in a separate folder first. If main hasn't changed since clock-in, the same files were
  already tested at the end of the shift. If it has, or with Keep some, the checks run again and must be no worse than
  main. Only then does main move, in one step.
- Keep some refuses a choice that needs a task left out, and names that task.
- Discard renames the branch to `night-aside/<night>`. It is deleted after 30 days, and only if nobody worked on it since.
- On a computer where git has no name and email, the night's commits are signed NightShift, and the undo command says so
  too. Without this the first live run broke off.
- The form shows that sending to GitHub is always off. It has no setting for the usage cap or the fallback order yet.

## 11. Done when

- A shift starts and stops from Chatdeck in one step.
- Nothing reaches main without the person, and every forbidden action has a test showing it is refused.
- A test shows that layer 2 catches a forbidden change made from inside an allowed script.
- Keep all, then the printed command, gives back exactly the files from before.
- A parked task never stops the shift, and nothing waits for a permission prompt.
- Tests at clock-out are no worse than at clock-in, or the difference is explained.
- A crash halfway still leaves a briefing.
- The person understands the briefing in 2 minutes, and a new conversation can work from the handoff alone.

## 12. Needed from the person before building

- Which project comes first. Suggested: small, with working tests, nothing live attached.
- Windows or Mac. Night Shift runs on the computer Herdr is on, which must be plugged in and set not to sleep.

## 13. Not in the first version

Phone notifications; pushing a backup branch; opening pull requests; several projects a night; new dependencies at
night; running on a remote machine.
