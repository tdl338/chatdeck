# Phone page (spec)

A page to glance at from your phone: is anything working, does anything need you, how is the Night Shift going. It only shows, unless you allow answering a team's questions or writing to agents.
Agreed 2026-12-27, with the four choices at the end as written. All five phases are built. Tried on Windows with a real phone; not on a Mac.
The team map was agreed on the same day; it comes in three phases of its own, further down.

## What it shows

Everything is behind the PIN, the status too. Before the PIN the page shows only a PIN box: no project names, no numbers.

1. **Now:** what the sidebar shows, so not what you hid: each space by name, with how many conversations are working, need you, are done or idle. Each team by name, with the same counts.
2. **Night Shift:** what Night View shows: time left, done, being worked on, parked, both usage meters, and per worker its state, task title and
   plain step ("Running the tests"). A shift that ended stays for 12 hours. When one didn't start, the page says so, not why: the reason can name
   folders and commands.
3. **Morning Briefings:** the last 12, newest first. Tap one to read all of it.
4. **The universe,** which the page opens with: every team at work as its own cluster, and a running Night Shift as one. Tap one to fly to it: the lead in the middle, workers and helpers around it, each with its name and a colour for
   working, needs you, done or idle. A line is thicker where more messages went, with the number on it. In the drawer each member is listed with the title of its
   current task. **Back** returns.
   - Chatdeck itself makes some board tasks out of a message, and then the title is what was said. Those show "A message from you", "A message from lead" or "Part of: " and the
     larger task's title instead.
   - Code between backticks and names of files and folders are taken out of every task title, a Night Shift's too: "Fix a file". It goes by how a name looks, so an unusual one can slip through.
   - **How much is used** (agreed 2026-12-28, out of three prototypes): over the universe two rings, the 5-hour and the weekly limit, with the percentage and when each starts again. The white mark is how much of that time has passed: when the
     filled part is past it, the limit goes faster than the clock. Orange from 75%, red from 95%. Under them an odometer: the tokens since the weekly limit last started again, counted as in Reports, so reading the conversation again is in it. It counts this
     computer's Claude Code; the limits also count the Claude app. It moves when a step is finished, at most every 15 seconds, and nothing is counted while nobody looks.
   - **In a team** the rings of the limits stay, and around each agent is a ring for how full its conversation (context) is, with the percentage under its name, orange from 75%. A chip with ↻2 says that it was compacted twice. The drawer says the same in words. An agent
     that hasn't answered yet, or was just compacted, has no ring. Night Shift's agents have none.
   - An open drawer and a conversation hide the rings and the odometer. A phone held sideways has no odometer, and no limits while a team is open.
5. **What a team asks you:** the question, why, and the choices, as on the card in Coordination, in the drawer when the team is open. Someone who can't go on without your answer shows as
   needs you, and the team says it is stopped when nobody works. Added on 2026-12-27 at your request; questions are shown as they were written, so they can name code and files.
   A question's Details stay on the computer.

**The drawer** at the bottom of the screen is low, half or high: drag its handle or tap it. The handle says how many things need you. Inside it starts with **Needs you**: teams with questions, waiting conversations (only counted), a Night Shift that was cut off or didn't start, and briefings to review. Then Now, Teams,
Night Shift and Morning Briefings, each opened and closed with a tap. A closed one says in one line how it is. The phone keeps which are open, by the names of the sections only.

It refreshes every 10 seconds while open and says how old the information is.

**Never on it, unless you allow reading** (below): messages and replies of team members. **Never on it, unless you allow Full control:** what is said or asked in an ordinary conversation, code, commands, file names, folder paths, and **conversation titles**, because Claude
often makes those from what you typed. A conversation is only counted.

**Two exceptions:** a team's open questions (above) and the briefings. A briefing is shown whole, so it can name files, branches and refused commands, and contain questions the team
wrote for you.

## Reading what agents say

Off until you choose **Read** under **What the phone may do**, in the Phone page window. The phone can't change that. While it is off, the page's program refuses before it reads anything, and the list of where
the conversations are isn't made.

- Tap a member on the map or in the list for its conversation, the newest at the bottom. Tap a line for what those two wrote to each other. It looks for something new every 4 seconds while it is open.
- **Shown:** what was written, and steps as plain words: "Edited a file", "Ran a command, 3 times".
- **Left out:** blocks of code, what a step was about, and its output. Text outside a code block is shown as written, so it can name files and commands.
- **Hidden:** what looks like a password or a key (`bin/hide.mjs`): known kinds of keys, what follows words like "password" or "token", and long runs of mixed letters and digits. It knows the common kinds, not every one.
- Only members of a team that is on the page. Not your ordinary conversations, and not the workers of a Night Shift.
- The newest 20 turns, or 60 messages between two. Nothing is kept on the phone, and Lock clears it.

