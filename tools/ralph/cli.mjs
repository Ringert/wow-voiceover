#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { repositoryFromRemote } from "../story-link/github.mjs";
import { tick } from "./engine.mjs";
import { epicProfile } from "./epic-state.mjs";
import { checkPolicy, deliveryCategories, epicPolicy } from "./epic-policy.mjs";
import { recordDiagnosis } from "./epic-diagnosis.mjs";
import { createEpicGitHub, epicBranch } from "./epic-github.mjs";
import { branchPolicy, recoverRemote } from "./remote-recovery.mjs";
import { Journal, control, lock, receive, view } from "./state.mjs";
import { runForeground, supervise } from "./foreground.mjs";
import {
  findSignalRecovery,
  recoverMissingWorktree,
  stageRalphRestart,
} from "./restart-recovery.mjs";

export { supervise };

const filename = fileURLToPath(import.meta.url);
const usage =
  "ralph run | arm <GitHub URL> --signal [--setup] | start <GitHub URL> [--goal <product goal>] [--signal] | status | pause | resume | stop | epic-check | epic-feedback-input <number> --session <id> --operation <key> | adopt-checkout | abort-checkout-move | claim | wait | progress | report";

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

// Recover old Epic branches without changing the open checkout midway.
function syncRecoveredEpic(
  cwd,
  branch,
  candidate,
  integrationBranch,
  missingLegacyPath,
) {
  const branchRef = "refs/heads/" + branch;
  const integrationRef = "refs/remotes/origin/" + integrationBranch;
  const listed = git(cwd, "worktree", "list", "--porcelain").split("\n\n");
  if (
    listed.some((entry) => {
      const lines = entry.split("\n");
      if (!lines.includes("branch " + branchRef)) {
        return false;
      }

      return (
        !missingLegacyPath ||
        existsSync(missingLegacyPath) ||
        !lines.includes("worktree " + missingLegacyPath)
      );
    })
  ) {
    throw new Error(
      "Wiederanlauf: Epic-Branch ist bereits in einem anderen Git-Ordner registriert.",
    );
  }
  git(
    cwd,
    "fetch",
    "--no-tags",
    "origin",
    "refs/heads/" + integrationBranch + ":" + integrationRef,
  );
  git(
    cwd,
    "diff",
    "--quiet",
    "HEAD",
    integrationRef,
    "--",
    "tools/ralph",
    "tools/story-link",
  );
  const epicHead = git(cwd, "rev-parse", candidate);
  const integrationHead = git(cwd, "rev-parse", integrationRef);
  let tree;
  try {
    tree = git(cwd, "merge-tree", "--write-tree", epicHead, integrationHead);
  } catch {
    throw new Error(
      "Wiederanlauf: Der Epic-Branch und dev haben einen Git-Mergekonflikt. Kein Branch oder lokaler Diff wurde überschrieben.",
    );
  }
  if (!/^[0-9a-f]{40}$/.test(tree)) {
    throw new Error(
      "Wiederanlauf: Git lieferte keinen eindeutigen Merge-Stand.",
    );
  }
  git(
    cwd,
    "diff",
    "--quiet",
    tree,
    integrationRef,
    "--",
    "tools/ralph",
    "tools/story-link",
  );
  const commit = git(
    cwd,
    "-c",
    "user.name=Ralph",
    "-c",
    "user.email=ralph@users.noreply.github.com",
    "commit-tree",
    tree,
    "-p",
    epicHead,
    "-p",
    integrationHead,
    "-m",
    "Merge " + integrationBranch + " into " + branch + " for Ralph recovery",
  );

  git(
    cwd,
    "update-ref",
    branchRef,
    commit,
    candidate === branchRef ? epicHead : "0".repeat(40),
  );
}

export function locate(cwd, env = process.env) {
  const checkout = realpathSync(git(cwd, "rev-parse", "--show-toplevel"));
  const repo = repositoryFromRemote(
    git(checkout, "remote", "get-url", "origin"),
  ).toLowerCase();

  if (repo.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("Invalid GitHub repository path.");
  }
  const previous = join(homedir(), ".local", "state", "ralph");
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
    if (existsSync(join(previous, repo, "journal.sqlite"))) {
      throw new Error(
        "Bestehendes Ralph-Journal im Container-Home gefunden. Nicht neu starten; zuerst den alten Lauf migrieren.",
      );
    }
  }

  return { repo, checkout, directory, worktree: join(directory, "worktree") };
}

