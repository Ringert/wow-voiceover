#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const role = "project_setup";
const usage = "Aufruf: node tools/setup/initialize-project.mjs [--help]";

function hasSetupTodo(root) {
  try {
    const file = lstatSync(join(root, "TODO.md"));
    if (!file.isFile()) {
      throw new Error("TODO.md muss eine reguläre Datei im Projekt sein.");
    }
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export function main(
  argv,
  {
    root = projectRoot,
    interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY),
    launch = spawnSync,
    stdout = console.log,
    stderr = console.error,
  } = {},
) {
  if (
    argv.length === 1 &&
    (argv[0] === "--help" || argv[0] === "-h")
  ) {
    stdout(usage);
    return 0;
  }
  if (argv.length !== 0) {
    stderr(usage);
    return 2;
  }
  if (!interactive) {
    stderr("Die Projekteinrichtung braucht ein interaktives Terminal im Devcontainer.");
    return 2;
  }

  let resume;
  try {
    resume = hasSetupTodo(root);
  } catch (error) {
    stderr(error.message);
    return 1;
  }
  const prompt = resume
    ? "Projektsetup fortsetzen. Lies die offenen Schritte in TODO.md unter Projekteinrichtung und schlage den nächsten Schritt vor. Ändere noch nichts."
    : "Projektsetup beginnen. Prüfe zuerst den vorhandenen Projektstand und stelle mir dann die erste offene Einrichtungsfrage. Ändere noch nichts.";
  const child = launch("opencode", ["mini", "--agent", role, "--prompt", prompt], {
    cwd: root,
    stdio: "inherit",
  });
  if (child.error) {
    stderr(
      child.error.code === "ENOENT"
        ? "OpenCode wurde nicht gefunden. Öffne das Projekt im VS-Code-Devcontainer."
        : "OpenCode konnte nicht im Projektterminal geöffnet werden.",
    );
    return 1;
  }
  switch (child.signal) {
    case "SIGINT": return 130;
    case "SIGTERM": return 143;
    case "SIGHUP": return 129;
    default: return child.status ?? 1;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
