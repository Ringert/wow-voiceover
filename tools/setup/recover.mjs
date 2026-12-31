import { randomUUID } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { setupIntegrations } from "../ralph/cli.mjs";
import { checkPolicy } from "../ralph/epic-policy.mjs";
import { appOrigin } from "../ralph/git-access.mjs";
import { devRevision, git } from "../ralph/project-profile.mjs";
import { recoverRemote } from "../ralph/remote-recovery.mjs";
import { readSettings, snapshot } from "../ralph/settings.mjs";
import { Journal, lock } from "../ralph/state.mjs";
import { ralphSessionId } from "../runtime/contracts.mjs";

class RecoveryError extends Error {}

function check(condition, message) {
  if (!condition) {
    throw new RecoveryError(message);
  }
}

function privateDirectory(path) {
  const stat = lstatSync(path);
  check(
    stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077),
    "Privaten Zustandsordner und Zugriffsrechte prüfen.",
  );
}

function file(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  check(
    !stat ||
      (stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid()),
    "Keine Links oder fremden Dateien im privaten Zustand zulässig.",
  );

  return stat;
}

function journalFile(path, existing) {
  const stat = file(path);
  check(
    Boolean(stat) === existing,
    existing
      ? "Journal für adopt fehlt."
      : "Journal vorhanden. Keine Wiederherstellung darüber.",
  );
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    check(
      !file(path + suffix) || existing,
      "SQLite-Restdateien vor der Wiederherstellung prüfen.",
    );
  }

  return stat;
}

function integratedHead({ checkout, repo }, fetch) {
  appOrigin(checkout, repo);
  const refs = git(
    checkout,
    "ls-remote",
    "--heads",
    "origin",
    "refs/heads/dev",
  );
  const sha = devRevision(checkout, refs);
  if (fetch) {
    git(
      checkout,
      "fetch",
      "--no-tags",
      "--no-write-fetch-head",
      "--no-recurse-submodules",
      "origin",
      sha,
    );
  }

  return sha;
}

async function originalChat(api, directory) {
  const { projectID } = await api.checkChat({ directory });
  const chat = await api.findChat({ directory });
  check(
    projectID &&
      chat?.projectID === projectID &&
      chat.sessionID === ralphSessionId(directory, chat.key),
    "Ursprünglichen Ralph-Hauptchat und OpenCode-Projekt prüfen.",
  );
  const status = await api.inspect({
    directory,
    sessionID: chat.sessionID,
    checkQuestions: true,
  });
  check(
    status.state === "idle",
    "Hauptchat beschäftigt, unterbrochen oder gesperrt.",
  );

  return chat;
}

// Inspect only queue state for this checkout and thread. Never load messages,
// start the old bridge or acknowledge its requests.
function checkLegacyQueue(directory, chat, run, stateDir) {
  const path = join(stateDir, "bridge.sqlite");
  if (!file(path)) {
    check(
      !run?.signalReady && run?.signalBinding !== "bound",
      "Zustand der bisherigen Signal-Kopplung fehlt.",
    );
    return;
  }
  privateDirectory(stateDir);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const binding = db
      .prepare(
        `SELECT b.id, b.cwd, b.thread_id FROM bindings b
      JOIN ralph_bindings rb ON rb.binding_id=b.id
      WHERE b.active=1 AND (b.cwd=? OR b.thread_id=?)`,
      )
      .all(directory, chat.sessionID);

    check(
      binding.length === 0
        ? !run?.signalReady && run?.signalBinding !== "bound"
        : binding.length === 1 &&
            binding[0].cwd === directory &&
            binding[0].thread_id === chat.sessionID,
      "Bisherige Signal-Zuordnung prüfen.",
    );
    if (!binding.length) {
      return;
    }
    const { id } = binding[0];
    const pending = db
      .prepare(
        `SELECT 1 FROM requests r WHERE r.binding_id=? AND
      (r.state IN ('open','answered','received') OR EXISTS (SELECT 1 FROM attempts a WHERE a.request_id=r.id AND a.state IN ('pending','submitting','uncertain')))
      UNION ALL SELECT 1 FROM outbox WHERE binding_id=? AND state NOT IN ('sent','cancelled') LIMIT 1`,
      )
      .get(id, id);

    check(
      !pending,
      "Offene Signal-Frage oder ausstehende Zustellung zuerst klären.",
    );
  } finally {
    db.close();
  }
}