// Check the same baseline at handoff and again when the owner starts Ralph.
// A pre-existing feature branch would resume different work in the checkout.
export function setupHead({ checkout, repo }, item, prepared = false) {
  const branch = item && epicBranch(item);
  const head = git(checkout, "rev-parse", "HEAD");
  if (
    repositoryFromRemote(
      git(checkout, "remote", "get-url", "origin"),
    ).toLowerCase() !== repo ||
    git(checkout, "branch", "--show-current") !== (prepared ? branch : "dev") ||
    git(checkout, "status", "--porcelain", "--untracked-files=normal") ||
    (!prepared && branch && git(checkout, "branch", "--list", branch))
  ) {
    return null;
  }
  const refs = git(
    checkout,
    "ls-remote",
    "--heads",
    "origin",
    "refs/heads/dev",
    ...(branch ? ["refs/heads/" + branch] : []),
  );

  return refs === `${head}\trefs/heads/dev` ? head : null;
}

export function ensureWorkspace({
  checkout,
  worktree,
  repo,
  workspaceReady,
  integrationBranch = "main",
}) {
  const origin = repositoryFromRemote(
    git(checkout, "remote", "get-url", "origin"),
  ).toLowerCase();

  if (origin !== repo) {
    throw new Error("The recorded checkout origin changed.");
  }
  if (worktree === checkout) {
    return;
  }
  if (!existsSync(worktree)) {
    if (workspaceReady) {
      throw new Error(
        "The registered Ralph worktree is missing. Restore its persistent volume.",
      );
    }
    git(
      checkout,
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/" +
        integrationBranch +
        ":refs/remotes/origin/" +
        integrationBranch,
    );
    git(
      checkout,
      "worktree",
      "add",
      "--detach",
      worktree,
      "refs/remotes/origin/" + integrationBranch,
    );
  }
  const root = realpathSync(git(worktree, "rev-parse", "--show-toplevel"));
  const common = (where) =>
    realpathSync(
      git(where, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    );

  if (
    root !== realpathSync(worktree) ||
    root === realpathSync(checkout) ||
    common(root) !== common(checkout)
  ) {
    throw new Error(
      "The private Ralph worktree is not attached to this checkout.",
    );
  }
}

// A shared checkout is only changed immediately before an Epic is handed off.
export function prepareEpicCheckout(
  run,
  integrationBranch,
  { prepared = false } = {},
) {
  const branch = epicBranch(run.active.item);
  if (!/^feature\/epic-[1-9]\d*(?:-r[1-9]\d*)?$/.test(branch)) {
    throw new Error("Ralph-Arbeitsordner: kein gültiger Epic-Branch.");
  }
  const cwd = run.checkout;
  const current = git(cwd, "branch", "--show-current");
  const ready = run.epicLifecycle?.setupReady;
  if (ready) {
    // The setup review applies to exactly this commit. Do not fetch a newer
    // base or adopt an unrelated branch in the gap before the first prompt.
    if (
      (current === branch) !== Boolean(run.active.checkoutPrepared) ||
      setupHead(run, run.active.item, current === branch) !== ready.sha
    ) {
      return false;
    }
    if (current !== branch) {
      git(
        cwd,
        "switch",
        "--no-guess",
        "--no-overwrite-ignore",
        "--no-track",
        "-c",
        branch,
        ready.sha,
      );
    }

    return;
  }
  if (prepared) {
    if (current !== branch) {
      throw new Error(
        "Ralph-Arbeitsordner: wechsle zurück auf " + branch + ".",
      );
    }

    return;
  }
  const recovering =
    run.active.recoveringCheckout || Boolean(run.active.recoveryReason);

  if (current === branch && recovering) {
    return;
  }
  if (
    !recovering &&
    git(cwd, "status", "--porcelain", "--untracked-files=normal")
  ) {
    throw new Error(
      "Ralph-Arbeitsordner: lokale Änderungen zuerst sichern; es wurde nichts umgeschaltet.",
    );
  }
  const previous = run.lastDelivery?.item && epicBranch(run.lastDelivery.item);
  const failed =
    run.active.correction &&
    epicBranch({ kind: "epic", number: run.active.correction.number });

  if (
    current !== integrationBranch &&
    current !== branch &&
    current !== failed &&
    current !== previous
  ) {
    throw new Error(
      "Ralph-Arbeitsordner: zuerst " +
        integrationBranch +
        " oder " +
        branch +
        " auschecken.",
    );
  }
  if (current === branch) {
    return;
  }

  const exists = (fullRef) => {
    try {
      git(cwd, "show-ref", "--verify", "--quiet", fullRef);

      return true;
    } catch (error) {
      if (error.status !== 1) {
        throw error;
      }

      return false;
    }
  };

  let base;
  if (!exists("refs/heads/" + branch)) {
    let source = branch;
    try {
      git(
        cwd,
        "ls-remote",
        "--exit-code",
        "--heads",
        "origin",
        "refs/heads/" + branch,
      );
    } catch (error) {
      if (error.status !== 2) {
        throw error;
      }
      source = integrationBranch;
    }
    base = "refs/remotes/origin/" + source;
    git(
      cwd,
      "fetch",
      "--no-tags",
      "origin",
      "refs/heads/" + source + ":" + base,
    );
  }
  // The next foreground tick loads this checkout's code again. Do not silently
  // switch to an older controller, and never rebase or rewrite a user's branch.
  try {
    git(
      cwd,
      "diff",
      "--quiet",
      "HEAD",
      base ?? "refs/heads/" + branch,
      "--",
      "tools/ralph",
      "tools/story-link",
    );
  } catch (error) {
    if (error.status !== 1) {
      throw error;
    }
    if (recovering) {
      syncRecoveredEpic(
        cwd,
        branch,
        base ?? "refs/heads/" + branch,
        integrationBranch,
        run.active.recoverySource ?? run.checkoutMove?.worktree,
      );
      base = undefined;
    } else {
      throw new Error(
        "Ralph-Arbeitsordner: " +
          branch +
          " und der aktuelle Branch verwenden unterschiedliche Ralph-Dateien. Aktualisiere den Epic-Branch zuerst.",
        { cause: error },
      );
    }
  }
  // A deleted legacy worktree can leave its branch registered. Reusing the
  // same ref is safe only when that exact retired path is the sole other holder.
  const source = run.active.recoverySource;
  let missingHolder = false;
  if (!base && source && !existsSync(source)) {
    const holders = git(cwd, "worktree", "list", "--porcelain", "-z")
      .split("\0\0")
      .map((x) => x.split("\0"))
      .filter((x) => x.includes("branch refs/heads/" + branch));

    missingHolder =
      holders.length === 1 && holders[0][0] === "worktree " + source;
  }
  // Git carries nonconflicting local work or refuses without discarding it.
  git(
    cwd,
    "switch",
    "--no-guess",
    "--no-overwrite-ignore",
    ...(missingHolder ? ["--ignore-other-worktrees"] : []),
    ...(base ? ["--no-track", "-c", branch, base] : [branch]),
  );
}

// Deliberate, owner-run transition only. Leave the old checkout and chat
// untouched, keep all Beta/receipt history, and let Signal bind the new session.
export async function moveCheckout(
  info,
  journal,
  { adapter, env, rollback = false },
) {
  const endSupervisor = lock(journal.directory, "supervisor");
  if (!endSupervisor) {
    throw new Error("Beende Ralph zuerst mit Strg+C.");
  }
  let endWorker;
  let db;
  try {
    endWorker = lock(journal.directory, "worker");
    if (!endWorker) {
      throw new Error("Warte, bis der letzte Ralph-Schritt beendet ist.");
    }
    const run = journal.read();
    const flow = run.epicLifecycle;
    const standardPath = join(info.checkout, ".local", "ralph", info.repo);
    if (
      !flow ||
      info.directory !== standardPath ||
      run.checkout !== info.checkout ||
      run.mode !== "running" ||
      run.control ||
      run.active ||
      flow.beta?.phase === "triage" ||
      flow.beta?.pendingFollowup ||
      journal.queuedNoticeKeys().length
    ) {
      throw new Error(
        "Wechsel erst nach dem laufenden Epic und nach Zustellung aller Signal-Meldungen. Eine wartende Beta bleibt erhalten.",
      );
    }
    const source = rollback ? run.checkoutMove : run;
    if (
      (rollback ? run.worktree !== info.checkout : run.checkoutMove) ||
      source?.worktree !== info.worktree ||
      !source.sessionID ||
      !run.signal
    ) {
      throw new Error("Kein passender alter Ralph-Lauf für diesen Wechsel.");
    }
    if (!rollback) {
      ensureWorkspace(run);
      if (
        git(
          info.checkout,
          "status",
          "--porcelain",
          "--untracked-files=normal",
        ) ||
        git(info.worktree, "status", "--porcelain", "--untracked-files=normal")
      ) {
        throw new Error(
          "Sichere lokale Änderungen in beiden Ordnern; Ralph ändert sie nicht.",
        );
      }
      const api = await adapter();
      if (
        (
          await api.inspect({
            directory: source.worktree,
            sessionID: source.sessionID,
          })
        ).state !== "idle"
      ) {
        throw new Error(
          "Die bisherige OpenCode-Sitzung arbeitet noch oder ist pausiert.",
        );
      }
    }
    const bridgePath =
      env.SIGNAL_BRIDGE_STATE_DIR ??
      join(
        env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"),
        "codex-signal-bridge",
      );

    const database = join(bridgePath, "bridge.sqlite");
    if (!existsSync(database)) {
      throw new Error("Signal-Journal nicht gefunden.");
    }
    // Serialize the short journal handoff against incoming routing and the new bind.
    db = new DatabaseSync(database, { timeout: 500 });
    db.exec("BEGIN IMMEDIATE");
    const old = db
      .prepare(
        "SELECT b.id,b.project_id FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id WHERE b.active=1 AND b.thread_id=? AND b.cwd=?",
      )
      .all(source.sessionID, source.worktree);

    if (old.length !== 1) {
      throw new Error(
        "Die alte Signal-Route ist nicht eindeutig aktiv. Nichts wurde geändert.",
      );
    }
    const draft = old[0];
    const other = db
      .prepare(
        "SELECT 1 FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id WHERE b.active=1 AND b.project_id=? AND b.id<>?",
      )
      .get(draft.project_id, draft.id);

    if (other) {
      throw new Error(
        "Es gibt bereits eine weitere Ralph-Route. Nichts wurde geändert.",
      );
    }
    if (
      !rollback &&
      db
        .prepare(
          `SELECT 1 WHERE EXISTS(SELECT 1 FROM requests WHERE binding_id=? AND state IN ('open','answered','received'))
       OR EXISTS(SELECT 1 FROM outbox WHERE binding_id=? AND state IN ('pending','sending','uncertain'))`,
        )
        .get(draft.id, draft.id)
    ) {
      throw new Error(
        "Die alte Signal-Sitzung hat noch eine offene Frage oder Zustellung.",
      );
    }
    journal.edit((fresh) => {
      if (rollback) {
        const previous = fresh.checkoutMove;
        for (const [key, value] of Object.entries(previous.fields)) {
          fresh[key] = value;
        }
        fresh.worktree = previous.worktree;
        fresh.sessionID = previous.sessionID;
        delete fresh.checkoutMove;

        return;
      }
      const reset = {
        sessionKey: randomUUID(),
        signalSetupKey: randomUUID(),
        signalSetupText: null,
        signalSetupQueued: false,
        signalSetupAttempts: 0,
        signalSetupRetryAt: 0,
        signalSetupError: null,
        signalReady: false,
        signalConnection: null,
        signalBinding: null,
        workspaceReady: false,
        error: null,
        retryAt: 0,
        failures: 0,
      };

      fresh.checkoutMove = {
        bindingId: draft.id,
        worktree: source.worktree,
        sessionID: source.sessionID,
        fields: Object.fromEntries(
          Object.keys(reset).map((key) => [key, fresh[key] ?? null]),
        ),
      };
      Object.assign(fresh, reset, { worktree: info.checkout, sessionID: null });
    });
  } finally {
    db?.close();
    endWorker?.();
    endSupervisor();
  }
}

function readConfig(directory) {
  const path = join(directory, "config.json");
  const value = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("config.json must contain an object.");
  }

  const generated = join(directory, "app-profile.json");
  if (existsSync(generated)) {
    const app = epicProfile(JSON.parse(readFileSync(generated, "utf8")));
    if (!app) {
      throw new Error(
        "App-Profil fehlt oder ist ungültig. Ralph-Setup erneut ausführen.",
      );
    }
    value.epicFlow = { ...value.epicFlow, ...app };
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

async function integrations(info, config, { githubOnly = false } = {}) {
  const { createGitHub } = await import("./github.mjs");
  const epic = epicProfile(config.epicFlow);
  if (epic) {
    epic.policy = epicPolicy(info.repo, config.epicPolicy);
  }
  if (epic && !githubOnly && config.signal !== true) {
    throw new Error("Im Epic-Profil signal auf true setzen.");
  }
  const epicGitHub =
    epic &&
    createEpicGitHub({
      directory: info.checkout,
      repo: info.repo,
      config: epic,
    });

  if (githubOnly) {
    return { epic: epic && { config: epic, github: epicGitHub } };
  }
  const github = createGitHub({
    directory: info.checkout,
    repo: info.repo,
    project: config.project,
    runGitHub: epicGitHub?.runGitHub,
    epicMode: Boolean(epic),
    epicApp: epic,
  });

  let api;
  const sessions = async () => {
    if (!api) {
      const { connectSessions } = await import("./session.mjs");
      api = await connectSessions();
    }

    return api;
  };

  const { createDelivery } = await import("./delivery.mjs");
  const delivery = createDelivery({
    projectRoot: info.worktree,
    handoffRoot: join(info.directory, "handoffs"),
    acceptance: config.acceptance,
    deployment: config.deployment,
    automaticAcceptance: epic?.policy?.feedback === "continue",
    targets: epic?.policy?.targets,
    integrationBranch: epic?.branch,
  });

  return {
    workspace: (run) =>
      ensureWorkspace({ ...run, integrationBranch: epic?.branch ?? "main" }),
    epic: epic && {
      config: epic,
      currentProfile: () => currentProfile(info),
      github: epicGitHub,
      prepareCheckout(run, options) {
        const ready = run.epicLifecycle?.setupReady;
        if (ready && ready.profile !== currentProfile(info)) {
          return false;
        }
        const result = prepareEpicCheckout(run, epic.branch, options);
        if (result !== false && !options?.prepared) {
          branchPolicy(info.directory, run.active.item, epic.policy, true);
        }

        return result;
      },
      setupHead: (item) => setupHead(info, item),
      setupSignal: (api) =>
        api.checkSetupSignal({
          directory: info.checkout,
          remote: git(info.checkout, "remote", "get-url", "origin"),
        }),
    },
    github,
    sessions,
    delivery,
    signal: config.signal === true,
    profile: profileHash(config),
  };
}

function profileHash(config) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        config.epicFlow ? config : [config.acceptance, config.deployment],
      ),
    )
    .digest("hex");
}

