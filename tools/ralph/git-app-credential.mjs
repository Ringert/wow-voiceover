import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { repositoryFromRemote } from "../story-link/github.mjs";

const project = fileURLToPath(new URL("../../", import.meta.url));
const tokenHelper = fileURLToPath(
  new URL("../../.secrets/ralph-github-app-token", import.meta.url),
);

const quiet = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };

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
  const remote = execFileSync(
    "git",
    ["-C", project, "remote", "get-url", "origin"],
    quiet,
  );

  const repo = repositoryFromRemote(remote).toLowerCase();
  if (path.replace(/\.git$/i, "").toLowerCase() !== repo) {
    return;
  }
  const token = execFileSync(process.execPath, [tokenHelper, repo], {
    ...quiet,
    timeout: 35000,
    maxBuffer: 4096,
  }).trim();

  if (!/^[\x21-\x7e]+$/.test(token)) {
    return;
  }

  return token;
}

// Never persist installation credentials via Git's store/erase operations.
if (process.argv[2] === "get") {
  let token;
  try {
    token = credential();
  } catch {
    // Do not leak Git configuration, helper output, or credential material.
    process.stderr.write(
      "GitHub-App-Zugang für den Dev Container nicht verfügbar. Projekt-App und .secrets/ prüfen.\n",
    );
  }
  process.stdout.write(
    token ? `username=x-access-token\npassword=${token}\n\n` : "quit=true\n\n",
  );
}