function legacyRun(db, info, settings) {
  check(
    db.prepare("PRAGMA user_version").get().user_version === 1 &&
      db.prepare("PRAGMA quick_check").get().quick_check === "ok",
    "Unbekanntes oder beschädigtes Journal.",
  );
  const run = JSON.parse(
    db.prepare("SELECT data FROM run WHERE id=1").get().data,
  );

  const flow = run.epicLifecycle;
  const active = run.active;

  check(
    !Object.hasOwn(run, "channel") &&
      run.signal === true &&
      run.repo === info.repo &&
      run.worktree === info.checkout &&
      run.checkout === info.checkout &&
      flow?.started === true &&
      !flow.settings &&
      !flow.pendingSettings &&
      ["running", "paused", "stopped"].includes(run.mode) &&
      Number.isSafeInteger(run.epoch),
    "Nur ein passender bisheriger Signal-Epic-Lauf kann übernommen werden.",
  );
  checkPolicy(flow, settings.policy);
  check(
    !run.control &&
      !run.pendingNotifications &&
      !run.signalSetupQueued &&
      !(run.signalSetupText && !run.signalReady) &&
      !run.restartRecovery &&
      !run.checkoutMove &&
      !flow.setupPending &&
      !flow.setupReady &&
      !flow.signalReceipt &&
      !flow.nextRecovered &&
      !flow.nextFollowup &&
      !active?.nextRecovered &&
      !active?.question &&
      !active?.diagnosis &&
      !active?.nativePause &&
      !active?.recoveryWaiting &&
      !active?.dispatch?.recovery &&
      (!active ||
        (active.operation &&
          active.sessionID === run.sessionID &&
          ["working", "owner-merge", "deploy"].includes(active.phase))) &&
      !db
        .prepare(
          "SELECT 1 FROM notices WHERE due IS NOT NULL OR json_extract(data,'$.state') IS NOT 'sent' LIMIT 1",
        )
        .get(),
    "Offene Aktion, Rückfrage oder unzugestellte Meldung zuerst im bisherigen Lauf klären.",
  );
  for (const round of [flow.beta, active?.testResponse]) {
    check(
      !round ||
        (round.phase === "waiting" &&
          !round.triage &&
          !round.answer &&
          !round.clarification &&
          !round.approvalId &&
          !round.pendingFollowup),
      "Ausstehende Feedback-Aktion im bisherigen Lauf klären.",
    );
  }

  return run;
}