export function currentProfile(info) {
  return profileHash(readConfig(info.directory));
}

export function setupIntegrations(info) {
  return integrations(
    { ...info, worktree: info.checkout },
    readConfig(info.directory),
  );
}

// Run under the supervisor lock, before creating a session or releasing any
// worker. The same conditions are checked again at prompt admission.
async function checkFirstStart(info, journal, run, adapters) {
  const flow = run.epicLifecycle;
  const ready = flow.setupReady;
  const config = readConfig(info.directory);
  const deps = await adapters({ ...info, worktree: info.checkout }, config);
  const changed =
    "Die Übergabe hat sich geändert. Bitte npm run setup erneut öffnen.";

  if (
    !deps.epic?.config?.policy ||
    !deps.signal ||
    deps.profile !== ready.profile
  ) {
    throw new Error(changed);
  }
  checkPolicy(flow, deps.epic.config.policy, deps.profile);
  await deps.epic.github.preflight({ access: true });
  const item = await deps.github.select({
    completed: journal.completed(),
    epicOnly: true,
    setup: true,
  });

  if (
    !item ||
    item.id !== ready.id ||
    item.number !== ready.number ||
    item.setupRevision !== ready.revision ||
    !(await deps.github.verifyEpic(item)) ||
    deps.epic.setupHead(item) !== ready.sha
  ) {
    throw new Error(changed);
  }
  const api = await deps.sessions();
  const directory = info.checkout;
  const { route } = await api.checkSetupSignal({
    directory,
    remote: git(directory, "remote", "get-url", "origin"),
  });

  if (
    route !== ready.signalRoute ||
    !route ||
    (run.sessionID &&
      (await api.inspect({ directory, sessionID: run.sessionID })).state !==
        "idle") ||
    deps.epic.currentProfile() !== ready.profile
  ) {
    throw new Error(changed);
  }
}

