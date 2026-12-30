import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { repositoryFromRemote } from "../story-link/github.mjs";
import { isOid } from "../story-link/contracts.mjs";
import { deliveryCategories } from "./epic-policy.mjs";
import { epicProfile } from "./epic-state.mjs";

// Git and gh need the same project identity as Ralph, without loading the
// worker, journal or OpenCode integration for each credential request.
export function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

// A 40-character prefix is not a full revision in a SHA-256 checkout.
export function devRevision(checkout, refs) {
  const sha = /^([a-f0-9]+)\trefs\/heads\/dev$/.exec(refs)?.[1];
  if (
    !isOid(sha) ||
    git(checkout, "rev-parse", "--show-object-format") !==
      (sha.length === 64 ? "sha256" : "sha1")
  ) {
    throw new Error("Vollständige Revision von origin/dev prüfen.");
  }
  return sha;
}

export function commonDirectory(checkout) {
  return realpathSync(
    git(checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
}

// The classic chat runs in a linked worktree below the private directory.
// The shared OpenCode server may not inherit the terminal's RALPH_STATE_DIR.
// Only the registered pair may use the enclosing checkout's project profile.
function stateCheckout(checkout, repo, stateBase) {
  const suffix = sep + join(".local", "ralph", repo, "worktree");
  if (!checkout.endsWith(suffix)) return checkout;
  const owner = checkout.slice(0, -suffix.length);
  const entries = git(checkout, "worktree", "list", "--porcelain", "-z").split(
    "\0",
  );
  // XDG_STATE_HOME=$HOME/.local also ends in .local/ralph. In that case the
  // enclosing directory need not be a checkout. savedRun checks the actual
  // source repository from the assigned journal before any worker can use it.
  if (
    !entries.includes("worktree " + owner) &&
    checkout === join(stateBase, repo, "worktree")
  )
    return checkout;
  if (
    !owner ||
    !entries.includes("worktree " + owner) ||
    !entries.includes("worktree " + checkout) ||
    commonDirectory(owner) !== commonDirectory(checkout)
  ) {
    throw new Error("Zuordnung des privaten Ralph-Arbeitsordners prüfen.");
  }
  return owner;
}

export function locate(
  cwd,
  env = process.env,
  { initializeEpic = false } = {},
) {
  const checkout = realpathSync(git(cwd, "rev-parse", "--show-toplevel"));
  const repo = repositoryFromRemote(
    git(checkout, "remote", "get-url", "origin"),
  ).toLowerCase();

  if (repo.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("Invalid GitHub repository path.");
  }
  const homeBase = join(homedir(), ".local", "state", "ralph");
  const stateBase = env.XDG_STATE_HOME
    ? join(env.XDG_STATE_HOME, "ralph")
    : homeBase;
  const owner = stateCheckout(checkout, repo, env.RALPH_STATE_DIR || stateBase);
  const projectBase = join(owner, ".local", "ralph");
  const configured = ["journal.sqlite", "config.json", "app-profile.json"].some(
    (file) => existsSync(join(projectBase, repo, file)),
  );
  // Only an explicit Epic bootstrap chooses a fresh project directory.
  // Inventory, credential lookup and classic workers retain their usual path.
  const base =
    env.RALPH_STATE_DIR ||
    (initializeEpic || owner !== checkout || configured
      ? projectBase
      : stateBase);

  if (!isAbsolute(base)) {
    throw new Error("Ralph state requires an absolute directory.");
  }
  if (initializeEpic && (owner !== checkout || resolve(base) !== projectBase))
    throw new Error(
      "Für das Epic-Profil RALPH_STATE_DIR im ursprünglichen Projekt prüfen.",
    );
  const directory = join(base, repo);
  const worktree = join(directory, "worktree");
  const pathFromCheckout = relative(owner, directory);
  const inProject =
    !pathFromCheckout ||
    (!isAbsolute(pathFromCheckout) &&
      !pathFromCheckout.startsWith(".." + sep) &&
      pathFromCheckout !== "..");

  const journal = join(directory, "journal.sqlite");
  const present = (file) => lstatSync(file, { throwIfNoEntry: false });
  const sidecars = (file) =>
    ["-wal", "-shm", "-journal"].some((suffix) => present(file + suffix));
  if (!present(journal) && sidecars(journal))
    throw new Error(
      "SQLite-Restdateien vor der Anlage eines Ralph-Journals prüfen.",
    );
  if (present(journal)?.isFile() === false)
    throw new Error("Pfad des Ralph-Journals prüfen.");

  // Neither a changed container environment nor a manual invocation outside
  // the container may silently initialize a second run for the same project.
  for (const other of new Set([
    homeBase,
    stateBase,
    projectBase,
    join(worktree, ".local", "ralph"),
  ])) {
    if (resolve(other) === resolve(base)) continue;
    if (
      initializeEpic &&
      !existsSync(join(directory, "app-profile.json")) &&
      ["config.json", "app-profile.json"].some((name) =>
        existsSync(join(other, repo, name)),
      )
    ) {
      throw new Error(
        "Vorhandenes privates Ralph-Profil zuerst im Setup abgleichen.",
      );
    }
    const candidate = join(other, repo, "journal.sqlite");
    if (present(candidate) || sidecars(candidate)) {
      throw new Error(
        "Weiteres Ralph-Journal gefunden. Privaten Zustandsordner im Setup abgleichen.",
      );
    }
  }
  if (
    (owner !== checkout && checkout !== worktree) ||
    (checkout === worktree && !existsSync(join(directory, "journal.sqlite")))
  ) {
    throw new Error("Ralph-Journal im ursprünglichen Projekt prüfen.");
  }
  if (inProject && resolve(base) !== projectBase) {
    throw new Error(
      "Project Ralph state must use the ignored .local/ralph directory.",
    );
  }
  if (inProject) {
    for (const dir of [
      join(owner, ".local"),
      projectBase,
      join(projectBase, repo.split("/")[0]),
      directory,
    ]) {
      if (existsSync(dir) && realpathSync(dir) !== dir) {
        throw new Error("Ralph project state must not follow symlinks.");
      }
    }
    git(
      owner,
      "check-ignore",
      "-q",
      "--",
      relative(owner, join(directory, "journal.sqlite")),
    );
  }

  return {
    repo,
    checkout,
    directory,
    worktree,
    ...(owner !== checkout ? { stateCheckout: owner } : {}),
  };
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
