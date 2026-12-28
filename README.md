# Chatdeck

A chat-first layout for [Herdr](https://herdr.dev). Claude Code conversations read like a chat app instead of a terminal:

- **Sidebar:** your spaces and conversations, including ended ones, which you can resume, rename, hide, archive or delete from the right-click menu.
- **Views:** Chat, Split (chat beside the terminal) or Terminal.
- **Chat:** finished turns fold into one-line summaries, and compactions show as a single line you can open.
- **Night Shift:** a team works on one project while you're away and leaves you a briefing. You choose what to keep.
- **Reports:** what Claude used per week and project, whether Night Shift was worth it, and a budget per project.
- **Phone page:** see from your phone what is working, what needs you and the Morning Briefings. Behind a PIN. If you allow it, you can also read what your agents say, answer a team's questions, or control your agents.
- **Copy:** a button on every code block, reply and tool step, and one for the terminal's text.
- **Status bar:** model, context and usage limits.
- **Coordination:** teams of agents (a lead plus workers), with a "While you were away" digest. Members work from a shared task board, the lead collects questions only you can answer, and a watchdog keeps the team moving through idle stretches and usage limits.

![A Chatdeck team in Coordination: the lead in the middle, workers around it, and the messages between them](preview.png)

**New here? Follow [Getting started](docs/GETTING-STARTED.md):** it takes you from nothing installed to your first conversation, step by step.

## What it needs

- Herdr (herdr-app with herdr-core, `hc`, on PATH)
- Claude Code
- Node.js 18+ on PATH: the mod runs its helper scripts in `mods/chatdeck/bin` with `node`.
- Optional:
  - Jev (`TYPESAFE_API_KEY` in the environment), for teams. See [Running without Jev](#running-without-jev): everything works without it.
  - The [Frugal](https://github.com/tdl338/frugal) Claude Code plugin, for the Frugal readout in the status bar (`/plugin install frugal --marketplace tdl338/frugal`). Without it, that part stays empty.

What it touches:
- It runs programs: `node`, `hc` and `git`, and `claude`, `gh` and `tailscale` for the parts that need them.
- It reads Claude Code's logs in `~/.claude/projects`.
- It keeps its own state in `~/.config/herdr-app/chatdeck-data`.
- Deleting a conversation moves its log to `chatdeck-data/trash` rather than erasing it.
- Chatdeck itself uses the network once a day to ask GitHub whether there is a newer release (you can turn that off; see Updates). Other network use is off until you switch it on or set a key. [SECURITY.md](SECURITY.md) lists all of it.

## Install

New to this? [Getting started](docs/GETTING-STARTED.md) has a complete path for each system. With Herdr, Claude Code, Node.js and Git already there:

**Windows** (PowerShell)

```powershell
git clone https://github.com/tdl338/chatdeck "$HOME\chatdeck"
```

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\chatdeck\install.ps1"
```

**Mac** (Apple chip) **and Linux**

```bash
git clone https://github.com/tdl338/chatdeck ~/chatdeck
```

```bash
sh ~/chatdeck/install.sh
```

Then switch to the layout with **ctrl-shift-l** (Mac: **cmd-shift-l**). The setup opens for your system: press **Start**, pick a project folder, and your first conversation opens. The installers never overwrite existing files.

<details>
<summary>By hand instead</summary>

1. Copy `layouts/chatdeck.json` and `layouts/chatdeck.svg` to `~/.config/herdr-app/layouts/`.
2. Copy `mods/chatdeck` and `mods/chatdeck-toast` to `~/.config/herdr-app/mods/`.
3. Copy `claude/skills/*` to `~/.claude/skills/`, and `bin/team` (and `bin/team.cmd` on Windows) to a folder on PATH, for example `~/.local/bin`. These are only needed for Coordination teams.
4. Merge `keys.json` into `~/.config/herdr-app/keys.json`, adding the `layout:chatdeck` section.
5. Point Claude Code's status line at Chatdeck's bridge in `~/.claude/settings.json`, replacing any status line you already have. On a Mac and Linux:
   ```json
   "statusLine": { "type": "command", "command": "bash \"~/.config/herdr-app/mods/chatdeck/bin/chatdeck-hook\" statusline", "padding": 0 }
   ```
   `chatdeck-hook` hands the status to Chatdeck's helper, which is already running, instead of starting node each time; it runs the script itself when the helper isn't there. On Windows:
   ```json
   "statusLine": { "type": "command", "command": "node \"~/.config/herdr-app/mods/chatdeck/bin/statusline.mjs\"", "padding": 0 }
   ```
   Use the full path to your home folder in place of `~`.
6. Run `herdr-app check ~/.config/herdr-app/mods/chatdeck`, then switch to the layout (or run `herdr-app do layout.switch --name chatdeck`).

</details>

The status line bridge prints nothing, so the status moves to Chatdeck's bar. Set `CHATDECK_STATUSLINE_TEXT=1` to keep a short line in the terminal too.

## Running without Jev

Jev is an optional judge that Coordination teams use to pick each member's model and effort and to route messages. Chatdeck uses it only when `TYPESAFE_API_KEY` is set. To turn it off while a key is set, set `CHATDECK_JEV=off` before starting Herdr.

Without Jev:

- **Models and effort:** the lead chooses them for each worker with `--model` and `--effort` (its prompt tells it to). Otherwise a default by role applies:

  | Role | Model | Effort |
  | --- | --- | --- |
  | lead | opus | high |
  | implementer | sonnet | medium |
  | reviewer | sonnet | high |
  | tester, writer, helper | haiku | medium |

  In the Add member form, pick Model and Effort yourself, or leave them on **Auto** for that default. A member's chat header says where its settings came from: (Jev), (set by you) or (default).
- **Messages between workers** go through the lead, which relays them. `team send <name> "..." --direct` sends a plain fact straight to the member.
- **Idle workers** aren't reused automatically. The lead is told to check `team ls` and hand new work to a free worker itself.
- **Status bar:** without the Frugal plugin, the first line shows the session's effort. Click it to change the level.

No request to Jev leaves your machine when it is off.

## Keys

| Key | Action |
| --- | --- |
| ctrl-shift-k | search all chats |
| ctrl-alt-1 / 2 / 3 | Chat, Split or Terminal view |
| ctrl-shift-b | toggle the sidebar |
| ctrl-shift-j | toggle the panel |

## Night Shift

Click **Night Shift** in the sidebar, choose a project and an end time, and press **Start**. A lead and its workers go through the project's `BACKLOG.md` (or its to-do notes and open problems) on a separate copy. They can't send anything to GitHub, install packages, deploy or touch passwords; anything that needs you is parked as a question.

Leave the computer on, plugged in and awake ([how to set Windows](#keep-the-computer-awake-let-the-monitor-turn-off)). You can close Chatdeck; the shift goes on. **Stop** in the same place ends it early and still writes the briefing.

When it ends, the **Morning Briefing** opens with your choices:

- **Start my day** opens a conversation that has read the night's notes.
- **Keep all** or **Keep some** tests the work together with your project, then adds it to your main branch on this computer.
- **Discard** sets it aside. **Bring back** returns it for 30 days.

After keeping, the briefing shows one command that takes the whole night out again. It uses your Claude allowance: a shift stops after the share of your weekly limit that its profile allows, 15% to begin with. If it can't read your usage, it says so when it starts, and only the end time and **Stop** end it.

**Profiles** are named sets of choices for how a shift runs: workers, longest time, how much of your weekly and 5-hour limits it may use, internet, and standing notes. Pick one in the start form; the **Profiles** button there lets you change, copy and add them. Three come with Chatdeck: Overnight, After reset and Light. The commands a team may run are still approved per project.

**Reset Lists** prepare work before you run out. When you've used 80% of your 5-hour limit (you can change that), a card asks whether the conversations should write down tasks for later: at most 5 small ones per project. You take out what you don't want, answer their questions and approve the list; then a shift works through exactly that list. With **After the reset**, the shift starts by itself 5 minutes after your limit resets; a notice lets you wait or cancel. You can also open **Reset Lists** in the Night Shift window at any time.

**Several projects:** tick more than one in Reset Lists and one team works on them one after another, in the order you choose, sharing one end time and the same limits. When those are used up, the rest doesn't start and its list is kept. Each project has its own Morning Briefing.

**Night View** shows the agents at work on a dark screen you can dim: press **Night View** in the Night Shift window, or the eye beside Night Shift in the sidebar, while a shift runs. Move the mouse for the brightness slider and Close. After 2 minutes without the mouse (or 1, 5 or 10) it goes black, so nothing burns into the screen; move the mouse to look again. It dims Chatdeck's window, not the monitor, and doesn't keep the computer awake.

### Keep the computer awake, let the monitor turn off

Do this once before your first Night Shift. When the monitor is off the team keeps working; when the computer sleeps, the shift stops. For plugged in:

| | Turn the monitor off after 5 or 10 minutes | Never let the computer sleep |
| --- | --- | --- |
| Windows | **Settings > System > Power & battery** (or **Power**): turn my screen off after | The same page: sleep and hibernate on **Never** |
| Mac | **System Settings > Lock Screen** | **Battery > Options** (MacBook) or **Energy**: prevent automatic sleeping when the display is off |
| Linux (GNOME) | **Settings > Power**: Screen Blank | The same page: Automatic Suspend off for Plugged In |

In a virtual machine, keep the computer that runs it awake as well. On a laptop, keep the charger in and the lid open. Let the screen turn off by itself: the power button can put the whole computer to sleep. **Keep the computer awake…** in the Night Shift form shows the same for your system, reads what it is set to now, and opens the settings. The form warns you when the computer would go to sleep.

## Phone page

A page for your own phone with the status of your spaces and teams, the Night Shift and the last 12 Morning Briefings. It is off until you choose a PIN under **Phone page** in the sidebar, and it needs [Tailscale](https://tailscale.com/download) on both devices. [How to switch it on](docs/GETTING-STARTED.md#look-in-from-your-phone).

- **At first it only shows.** On the computer you choose what else it may do: read what team members say, answer a team's questions, or **Full control**: write to any agent, send it files and photos, stop it, give the permissions it asks for, change its model, start and stop teams and Night Shifts, and keep or discard a night. With Full control, whoever has your unlocked phone and the PIN can do what you can do on that computer.
- **Who gets in:** the server listens on this computer only. Tailscale Serve passes it on to your own network, and only the account that set it up is let in, with the PIN. Chatdeck never uses Funnel, which would make it public.
- **Teams:** tap one for its map: who is in it, how each is doing, the title of each one's task and how many messages went between them.
- **What it leaves out**, unless you allow more: messages, code, paths and conversation titles. The exceptions are the briefings and what a team asks you: they are shown as written.
- **It ends with Chatdeck:** when Herdr closes, sharing stops within a minute, also after a crash.

The PIN protects the page, not the computer: a program running under your account can read the same records without it. The details are in [the spec](specs/phone-page.md).

## Copying code and text

- **In the chat:** each code block has its own **Copy**, and **Copy reply** under a reply copies all of it. An opened step has **Copy command** (or **Copy file**, **Copy new text**) and **Copy output**.
- **From anywhere:** **Copy** beside Chat / Split / Terminal lists the recent code blocks, the last reply, the whole conversation and the terminal's text. It is in the command palette too, and above a member's chat in Coordination.
- **Part of a terminal:** hold Shift and drag.

Long text the chat cuts short is copied in full.

## Keeping the sidebar to what you're working on

- **Hide** (right-click a conversation, space or team) is for "not now". Nothing stops: running agents carry on, and still use your usage limits. Hidden things are listed under **Hidden (N)** at the bottom of the sidebar; right-click one and choose **Show in sidebar** to bring it back. A hidden agent that needs you comes back until you've answered it, and starting or resuming work in something hidden shows it again for good.
- **Archive** is for "done". A running conversation is stopped first; you can resume it later from **Archived (N)** in its space.
- **Clean up** (the broom next to Spaces, or a space's right-click menu) archives several at once: it lists ended conversations untouched for 7 days or more (or 1, or 30), you untick what to keep, and **Undo** takes it back.

None of these deletes anything, and search still finds everything.

## Matt Pocock's skills (optional)

[His skills](https://github.com/mattpocock/skills) for Claude Code cover grilling a plan, writing specs, test-driven development and code review. They are a third-party plugin that updates itself. To add them, click **Skills** at the bottom of the sidebar and press **Install** under **Suggested**.

The same window shows what you have: turn a plugin on or off, update it or remove it, or search Anthropic's official list for others. A new plugin starts switched off, so you can see what's inside before you turn it on.

## Micro tools

A row under the title shows small tools that watch something, one chip each; a chip opens its card, and **Go to hub** opens a page of
all of them in place of the chat (**Back to chat** returns). Chatdeck ships the memory guard (macOS, needs python3), which stops a
runaway agent command before it freezes the machine. Write your own with a status file and a `tool.json`: see
`mods/chatdeck/tools/README.md`. The bar and the hub need the newer `layouts/chatdeck.json` (copy it again; updates never replace
your layout). With an older layout the worst tool shows in the status bar and the hub opens as a popup.

The **Dashboard** is the first row in the sidebar: one page with a health bar (watchdog, tools, usage limits), a map of which teams wait on you and for what, and a box at the bottom: type to filter the map, or press Enter to ask in a new chat that starts with your question and what the page shows. Its badge counts what needs you; click the badge to go to the next one. It needs the newer `layouts/chatdeck.json` too; with an older layout it opens as a popup.

**Self-heal** is the second tool, for people who work on Chatdeck itself: it and the **System** sidebar area are hidden unless developer mode is on (`team dev on`). Chatdeck logs what it doesn't recognise (`team unhandled`); self-heal turns that into fixes. Its card
shows what was caught, what is being fixed, and the `heal/*` branches waiting for review. A fix is an interactive Claude Code session (a member of the Chatdeck team, under **System** in the sidebar) in a git worktree on its
own branch: you can watch it, answer it and ask for changes. It tests, and stops there: it never pushes, merges or touches your checkout or the installed Chatdeck. Automatic fixes are
limited (up to 3 sessions a day, one working at a time, cool-down after a failure, not under memory pressure). A session takes up to 10 open items of the same kind together, so a backlog (say, 17 unknown record types) is one branch to review, not a fix a day. Pause automatic fixes from the card or `team heal pause`. Settings:
`team heal set max_per_day=2`, `team heal set batch_size=5` (see `DEFAULTS` in `mods/chatdeck/bin/heal.mjs`).

## Updates

Chatdeck has a version, and each version is a tagged release on GitHub. Once a day it checks for a newer release; when there is one, **Update to x.y.z** appears at the bottom of the sidebar. Click it to see what changed, then choose **Update now**, **Later** or **Skip this version**. Nothing is installed without your click.

- **Update now** runs that release's own installer (`installfiles.mjs`, on every system). It replaces Chatdeck's own files and keeps the old ones in `chatdeck-data/backups`. Your teams, history, settings, layout and keys stay as they are.
- From a terminal: `node ~/.config/herdr-app/mods/chatdeck/bin/update.mjs check --force`, then `... apply`.
- **Don't check for updates** in the same box turns the check off; `update.mjs on` turns it back on. The check is one request to GitHub's public API and sends nothing about you or your work.

Releasing (maintainers): move the Unreleased notes in CHANGELOG.md under `## x.y.z (date)`, set `version` in `mods/chatdeck/mod.json`, merge to main, then run `node scripts/release.mjs`.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Fonts

Chatdeck ships Geist SemiBold and Bold (`mods/chatdeck/fonts`) so that semibold and bold text render: the Geist Herdr bundles has one weight. They are © The Geist Project Authors, under the SIL Open Font License 1.1 (`mods/chatdeck/fonts/OFL.txt`).

## Remove

Delete the files you copied: the layout and both mods, the skills and the `team` shims. Undo the status line change, and optionally delete `~/.config/herdr-app/chatdeck-data`.