function feedbackRound(run, { session, operation }) {
  const beta = run.epicLifecycle?.beta;
  if (
    !session ||
    run.sessionID !== session ||
    !operation ||
    beta?.phase !== "triage" ||
    beta.triage?.key !== operation ||
    beta.triage.revision !== beta.feedbackRevision
  ) {
    throw new Error("Feedback-Runde oder Projektchat hat sich geändert.");
  }

  return beta;
}

function readFeedbackPoint(info, target, values) {
  // The regular Journal constructor can initialize or migrate the database.
  const db = new DatabaseSync(join(info.directory, "journal.sqlite"), {
    readOnly: true,
    timeout: 5000,
  });

  try {
    const row = db.prepare("SELECT data FROM run WHERE id=1").get();
    const run = row && JSON.parse(row.data);
    if (
      run?.repo !== info.repo ||
      run.mode !== "running" ||
      run.control ||
      realpathSync(run.worktree) !== info.checkout
    ) {
      throw new Error("Keine laufende Feedback-Runde in diesem Arbeitsordner.");
    }

    const beta = feedbackRound(run, values);
    const number = Number(target);
    const open = beta.feedback.slice(beta.processedRevision);
    if (
      beta.triage.report ||
      !Number.isSafeInteger(number) ||
      String(number) !== target ||
      number < 1 ||
      number > open.length
    ) {
      throw new Error("Kein offener Feedbackpunkt mit dieser Nummer.");
    }
    const { id, text } = open[number - 1];

    return { id, text };
  } finally {
    db.close();
  }
}

