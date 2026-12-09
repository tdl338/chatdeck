# Chatdeck tools

A tool is a small program that watches something (memory, a build lock, Docker, disk) and tells Chatdeck about it. Chatdeck shows
every tool as a **chip** in the tools bar under the title, a **card** in the popover that chip opens, and a card in the **hub**.
Nothing in Chatdeck knows what a tool does: a tool is a process, a status file and a manifest.

```
your process --writes--> chatdeck-data/<tool>/status.json --read by--> Chatdeck --draws--> chip, card, hub card
                                                                     tool.json says how
```

Chatdeck ships its own tools in `mods/chatdeck/tools/<id>/tool.json` (memguard is the first). Yours go in
`~/.config/herdr-app/chatdeck-data/tools/<id>/tool.json`; a tool with the same id replaces the shipped one.

## The status file

JSON, written by the tool every second or two (write to a temp file and rename, so a reader never sees half of it). Mode 0600 if it
holds command lines or paths.

| key | |
|---|---|
| `at` | **required.** Epoch seconds of the last write: the heartbeat. Older than `stale_after_s` and the tool shows as stopped. |
| `code` | optional. Epoch milliseconds of the tool's own script. Chatdeck restarts a tool whose `code` differs from `code_file`'s modified time. |
| anything else | yours. The manifest points into it with paths such as `level`, `procs`, `pressure.kill_below`. |

## The manifest (`tool.json`)

```json
{
  "id": "memguard",
  "title": "Memory guard",
  "status": "memguard/status.json",
  "stale_after_s": 15,
  "platforms": ["darwin"],
  "run": ["python3", "{mod}/bin/memguard.py"],
  "terminal": "chatdeck-memguard",
  "code_file": "{mod}/bin/memguard.py",
  "chip": { "label": "Memory", "value": "level", "format": "{value}% free", "round": 5 },
  "state": [
    { "when": "level <= pressure.kill_below", "is": "bad" },
    { "when": "level <= pressure.warn_below", "is": "warn" },
    { "when": "dry_run", "is": "dry-run" }
  ],
  "sections": [
    { "type": "meter", "label": "Memory in use", "value": "100 - level", "note": "{level}% available" },
    { "type": "bars", "title": "Can be stopped", "list": "procs", "where": "class", "name": "{name} · {pid}",
      "value": "gb", "max": "cap", "format": "{value} of {max} GB", "limit": 6, "empty": "Nothing is near its cap." },
    { "type": "events", "title": "Recent", "list": "kills", "limit": 6, "time": "t",
      "title_text": "Stopped {name}", "title_dry": "Would stop {name}", "dry": "dry_run", "detail": "{reason}", "value": "{gb} GB" }
  ],
  "actions": [
    { "label": "Switch to dry run", "when": "!dry_run", "run": ["python3", "{mod}/bin/memguard.py", "--set", "dry_run=true"] },
    { "label": "Enforce again", "when": "dry_run", "run": ["python3", "{mod}/bin/memguard.py", "--set", "dry_run=false"] }
  ]
}
```

| field | meaning |
|---|---|
| `id` | `a-z`, `0-9`, `-`, 1 to 23 characters. It names the tool's files and its terminal (`chatdeck-<id>`). |
| `status` | status file path, relative to `chatdeck-data`. It must stay inside it. |
| `stale_after_s` | heartbeat limit (default 15). |
| `platforms` | `process.platform` values the tool supports (`darwin`, `linux`, `win32`). Omit for all. Elsewhere the tool is simply absent. |
| `run` | optional: how Chatdeck starts the tool, as a terminal. The first word must be a command on the PATH. Chatdeck restarts it when it stops, goes silent or its `code` changes. Omit it for a tool something else runs. |
| `terminal` | optional terminal name, 1 to 32 characters of `a-z 0-9 - _` (default `chatdeck-<id>`). |
| `chip` | `label` (the small line), `value` (an expression), `format` (`{value}` is replaced), `round` (round the value to a multiple, so the bar doesn't redraw for every point). |
| `state` | rules in order; the first whose `when` is true gives the state. None true: `ok`. |
| `sections` | what the card shows, top to bottom; see below. Each may have a `when` expression, a `side` (`left` or `right`, used by wide cards) and `popover: false` to keep it out of the small card. A list section with nothing to show and no `empty` message is left out. |
| `actions` | buttons. Chatdeck runs exactly the listed `run` after a confirmation. |
| `developer` | `true` hides the tool unless developer mode is on (`team dev on`). For tools about working on Chatdeck itself. |
| `wide` | `true` gives the tool a double-width card in the hub, in two columns: sections with `"side": "right"` go in the second column, the rest in the first. The popover is always one column. |

### Sections

| `type` | fields |
|---|---|
| `meter` | `label`, `value` (0 to 100), `note` (template) |
| `bars` | `title`, `list` (a path to an array), `where` (keep items where true), `name` (template), `value`, `max` (expressions on the item), `format`, `limit` (the hub shows this many, then "+N more"), `popover_limit` (the small card shows fewer), `empty` |
| `events` | `title`, `list`, `limit`, `popover_limit`, `time` (epoch-seconds path), `tone` (a path to `ok`, `warn`, `bad` or `muted` colouring the row's title; without it titles are red), `title_text`, `title_dry` + `dry` (used when `dry` is true), `detail`, `value` (templates), `empty` |
| `rows` | `title`, `rows`: `[{ "k": "Running", "v": "{holder}" }]` |
| `text` | `text` (template) |
| `chart` | `title`, `history` (a path to an array of numbers, oldest first, at most 200 kept), `min`, `max` (default 0 to 100), `headline` (`value`, `format`, `label`: the big number above the graph), `bands` (`[{ "at": "pressure.kill_below", "state": "bad" }]`: a point at or below `at` is drawn in that state's colour), `caption` |

### Expressions and templates

Expressions are a small language, not JavaScript: numbers, `true`/`false`/`null`, `"strings"`, paths (`pressure.warn_below`,
`procs[0].gb`), `! - * / + - < <= > >= == != && ||` and parentheses. A missing path is `null`, and a comparison with `null` is false.
Templates replace `{path}` with the value at that path (inside a list item, the item's own keys).

### States

`ok`, `warn`, `bad`, `dry-run` (the tool is only recording), and two Chatdeck sets itself: `stale` (heartbeat missed) and `off`
(no status file yet). The bar sorts worst first: `bad`, `stale`, `warn`, `dry-run`, `ok`. `off` tools stay out of the bar and show
dimmed in the hub.

## Trust

The manifest is the only source of what runs. A status file can fill in text and numbers; it can never choose a command. In `run`
and `code_file` only `{mod}` (Chatdeck's mod folder) and `{tool}` (the tool's own folder) are replaced, nothing from a status file.
Paths may not contain `..`. Chatdeck runs a tool's `run` and its actions with your permissions, so install only tools you trust.
