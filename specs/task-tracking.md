# Task tracking and resumability (spec, 2026-12-11)

Asked by the person: all 10 task-tracking fixes, with a heavy focus on resumability:
no work progress is lost on an error, a usage limit, a crash or a stop, and everything
picks up as close as possible to where it left off.

This file lives in the repo on branch `feat/task-tracking-base` (main b62681d + this
spec). All streams branch from that branch. The gate refused writing it to the team
folder (see C6), so the repo is its home until `team spec add` exists.

Shared code map: specs/task-data-flow.md (read it first; written by the scout).

## Rules for all streams

- Branch from local `feat/task-tracking-base`. Never fetch or push. Never work in the
  main checkout (the main checkout has stale edits on fix/heal-visibility).
- Commit to your branch after every working step (tests passing or not; a message like
  `wip: A1 fields` is fine), so a limit or crash loses at most one step. Before you end
  a turn, commit.
- Old data keeps working: every new field is optional. A copy of today's board
  (~/.config/herdr-app/chatdeck-data/teams/chatdeck/board.json, ~44 tasks) must load,
  list, render and accept new tasks unchanged. The installed watchdog and hooks read
  board.json too.
- Task ids come from a stored counter (board.json `nextId`, initialised from the
  highest id ever seen, including archived ones), never from max(id)+1: removing or
  archiving tasks must never cause an id to be reused. (Today: T42 was removed, and the
  next task got T42 again.)
