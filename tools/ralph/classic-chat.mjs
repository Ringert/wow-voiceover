import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { savedRun } from "../setup/inventory.mjs";
import { locate } from "./project-profile.mjs";

// Invoke the reviewed tools from the product worktree, even on a branch
// containing an older CLI. Quote the checkout path for the container shell.
export function projectCommand(run, tool) {
  const file = join(run.checkout, "tools", tool, "cli.mjs");
  return `node '${file.replaceAll("'", "'\\''")}'`;
}

// In V2 a parent's .opencode/opencode.json takes precedence over direct
// opencode.json files, even when the product branch still defines Penpot.
export function prepareClassicChat(
  worktree,
  { checkout, stateDirectory },
  repo,
) {
  const info = locate(worktree);
  if (
    info.checkout !== worktree ||
    info.worktree !== worktree ||
    info.repo !== repo ||
    info.directory !== stateDirectory ||
    realpathSync(stateDirectory) !== stateDirectory
  )
    throw new Error("OpenCode: Zuordnung des Ralph-Arbeitsordners prüfen.");
  const run = savedRun(info, { assignedWorktree: true });
  if (run?.checkout !== checkout || run.channel !== "opencode")
    throw new Error("OpenCode: ursprüngliches Ralph-Projekt prüfen.");
  const plugin = ".opencode/plugins/ralph";
  const source = join(checkout, plugin);
  for (const file of [
    join(source, "index.js"),
    join(checkout, "tools/communication/context.mjs"),
  ]) {
    if (!lstatSync(file).isFile() || realpathSync(file) !== file)
      throw new Error(
        "OpenCode: Chat-Werkzeuge im ursprünglichen Projekt prüfen.",
      );
  }
  const folder = join(stateDirectory, ".opencode");
  const path = join(folder, "opencode.json");
  const penpot = JSON.parse(
    readFileSync(join(checkout, "opencode.json"), "utf8"),
  ).mcp?.servers?.penpot;
  const usePenpot =
    penpot?.type === "local" &&
    !penpot.disabled &&
    penpot.command?.length === 2 &&
    penpot.command[0] === "node" &&
    penpot.command[1] === "tools/penpot/server.mjs";
  const expected =
    JSON.stringify(
      {
        plugins: [pathToFileURL(source).href],
        ...(usePenpot && {
          mcp: {
            servers: {
              penpot: {
                type: "local",
                command: ["node", join(checkout, penpot.command[1])],
                cwd: worktree,
                environment: { RALPH_PENPOT_WORKTREE: worktree },
                protocol: penpot.protocol,
                codemode: penpot.codemode,
                timeout: penpot.timeout,
              },
            },
          },
        }),
        policies: [
          {
            action: "plugin.use",
            resource: join(worktree, plugin),
            effect: "deny",
          },
          { action: "mcp.use", resource: "signal", effect: "deny" },
          {
            action: "skill.use",
            resource: "signal-communication",
            effect: "deny",
          },
        ],
      },
      null,
      2,
    ) + "\n";
  const conflict =
    "Vorhandene OpenCode-Konfiguration im privaten Ralph-Ordner prüfen.";
  const inspect = (name) => lstatSync(name, { throwIfNoEntry: false });
  const found = inspect(folder);
  if (
    (found && (!found.isDirectory() || found.uid !== process.getuid())) ||
    inspect(join(stateDirectory, "opencode.json")) ||
    inspect(join(stateDirectory, "opencode.jsonc")) ||
    inspect(join(folder, "opencode.jsonc"))
  )
    throw new Error(conflict);
  if (!found) mkdirSync(folder, { mode: 0o700 });
  const stat = inspect(path);
  if (!stat) {
    writeFileSync(path, expected, { flag: "wx", mode: 0o600 });
    return;
  }
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    stat.size !== Buffer.byteLength(expected) ||
    readFileSync(path, "utf8") !== expected
  )
    throw new Error(conflict);
}
