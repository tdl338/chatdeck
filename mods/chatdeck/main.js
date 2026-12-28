// Chatdeck: a chat-first Herdr layout. One mod, several parts, chosen by props.part:
//   rail (spaces and their agents), top (title bar), chat, status, coord (Coordination),
//   search and pop (overlays), tools (the tools bar), toolpop (a tool's card), hub (the tools page),
//   dash (the Dashboard), cleanup (the Clean up dialog), copy (the Copy menu), setup (the quick start), awake (keeping the computer awake for Night Shift), night (the Night Shift window), nightview (Night View), skills (the Skills window), phone (the Phone page window) and report (the Reports page). Data comes from Claude Code's session logs, the status line
//   bridge (bin/statusline.mjs), Frugal's status files and the team command (bin/team.mjs).
import { View } from "gpui-kit";
import { props } from "herdr";
import { Rail } from "./lib/rail.js";
import { Top, Header } from "./lib/top.js";
import { Chat } from "./lib/chat.js";
import { Status } from "./lib/status.js";
import { Coord } from "./lib/coord.js";
import { Search } from "./lib/search.js";
import { Pop } from "./lib/pop.js";
import { RowMenu } from "./lib/rowmenu.js";
import { ToolsBar, ToolPop, Hub } from "./lib/tools.js";
import { Dev } from "./lib/dev.js";
import { Dash } from "./lib/dash.js";
import { Cleanup } from "./lib/cleanup.js";
import { CopyMenu } from "./lib/copy.js";
import { Setup } from "./lib/setup.js";
import { Awake } from "./lib/awake.js";
import { Night } from "./lib/night.js";
import { NightView } from "./lib/nightview.js";
import { Skills } from "./lib/skills.js";
import { Report } from "./lib/report.js";
import { Phone } from "./lib/phone.js";

const PARTS = { header: Header, rail: Rail, top: Top, chat: Chat, status: Status, coord: Coord, search: Search, pop: Pop, digest: Chat, rowmenu: RowMenu, tools: ToolsBar, toolpop: ToolPop, hub: Hub, dev: Dev, dash: Dash, cleanup: Cleanup, copy: CopyMenu, setup: Setup, awake: Awake, phone: Phone, night: Night, nightview: NightView, skills: Skills, report: Report };

// This copy becomes the part itself (not a view nested inside a wrapper), so Herdr's live-data
// and shared-state updates re-render the part directly.
export default class Chatdeck extends View {
  init(p, cx) {
    const Part = PARTS[(props() ?? {}).part] ?? Chat;
    Object.setPrototypeOf(this, Part.prototype);
    return Part.prototype.init?.call(this, p, cx);
  }
}
