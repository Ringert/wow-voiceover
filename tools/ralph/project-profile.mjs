import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { repositoryFromRemote } from "../story-link/github.mjs";
import { deliveryCategories } from "./epic-policy.mjs";
import { epicProfile } from "./epic-state.mjs";

// Git and gh need the same project identity as Ralph, without loading the
// worker, journal or Signal integration for each credential request.
export function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function locate(cwd, env = process.env) {
  const checkout = realpathSync(git(cwd, "rev-parse", "--show-toplevel"));
  const repo = repositoryFromRemote(
    git(checkout, "remote", "get-url", "origin"),
  ).toLowerCase();

  if (repo.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("Invalid GitHub repository path.");
  }
  const homeBase = join(homedir(), ".local", "state", "ralph");
  const base =
    env.RALPH_STATE_DIR ||
    join(env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "ralph");

  if (!isAbsolute(base)) {
    throw new Error("Ralph state requires an absolute directory.");
  }
  const directory = join(base, repo);
  const pathFromCheckout = relative(checkout, directory);
  const inProject =
    !pathFromCheckout ||
    (!pathFromCheckout.startsWith("../") && pathFromCheckout !== "..");

  const projectBase = join(checkout, ".local", "ralph");
  if (inProject && resolve(base) !== projectBase) {
    throw new Error(
      "Project Ralph state must use the ignored .local/ralph directory.",
    );
  }
  if (inProject) {
    for (const dir of [
      join(checkout, ".local"),
      projectBase,
      join(projectBase, repo.split("/")[0]),
      directory,
    ]) {
      if (existsSync(dir) && realpathSync(dir) !== dir) {
        throw new Error("Ralph project state must not follow symlinks.");
      }
    }
    git(
      checkout,
      "check-ignore",
      "-q",
      "--",
      relative(checkout, join(directory, "journal.sqlite")),
    );
    if (existsSync(join(homeBase, repo, "journal.sqlite"))) {
      throw new Error(
        "Ralph-Journal im Container-Home gefunden. Kläre vor dem Start, welches Journal zu diesem Projekt gehört.",
      );
    }
  }

  return { repo, checkout, directory, worktree: join(directory, "worktree") };
}

export function readConfig(directory) {
  const path = join(directory, "config.json");
  const value = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("config.json must contain an object.");
  }

  if (value.epicFlow !== undefined) {
    throw new Error(
      "Die App-Zuordnung gehört in das erzeugte app-profile.json. Prüfe das Projekt mit npm run setup.",
    );
  }
  const generated = join(directory, "app-profile.json");
  if (existsSync(generated)) {
    const app = epicProfile(JSON.parse(readFileSync(generated, "utf8")));

    if (!app) {
      throw new Error(
        "App-Profil fehlt oder ist ungültig. Ralph-Setup erneut ausführen.",
      );
    }
    value.epicFlow = app;
  }
  // Hash and use the same order at setup, start and each subsequent tick.
  // Keep the file and all order-sensitive fields (such as argv) untouched.
  if (value.epicFlow && value.epicPolicy) {
    for (const kind of deliveryCategories) {
      const choices = value.epicPolicy[kind];
      if (Array.isArray(choices)) {
        choices.sort();
      }
    }
  }

  return value;
}