export async function main(
  argv,
  {
    cwd = process.cwd(),
    env = process.env,
    output = console.log,
    adapters = integrations,
    foreground = runForeground,
  } = {},
) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      goal: { type: "string" },
      signal: { type: "boolean" },
      setup: { type: "boolean" },
      review: { type: "string", multiple: true },
      operation: { type: "string" },
      session: { type: "string" },
      receipt: { type: "string" },
      request: { type: "string" },
      message: { type: "string" },
    },
  });

  const [command, target] = positionals;
  if (values.help) {
    output(usage);

    return;
  }
  const needsTarget = ["start", "arm", "epic-feedback-input"].includes(command);
  if (
    (values.setup && command !== "arm") ||
    positionals.length !== (needsTarget ? 2 : 1) ||
    ![
      "start",
      "arm",
      "epic-check",
      "epic-feedback-input",
      "epic-feedback-report",
      "epic-diagnosis-report",
      "adopt-checkout",
      "abort-checkout-move",
      "status",
      "pause",
      "resume",
      "stop",
      "run",
      "tick",
      "signal-tick",
      "claim",
      "report",
      "progress",
      "wait",
    ].includes(command)
  ) {
    throw new Error(usage);
  }
  if (
    values.goal !== undefined &&
    (command !== "start" || !values.goal.trim() || values.goal.length > 12000)
  ) {
    throw new Error("Supply a product goal with start.");
  }
  const info = locate(cwd, env);
  if (command === "epic-check") {
    const deps = await adapters(info, readConfig(info.directory), {
      githubOnly: true,
    });

    if (!deps.epic) {
      throw new Error("Epic-Modus ist nicht eingerichtet.");
    }
    output(JSON.stringify(await deps.epic.github.seed()));

    return;
  }
  const missingJournal = !existsSync(join(info.directory, "journal.sqlite"));
  let recovery;
  if (command === "run" && missingJournal) {
    const config = readConfig(info.directory);
    if (
      !config.epicFlow ||
      info.directory !== join(info.checkout, ".local", "ralph", info.repo)
    ) {
      throw new Error(
        "Ralphs Projektprofil fehlt. Stelle die Einrichtung wieder her; es wurde nichts gestartet.",
      );
    }
    const deps = await adapters({ ...info, worktree: info.checkout }, config);
    if (!deps.epic || !deps.signal) {
      throw new Error(
        "Wiederanlauf braucht das eingerichtete Epic- und Signal-Profil.",
      );
    }
    const active = await recoverRemote(
      deps,
      git(info.checkout, "branch", "--show-current"),
      info.directory,
    );

    const checkoutMove = await findSignalRecovery(info, env);
    if (active && deps.epic.config?.policy && !checkoutMove) {
      throw new Error(
        "Vorhandene Epic-Arbeit ohne frühere Signal-Bindung. Wiederanlauf in npm run setup prüfen.",
      );
    }
    if (active && checkoutMove?.worktree !== info.checkout) {
      const continuation = active.nextRecovered ?? active;
      continuation.recoverySource = checkoutMove?.worktree ?? null;
    }
    recovery = {
      active,
      checkoutMove,
      policy: deps.epic.config?.policy,
      profile: deps.profile,
    };
  }
  if (!recovery && !["start", "arm"].includes(command) && missingJournal) {
    if (command === "status") {
      output(
        JSON.stringify({
          repo: info.repo,
          mode: "inactive",
          directory: info.directory,
        }),
      );

      return;
    }
    throw new Error(
      "Ralph ist für dieses Projekt noch nicht eingerichtet. Führe zuerst arm aus.",
    );
  }
  if (["start", "arm"].includes(command)) {
    if (missingJournal && command === "arm" && findSignalRecovery(info, env)) {
      throw new Error(
        "Frühere Ralph-Bindung ohne Journal. Erst Profil und Wiederanlauf prüfen; kein neues arm.",
      );
    }
    const deps = await adapters(info, readConfig(info.directory));
    if (command === "arm") {
      if (!deps.epic || !values.signal) {
        throw new Error("Arm benötigt Epic-Profil und --signal.");
      }
      if (!values.setup && deps.epic.config?.policy) {
        throw new Error("Das gewählte Profil über npm run setup vorbereiten.");
      }
      if (
        values.setup &&
        (info.repo === "ringert/codex-projektvorlage" ||
          info.directory !== join(info.checkout, ".local", "ralph", info.repo))
      ) {
        throw new Error(
          "Setup nur im Zielprojekt mit dem privaten Projektprofil ausführen.",
        );
      }
      await deps.epic.github.preflight();
    } else if (deps.epic) {
      throw new Error(
        "Epic-Modus mit npm run setup vorbereiten und mit npm run ralph:run starten.",
      );
    }
    const resolved = await deps.github.resolveTarget(target);
    if (resolved?.toLowerCase() !== info.repo) {
      throw new Error("The target does not match this checkout origin.");
    }
    await deps.github.ensureLabels();
  }
  if (command === "epic-feedback-input") {
    output(JSON.stringify(readFeedbackPoint(info, target, values)));

    return;
  }
  const journal = new Journal(info.directory);
  try {
    if (["start", "arm"].includes(command)) {
      journal.initialize({
        ...info,
        worktree:
          command === "arm" &&
          info.directory === join(info.checkout, ".local", "ralph", info.repo)
            ? info.checkout
            : info.worktree,
        target,
        goal: values.goal?.trim(),
        signal: values.signal,
        armedAt: command === "arm" ? Date.now() : null,
        setup: values.setup,
      });

      const configured = readConfig(info.directory).signal === true;
      journal.edit((fresh) => {
        if (values.setup) {
          const flow = fresh.epicLifecycle;
          if (
            !flow ||
            flow.started ||
            flow.setupReady ||
            flow.beta ||
            flow.nextRecovered ||
            fresh.active ||
            fresh.lastDelivery ||
            fresh.control ||
            fresh.mode !== "running" ||
            fresh.checkout !== info.checkout ||
            fresh.worktree !== info.checkout
          ) {
            throw new Error(
              "Vorhandenen Ralph-Lauf prüfen. Kein neues Setup darüber starten.",
            );
          }
          // An idle arm without --setup can still be secured before first use.
          flow.setupPending = true;
        }
        if (command === "arm" && !fresh.epicLifecycle) {
          if (fresh.active || fresh.lastDelivery) {
            throw new Error(
              "Bestehenden Ralph-Lauf vor Umstellung sicher beenden.",
            );
          }
          fresh.epicLifecycle = {
            armedAt: Date.now(),
            started: false,
            signalCursor: 0,
            beta: null,
          };
        }
        if (values.goal && fresh.goal !== values.goal.trim()) {
          if (
            fresh.goal ||
            fresh.active ||
            fresh.lastDelivery ||
            fresh.planEvidence
          ) {
            throw new Error(
              "A different product goal or assignment already governs this run.",
            );
          }
          fresh.goal = values.goal.trim();
          fresh.initial = true;
        }
        fresh.signalRequested = Boolean(fresh.signalRequested || values.signal);
        fresh.signal = fresh.signalRequested || configured;
      });
    } else if (
      command === "adopt-checkout" ||
      command === "abort-checkout-move"
    ) {
      const adapter = async () =>
        (await adapters(info, readConfig(info.directory))).sessions();

      await moveCheckout(info, journal, {
        adapter,
        env,
        rollback: command === "abort-checkout-move",
      });
      output(
        command === "adopt-checkout"
          ? "Wechsel vorbereitet. Starte npm run ralph:run; den bisherigen Ordner nicht entfernen."
          : "Wechsel abgebrochen. Die alte Ralph-Sitzung bleibt zuständig.",
      );

      return;
    } else if (command === "run") {
      if (recovery) {
        journal.initialize({
          ...info,
          worktree: info.checkout,
          signal: true,
          target: "https://github.com/" + info.repo,
          armedAt: Date.now(),
          setup: !recovery.active,
          policy: recovery.active ? recovery.policy : undefined,
          recovery,
        });
        output(
          recovery.active
            ? "Wiederanlauf: #" +
                recovery.active.item.number +
                " im Projektordner übernommen."
            : "Wiederanlauf: Keine laufende Arbeit gefunden. Übergabe im Setup prüfen.",
        );
      }

      return await foreground(info, journal, {
        filename,
        output,
        env,
        beforeStart: (run) => checkFirstStart(info, journal, run, adapters),
      });
    } else if (command === "tick" || command === "signal-tick") {
      if (command === "tick") {
        recoverMissingWorktree(info, journal, env);
      }
      const run = journal.read();
      const config = readConfig(info.directory);
      const enabled = Boolean(run.signalRequested || config.signal === true);
      if (enabled !== run.signal) {
        journal.edit((fresh) => {
          fresh.signal = enabled;
        });
      }
      const deps = await adapters(
        { ...info, checkout: run.checkout, worktree: run.worktree },
        config,
      );

      if (Boolean(run.epicLifecycle) !== Boolean(deps.epic)) {
        throw new Error(
          "Lauf und Epic-Profil stimmen nicht überein; kein automatischer Start.",
        );
      }
      output(
        JSON.stringify(
          await tick(journal, {
            ...deps,
            signal: enabled,
            signalOnly: command === "signal-tick",
            foregroundId: env.RALPH_FOREGROUND_ID,
            restartSession: (run) => stageRalphRestart(info, journal, env, run),
          }),
        ),
      );

      return;
    } else if (["pause", "stop", "resume"].includes(command)) {
      control(journal, command);
    } else if (command !== "status") {
      const run = journal.read();
      if (realpathSync(run.worktree) !== info.checkout) {
        throw new Error("Report from the assigned Ralph worktree.");
      }
      if (command === "epic-diagnosis-report") {
        journal.edit((fresh) => recordDiagnosis(fresh, values));
      } else if (command === "epic-feedback-report") {
        const report = JSON.parse(values.message ?? "null");
        if (
          !report ||
          typeof report.summary !== "string" ||
          !report.summary.trim() ||
          report.summary.length > 3000 ||
          typeof report.clarification !== "boolean" ||
          (report.followup !== null &&
            (!Number.isSafeInteger(report.followup) || report.followup < 1))
        ) {
          throw new Error("Ungültige Feedback-Quittung.");
        }
        journal.edit((fresh) => {
          const beta = feedbackRound(fresh, values);
          if (
            beta.triage.report &&
            JSON.stringify(beta.triage.report) !== JSON.stringify(report)
          ) {
            throw new Error(
              "Diese Feedback-Runde hat bereits eine andere Quittung.",
            );
          }
          beta.triage.report = report;
        });
      } else {
        output(
          JSON.stringify(receive(journal, { action: command, ...values })),
        );
      }

      return;
    }
    output(JSON.stringify(view(journal.read())));
  } finally {
    journal.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === filename) {
  process.umask(0o077);
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