## Answering a team's questions

Off until you choose **Read and answer** in the same place.

- Open a team, tap **Answer** at a question, and pick a choice, or write your own when the question takes one answer. You see it once more before you send it.
- It goes in as an answer in Coordination does (`team answer`), with a mark that it came from the phone. The lead is told that it gives no permission.
- **Not at this level:** a question that reads like a permission. The list of words is in `bin/qshape.mjs`: allow, approve, push, merge, release, publish, install, delete and the like, in the question, its details or a choice.
  The same goes for what you type. `team answer` checks it again itself. It goes by words, so an innocent question with such a word waits for the computer too, and one that hides what it asks for can slip through.
- Only a question that is still open, once, and only of a team that is on the page.
- **The list:** what was answered from the phone is written down on the computer before it is sent (`phone/sent.jsonl`); the window shows the last five. When it isn't certain that an answer arrived, both say so.

## Full control: your agents

Off until you choose **Full control** in the same place. Teams and Night Shifts have their own part below.

- Open a team member, or an ordinary conversation under **Now**. The box to write in is under the conversation. What is typed for each agent is kept until the page is closed or locked.
- **It goes the way a message typed in Chatdeck goes:** at once, or in the same queue when the agent is working. The page shows what is being sent, what waits and what failed. `bin/phonesend.mjs` checks a message and leaves it in a folder;
  Chatdeck takes it within a second and looks at the level once more. What it doesn't take within 15 seconds is taken back, so nothing is sent late.
- **Skills with `/`:** the list of `bin/slash.mjs`, asked in the agent's own folder, with Chatdeck's own texts. Install and Release go through the check of `bin/commandsio.mjs`, as on the computer: a missing permission is refused in the same words. Else the page shows the exact line with the slider, and it runs only if the line is still the same. The summary card isn't in the list: it is something of the window.
- **Two warnings,** which the computer decides on, not the page. For an agent that isn't the lead: once for each agent. For a message that reads like it lets something out, in or away: each time, with a slider that has to be pulled to its end.
  The words are those of `bin/qshape.mjs`; for a skill, what its description says counts too. What an agent does by itself afterwards isn't covered.
- **It shows what the chat on the computer shows:** code, steps with their command and output, and ordinary conversations. What looks like a password or a key is hidden there too.
- **What an agent asks on its screen,** such as a permission prompt or a menu that a command opened, is under its conversation with the same choices as on the computer. Allowing something needs the slider; a no doesn't. Just before the choice is
  made, Chatdeck reads the screen again: if something else stands there by then, nothing is done. A prompt it can't read is shown as text, with Enter (slider) and Esc. While a menu is open, a message isn't sent, because it would be lost.
- **Stop** ends what the agent is doing. **What waits** can be sent now, moved up, changed or removed. **Model and effort** are above the box. Nothing has to be chosen: the page says when Jev picked the model and when Frugal sets the effort of each turn. A tap changes them for that conversation.
- **A team's question that reads like a permission** can be answered, each time after its warning and the slider. The team gets it as a permission (`team answer --phone --permission`), a release too.
- Everything that is done is in the list on the computer.

## Full control: teams and Night Shift

- **Projects:** make a new one, by itself or together with its first team. `bin/projectnew.mjs` makes a folder beside an open project (or in `Projects` in the home folder when nothing is open), with a README as its first commit, and never touches a folder that is there. Chatdeck then opens it without taking the keyboard on the computer.
- **Teams:** start one in a project that is open in Chatdeck or in a new one, pause, stop, resume and delete it, start a lead, add or stop a member, see the open tasks and add one. Teams with nobody at work are in the list too.
- **Night Shift:** start one now or after the reset, stop it, start or cancel one that waits: on the main page and, the same part, at the bottom of a team's drawer. Under a Morning Briefing: keep all, keep some, discard, bring back.
- **The same buttons:** `lib/teamdo.js` and `lib/nightkit.js` have what the buttons on the computer do, and `lib/phonemanage.js` calls them. `bin/phonemanage.mjs` first checks each request against what is on the page and says what needs a warning. No folder and no address gets to the page: a project is asked for by its id.
- **With the slider:** stopping a team or a member, deleting a team, stopping a shift, keeping and discarding a night. Keeping has one because it changes the project's main branch.
- **What takes long** goes on when the page is closed. After 8 seconds the page says that it is being worked on, and later how it went (`bin/phonehand.mjs`). One thing at a time for each team and night.
- **The odometer of a team** counts its members' conversations, helpers' included, from the start of its lead's conversation, and those of members who left since. It counts as Reports does (`bin/usage.mjs`).
- **Only on the computer:** permission rules, resuming by itself, links between teams, billing, approving a Reset List, profiles, and "Start my day".

