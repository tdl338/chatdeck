# Night View (spec)

A dark, dimmable, look-only picture of a Night Shift at work, to glance at from across the room. Agreed 2026-12-25.

- **Where:** it fills the Herdr window. Close or Esc goes back to the main window. It opens from a button in the Night Shift
  window and an icon on the sidebar row while a shift runs. It never opens by itself.
- **The picture:** Coordination's team map: the Lead in the middle, "worker 1", "worker 2" and so on around it. A worker
  keeps its place all night while its task changes.
- **A box shows** the name, the state, the model, the task's title and one plain line for the current step ("Running the
  tests"). No code, no file names, no effort level.
- **A line shows** how often work passed between the Lead and that worker: handed out, reported, sent back, accepted or
  parked. It gets thicker with the number and lights up briefly when something passes. Workers never talk to each other
  during a Night Shift, so there are no other lines.
- **Stats:** time left, done, being worked on, parked; a meter for the 5-hour limit and one for the weekly limit: how full, how much it went
  up since the start, and a mark where the shift stops. No tokens, no costs.
- **Ticker:** one line at the bottom that changes every few seconds: Done, Working on, Parked for you.
- **Brightness:** a slider. It is remembered, never too dark to read. The slider and Close appear when
  the mouse moves and fade out after a few seconds. The picture shifts by a few pixels now and then to spare the screen.
- **Going black** (2026-12-26, replaces "nothing dims by itself"): after 2 minutes without the mouse (1, 2, 5 or 10; it is remembered,
  and there is no "never") all of it is plain black, so nothing burns into the screen. Moving the mouse brings it back, up to date. It stays
  black when the shift ends. A mouse that reports a move of a few pixels without being touched doesn't wake it.
- **Only for looking:** Stop stays in the Night Shift window.
- **When the shift ends:** it stays dark, says "Shift finished: 5 done, 2 parked" and offers Open briefing. The briefing
  doesn't open by itself while Night View is open. No sounds.
- **Not in this version:** daytime teams, a small floating card.

Chatdeck can only dim its own window: not the monitor, the taskbar or Herdr's title bar, and it doesn't keep the screen from turning off. Letting the
system turn the monitor off, while the computer stays awake, is the best protection against burn-in.