- No setTimeout/setInterval in lib/*.js (Herdr has none: cx.timer.after / cx.sleep;
  scripts/test-notimers.mjs enforces it). Node-only tests are not proof for lib/ code:
  run `team smoke` too.
- Tests run with HERDR_APP_HOME set to a temp folder, never the real team folder.
- Run the suites through `team check` so `team verify` has a record.
- CHANGELOG under Unreleased. Help texts (`team help <topic>`) and the lead and member
  prompts updated where behaviour changes.

## Stream A: the task record (fixes 1, 2, 3, 5, 7, 8). First.

A1 Structured task. Fields: `title` (refused over 80 chars, with a hint to use
   --brief), `brief` (any length), `done_when` (list of checks; an item may be a
   command), `context` (list of {path, lines}; each path checked at add time, as today),
   `spec` (path of a spec file), `request` (id of the person's ask, A4), `after`.
   CLI: `team task add "<title>" --brief "..." --done-when "a|b|c" --spec <file>
   --request <id> --after T<n> --for <m> --context ...`, `team task edit T<n> ...`,
   `team task show T<n>` (everything, readable). Unknown flags stay refused, and `--help`
   anywhere prints help and never creates a task (today `task add "x" --help` created
   a task titled "x --help").
A2 Specs live in the team folder. `team spec add <name> [--from <file>]` copies or
   creates chatdeck-data/teams/<id>/specs/<name>.md (written by team.mjs, so the gate
   is not involved); `--spec` accepts a name or path and refuses a path under a temp
   folder (/tmp, /private/tmp, /var/folders) with a hint to `team spec add`. The
   member's start/task message includes the spec path. Move this file there with
   `team spec add task-tracking --from specs/task-tracking.md` once it exists.
A3 Work sent to a member lands on the board. `team send <member> "<work>"` already
   creates a task for a member with an empty board; extend it: when the member has a
   task in doing, the text is appended to that task's notes (time, sender) unless
   --fyi or --no-task. Nothing a member is told to do exists only in a message.
A4 Requests. `team request add "<the person's ask, verbatim>"` gives `A<n>`; tasks link
   with --request; `team request list` and `team board --request A3` show progress per
   ask (tasks by status and stage). Do not clash with the existing R<n> requests
   (`team send --expect`): pick a distinct name in code, e.g. `asks`.
A5 Dependencies. `--after T<n>` is honoured by `team task next`, task handout at start,
   and the watchdog (a task whose `after` is not done is not handed out or nagged about).
   `team task order` keeps working. The board shows "after T12".
A6 Structured done. `team task done T<n> "<one line>" [--commit <sha>] [--files a,b]
   [--tests "<what ran>: <result>"] [--unverified "<what>"] [--risks "<what>"]`;
   stored as `done: {summary, commit, files, tests, unverified, risks}`; the report to
   the lead prints them as fixed lines. `result` keeps the one-line summary for old
   readers; the history entry no longer copies the whole result.
A7 Verify reads it. `team verify T<n>` counts a member's recorded tests (`--tests` or
   `team check`) as checks; flags only missing tests, unverified items and risks. The
   current "no team check -> FAIL" false alarm goes away.
A8 Board UI (lib/coord.js): short title, stage (B6), after, request, and a details view
   with brief, done_when, progress (B1) and the done fields. `team smoke` renders it.

done_when for A: unit tests for each item; an old board.json copy loads unchanged; id
counter test (add, remove, add: no reuse); team smoke passes; team check recorded.

## Stream B: resumability (fixes 4, 6 and the person's focus). On top of A.

B1 Plan and checkpoints. `team task plan T<n> "step 1|step 2|..."` stores steps;
   `team task progress T<n> "<what is done>" [--next "<next step>"] [--step 2]` appends
   {at, done, next, step, commit: HEAD of the member's worktree, dirty}. Member prompt:
   plan first, checkpoint after each step. The watchdog reminds a member that has worked
   15 minutes, or committed, since its last checkpoint.
B2 Snapshots of uncommitted work that never touch the branch, the index or the shared
   git stash: `git stash create` (plus untracked files through a temporary index) then
   `git update-ref refs/chatdeck/wip/<team>/<task>/<n> <sha>`. Taken automatically when
   a member's turn ends with a dirty tree, when it stops on a limit or error, on
   `team stop`, and when a limit is near (B5). `team task wip T<n>` lists them;
   `team task restore T<n> [--snapshot <n>]` applies one (refuses over a dirty tree
   unless --force, which snapshots first). Keep the last 10 per task.
B3 Stopped members can be resumed. Reproduce: `team stop nudge-fix`, then
   `team resume nudge-fix` said "nobody to resume" and `team task add --for nudge-fix`
   said "no member named". Fix: a stopped member keeps its record (name, session id,
   worktree, branch, tasks) as ended; `team resume <name>` reopens its own conversation
   in its own worktree; task add --for an ended member says how to resume it.
B4 Handoff. `team task handoff T<n> [<member>|--new <name>]`: the member gets the same
   worktree and branch (not a new one) and a resume brief built from the task: title,
   brief, done_when, spec, plan with ticks, last 5 checkpoints, commits since base with
   diffstat, newest snapshot (restored if the tree is clean), last result and messages.
   `team resume` uses the same brief when the old conversation is gone.
B5 Limits and errors. At 95% or more of the 5-hour use, the watchdog asks each working
   member once to checkpoint and snapshots its tree. After the reset, and after a turn
   ends on an API error or crash (backoff 1, 2, 4, 8 min, at most 4 tries, then tell the
   lead), the "carry on" message quotes the task's last checkpoint and next step.
B6 Stages after done. Task `stage`: done -> installed -> released, plus `branch`,
   `base`, `commits`. `team install-dev` records what it installed in
   chatdeck-data/installed.json {branch, commit, base, at, backup} and marks done tasks
   whose commits are in it as installed; `team release` marks them released (version,
   PR). `team install-dev` without --base uses installed.json, so no more manual
   installed-state rebuilds. `team board --stage installed` = installed, not released.
B7 Restarts. On start the watchdog finds tasks in doing whose owner's session is gone
   (Herdr or Chatdeck restarted, crash): marks them interrupted, snapshots the worktree,
   and tells the lead the resume command (with `team heal set auto_resume on`, resumes
   them itself).
B8 Interrupted commands. `team release` and `team install-dev` journal each step
   (chatdeck-data/journal/<cmd>-<id>.json); rerunning (or --resume) continues after the
   last finished step: a release stopped after push resumes at PR; after merge, at tag.
   install-dev keeps its automatic rollback.
B9 Lead state survives compaction. The SessionStart/compaction hook prints, besides
   board counts: open asks (A4) with their tasks, tasks interrupted or in review, what
   is installed but not released (B6), open questions to the person, active policies.

B10 Closing idle members by judgement, not a timer (after B2 and B3, so closing loses
   nothing: snapshot, ended record, conversation and worktree kept, team resume).
   (a) Hard keeps, in code: a task in doing/review/blocked, a dirty tree, commits in no
       install or merge, a request it owes, an open question to the person, or a lead
       keep: `team keep <member> "<why>" [--until T<n>|<time>]` (lapses on the
       condition). Never a candidate while any holds.
   (b) Score, in code: relevance = overlap of the files/areas it worked on with pending
       tasks, open asks (A4) and remaining spec items (reuse Jev's overlap); keep cost
       = memory (more weight when the memory guard says tight) and clutter; resume cost
       = its context size once the prompt cache has expired; idle time is one input,
       not the rule.
   (c) Decision: clear keeps and clear closes are settled in code (no tokens). Unclear
       ones go to the lead as ONE batched watchdog line ("Close candidates: <member>
       (idle 3h, last T10, nothing pending touches lib/coord.js; resumable). Keep any
       with team keep; the rest close in 30 min."). Coordination shows the countdown
       with a Keep button; the person's choice always wins.
   (d) Closing: snapshot (B2), ended record (B3). When new work matches a closed
       member's area, Jev offers resuming it instead of starting a fresh one.
   (e) Regret tracking: a closed member resumed within a few hours counts as a regret;
       `team jev stats` shows the regret rate so the scores can be tuned on evidence.

done_when for B: a kill test in scripts/: a fake member on a task makes a commit and an
uncommitted edit, checkpoints, is stopped; resume and handoff both get the branch, the
uncommitted edit and the next step in the brief. Snapshot test proves branch, index and
`git stash list` unchanged. Journal test: a release stopped after push resumes at PR
(fake gh and git). Old board loads. team smoke passes. team check recorded.

## Stream C: gate and log (fixes 9, 10). Independent, starts now.

C1 Redirects are not writes: `2>&1`, `>&2`, `1>&2`, `&>/dev/null`, `2>/dev/null`,
   `>/dev/null`. Today `node -e '...' 2>&1` was refused as "writes to &1 in the
   installed Chatdeck". Gate tests for each form.
C2 `team decided "allow install (any explanation)"` counts as allow install: the kind is
   parsed at the start and the rest kept as a note (today D38 with an explanation did
   not count). Same for forbid and every kind.
C3 Permission changes out of the log: allow/forbid and the automatic re-bans go to
   decisions.json only; the log gets one line per actual change of state, and the lead
   status line shows current permissions ("install: standing P1; push, pr, release:
   closed").
C4 Archive done tasks: `team board archive [--older 7d]` moves done tasks (released
   ones once B6 lands) to board-archive.jsonl; ids never reused (the stored counter: if
   C lands before A, C adds it and A uses it); `team task show` and history still find
   archived tasks.
C5 Watchdog noise: one log line per idle state change, not per nudge (keep the 0.1.22
   back-off).
C6 The gate lets a team session write its own team's data folders that hold documents,
   not code: chatdeck-data/teams/<own team>/specs/ and scout/. Everything else under
   ~/.config/herdr-app stays guarded. (Today the lead could not write a spec there.)

done_when for C: gate tests for each redirect form, decided with a note, and the specs
path (own team allowed, other team refused); archive test (archive, add, ids unique,
show finds archived); team check recorded.

## Stream D: code history ("who changed what, and why"). Parallel with A and C.

The person's requirement: structural and automatic. Agents write nothing and spend no
extra tokens; nothing in git notes or plain-text files. Captured in code by the hooks
Chatdeck already injects (team.mjs ~397-432: PreToolUse '*', SessionStart, Stop), handed
to the helper process (bin/helper*.mjs), which is the only writer of one SQLite database.

D1 Database. chatdeck-data/provenance.db with node:sqlite (built into Node 25; silence
   the ExperimentalWarning; keep every sqlite call in one module, bin/provdb.mjs, so an
   API change touches one file). Versioned schema with migrations. Tables (ids and
   relations; free text only for the person's words and the agent's own words):
   requests(id, session, at, text, origin person|lead|watchdog|member),
   sessions(id, team, member, model, effort, worktree, branch, transcript, started),
   tool_calls(id = tool_use_id, session, request, task, at, tool, command),
   hunks(id, tool_call, file, old_start, old_lines, new_start, new_lines, old_text,
         new_text, fingerprint), symbols(hunk, path e.g. "chat.js › Chat.render", kind),
   reasons(tool_call, text), commits(sha, branch, at), hunk_commits(hunk, commit),
   releases(version, pr, squash_sha, at). Indexes on file, symbol path, task, session.
D2 Capture. PostToolUse hook for Edit, Write, MultiEdit, NotebookEdit: take the
   structured patch Claude Code gives (tool_response: filePath, structuredPatch,
   originalFile, userModified) into tool_calls + hunks. Bash: compare the worktree's
   `git status --porcelain` and diff before (PreToolUse) and after (PostToolUse); record
   changed hunks as tool "shell" with the command. UserPromptSubmit (or the transcript
   record's origin) for requests. The hook only hands the event to the helper and
   returns; parsing, diffing and writing happen in the helper, off the agent's path.
   Must add no noticeable latency to a tool call; measure it.
D3 Reasons. The helper reads the session transcript and stores, per tool call, the
   assistant text (and thinking summary if present) just before that tool_use id,
   clipped to ~600 chars. Copied because Claude Code deletes old transcripts.
D4 Symbols and fingerprints. Map each hunk to its enclosing function/method/class with
   tree-sitter (WebAssembly build, vendored grammars for JS/TS first; files in other
   languages get no symbol, still get hunks). Fingerprint each added line (normalised
   line + neighbours; skip trivial lines like "}" or blank) so attribution survives
   rebase, cherry-pick and GitHub squash merge. If tree-sitter wasm cannot run in the
   helper, say so with the reason before choosing anything else.
D5 Commits and releases (after B6). On commit (seen by the Stop hook or the watchdog)
   link hunks to commits by fingerprint; install-dev and release add installs and
   releases (version, PR, squash sha).
D6 Query. `team why <file>[:line[-line]]`, `team why <file>#<Symbol.path>`,
   `team why --task T<n> | --session <id> | --request <id>`: per hunk the member,
   session, model, time, task and title, the person's request verbatim, the reason,
   commit/PR/release. No record: fall back to git blame and say so. Task details in
   Coordination list the symbols a task changed with their reasons (lib/: no setTimeout,
   team smoke). Agents are not told to run it on every edit (no extra tokens); help
   text mentions it.

done_when for D: a test session replays a recorded transcript fixture (Edit, Write,
shell edit, user prompt) through the hook path into a temp HERDR_APP_HOME; team why on a
changed line and on a symbol returns the right request, reason and session; a squash of
the branch keeps the attribution via fingerprints; hook latency measured and reported;
old installs without the db keep working (db created on first use); team check recorded.

## Order and integration

C from the start, in parallel. A first; B on A's branch. D in parallel (D5 after B6,
task/request links after A). One member merges A, B, C and D at
the end (conflicts in team.mjs likely: keep both sides), runs every suite, team smoke
and the kill test; the lead installs it (standing policy P1). No release without the
person saying so.