async function verifyAssignment(deps, run) {
  const a = run.active;
  if (!a) {
    return;
  }
  check(
    a.item?.kind === "epic" &&
      a.item.id &&
      Number.isSafeInteger(a.item.number) &&
      a.item.number > 0,
    "Bisherigen Epic-Auftrag prüfen.",
  );
  const record = a.pr ?? a.completion?.pulls?.[0];
  const pr = await deps.epic.github.snapshot(a.item, {
    create: false,
    prNumber: record?.number,
  });

  check(
    !record || (record.number === pr?.number && record.head === pr.head.sha),
    "Gespeicherter PR oder Head weicht ab.",
  );
  if (!pr?.merged) {
    // An owner can close their PR while the terminal is paused. Preserve the
    // assignment, but never treat closing it as an integration or a new task.
    const closed =
      pr?.state === "closed" &&
      pr.merged === false &&
      record &&
      a.phase === "owner-merge" &&
      ["paused", "stopped"].includes(run.mode);
    check(
      !a.completion &&
        a.phase !== "deploy" &&
        (!pr || closed || (pr.state === "open" && pr.merged === false)) &&
        (await deps.github.verifyEpic(a.item, !!pr)),
      "Offenes Epic oder PR-Zuordnung prüfen.",
    );
    if (closed) {
      a.phase = "closed-pr";
      delete a.mergeHead;
    }
    return;
  }
  await deps.epic.github.verifyMerge(a.item, pr);
  if (a.phase === "deploy") {
    const pulls = a.completion?.pulls;
    check(
      a.completion?.sha === pr.merge_commit_sha &&
        pulls?.length === 1 &&
        pulls[0].number === pr.number &&
        pulls[0].head === pr.head.sha,
      "Lieferung gehört nicht zum integrierten PR.",
    );
    if (a.reviews?.[pr.number]?.head !== pr.head.sha) {
      a.phase = "working";
      a.pr = pulls[0];
    }
  }
}

function bind(run, chat, settings) {
  for (const key of Object.keys(run)) {
    if (/^signal(?:$|[A-Z])/.test(key)) {
      delete run[key];
    }
  }
  delete run.epicLifecycle.signalCursor;
  delete run.chatCursor;
  Object.assign(run, {
    channel: "opencode",
    sessionKey: chat.key,
    sessionID: chat.sessionID,
    chatProject: chat.projectID,
    chatReady: false,
    chatSince: Date.now() + 1,
    epoch: run.epoch + 1,
  });
  Object.assign(run.epicLifecycle, {
    projectID: chat.projectID,
    settings,
    communication: settings.project.communication,
  });
}

async function saveBackup(db, directory) {
  const name = `before-adopt-${randomUUID()}.sqlite`;
  const path = join(directory, name);
  writeFileSync(path, "", { flag: "wx", mode: 0o600 });
  try {
    await backup(db, path);
    const saved = new DatabaseSync(path, { readOnly: true });
    try {
      check(
        saved.prepare("PRAGMA integrity_check").get().integrity_check === "ok",
        "SQLite-Sicherung prüfen.",
      );
    } finally {
      saved.close();
    }
  } catch {
    rmSync(path, { force: true });
    throw new RecoveryError(
      "SQLite-Sicherung fehlgeschlagen. Journal bleibt erhalten.",
    );
  }

  return name;
}

