# Code map: task data flow (scout, T44)

Read-only map of how a task moves through Chatdeck's team board. Line numbers are as of branch fix/heal-visibility; use them as hints.

## Where the data lives
- `chatdeck-data/teams/<team>/board.json` — the board: `{ tasks: [...] }`. Each task: `id` (T<n>), `title`, `notes`, `status` (todo | doing | review | blocked | done), `owner`, `after`, `rank`, `created`, `updated`, `history` (last 30 entries).
- `chatdeck-data/teams/<team>/log.jsonl` — append-only team log; every board change writes a `kind: 'task'` line.
- `chatdeck-data/teams/<team>/checks/` — `team check` records (command, exit code, tail) that `task done` and `team verify` read.
- Root of data: `~/.config/herdr-app/` (HERDR_APP_HOME overrides).

## Core helpers — mods/chatdeck/bin/teamkit.mjs
- `boardOf(id)` (l.109): read board.json, default `{tasks: []}`.
- `saveBoard(id, b)` (l.110): write the whole file. No lock; every writer does read-modify-write.
- `addTask(id, t, by)` (l.111-115): new id = max existing n + 1 (ids are NOT stored as a counter; deleting the highest task makes its id reusable — see C4 in the spec). Status always `todo`; the caller moves it to doing.
- `changeTask(id, tid, patch, by, what)` (l.116-121): case-insensitive id match; merges patch, appends to history, saves.
- `orderTasks` (l.124-131): sets `rank` (lead's order); `byRank` (l.122-123) sorts by rank, then id number.
- `nextTaskFor(id, name)` (l.133-137): the next `todo` task that is unblocked (`after` is done), own first, then unowned.
- `appendLog` / `readLog` (l.37-38): log.jsonl append/read.

## Writers — mods/chatdeck/bin/team.mjs (the `team` CLI)
- `log()` (l.103-106): appends to log.jsonl.
- `team task add` — `cmd === 'board'` / `sub === 'add'` (l.~995-1030): members may add tasks only for themselves (goes straight to their Doing). `--context` files are folded into `notes` via `contextBlock`.
- `team start ... --task` (l.892-937): reuses an existing `T<id>` or creates one; on a failed start it removes the task it just created (l.937 — writes board.json directly, bypassing `saveBoard`).
- `team task next | take | done | move | assign | remove` (l.1086-1133):
  - `take` (l.1092): sets `doing` for the caller.
  - `done` (l.1099+): short helpers go to `review` (lead accepts/rejects); others go to `done`; attaches `team check` evidence.
  - `move` (l.1131) and `assign` (l.1132) call `changeTask`.
  - `remove` (l.1133) writes board.json directly (no `saveBoard`) and logs a line.
- `team board` (l.~1045): prints by status, or `--json` raw.
- `team task order` → `orderTasks`.
- Message-as-task: `team send` to a member with nothing on the board creates a task (see `team send` help; `--no-task` disables).

## Readers
- **Gate** — mods/chatdeck/bin/taskgate.mjs (PreToolUse hook, runs for every member but the lead):
  - l.62 on `stop`: members with a `doing` task that did not finish it get asked once to run `task done` or say what blocks it.
  - l.206: a member with no non-done task may act only when a Doing exists or the work came from the person directly (then the board records it as a task). Reads `boardOf` on each hook call.
- **Watchdog** — mods/chatdeck/bin/watchdog.mjs: l.220 and l.236 (open tasks, board state), l.280 (tasks now), l.328 (review tasks). Sends the idle nudge for a Doing task.
- **Coordinator (UI)** — mods/chatdeck/lib/coord.js l.74: `rj("board.json", …)` reloads the board on each `load()`; the team log is read via `teamLog` (lib/common.js l.678-700), which reads only appended bytes and keeps the last 5000 entries.
- **Selftest** — mods/chatdeck/bin/selftest.mjs reads board.json directly (l.129, 227, 266, 301, 365, 392, 439, 520, 523, 547).

## Gaps observed (for whoever works on this)
1. No file lock on board.json: concurrent `team` commands and the gate can read-modify-write over each other. `remove` (team.mjs l.1133) and `start --task` rollback (l.937) skip `saveBoard`, so they also skip any future hook added there.
2. `addTask` derives the next id from the current max; removing the highest task allows its id to be reissued, while log/history still refer to the old one.
3. The UI reads board.json with its own parser (coord.js l.74), not `boardOf`, so a schema change in teamkit has to be made in two places.
