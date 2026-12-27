import { readFileSync } from "node:fs";
import { clearGitDirectory } from "./git-access.mjs";
import { workspaceApp } from "./workspace-app.mjs";

function credential() {
  const request = new Map();
  for (const line of readFileSync(0, "utf8").split("\n")) {
    if (!line) {
      break;
    }
    const separator = line.indexOf("=");
    if (separator < 1) {
      return;
    }
    const key = line.slice(0, separator);
    if (!["protocol", "host", "path"].includes(key)) {
      continue;
    }
    if (request.has(key)) {
      return;
    }
    request.set(key, line.slice(separator + 1));
  }
  if (
    request.get("protocol") !== "https" ||
    request.get("host")?.toLowerCase() !== "github.com"
  ) {
    return;
  }
  const path = request.get("path") ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(path)) {
    return;
  }
  clearGitDirectory();
  const app = workspaceApp();
  if (path.replace(/\.git$/i, "").toLowerCase() !== app.repo) {
    return;
  }

  return app.token();
}

// Never persist installation credentials via Git's store/erase operations.
if (process.argv[2] === "get") {
  let token;
  try {
    token = await credential();
  } catch {
    // Do not leak Git configuration, helper output, or credential material.
    process.stderr.write(
      "GitHub-App-Zugang für den Dev Container nicht verfügbar. Projekt-App im Setup prüfen.\n",
    );
  }
  process.stdout.write(
    token ? `username=x-access-token\npassword=${token}\n\n` : "quit=true\n\n",
  );
}