## Turning it down from the phone

At the bottom of the drawer, **What this page may do** goes down a level or switches the page off, after a slider. It can't go up: that, the PIN and the Tailscale account stay at the computer.

## What it can't do

It can't change permission rules, settings, the PIN or profiles, and it can't allow itself more. The page's program has no code for that, so a mistake in the page can't cause it. What it can change is in `bin/phoneanswer.mjs`, `bin/phonesend.mjs` and `bin/phonemanage.mjs`, and each looks at the level first. An agent can do more than the page, when Full control lets you ask it.

## Who can reach it

Four checks, each working by itself:

1. **Your computer only.** The program listens on the computer's own address (127.0.0.1). The home network and the internet can't reach it.
2. **Tailscale Serve** passes it on to your Tailscale network, encrypted. Chatdeck never uses Funnel, Tailscale's feature that makes a page public,
   and doesn't switch the page on if Funnel is on for the same port.
3. **Your Tailscale account.** Serve says who is asking, and only the account that set the page up is let in. Someone you shared the computer with is
   refused, and so is a request without a name.
4. **The PIN.** 6 digits, chosen on the computer. Kept only as a salted scrypt hash, never in a log or an address.
   - 5 wrong PINs: locked for 15 minutes. 15 wrong in a day: the page switches off until you switch it on at the computer.
   - It asks again after 15 minutes without a tap, and after 12 hours in any case. The page also has a Lock button.
   - Changing the PIN or switching the page off signs every phone out.

**What the PIN doesn't do:** it protects the page, not the computer. A program that runs under your account there can read the same records without it.

## Switching it on

- It is **off** until you switch it on, in a new window: **Phone page** in the sidebar, or in the command
  palette. (Not in Settings: those are Herdr's own, and a mod can't add to them.) Setup and Night Shift don't mention it, so quick start stays short.
- The window checks that Tailscale is installed and signed in, asks for a PIN, and shows the address and a QR code. Install Tailscale on the phone with
  the same account, scan, and add the page to the home screen.
- If your Tailscale network doesn't have HTTPS yet, you switch that on yourself at Tailscale. **This puts the computer's Tailscale name in a public
  list of certificates.** The page stays unreachable for others, but rename the computer first if its name says something private.
- The window also shows when the page was last opened and how many wrong PINs there were.
- The page works while the computer is awake and Chatdeck is open. Closing Chatdeck takes it away: sharing runs as a program of its own that ends
  with it (Serve without `--bg`), so nothing stays shared behind your back. When Chatdeck is closed or crashes, that takes up to a minute.
- Only the page's own program answers, and it ends when Chatdeck's counts stop coming. A small keeper ends the sharing if that program is killed.

## How it is built

No part is written twice, and each does one job:

