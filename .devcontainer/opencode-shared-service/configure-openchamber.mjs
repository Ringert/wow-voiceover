import fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { applyEdits, modify, parse } from "jsonc-parser";

const settings = {
  "openchamber.useSharedOpenCodeService": true,
  "openchamber.apiUrl": "",
  "openchamber.opencodeBinary": "/usr/local/bin/opencode",
};

function updatedSettings(original) {
  const errors = [];
  const current = parse(original, errors, { allowTrailingComma: true });
  if (
    errors.length ||
    !current ||
    typeof current !== "object" ||
    Array.isArray(current)
  ) {
    throw new Error("Invalid settings");
  }

  // A manually configured external endpoint takes precedence in OpenChamber.
  if (current["openchamber.apiUrl"]?.trim()) {
    console.warn(
      "OpenChamber: Eigene API-URL aktiv. Für den gemeinsamen Dienst openchamber.apiUrl leeren.",
    );
    return original;
  }

  let text = original;
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: "\n" };
  for (const [key, value] of Object.entries(settings)) {
    if (current[key] !== value) {
      text = applyEdits(
        text,
        modify(text, [key], value, { formattingOptions }),
      );
    }
  }
  return text;
}

function configure(file) {
  // Leave first-time setup to Dev Containers, including all other defaults.
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (
    !stat.isFile() ||
    stat.uid !== process.getuid() ||
    fs.realpathSync(file) !== file
  ) {
    throw new Error("Unusable settings file");
  }

  const original = fs.readFileSync(file, "utf8");
  const text = updatedSettings(original);
  if (text === original) return;

  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
  try {
    if (fs.readFileSync(file, "utf8") === original) {
      fs.renameSync(temp, file);
    } else {
      throw new Error("Concurrent settings change");
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

for (const folder of [".vscode-server", ".vscode-server-insiders"]) {
  try {
    configure(join(homedir(), folder, "data", "Machine", "settings.json"));
  } catch {
    console.warn(
      `OpenChamber: ${folder}/data/Machine/settings.json prüfen. Datei unverändert.`,
    );
  }
}
