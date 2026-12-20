// Chatdeck: a chat-first Herdr layout. One mod, several parts, chosen by props.part:
//   rail (spaces and their agents), top (title bar), chat, status, coord (Coordination),
//   search and pop (overlays), tools (the tools bar), toolpop (a tool's card) and hub (the tools page), dash (the Dashboard). Data comes from Claude Code's session logs, the status line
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

const PARTS = { header: Header, rail: Rail, top: Top, chat: Chat, status: Status, coord: Coord, search: Search, pop: Pop, digest: Chat, rowmenu: RowMenu, tools: ToolsBar, toolpop: ToolPop, hub: Hub, dev: Dev, dash: Dash };

// This copy becomes the part itself (not a view nested inside a wrapper), so Herdr's live-data
// and shared-state updates re-render the part directly.
export default class Chatdeck extends View {
  init(p, cx) {
    const Part = PARTS[(props() ?? {}).part] ?? Chat;
    Object.setPrototypeOf(this, Part.prototype);
    return Part.prototype.init?.call(this, p, cx);
  }
}
