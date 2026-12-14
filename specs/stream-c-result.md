# Stream C result (T45): gate and log fixes C1-C6

Branch `stream-c`, based on `feat/task-tracking-base`, not pushed.

| Item | What changed | Where | Test |
|---|---|---|---|
| C1 | `2>&1`, `>&2`, `1>&2`, `&>/dev/null`, `2>/dev/null`, `>/dev/null`, `>&-` are not writes; `>& f`, `&>f`, `2>f`, `> f` still are | gaterules.mjs (redirects) | test-gaterules "C1" (old code refused 2>&1 and >&2: reproduced) |
| C2 | `parseDecision`: verb and kinds read at the start, the rest is a note; `allowedKinds` uses it | gaterules.mjs | test-gaterules "C2" |
| C3 | allow/forbid go to decisions.json; log line only for an actual change (`permissions: install allowed`); also for the automatic re-ban after install-dev/release. `team permissions` and the last line of `team board` show `install: standing P1; push, pr, release: closed` | team.mjs (decided, install-dev/release), gaterules.mjs (`permissionsText`, `changedKinds`) | test-permlog.mjs |
| C4 | `nextId` counter in board.json (from the highest id on the board, in the archive and in the log); `team board archive [--older 7d] [--dry-run]`; `team task show <id>` (board, then archive); stats, `after` checks (team task next, watchdog, gate) count archived tasks; a done task an open one comes after is kept | teamkit.mjs (`takeTaskId`, `ensureNextId`, `readArchive`, `findTask`, `archiveDone`, `doneIdsOf`), team.mjs, stats.mjs, devinfo.mjs, watchdog.mjs, taskgate.mjs | test-archive.mjs |
| C5 | idle nudge: back-off repeats (n > 1) are sent without a log line; a board change is a new state and logs again. Back-off unchanged | teamkit.mjs `idleNudgeLogText`, watchdog.mjs `tell` (what = null: no line) | test-idlenudge "C5" |
| C6 | the gate lets a session write chatdeck-data/teams/<own team>/specs and scout (Write/Edit and Bash); other teams, the team's board/decisions/log, `..` tricks, and no team: still refused. `taskgate.mjs` passes `team` to both checkRules calls | gaterules.mjs (`ctx.team`), taskgate.mjs | test-gaterules "C6" (checkRules and through runGate) |

## For stream A (merge notes)
- `addTask` in teamkit.mjs now takes its id from `takeTaskId(id, b)`; A's addTask rewrite should keep that call. `b.nextId` is saved with the board by `saveBoard`.
- `team task show` is minimal (`taskText` in team.mjs); A1 extends it. `--json` prints the raw task plus `archived`.
- Archived tasks are whole task records plus `archivedAt` in `board-archive.jsonl`.

## Decisions I made (the spec left them open)
- C3 "lead status line": I read it as the lead's view of the team, so permissions are the last line of `team board` and a `team permissions` command. Not put in the Herdr status bar (lib/status.js) nor in the compaction block (B9 owns that). Easy to move.
- A permission decision still sends the lead its FYI (it records decisions in the spec); only the log line is reduced.
- `team board archive` without --older archives every done task (except the ones an open task comes after).

## Not verified
- `bin/selftest.mjs` (needs live Herdr terminals, and it runs the installed copy, not this branch).
- The watchdog `tell` path that skips the log line (only `idleNudgeLogText` is unit-tested), a real watchdog run.
- The re-ban log line after `release` (tested through install-dev only).
- The board UI (lib/coord.js) on a board.json that has `nextId` (team smoke renders with no real board).
- C6 against the installed gate: the installed Chatdeck still refuses chatdeck-data/teams/chatdeck/ until this is installed.