| Part | Its one job |
|---|---|
| `bin/phoneview.mjs` | Picks what may be shown, field by field. A new field in Chatdeck stays off the page until it is added here. |
| `bin/phoneanswer.mjs` | Gives an answer to a team. |
| `bin/phonesend.mjs` | Checks what is to be done to an agent, hands it to Chatdeck, and asks how the agent stands. |
| `bin/phonewarn.mjs` | Which warnings something needs. |
| `bin/menu.mjs` | Whether a menu is open on an agent's screen. |
| `lib/tune.js` | Switches model and effort, for the popups of the status bar and the page. |
| `bin/models.mjs` | The models and the levels of effort. |
| `lib/phonedo.js` | In Chatdeck: does it, with the code behind the chat's own buttons and box. |
| `bin/phonelog.mjs` | The list of what was sent from the phone, written before it is sent. |
| `bin/phonerules.mjs` | The levels and the numbers: tries, times, lengths. |
| `bin/phonedata.mjs` | Where the data comes from: Chatdeck's records. Reads only. |
| `lib/phonenow.js` | In Chatdeck: the counts for Now and the team maps, written only while the page is on. While reading is allowed, also which file has whose conversation; that list stays on the computer. |
| `bin/hide.mjs` | Takes passwords and keys out of a text. `team check` hides the same keys with it. |
| `phone/` | The page in the browser; `phone/universe.js` is the universe, `phone/space.js` its camera, `phone/ring.js` a ring that fills, `phone/gauges.js` the limits and the odometer, `phone/drawer.js` the drawer, `phone/answer.js` the steps of an answer, `phone/write.js` the box to write in, `phone/slide.js` the slider, `phone/acts.js` a button that does something, `phone/controls.js` the prompts, the queue, Stop, model and effort. Only draws, and what was written is always shown as text. `phone/home.js` works out what needs you, the lines of the closed sections and which teams are in the universe. |
| `bin/usage.mjs` | Counts what Claude Code used, for Reports and the odometer, and how often a conversation was compacted. |
| `bin/context.mjs` | How full a conversation is. |
| `bin/teammap.mjs` | Where everything goes on a team's map, and what its lines mean. Coordination, Night View and the page all use it. |
| `bin/phonelock.mjs` | PIN, lockout, sign-ins. Knows nothing about what is shown. |
| `bin/phone.mjs` | The small web server: the page, the PIN, the picked data, and what is asked for handed on when that is allowed. |
| `bin/phonerun.mjs` | Runs that server with the real data while Chatdeck is open. |
| `bin/phonedesk.mjs` | What the window asks for: look, on, new PIN, off. |
| `bin/qr.mjs` | The code to scan. |
| `bin/phoneshare.mjs` | Tailscale: check, share, stop. Another way in could replace it alone. |
| `lib/phone.js` | The window in Chatdeck. |

- **Reused:** the reader of conversations and its cache (`bin/transcript.mjs`), the messages inside a message (`bin/wrapped.mjs`, for the chat too), the Night Shift picture (`bin/nightview.mjs`), the list of shifts (`allShifts`) and the briefing files (`docOf`). The words, sentences and colours for a shift are in one
  file, `bin/looks.mjs`, that the app and the page both read.
- The current `state` and `view` jobs also tidy up after a shift that was cut off. The page must only read, so the reading is split from the tidying first.
- Chatdeck writes the counts for **Now**, the team maps and the open questions to one small file. Conversation titles and messages never enter it.
- Briefings are written by an agent, so they are treated as untrusted text: shown as text, never run as part of the page. One is opened by its
  number in the list, never by a path.
- No outside scripts, fonts or images; the page isn't stored by the browser. No new packages.

## Phases

Each is shown working before the next starts.

1. **The page,** on the computer only, with made-up data, at phone size.
2. **The lock:** PIN, lockout and sign-out, still on the computer only.
3. **Real data and the briefings,** behind the lock.
4. **Tailscale and the window,** then a test on your own phone. Only you can do that one.
5. **The guide** and the README.

The team map, the same way:

1. **Made-up teams,** on the computer (`node phone.mjs sample`). Built.
2. **Real teams,** on your phone. Built; not yet seen on a real phone.
3. **A running Night Shift** as the same map: now part of the universe, below, which also took the place of the flat map on the phone.

## Next: agreed 2026-12-27

Each phase is shown working before the next starts.

1. **A tidy main page.** Built; not yet seen on a real phone.
2. **The universe,** full screen, with the rest of the page in a drawer. Drag to turn, pinch to zoom, two fingers to move, tap a team to fly to it. **Center** brings the view back. Names face you; a team that
   needs you glows red. It draws only when touched or when something changed, and not while the screen is off. Where members go stays in `bin/teammap.mjs`. Built; seen with made-up teams, not yet on a real phone.
3. **Read what agents say.** Built, see above. Tried with a real conversation on Linux.
4. **Answer a team's questions,** with a confirmation. Built, see above. Tried with a real team's question on Linux up to the answer being recorded; that the lead gets it was only tested with a stand-in for Herdr. Not yet on a real phone.
5. **Full control.** In phases of its own, see below. The first two are built.

The choices, which keep holding for the three levels that are built:

1. **What the phone may do** is one setting in the Phone page window, changed only at the computer: **Status only** (as today, and what it stays on), **Read**, or **Read and answer**. Setup doesn't ask.
2. **In a conversation:** what you and the agents wrote, and plain step lines such as "Edited a file". No file contents, commands or their output. What looks like a password or key is hidden; that catches the
   common kinds, not every one.
