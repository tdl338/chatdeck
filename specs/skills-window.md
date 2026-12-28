# Skills window (spec)

See, add, switch off and remove Claude Code plugins from inside Chatdeck. Agreed 2026-12-26.

Claude Code already has a plugin list and the commands; Chatdeck only puts a window on them (`claude plugin list | install |
details | enable | disable | update | uninstall`, with `--json` where there is one). There is no marketplace of our own.

## What it does

- **Where:** a Skills row at the bottom of the sidebar, above Settings.
- **Installed (first):** each plugin with on/off, Update and Remove, and one plain line on its cost ("Adds a little to every
  conversation"; the number of tokens on hover). Below it, single skills already in the skills folder, Chatdeck's own four
  included: shown only, without buttons.
- **Twice:** a plugin can also come from the person's Claude account. Claude Code uses one copy, theirs first. The other is shown as "Not
  used". Switching off or removing the first one brings the account's copy in, and the window says so.
- **By where it comes from:** the person's own: everything. From their Claude account: on/off only. Set by an organization, or for one
  project only: shown, no buttons.
- **What's inside** is about the installed version. `claude plugin details <id>` describes the newest one on the list, so the installed folder is read too
  (`--plugin-dir`); if the versions differ, the higher number of programs and connections is shown.
- **Update** says so when the new version starts more by itself, or connects to more, than the old one.
- **Suggested:** Matt Pocock's skills, `frontend-design`, `skill-creator`. Read before they are suggested; one that is installed leaves this list.
- **Search:** the official list only (`claude-plugins-official`). A result shows the name, the description, where it comes from, and
  how many people installed it when the list says so (311 of 313 did on 2026-12-26). `claude plugin
  list --available` also returns a much wider directory (`anthropic-plugin-directory`, 7,360 entries): left out. Other places: PowerShell, as today.
- **Installing:** it is installed and switched off at once, because Claude Code shows what is inside only after an install. Then
  the window says what is in it: "27 skills. Nothing starts by itself. No connections." and offers **Turn on** or **Remove**. A plugin
  with hooks (programs that start by themselves), servers or connections gets a plain warning first. If switching it off fails,
  it is removed again. What it brings along is switched off too. Between installing and switching off there is about a second in which a new
  conversation could load it. A plugin that asks to run a command of its own to install is not installed; the window says why.
- **When it counts:** changes apply to new conversations, and the window says so.
- **While a Night Shift runs:** the window can be looked at, but nothing can be changed.
- **When it can't:** without Claude Code or a connection it says so, and what is installed still shows if it can be read.

"Nothing starts by itself" is said only without hooks, servers and connections: a connection is opened with every conversation, often by a program. A skill can still bring scripts that Claude may run when it is used, under
the usual permission questions (`skill-creator` does).

## Night Shift

Plugins are switched off for the night's agents only; daytime conversations keep them. Agents at night have no Skill tool, but a
plugin's hooks do run. Checked 2026-12-26 with a harmless test plugin: under the night's settings its program ran, and with
`enabledPlugins: { "<plugin>": false }` in those settings it did not.

- The night's settings name every installed plugin as off, from all scopes. If the plugins can't be listed, no shift starts.
  The list is read again before each agent's turn, so a plugin installed during the night is off too.
- At the start, Claude Code itself reports which plugins it loaded. If one is there after all (an organization can force one on), or it
  doesn't say, no shift starts and the window says why. Such a plugin's program can run once, in that check.
- The parts Claude Code is made of (`...@builtin`) stay as they are. So do hooks in the person's own Claude settings: they aren't plugins.

## Phases

1. **Plugins off at night** (built), with a test that a plugin's program doesn't run. Before the full rehearsal night.
2. **Installed** (built): the row and window with on/off, Update and Remove.
3. **Suggested and Search** (built): install switched off, look inside, Turn on or Remove.

## Not in this version

Other marketplaces, plugins for one project only, plugin settings, writing skills in Chatdeck, skills for Night Shift's agents.
