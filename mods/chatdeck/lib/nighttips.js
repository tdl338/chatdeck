// What each button and link in the Night Shift windows does, shown when the mouse rests on it. By id, without the part after it that names a row.
// scripts/test-resetshift.mjs checks that none is missing.
import { div } from "gpui-kit";
import { btn as plain } from "./common.js";

export const TIPS = {
  // the start form, a running shift and the briefing
  "ni-start": "Starts the team now, on a separate copy of your project.",
  "ni-last": "Opens the newest Morning Briefing.",
  "ni-profiles": "Named sets of choices for how a shift runs: workers, time and limits.",
  "ni-lists": "Small tasks your conversations prepare for a shift. You approve them first.",
  "ni-awake": "Shows whether this computer sleeps, and where to change that. The monitor may turn off.",
  "ni-close": "Closes this window. Nothing else changes.",
  "ni-stop": "Ends the shift early. The team stops, and the briefing is written.",
  "ni-view": "Shows the agents at work, full screen. You can dim it.",
  "nv-brief": "Opens the Morning Briefing of this shift.",
  "nv-close": "Leaves Night View. A running shift goes on without it.",
  "ni-copy": "Copies the whole briefing as text, to paste into a conversation.",
  "ni-discard": "Sets this work aside. Your project doesn't change, and you can bring it back for 30 days.",
  "ni-some": "Choose which finished tasks go into your project.",
  "ni-keep": "Tests the work together with your project, then adds all of it.",
  "ni-keep-some": "Tests the ticked tasks together with your project, then adds only those.",
  "ni-day": "Opens a Claude conversation that has read the handoff and tells you where things stand.",
  "ni-bring": "Takes the work out of storage, so you can choose again.",
  "ni-new": "Opens the form to start another shift.",
  "ni-undo": "Copies the command that takes this night out of your project again.",
  "ni-back": "Back to the briefing. Nothing is kept yet.",
  "ni-back-list": "Back to the Reset List. Nothing is planned yet.",
  "ni-plan": "Plans the shift. It starts by itself 5 minutes after your 5-hour limit resets.",
  // Reset Lists
  "nl-no": "Closes this. Nothing is asked or started.",
  "nl-back": "Back to the projects. Your list is kept.",
  "nl-tonight": "Asks the ticked projects' conversations to write tasks, for a shift you start yourself.",
  "nl-after": "For a shift that starts by itself once your 5-hour limit has reset. You approve its tasks first.",
  "nl-change": "Lets you change the list. It then needs your approval again.",
  "nl-plan": "Shows the shift that waits. You can delay or cancel it there.",
  "nl-start": "Opens the start form with this list. You press Start yourself.",
  "nl-approve": "Saves the list as you see it. Only what you approve can run.",
  "nl-open": "Shows the tasks on this project's list.",
  "nl-save": "Asks the conversation to save (commit) its files, so a shift can use them.",
  "nl-may": "Chooses whether Chatdeck brings up this project when you get close to your limit.",
  "nl-go": "Opens that conversation.",
  "nl-more": "Shows or hides exactly what the team is told.",
  "nl-up": "Do this task earlier.",
  "nl-down": "Do this task later.",
  "nl-out": "Takes the task off the list, or puts it back. Counts when you approve.",
  "nl-prof": "Choose how a shift on this project runs after a reset.",
  // a shift that waits for the reset
  "nr-close": "Closes this window. The shift still starts by itself.",
  "nr-cancel": "The shift won't start. Your approved list is kept.",
  "nr-list": "Shows the tasks it will work through.",
  "nr-later": "Moves the start one hour later.",
  "nr-now": "Starts the shift right away.",
  // several projects, one after another
  "nm-back": "Back to the projects. Nothing is started.",
  "nm-start": "Works through these projects in this order.",
  "nm-open": "Shows what this project may run and what to leave alone.",
  "nm-up": "Do this project earlier.",
  "nm-down": "Do this project later.",
  "nm-out": "Leaves this project out this time, or puts it back. Its list is kept.",
  "nm-list": "Opens this project's list, to look at and approve.",
  "nm-cut": "This project is finished as planned. The ones after it don't start and keep their lists.",
  "nm-brief": "Opens this project's Morning Briefing, where you choose what to keep.",
  "nm-its": "Opens this project's list, which is kept.",
  // profiles
  "np-new": "Makes a new profile.",
  "np-back": "Back to the start form.",
  "np-change": "Changes this profile, for every project that uses it.",
  "np-copy": "Makes a new profile that starts with the same choices.",
  "np-delete": "Asks first, then removes this profile.",
  "np-yes": "Removes this profile for good.",
  "np-no": "Doesn't delete it.",
  "np-cancel": "Leaves the profile as it was.",
  "np-save": "Saves the profile. A shift that is already running keeps its old choices.",
};
const LABELS = { "nl-no Back": "Back to the start form." };
/** The note for an id such as "nl-up-R1" or "nl-save0". */
export function tipOf(id, label) {
  if (LABELS[id + " " + label]) return LABELS[id + " " + label];
  for (let x = String(id).replace(/\d+$/, ""); x; x = x.includes("-") ? x.slice(0, x.lastIndexOf("-")) : "") if (TIPS[x]) return TIPS[x];
  return null;
}
export const tipped = (el, id, label) => { const x = tipOf(id, label); return x ? el.tooltip(x) : el; };
/** A small button that looks like a link. */
export const link = (t, id, name, go) => tipped(div().id(id).flex_none().px(4).text_size(12.5).text_color(t.accent).cursor_pointer().on_click(go).child(name), id);
export const btn = (t, id, label, go, kind) => tipped(plain(t, id, label, go, kind), id, label);
