// A pi extension: tells the Chatdeck layout which session file a terminal's pi is writing, its model, how full
// its context is and what it has cost. Load it with `pi -e <this file>`; Chatdeck's own "New pi conversation" does.
// Kept apart from Claude Code's bridge (chatdeck-data/sessions) so nothing that reads those finds pi conversations.
import { mkdirSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export default function (pi: any) {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal || !/^[\w-]+$/.test(terminal)) return;
  const dir = join(process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app"), "chatdeck-data", "pi-sessions");
  const file = join(dir, terminal + ".json");

  const save = (ctx: any) => {
    try {
      const usage = ctx.getContextUsage?.();
      let cost = 0;
      for (const e of ctx.sessionManager.getEntries()) cost += e.message?.usage?.cost?.total ?? e.usage?.cost?.total ?? 0;
      const record = {
        at: new Date().toISOString(),
        agent: "pi",
        terminal,
        session_id: ctx.sessionManager.getSessionId(),
        transcript_path: ctx.sessionManager.getSessionFile() ?? null,
        cwd: ctx.cwd,
        model: ctx.model ? { id: ctx.model.id, display_name: ctx.model.name || ctx.model.id } : null,
        context_window: usage?.tokens != null && usage.contextWindow ? { used_percentage: (usage.tokens / usage.contextWindow) * 100, context_window_size: usage.contextWindow } : null,
        cost: { total_cost_usd: cost },
      };
      mkdirSync(dir, { recursive: true });
      writeFileSync(file + ".tmp", JSON.stringify(record));
      renameSync(file + ".tmp", file);
    } catch {}
  };

  for (const name of ["session_start", "agent_start", "turn_end", "agent_settled", "model_select", "session_compact"]) pi.on(name, async (_event: any, ctx: any) => save(ctx));
  pi.on("session_shutdown", async () => { try { unlinkSync(file); } catch {} });
}