function adopt(db, data, version, chat, settings) {
  db.exec("BEGIN IMMEDIATE");
  try {
    check(
      db.prepare("PRAGMA data_version").get().data_version === version,
      "Journal während der Prüfung geändert. Erneut abgleichen.",
    );
    bind(data, chat, settings);
    const result = db
      .prepare("UPDATE run SET data=? WHERE id=1")
      .run(JSON.stringify(data));

    check(result.changes === 1, "Journal während der Prüfung geändert.");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Publish only a closed, checkpointed journal. linkSync cannot replace a
// concurrent creation, unlike rename on Linux.
function publish(info, active, chat, settings, target) {
  const temp = mkdtempSync(join(info.directory, "recover-"));
  const source = join(temp, "journal.sqlite");
  const destination = join(info.directory, "journal.sqlite");
  try {
    const journal = new Journal(temp);
    try {
      journal.initialize({
        ...info,
        worktree: info.checkout,
        target,
        armedAt: Date.now(),
        policy: settings.policy,
        recovery: { active: { ...active, sessionID: chat.sessionID } },
      });
      journal.edit((run) => {
        run.mode = "paused";
        run.epicLifecycle.holds = { merge: true, delivery: true };
        bind(run, chat, settings);
      });
      check(
        journal.db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy === 0,
        "Journal noch belegt.",
      );
    } finally {
      journal.close();
    }
    chmodSync(source, 0o600);
    journalFile(destination, false);
    linkSync(source, destination);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function recoverProject(
  info,
  stage,
  {
    adapters = setupIntegrations,
    head = integratedHead,
    stateDir = process.env.SIGNAL_BRIDGE_STATE_DIR ||
      join(
        process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
        "codex-signal-bridge",
      ),
  } = {},
) {
  check(["adopt", "recover"].includes(stage), "adopt oder recover angeben.");
  const { directory, checkout, repo } = info;
  const existing = stage === "adopt";
  const path = join(directory, "journal.sqlite");
  let supervisor, worker, db;
  try {
    privateDirectory(directory);
    file(join(directory, "supervisor.lock"));
    file(join(directory, "worker.lock"));
    supervisor = lock(directory, "supervisor");
    check(supervisor, "Ralph läuft bereits.");
    worker = lock(directory, "worker");
    check(worker, "Ralph-Prüfschritt läuft noch.");
    const original = journalFile(path, existing);
    const branch = git(checkout, "branch", "--show-current");
    const sha = head(info, true);
    const project = readSettings(checkout, sha);
    const deps = await adapters(info, project);
    const settings = snapshot(deps.config, sha);
    check(
      branch &&
        deps.epic?.config?.policy?.repo === repo &&
        settings.profile === deps.profile &&
        isDeepStrictEqual(settings.project, project) &&
        (await deps.epic.github.preflight({ access: true })),
      "Projekt-App und integriertes Profil prüfen.",
    );
    checkPolicy(settings, deps.epic.config.policy);
    let data, version;
    if (existing) {
      db = new DatabaseSync(path);
      version = db.prepare("PRAGMA data_version").get().data_version;
      data = legacyRun(db, info, settings);
    }
    const target = existing ? data.target : `https://github.com/${repo}`;
    check(
      (await deps.github.resolveTarget(target))?.toLowerCase() === repo,
      "Projektzuordnung prüfen.",
    );
    const api = await deps.sessions();
    const chat = await originalChat(api, checkout);
    check(
      !data ||
        (data.sessionID === chat.sessionID &&
          data.sessionKey === chat.key &&
          (!data.epicLifecycle.projectID ||
            data.epicLifecycle.projectID === chat.projectID) &&
          (!data.chatProject || data.chatProject === chat.projectID)),
      "Ursprüngliche Chat-Zuordnung weicht ab.",
    );
    const verify = async () => {
      check(
        head(info, false) === sha &&
          git(checkout, "branch", "--show-current") === branch &&
          deps.epic.currentProfile() === settings.profile &&
          isDeepStrictEqual(chat, await originalChat(api, checkout)),
        "Chat, Branch oder Profil während der Prüfung geändert.",
      );
      checkLegacyQueue(checkout, chat, data, stateDir);
      const current = journalFile(path, existing);
      check(
        !existing ||
          (current.dev === original.dev && current.ino === original.ino),
        "Journal wurde ersetzt.",
      );
    };

    if (existing) {
      await verifyAssignment(deps, data);
      checkLegacyQueue(checkout, chat, data, stateDir);
      const name = await saveBackup(db, directory);
      await verify();
      adopt(db, data, version, chat, settings);

      return { stage, sha, mode: data.mode, backup: name };
    }
    const active = await recoverRemote(deps, branch, directory, {
      directory: checkout,
      sessionID: chat.sessionID,
    });
    check(active, "Keine eindeutig belegte Arbeit zur Wiederherstellung.");
    await verify();
    publish(info, active, chat, settings, target);

    return {
      stage,
      sha,
      mode: "paused",
      issue: active.item.number,
      holds: { merge: true, delivery: true },
    };
  } catch (error) {
    if (error instanceof RecoveryError) {
      throw error;
    }
    throw new RecoveryError(
      "Wiederanlauf nicht eindeutig. App, origin/dev, Profil, Chat und Auftragsbelege im Setup prüfen.",
    );
  } finally {
    db?.close();
    worker?.();
    supervisor?.();
  }
}
