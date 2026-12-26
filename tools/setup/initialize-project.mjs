#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const role = "project_setup";
// Ohne --model kann Mini trotz Rollenprofil auf das Standardmodell ausweichen.
const model = "openai/gpt-6.3-astra#max";
const usage = "Aufruf: node tools/setup/initialize-project.mjs [--help]";

function hasSetupTodo(root) {
  try {
    let directory = root;
    for (const part of [".local", "tools", "setup"]) {
      directory = join(directory, part);
      if (!lstatSync(directory).isDirectory()) {
        throw new Error(".local/tools/setup muss aus regulären Verzeichnissen bestehen.");
      }
    }
    const file = lstatSync(join(directory, "TODO.md"));
    if (!file.isFile()) {
      throw new Error(".local/tools/setup/TODO.md muss eine reguläre Datei sein.");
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
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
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
    ? "Projektsetup fortsetzen. Lies die offenen Schritte in .local/tools/setup/TODO.md unter Projekteinrichtung und schlage den nächsten Schritt vor. Ändere noch nichts."
    : "Projektsetup beginnen. Prüfe zuerst den vorhandenen Projektstand und stelle mir dann die erste offene Einrichtungsfrage. Ändere noch nichts.";
  const child = launch(
    "opencode",
    ["mini", "--agent", role, "--model", model, "--prompt", prompt],
    { cwd: root, stdio: "inherit" },
  );

  if (child.error) {
    stderr(
      child.error.code === "ENOENT"
        ? "OpenCode wurde nicht gefunden. Öffne das Projekt im VS-Code-Devcontainer."
        : "OpenCode konnte nicht im Projektterminal geöffnet werden.",
    );
    return 1;
  }
  switch (child.signal) {
    case "SIGINT":
      return 130;
    case "SIGTERM":
      return 143;
    case "SIGHUP":
      return 129;
    default:
      return child.status ?? 1;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