3. **Team members only.** Ordinary conversations stay counts.
4. **Never from the phone at these levels:** approving a release or a permission, merging, deleting, changing settings or the PIN. Going down a level is possible at any of them.
5. **The PIN** opens the page, and nothing asks for it again after that. (Until 2026-12-28 the first answer did.) The computer keeps a list of what was answered from the phone.
6. **No new instructions to agents** from the phone, except with Full control.

Tests: a made-up secret in a title, message, question and path never reaches the page; every address refuses without a PIN and without the right
account; the lockout holds after a restart; no request changes a file outside the page's own.

Tried on Linux with real Tailscale and a private test network (which has no certificates, so with HTTP in the place of HTTPS): the owner's phone gets
in with the PIN; a guest is refused, also when it claims to be the owner; sharing ends within a second after Switch off or when the page's program is killed, and
within a minute after Chatdeck freezes or crashes. On Windows, a real phone
opens it over HTTPS. When Herdr is closed there, the
page stops and `tailscale serve status` says nothing is shared. A crash and a forced end were only tried on Linux.

## Full control: agreed 2026-12-28

In the place of a chat with leads only.

1. A fourth level, **Full control**, under **What the phone may do** in the Phone page window. Off until it is chosen. Status only, Read, and Read and answer stay as they are.
2. You can write to **any agent**. For one that isn't a lead, the page warns first: its lead doesn't know what you said, so the two can work against each other.
3. **Skills with `/`:** the same list as in that agent's chat on the computer, from the same code.
4. **Push, merge, release, install, delete and approving a permission are possible,** each after a warning that says what will happen and a slider to confirm.
5. **Text, files and photos,** reading the replies, and the controls you have at the computer.
6. **What it shows.** Everything the chat on the computer shows, for ordinary conversations too: code, commands and their output. What looks like a password or key stays hidden; that catches the common kinds, not every one.
7. **What needs the slider.** Buttons that can't be taken back or let something out: allowing a permission, a release, stopping or deleting a team, discarding a night. And a message that reads like it asks for such a thing. A button is known for
   certain; a message goes by its words, so one can slip through, and what an agent does by itself afterwards isn't covered. The agents' own permission rules keep working as they do at the computer.
8. **What stays at the computer.** Choosing Full control, changing the PIN, and whose Tailscale account it is. From the phone you can only go down a level or switch the page off. Otherwise someone who has the phone could give themselves more.
9. **The PIN** isn't asked for again once the page is open. The page still locks after 15 minutes without a tap. Everything done from the phone is in the list on the computer.
10. **Files and photos:** up to 25 MB each. They go to a folder of Chatdeck's own on the computer, not into the project, and the agent is told where. They are deleted after 7 days.

**The risk:** agents can run commands, so whoever has the unlocked phone and the PIN can do what your account on that computer can.

**The phases,** each shown working before the next starts:

1. **Chat:** text to any agent, skills with `/`, the warning, the slider and the list. Built; tried on Linux with a real Chatdeck and running conversations, not yet on a real phone.
2. **The controls of a conversation:** its permission prompts and questions, stop, what is queued, model and effort. Going down a level or switching the page off. Built; on Linux a real Claude Code asked for a permission, got it from the page and went on, and was stopped; its model and effort changed. Its replies came from a stand-in. Not yet on a real phone.
3. **Files and photos:** up to 10 with a message. They leave the phone when it is sent. A photo in Apple's own format becomes a JPEG first, since agents can't read the other. Built; on Linux a real Claude Code got a photo and a text file and read both, and a file of 8 days old was deleted. Not yet on a real phone.
4. **Teams and Night Shift:** start, pause and stop a team, tasks and members; start and stop a shift, keep and discard. Built, see above. Tried through the page on Linux with a real Chatdeck: a team was stopped and deleted, a task added, a new project made and opened, a real Claude Code's question whether to trust that folder answered, a shift started and stopped, and a night discarded, brought back and kept. Its agents were stand-ins. Starting a team or a member and Release were only tested with a stand-in for Herdr. Not yet on a real phone.

No control is written twice: each goes through the same program or code as the button at the computer.

## Not in this version

Notifications, usage reports, several people, access without Tailscale.

## The four choices

1. **Task titles are shown.** They come from the backlog, or for a team from its task board, not from a conversation. Otherwise: "worker 1: running the tests" without a title.
2. **Space and team names are shown.** Otherwise: "Space 1", "Space 2".
3. **Briefings are shown whole,** with the file names and commands in them. Otherwise: only the bottom line, what was done and what was parked.
4. **PIN again after 15 minutes** without a tap.
