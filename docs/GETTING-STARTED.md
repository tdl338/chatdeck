# Getting started with Chatdeck

This guide takes you from nothing installed to your first conversation, and then to adding skills and letting a team work while you're away. You don't need to be a developer. Plan on copying a few commands and answering a few questions.

## Which system are you on?

Follow only the path for your own system. Each one is complete, and they all end at the same place.

| Windows | Mac | Linux |
| --- | --- | --- |
| Windows 10 or 11 | macOS 13 or newer, with an Apple chip (M1 or newer) | Ubuntu, Debian, Fedora, Arch and others |
| **[Set up on Windows](#set-up-on-windows)** | **[Set up on a Mac](#set-up-on-a-mac)** | **[Set up on Linux](#set-up-on-linux)** |

To see which chip a Mac has, open the Apple menu and choose **About This Mac**. Herdr has no ready-made app for Macs with an Intel chip.

Already set up? Go to [your first five minutes](#your-first-five-minutes), [skills](#add-skills), [Night Shift](#let-a-team-work-while-youre-away), [the phone page](#look-in-from-your-phone), [updating](#updating), [help](#if-something-isnt-right) or [removing it](#going-back-or-removing-it).

## What you're installing

| Piece | What it does |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | The AI agent that does the work. It needs a paid Claude plan or an API account. |
| [Herdr](https://herdr.dev/download/) | The app your agents run in. It keeps them running when you close the window. |
| Chatdeck (this) | A layout for Herdr that shows Claude Code as a chat instead of a terminal. |
| [Node.js](https://nodejs.org) 18 or newer | Runs Chatdeck's helper programs. You never open it yourself. |
| [Git](https://git-scm.com/downloads) | Downloads Chatdeck and its updates. Night Shift needs it too. |

The commands below install each of these. Skip any you already have.

## Set up on Windows

Open **PowerShell** from the Start menu (the prompt starts with `PS`). Paste one command at a time and press Enter. You don't need "Run as administrator".

### 1. Install Git, Node.js, Claude Code and Herdr

```powershell
winget install Git.Git
```

```powershell
winget install OpenJS.NodeJS.LTS
```

```powershell
irm https://claude.ai/install.ps1 | iex
```

```powershell
powershell -c "irm https://releases.herdr.dev/app/install.ps1 | iex"
```

**Close PowerShell and open it again**, so it finds what you installed. Then check that each of these prints a version number:

```powershell
git --version
```

```powershell
node --version
```

```powershell
claude --version
```

Run `claude` once and sign in when it asks. Type `/exit` to leave. Then open **Herdr** once from the Start menu, so it creates its settings folder.

### 2. Install Chatdeck

```powershell
git clone https://github.com/tdl338/chatdeck "$HOME\chatdeck"
```

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\chatdeck\install.ps1"
```

It lists what it added and never overwrites anything.

### 3. Open Chatdeck

In Herdr, press **Ctrl+Shift+L** until you see Chatdeck: a sidebar with **Dashboard**, **Coordination** and **Spaces**. Then [follow the setup](#follow-the-setup).

## Set up on a Mac

Open **Terminal**: press **Cmd+Space**, type "terminal" and press Return. Paste one command at a time and press Return.

### 1. Install Git, Node.js, Claude Code and Herdr

**Git.** A window opens. Choose **Install** and wait until it says it's done:

```bash
xcode-select --install
```

**Node.js.** Download the macOS installer from [nodejs.org](https://nodejs.org), open it and follow its steps.

**Claude Code:**

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

**Herdr.** This puts it in the **Applications** folder inside your home folder:

```bash
curl -fsSL https://releases.herdr.dev/app/install.sh | sh
```

**Close Terminal and open it again**, so it finds what you installed. Then check that each of these prints a version number. Node.js must be 18 or newer:

```bash
git --version
```

```bash
node --version
```

```bash
claude --version
```

Run `claude` once and sign in when it asks. Type `/exit` to leave. Then open **Herdr** once from Spotlight (**Cmd+Space**, then type "herdr"), so it creates its settings folder.

### 2. Install Chatdeck

```bash
git clone https://github.com/tdl338/chatdeck ~/chatdeck
```

```bash
sh ~/chatdeck/install.sh
```

It lists what it added and never overwrites anything.

### 3. Open Chatdeck

In Herdr, press **Cmd+Shift+L** until you see Chatdeck: a sidebar with **Dashboard**, **Coordination** and **Spaces**. Then [follow the setup](#follow-the-setup).

## Set up on Linux

Open a terminal. Paste one command at a time and press Enter.

### 1. Install Git, Node.js, Claude Code and Herdr

**Git, Node.js and curl.** On Ubuntu and Debian:

```bash
sudo apt update && sudo apt install git nodejs curl
```

On Fedora:

```bash
sudo dnf install git nodejs curl
```

On Arch:

```bash
sudo pacman -S git nodejs curl
```

Older systems, such as Ubuntu 22.04, come with a Node.js that is too old. If `node --version` below says less than 18, follow [nodejs.org/en/download](https://nodejs.org/en/download) instead.

**Claude Code:**

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

**Herdr:**

```bash
curl -fsSL https://releases.herdr.dev/app/install.sh | sh
```

**Close the terminal and open it again**, so it finds what you installed. Then check that each of these prints a version number. Node.js must be 18 or newer:

```bash
git --version
```

```bash
node --version
```

```bash
claude --version
```

Run `claude` once and sign in when it asks. Type `/exit` to leave. Then open **Herdr** once from your applications menu, so it creates its settings folder.

### 2. Install Chatdeck

```bash
git clone https://github.com/tdl338/chatdeck ~/chatdeck
```

```bash
sh ~/chatdeck/install.sh
```

It lists what it added and never overwrites anything.

### 3. Open Chatdeck

In Herdr, press **Ctrl+Shift+L** until you see Chatdeck: a sidebar with **Dashboard**, **Coordination** and **Spaces**. Then [follow the setup](#follow-the-setup).

## Follow the setup

The setup opens by itself. It is one screen, written for the system you're on:

1. **Check the list.** Node.js, Git, Claude Code, Chatdeck's keys and the status bar each have a ✓ when they're there and an ✕ when they aren't. Under a missing program is the command to install it, with a **Copy** button, or the page to get it from. Then close Herdr and open it again.
2. **Press Start.** This adds the keys and the status bar for you, and keeps a copy of each file it changes. Then you pick a project folder, and your first conversation opens.

If you already have a status line in Claude Code, yours stays unless you choose **Replace it**.

That's all you need. Skills, Reports, Night Shift and teams are in the sidebar for when you want them; the rest of this guide explains them.

If you close the setup, **Set up Chatdeck** stays at the bottom of the sidebar until you're done. Later, click **Commands** at the bottom of the sidebar and type "set up".

## Your first five minutes

The setup already did steps 1 and 2 for your first project.

1. **Add a space.** Click **+** next to **Spaces** and pick the folder of a project. A space is one project.
2. **Start a conversation.** Click **+** next to the space, then type what you want in the box at the bottom. The first time in a folder, Claude Code asks whether you trust it. If the chat stays empty, choose **Terminal** at the top right, answer there, and go back to **Chat**.
3. **Copy what you need.** Every code block has a **Copy** button, and every reply has **Copy reply** under it. The **Copy** button at the top also works in Terminal view: it lists recent code, the whole conversation and the terminal's text.
4. **Answer when it asks.** An agent that needs your permission turns amber, and the question appears in the chat.
5. **Tidy up.** Right-click a conversation and choose **Hide** for "not now" or **Archive** for "done". The broom next to **Spaces** archives old ones together. None of these deletes anything.

Useful keys:

| What it does | Windows and Linux | Mac |
| --- | --- | --- |
| Next layout, until you see Chatdeck | Ctrl+Shift+L | Cmd+Shift+L |
| Commands: find anything by name (also in the sidebar) | Ctrl+Shift+P | Cmd+Shift+P |
| Search all chats | Ctrl+Shift+K | Control+Shift+K |
| Show or hide the sidebar | Ctrl+Shift+B | Control+Shift+B |
| Chat, Split, Terminal | Ctrl+Alt+1, 2, 3 | Control+Option+1, 2, 3 |

## Add skills

A skill is a set of instructions that Claude uses when a task fits. A plugin is a package of skills, and some plugins also bring programs or connections to other services.

Click **Skills** at the bottom of the sidebar:

1. **See what you have.** Each plugin says in plain words what is inside. Turn it on or off, update it or remove it.
2. **Add more.** Choose one under **Suggested**, or search Anthropic's official list with one English word. Being on that list doesn't prove that a plugin is safe.
3. **Look before you turn it on.** A new plugin arrives switched off. Read what is inside, then choose **Turn on** or **Remove**.

A change counts from your next new conversation. While a Night Shift runs, you can look but not change anything.

**Use a skill.** Type `/` at the start of a message, in a conversation, a team member's chat or **Message the lead…**. The list shows the skills and commands you can use there and narrows as you type: `/grill` finds `/mattpocock-skills:grill-with-docs`. Click one, or use the arrow keys and Enter, to put it in the box. Nothing is sent until you send it. Esc closes the list.

## See what it costs and what it brings

Click **Reports** at the bottom of the sidebar. The first time, counting can take a minute or two.

1. **Look at a week.** Click a bar to see that week, or **All weeks**. **Pay-per-use price** is what the same use would cost someone without a subscription. It isn't your bill: a subscription is a fixed price.
2. **Was Night Shift worth it?** You see how many tokens each task you kept really took, with the work that came to nothing counted in. Click a shift to open its briefing.
3. **Set a budget.** For each project, choose how much of your weekly limit it may use. The page warns you when it goes over. It doesn't stop anything.

A project's part of your weekly limit is **at most** what the page says. The Claude app and your other computers count in the same limit, and Chatdeck can't tell those apart.

## Let a team work while you're away

**Night Shift** gives one project to a small team for a few hours: a lead who plans and checks, and one to four workers. They work on a separate copy. Nothing reaches your project until you choose to keep it.

### Before the first one

- **The project** is in git, with everything committed and a copy somewhere else, such as GitHub.
- **It has tests, and they are harmless.** The team runs them. A guard checks the team's commands, but not what your tests do, so don't use a project whose tests touch real data, send messages or cost money. Without tests, the team only writes documents, research and tests.
- **It has a list.** Put a file named `BACKLOG.md` in the project with small, clear tasks, the most important first, and commit it. You can ask an agent to write it with you.

Try a copy of a project first, for an hour or so.

### Keep the computer awake, but let the monitor turn off

These are two different things. When the **monitor** is off, the team keeps working. When the **computer** sleeps, the shift stops. Set this once, for when it's plugged in:

**Windows**

1. Open **Settings > System > Power & battery** (just **Power** on many desktop computers).
2. Open **Screen, sleep, & hibernate timeouts**. Some versions call it **Screen and sleep**.
3. Choose these:

| When plugged in | Set it to |
| --- | --- |
| Turn my screen off after | 5 or 10 minutes |
| Make my device sleep after | Never |
| Make my device hibernate after, if it's there | Never |

**Mac**

1. Open **System Settings > Lock Screen**. Set the display to turn off after 5 or 10 minutes on the power adapter.
2. Turn on **Prevent automatic sleeping when the display is off**. On a MacBook it's under **Battery > Options**, on other Macs under **Energy**.

**Linux**

1. Open **Settings > Power** (this is GNOME, which Ubuntu and Fedora use; others have the same choices under other names).
2. Set **Screen Blank** to 5 or 10 minutes.
3. Turn **Automatic Suspend** off for **Plugged In**.

**Check it:** click **Night Shift**, then **Keep the computer awake…** in the form. **Sleep** and **Screen** should each have a ✓. If the computer would go to sleep, a red line at the top of the form says so. On Linux it can only read this in GNOME.

**In a virtual machine,** follow the steps for the system inside it, and also keep the computer that runs it awake: if that one sleeps, the shift stops too.

**On a laptop,** keep the charger in and the lid open: closing the lid normally puts it to sleep. On Windows you can change that under **Control Panel > Power Options > Choose what closing the lid does**: set **Plugged in** to **Do nothing**.

**Turn the monitor off by waiting,** or with the monitor's own button. The computer's power button can put the whole computer to sleep, and so does **Sleep** in the menu.

**Night View** works with this: it goes black after 2 minutes, then the monitor turns off. Move the mouse to see how the shift is going.

### Start it

1. Click **Night Shift** in the sidebar. Choose the project, a **profile** and the end time, and check the commands the team may run. Under **Leave alone**, name anything it mustn't touch.
2. Press **Start**, and stay until the first tasks appear. The shift stops after using the share of your weekly allowance its profile allows (15% to begin with). If it can't read your usage, the window says so, and only the end time and **Stop** end it.
3. Leave the computer plugged in, awake ([the settings](#keep-the-computer-awake-but-let-the-monitor-turn-off)), and open if it's a laptop. You can close Herdr, unless you want to follow the shift [on your phone](#look-in-from-your-phone). **Stop** in the Night Shift window ends the shift early and still gives you a briefing.

A **profile** is a named set of choices: how many workers, the longest time, how much of your weekly and 5-hour limits it may use, whether it may read the internet, and notes for every shift. **Overnight** is for a whole night, **After reset** for a few hours, **Light** for one hour with one worker. Press **Profiles** in the Night Shift window to change, copy or add one. Choices you made for a project before there were profiles are kept as a profile with the project's name.

### When you're close to your usage limit

At 80% of your 5-hour limit, a small card asks whether to prepare tasks for later. You can also press **Reset Lists** in the Night Shift window at any time.

1. Check which projects are ticked. If files aren't saved yet, press **Save first**: a shift only sees saved (committed) work.
2. Press **After the reset** (the shift starts by itself) or **Tonight** (you start it). The project's conversations write at most 5 small tasks. They may ask you to allow one command.
3. When the list is there, take out what you don't want, put the most important first and answer the questions. Press **Approve**.
4. **After the reset:** check the profile and the commands, then press **Start after the reset**. **Tonight:** press **Set up the shift**, and then **Start** when you leave. Either way the team works through that list and nothing else.

**Several projects in one go:** approve a list for each, tick them all in **Reset Lists** and press **After the reset** or **Tonight**. One page shows them in order.

1. Use **Up** and **Down** to put the most important first, and **Leave out** to skip one.
2. Check what each may run. **Change** opens its commands, what to leave alone, and notes.
3. Press **Start**. They run one after another and share one end time and the limits of the profile.

While they run, **Stop after this one** finishes the current project and leaves the rest. **Stop** ends it all. When everything is done, one page says how each project went, with a button to its briefing. A project that didn't start keeps its list.

**What happens with After the reset:** when your 5-hour limit resets, a notice shows a 5-minute countdown with **Start now**, **Wait an hour** and **Cancel**. If you don't answer, the shift starts. You can close Chatdeck, but leave the computer on and awake. If it was asleep, the shift starts when it wakes, up to 2 hours late. After a restart it doesn't start; Chatdeck tells you, and your list is kept. The sidebar shows the start time beside **Night Shift**; click it to delay or cancel.

Nothing runs before you approve the list and press one of those start buttons. What wasn't finished stays on the list. When you keep a night, its finished tasks come off. To change when the card appears, open **Profiles**, change **After reset**, and set **Speak up at**. Empty means never.

To watch, click the eye beside **Night Shift**. It's only there while a shift runs. **Night View** shows who is doing what on a dark screen. Move the mouse for the brightness slider, and press **Esc** to close it.

Night View goes black after 2 minutes without the mouse, so nothing burns into your screen. Move the mouse to look again. **Black after**, beside the slider, changes the time. The taskbar and the mouse pointer can stay visible, so also [let Windows turn off the monitor](#keep-the-computer-awake-but-let-the-monitor-turn-off).

### In the morning

The **Morning Briefing** opens by itself. It says what was done, what needs your decision and what to try yourself.

| Button | What it does |
| --- | --- |
| **Start my day** | Opens a conversation that has read the night's notes. It doesn't keep or discard anything. |
| **Keep all** | Tests the work again, then adds it to your project on this computer. Nothing goes to GitHub. |
| **Keep some…** | The same, for the tasks you tick. |
| **Discard** | Sets the work aside for 30 days, in case you change your mind. |
| **Decide later** | Closes the briefing. Click **Night Shift** to open it again. |

After you keep a night, the briefing shows one command that takes all of it out again.

The [README](../README.md#night-shift) says more about what the team can and can't do.

## Look in from your phone

The **phone page** shows what is working, what needs you, how the Night Shift is going, and your last 12 Morning Briefings. At first it only shows; what else it may do, you choose. It is off until you switch it on.

Your phone reaches it through [Tailscale](https://tailscale.com/download), a separate app that makes a private network of your own devices. The page isn't on the internet.

### Switch it on

1. **On the computer:** install Tailscale and sign in.
2. **On your phone:** install Tailscale from the app store, sign in with the **same account**, and leave it connected.
3. **In Chatdeck:** click **Phone page** near the bottom of the sidebar. If Tailscale still needs something, the window says what, usually with a button that takes you there.
4. Choose a PIN of 6 digits and press **Switch on**. The first time, Tailscale may ask for your yes on its website; the window shows a button for that.
5. When the window says **On**, point your phone's camera at the code, open the link and enter the PIN.
6. **Keep it handy:** on an iPhone, tap **Share** and then **Add to Home Screen**. On Android, open the browser's menu and choose **Add to Home screen**.

**About HTTPS:** the page needs it, and you switch it on once at Tailscale. This puts your computer's Tailscale name on a public list. Others still can't open the page, but if the name says something private, change it at Tailscale first.

### Find your way

The page opens on a map of every team at work, a running Night Shift too. Drag with one finger to turn it, pinch to zoom, and move it with two fingers. **Center** brings everything back into view. A team with a red glow needs you.

The rest is in the drawer at the bottom. Tap its handle, or drag it up. **Needs you** comes first: teams with questions, conversations that wait and a briefing to review. Tap a line with an arrow to go there. A waiting conversation has an arrow only with **Full control** (below); else you open it on the computer.

Below it, tap **Now**, **Teams**, **Night Shift** or **Morning Briefings** to open or close it. A closed one says in one line how it is, and your phone remembers which are open.

### See a team at work

Tap a team on the map, or under **Teams**, to fly to it: the lead in the middle, the workers and helpers around it. The colour says how each is doing: yellow is working, red needs you, blue is done, grey is idle. The number on a line is how many messages went between the two. In the drawer, **Team details**, you can read what each one works on. With Full control it is called **Team controls**, and has the buttons for the team too. When the team waits for you, it says so in red instead. **All** returns to every team.

**Read what they say:** tap a member on the map or in the list for its conversation, or a line for the messages between those two. This is off at first. On the computer, open **Phone page** and choose **Read** under **What the phone may do**. Code, commands and their output are left out, and what looks like a password or key is hidden. That catches the common kinds, not every one, so don't rely on it for a secret. It doesn't work for the workers of a Night Shift.

When a team waits for you, the page says so and shows its questions with the choices.

**Answer a team's questions:** this is off at first too. On the computer, open **Phone page** and choose **Read and answer**.

1. On the phone, open the team and tap **Answer** at the question.
2. Pick a choice or write your own, and tap **Next**.
3. Check it, and tap **Send**.

A question that sounds like a permission, such as to push, merge, release, install or delete, can only be answered on the computer, unless you choose Full control. The Phone page window there shows what you last sent from the phone.

### Write to your agents

This is off at first. On the computer, open **Phone page** and choose **Full control**. **Agents can run commands, so whoever has your unlocked phone and the PIN can then do what you can do on that computer.**

1. On the phone, open an agent: a member of a team, or an ordinary conversation under **Now**.
2. Write in the box at the bottom. Type `/` for its skills and commands, and tap one.
3. Tap **Send**. When the agent is busy, your message waits until its turn ends, as on the computer.

- **Not the lead?** The page warns you once for each agent. The lead doesn't know what you tell a team member, so the two can work against each other. **Write to the lead instead** takes your text along.
- **Push, merge, release, install or delete?** The page warns you, and you pull a slider to send it. It goes by words, so it sometimes asks for no good reason, and it can miss one.
- With Full control you also see code, and a tap on a step shows the command and its output. Common kinds of passwords and keys stay hidden.
- **It asks for something?** What the agent asks is at the bottom of its conversation, with the same choices as on the computer. To allow something, you pull the slider. A question of a team that sounds like a permission works the same way.
- **Stop** is above the box while the agent works. Next to it are its **model and effort**. You don't have to choose them: where Jev or Frugal picks, the page says so. Tap the line only if you want something else.
- **Messages that wait** have **Send now**, **Edit** and **Remove**.
- **Files and photos:** tap **+** next to the box. Up to 10 with one message, each up to 25 MB. They go to a folder of Chatdeck's own on the computer, not into your project, and are deleted after 7 days. If you want to keep one, ask the agent to copy it into the project. The agent sends what it reads to Anthropic, as with any file. A photo can hold the place where it was taken.
- **Install and Release** are in the `/` list too. They need the same permissions as on the computer. The page shows the exact command, and you pull the slider to run it.

### Teams and Night Shift from the phone

This needs **Full control** as well.

- **Start a team:** open **Teams**, then **New team**. Choose the project, give the team a name and say what it should do.
- **A new project:** choose **A new project…** in that form, or tap **New project** under **Now**. Chatdeck makes an empty folder with Git in it, beside your other projects, and opens it. Claude Code may ask whether you trust the new folder: open the team's lead on the phone and answer there. A project you already have but that isn't open in Chatdeck is still opened on the computer.
- **Change a team:** open it and pull up **Team controls**. Under **Tasks** you see what is open and can add one. Under **Change the team** you add a member, bring back members who ended, pause, stop one member, stop the team or delete it. To go on after a pause, write to the lead.
- **A team that isn't at work** is under **Teams** too. Open it to resume it, start a lead or delete it.
- **Start a shift:** open **Night Shift**, on the main page or at the bottom of a team's **Team controls**, then **New Night Shift**. It asks what the window on the computer asks. The less common choices are under **More choices**. A shift that waits for your limit can be started now or cancelled.
- **Stop a shift:** the button is under the shift.
- **Keep or discard a night:** the buttons are under its Morning Briefing: **Keep all**, **Keep some…** or **Discard…**. Keeping tests the night's work together with your project first, which can take minutes. You can close the page meanwhile.
- **The slider** is there for stopping, deleting, keeping and discarding, because you can't simply take those back.
- **The odometer in a team** counts the tokens the team used in this session, which began with its lead's conversation. Members who left count too, and so does the conversation that is read again at every step, so the number grows fast.

**Still only on the computer:** permission rules, resuming by itself, linked teams, how a team is billed, approving a Reset List and changing profiles.

**Want it to do less for now?** At the bottom of the main page, open **What this page may do**. You can go down a level or switch the page off. To allow more again, you need the computer.

### Good to know

- **Leave Herdr open** and the computer awake. A Night Shift carries on when you close Herdr, but the phone page stops within a minute.
- The page asks for the PIN again after 15 minutes without a tap, and after 12 hours in any case. **Lock** does it right away.
- After 5 wrong PINs it locks for 15 minutes. After 15 in a day it switches itself off; choose a new PIN on the computer to switch it on again.
- **Change PIN** and **Switch off** are in the same window. Both sign every phone out. If you lose your phone, do one of them, and remove the phone at Tailscale.
- It shows your ordinary conversations only with Full control, else just how many there are. What team members say is shown only when you allow reading. The titles of tasks are always shown. A Morning Briefing and a team's questions are shown as written, so they can name files and commands.

## Updating

Don't update while a Night Shift is running.

When a new release is published, **Update to x.y.z** appears at the bottom of the sidebar, and one click does it all. Or run two commands. Either way your conversations, settings, layout and keys stay as they are, and the old files are kept in `.config/herdr-app/chatdeck-data/backups`.

**Windows**, in PowerShell:

```powershell
git -C "$HOME\chatdeck" pull
```

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\chatdeck\install.ps1" -Update
```

**Mac and Linux**, in a terminal:

```bash
git -C ~/chatdeck pull
```

```bash
sh ~/chatdeck/install.sh --update
```

Herdr picks up the new version by itself.

## If something isn't right

**Windows**

| What you see | What to do |
| --- | --- |
| `git`, `node`, `claude` or `herdr-app` is "not recognized" | Close PowerShell and open it again. If that doesn't help, restart the computer, then install that piece again. |
| "running scripts is disabled on this system" | Use the full command above, with `-ExecutionPolicy Bypass`. |
| Ctrl+Shift+L doesn't show Chatdeck | In a new PowerShell window, run `herdr-app check "$HOME\.config\herdr-app\mods\chatdeck"`. If it says `check passed`, close Herdr and open it again. |

**Mac and Linux**

| What you see | What to do |
| --- | --- |
| "command not found" for `claude`, `herdr-app` or `team` | Close the terminal and open it again. If it stays, [add the folder they are in](#add-localbin-to-your-path). |
| Cmd+Shift+L (Mac) or Ctrl+Shift+L (Linux) doesn't show Chatdeck | Run `herdr-app check ~/.config/herdr-app/mods/chatdeck`. If it says `check passed`, close Herdr and open it again. |
| The setup says Node.js isn't found, but `node --version` works in a terminal | Close Herdr completely and open it again. If you use a version manager such as nvm, install Node.js from [nodejs.org](https://nodejs.org) as well: programs opened from a menu don't always see nvm's. |
| "Intel Macs aren't supported" | Herdr's ready-made app needs an Apple chip (M1 or newer). |

**Any system**

| What you see | What to do |
| --- | --- |
| The installer says "skipped (already there)" | That part is already installed. To replace it with a newer one, use the commands under [Updating](#updating). |
| The bar at the bottom stays empty | It fills in after the agent's first reply. If it's still empty, the status line isn't connected: click **Commands** in the sidebar, choose **Set up Chatdeck**, then start a new conversation. |
| "No messages yet", but the agent is running | Look at **Terminal** view: it is probably waiting for an answer there. |
| Dragging in the terminal doesn't select text | Hold **Shift** while you drag. The selection is copied when you let go. |
| A Night Shift stopped in the middle of the night | The computer probably slept or restarted. See [Keep the computer awake](#keep-the-computer-awake-but-let-the-monitor-turn-off). |
| There's no eye beside Night Shift | It's only there while a shift runs. |
| A Night Shift won't start | The window says why in red. Often something in the project isn't ready yet, such as git. |
| Ctrl+Shift+K and the other keys do nothing | The keys weren't added: click **Commands** in the sidebar and choose **Set up Chatdeck**. |
| The phone can't open the page | Look at **Phone page** in Chatdeck: it should say **On**. Then check that Tailscale is connected on the phone, with the same account. |
| The phone says the DNS address or server can't be found | The phone isn't using Tailscale. Open the Tailscale app on the phone and check that it's connected with the same account as the computer. In the app's DNS settings, using Tailscale's DNS should be on. Switch off any other VPN. |
| The phone says "This page is someone else's" | The phone is signed in to Tailscale with a different account than the computer. |
| The phone page says Chatdeck isn't reporting | Herdr is closed or the computer is asleep. |
| On Linux, **Phone page** says "Access denied" | Run `sudo tailscale set --operator=$USER` once. It lets your account use Tailscale without a password. |

Still stuck? Start a conversation, describe what you see, and paste the output of `herdr-app status`.

### Add ~/.local/bin to your PATH

On a Mac and Linux, Claude Code, Herdr and Chatdeck's `team` command go into the folder `.local/bin` in your home folder. PATH is the list of folders a terminal looks in. Paste the line for your system once, then close the terminal and open it again.

Mac:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

Linux:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
```

## Going back, or removing it

To use another layout, press **Ctrl+Shift+L** (Mac: **Cmd+Shift+L**). Your agents keep running, and Chatdeck stays installed.

To remove Chatdeck, switch to another layout first. The folders below are in your home folder. Names that start with a dot are hidden: on a Mac, press **Cmd+Shift+.** in Finder to see them; in most Linux file managers, **Ctrl+H**. Then:

1. Delete `chatdeck.json` and `chatdeck.svg` from `.config/herdr-app/layouts`, and the `chatdeck` and `chatdeck-toast` folders from `.config/herdr-app/mods`.
2. Remove `statusLine` from `.claude/settings.json`.
3. Delete `chatdeck-team`, `team-digest`, `design-board` and `improvement-round` from `.claude/skills`, and `team` (and `team.cmd` on Windows) from `.local/bin`.
4. If you like, remove the `layout:chatdeck` part from `.config/herdr-app/keys.json`.

Your conversations belong to Claude Code and stay where they are. Leave `.config/herdr-app/chatdeck-data` in place if you might come back: it holds your names, your hidden and archived lists, and conversations you deleted.

## Words you'll see

- **Agent:** a running Claude Code. It carries on until you stop it, even with Herdr closed.
- **Space:** one project folder and its conversations.
- **Hide:** out of the sidebar, still running.
- **Archive:** done for now. You can resume it later.
- **Coordination:** teams of agents, where a lead hands out the work. You don't need it to start.
- **Night Shift:** a team that works on one project while you're away. Nothing it does reaches your project until you choose to keep it.
- **Profile:** a named set of choices for how a shift runs. It fits any project.
- **Reset List:** small tasks written down before you run out of usage, for a shift to do later.
- **Morning Briefing:** what a Night Shift tells you when it ends.
- **Night View:** the dark screen that shows a Night Shift at work.
- **Phone page:** a page on your phone that shows how things are going. At first it only shows. If you allow it, you can also answer and control your agents there.
- **Tailscale:** a separate app that connects your own devices privately. Only the phone page needs it.
- **Skill:** instructions that Claude uses when a task fits.
- **Plugin:** a package of skills, sometimes with programs or connections.
- **Terminal:** the text window underneath the chat. Anything the chat can't show is there.
