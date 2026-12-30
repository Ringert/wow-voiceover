import { realpathSync } from "node:fs";
import { resolve } from "node:path";

// Only the registered classic worktree may use the source checkout's Penpot
// tools with its own gallery, private screenshots and isolated editor stack.
async function root() {
  const source = resolve(import.meta.dirname, "../..");
  const linked = process.env.RALPH_PENPOT_WORKTREE;
  if (!linked || linked === source) return source;
  const { locate } = await import("../ralph/project-profile.mjs");
  const { savedRun } = await import("../setup/inventory.mjs");
  const info = locate(process.cwd());
  if (
    linked !== realpathSync(process.cwd()) ||
    linked !== info.checkout ||
    linked !== info.worktree
  )
    throw new Error("Privaten Penpot-Arbeitsordner prüfen.");
  const run = savedRun(info, { assignedWorktree: true });
  if (run?.checkout !== source || run.channel !== "opencode")
    throw new Error("Zugeordnetes Penpot-Projekt prüfen.");
  return linked;
}

export const projectRoot = await root();
