#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { intakeChat } from "../communication/chat.mjs";
import { repositoryFromRemote } from "../story-link/github.mjs";
import { savedRun } from "../setup/inventory.mjs";
import { verifyBranches } from "../setup/branches.mjs";
import { tick } from "./engine.mjs";
import { changeAssignment } from "./closed-pr.mjs";
import { epicProfile } from "./epic-state.mjs";
import { checkPolicy, epicPolicy } from "./epic-policy.mjs";
import {
  commonDirectory,
  devRevision,
  git,
  locate,
  readConfig,
} from "./project-profile.mjs";
import { recordDiagnosis } from "./epic-diagnosis.mjs";
import { createEpicGitHub, epicBranch } from "./epic-github.mjs";
import { branchPolicy } from "./remote-recovery.mjs";
import { Journal, control, receive, view } from "./state.mjs";
import { runForeground, supervise } from "./foreground.mjs";
import { stageRalphRestart } from "./restart-recovery.mjs";
import {
  activateSettings,
  deliveryOverride,
  effectiveConfig,
  profileHash,
  readSettings,
} from "./settings.mjs";

export { locate, readConfig, supervise };

const filename = fileURLToPath(import.meta.url);
const usage =
  "npm run ralph\nnpm run ralph -- status | pause | resume | stop | retry <Ticket>:<PR> [--request <Stand>] | cancel <Ticket>:<PR> [--request <Stand>] | arm <GitHub URL> --setup | start <GitHub URL> [--goal <product goal>] | epic-feedback-input <number> --session <id> --operation <key> | claim | wait [--choice <Auswahl> ...] | progress | report";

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
  if (worktree === checkout) return;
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
  if (
    root !== realpathSync(worktree) ||
    root === realpathSync(checkout) ||
    commonDirectory(root) !== commonDirectory(checkout)
  ) {
    throw new Error(
      "The private Ralph worktree is not attached to this checkout.",
    );
  }
}

// Never adopt a leftover local or remote ref as a clean start. Only a
// switch recorded for this attempt can survive a lost queue reply.
function freshRevision(run, integrationBranch, current, branch, exists) {
  const cwd = run.checkout;
  const a = run.active;
  const ref = "refs/heads/" + branch;
  const conflict =
    "Ralph-Arbeitsordner: neuer Branch bereits belegt oder geändert.";
  if (
    integrationBranch !== "dev" ||
    !a.item.retryOf ||
    (a.checkoutPrepared
      ? current !== branch ||
        git(cwd, "rev-parse", "HEAD") !== a.freshStart.base
      : exists(ref))
  )
    throw new Error(conflict);
  git(
    cwd,
    "fetch",
    "--no-tags",
    "origin",
    "refs/heads/dev:refs/remotes/origin/dev",
  );
  const refs = git(
    cwd,
    "ls-remote",
    "--heads",
    "origin",
    "refs/heads/dev",
    ref,
  );
  if (refs.split("\n").some((line) => line.endsWith("\t" + ref)))
    throw new Error(conflict);
  const base = devRevision(cwd, refs);
  if (
    base !== git(cwd, "rev-parse", "refs/remotes/origin/dev") ||
    (a.checkoutPrepared && base !== a.freshStart.base)
  )
    throw new Error(
      "Ralph-Arbeitsordner: dev hat sich vor dem Neuanfang geändert.",
    );
  return base;
}

// A shared checkout is only changed immediately before an Epic is handed off.
export function prepareEpicCheckout(
  run,
  integrationBranch,
  { prepared = false, reserve } = {},
) {
  const branch = epicBranch(run.active.item);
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
  const restart = run.active.freshStart;
  if (prepared && !restart) {
    if (current !== branch) {
      throw new Error(
        "Ralph-Arbeitsordner: wechsle zurück auf " + branch + ".",
      );
    }
    return;
  }
  const recovering =
    run.active.recoveringCheckout || Boolean(run.active.recoveryReason);
  if (current === branch && recovering && !restart) return;
  if (
    (restart || !recovering) &&
    git(cwd, "status", "--porcelain", "--untracked-files=normal")
  ) {
    throw new Error(
      "Ralph-Arbeitsordner: lokale Änderungen zuerst sichern; es wurde nichts umgeschaltet.",
    );
  }
  const previous = run.lastDelivery?.item && epicBranch(run.lastDelivery.item);
  const failed =
    run.active.correction &&
    epicBranch({ kind: "epic", ...run.active.correction });
  if (
    current !== integrationBranch &&
    current !== branch &&
    current !== failed &&
    current !== run.epicLifecycle?.retiredBranch &&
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
  if (current === branch && !restart) return;

  const exists = (fullRef) => {
    try {
      git(cwd, "show-ref", "--verify", "--quiet", fullRef);
      return true;
    } catch (error) {
      if (error.status !== 1) throw error;
      return false;
    }
  };

  let base;
  const head = restart && git(cwd, "rev-parse", "HEAD");
  if (restart) {
    base = freshRevision(run, integrationBranch, current, branch, exists);
    if (run.active.checkoutPrepared && !reserve) return base;
  } else if (!exists("refs/heads/" + branch)) {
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
      if (error.status !== 2) throw error;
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
  // switch to an older Ralph version or rewrite a user's branch.
  try {
    git(
      cwd,
      "diff",
      "--quiet",
      "HEAD",
      base ?? "refs/heads/" + branch,
      "--",
      "tools/ralph",
      "tools/runtime",
      "tools/communication",
      ".opencode/plugins/ralph",
      "tools/story-link",
    );
  } catch (error) {
    if (error.status !== 1) throw error;
    throw new Error(
      "Ralph-Arbeitsordner: " +
        branch +
        " und der aktuelle Branch verwenden unterschiedliche Ralph-Dateien. Prüfe den Werkzeugstand auf dev.",
      { cause: error },
    );
  }
  // Git carries nonconflicting local work or refuses without discarding it.
  const switchBranch = () =>
    git(
      cwd,
      "switch",
      "--no-guess",
      "--no-overwrite-ignore",
      ...(base ? ["--no-track", "-c", branch, base] : [branch]),
    );
  if (restart && reserve) {
    // Fetch outside SQLite. Recheck the checkout after the network round trip
    // and serialize the local switch with stop, pause and other decisions.
    return reserve(base, () => {
      if (
        git(cwd, "branch", "--show-current") !== current ||
        git(cwd, "rev-parse", "HEAD") !== head ||
        git(cwd, "rev-parse", "refs/remotes/origin/dev") !== base ||
        git(cwd, "status", "--porcelain", "--untracked-files=normal")
      )
        throw new Error(
          "Ralph-Arbeitsordner: Branch und dev prüfen, lokale Änderungen zuerst sichern; es wurde nichts umgeschaltet.",
        );
      if (!run.active.checkoutPrepared) switchBranch();
    });
  }
  switchBranch();
  if (restart) return base;
}

async function integrations(info, config, run) {
  const { createGitHub } = await import("./github.mjs");
  const epic = epicProfile(config.epicFlow);
  const override = deliveryOverride(info, run);
  if (epic) {
    epic.policy = epicPolicy(info.repo, config.epicPolicy, config.deployment);
    if (!epic.policy)
      throw new Error("Merge und Testweg zuerst mit npm run setup einrichten.");
  }
  const epicGitHub =
    epic &&
    createEpicGitHub({
      directory: info.checkout,
      repo: info.repo,
      config: epic,
      deliveryTargets: override?.policy.targets,
    });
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
      api = await connectSessions({ repo: info.repo });
    }

    return api;
  };

  const { createDelivery } = await import("./delivery.mjs");
  const delivery = createDelivery({
    projectRoot: info.worktree,
    handoffRoot: join(info.directory, "handoffs"),
    acceptance: config.acceptance,
    deployment: override?.deployment ?? config.deployment,
    targets: override?.policy.targets ?? epic?.policy?.targets,
    integrationBranch: epic?.branch,
  });

  return {
    workspace: (run) =>
      ensureWorkspace({ ...run, integrationBranch: epic?.branch ?? "main" }),
    epic: epic && {
      config: epic,
      deliveryOverride: override && {
        profile: override.profile,
        sha: override.sha,
        targets: override.policy.targets,
        valid: () =>
          currentProfile(info, override.project) === override.profile,
      },
      currentProfile: () => currentProfile(info, config.settings),
      verifyMergeRules: () =>
        verifyBranches(info, {
          github: {
            ...config.settings.github,
            protectMain: false,
            staging: false,
          },
        }),
      github: epicGitHub,
      prepareCheckout(run, options) {
        const ready = run.epicLifecycle?.setupReady;
        if (ready && ready.profile !== currentProfile(info, config.settings))
          return false;
        const record = (result) => {
          if (result !== false && !options?.prepared)
            branchPolicy(info.directory, run.active.item, epic.policy, true);
          return result;
        };
        const result = prepareEpicCheckout(run, epic.branch, options);
        // Only a retry awaits a final remote check. The initial setup
        // handoff stays synchronous inside its existing transaction.
        return options?.reserve
          ? Promise.resolve(result).then(record)
          : record(result);
      },
      setupHead: (item) => setupHead(info, item),
      checkChat: (api) => api.checkChat({ directory: info.checkout }),
    },
    github,
    sessions,
    delivery,
    settings: config.settings,
    profile: profileHash(config),
  };
}

export function currentProfile(info, project) {
  return profileHash(effectiveConfig(info, null, project));
}

export async function setupIntegrations(info, project) {
  const config = effectiveConfig(info, null, project);
  return {
    ...(await integrations({ ...info, worktree: info.checkout }, config)),
    config,
  };
}

// Run under the supervisor lock, before creating a session or releasing any
// worker. The same conditions are checked again at prompt admission.
async function checkFirstStart(info, journal, run, adapters) {
  const flow = run.epicLifecycle;
  const ready = flow.setupReady;
  const config = effectiveConfig(info, run);
  const deps = await adapters({ ...info, worktree: info.checkout }, config);
  const changed =
    "Die Übergabe hat sich geändert. Bitte npm run setup erneut öffnen.";

  if (!deps.epic?.config?.policy || deps.profile !== ready.profile) {
    throw new Error(changed);
  }
  checkPolicy(flow, deps.epic.config.policy);
  if (!(await deps.epic.github.preflight({ access: true })))
    throw new Error(changed);
  verifyBranches(info, config.settings);
  if (deps.epic.setupHead() !== ready.sha) throw new Error(changed);
  const api = await deps.sessions();
  const directory = info.checkout;
  const { projectID } = await api.checkChat({ directory });

  if (
    projectID !== ready.projectID ||
    !projectID ||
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
  // Read only the assigned feedback while Ralph owns the journal.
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
      choice: { type: "string", multiple: true },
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
  const launch = argv.length === 0;
  if (values.help) {
    output(usage);

    return;
  }
  const assignment = command === "retry" || command === "cancel";
  const needsTarget =
    assignment || ["start", "arm", "epic-feedback-input"].includes(command);
  if (
    !launch &&
    (Boolean(values.setup) !== (command === "arm") ||
      positionals.length !== (needsTarget ? 2 : 1) ||
      (assignment &&
        (!/^[1-9]\d*:[1-9]\d*$/.test(target) ||
          !(
            argv.length === 2 ||
            (argv.length === 4 &&
              argv[2] === "--request" &&
              /^closed-[a-f0-9]{32}$/.test(values.request))
          ))) ||
      ![
        "retry",
        "cancel",
        "start",
        "arm",
        "epic-feedback-input",
        "epic-feedback-report",
        "epic-diagnosis-report",
        "status",
        "pause",
        "resume",
        "stop",
        "tick",
        "chat-tick",
        "claim",
        "report",
        "progress",
        "wait",
      ].includes(command))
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
  const missingJournal = !existsSync(join(info.directory, "journal.sqlite"));
  if (!["start", "arm"].includes(command) && missingJournal) {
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
      "Ralph ist für dieses Projekt noch nicht eingerichtet. Führe zuerst npm run setup aus.",
    );
  }
  if (command === "status") {
    const saved = savedRun(info, { assignedWorktree: true });
    if (saved.channel !== "opencode") {
      output(
        JSON.stringify({
          repo: saved.repo,
          mode: saved.mode,
          channel: "migration",
          active: saved.active && {
            item: saved.active.item,
            phase: saved.active.phase,
            pr: saved.active.pr,
          },
        }),
      );
    } else output(JSON.stringify(view(saved)));
    return;
  }
  if (!missingJournal) {
    const saved = savedRun(info, {
      assignedWorktree:
        !launch && !["arm", "start", "tick", "chat-tick"].includes(command),
    });
    if (
      saved.channel !== "opencode" ||
      (command === "start" && saved.epicLifecycle) ||
      (command === "arm" && !saved.epicLifecycle?.setupPending)
    ) {
      throw new Error(
        "Bestehenden Ralph-Lauf im Setup abgleichen. Kein automatischer Kanal- oder Moduswechsel.",
      );
    }
    if (launch || command === "resume")
      effectiveConfig({ ...info, checkout: saved.checkout }, saved);
  }
  if (["start", "arm"].includes(command)) {
    const deps = await adapters(info, effectiveConfig(info));
    if (command === "arm") {
      if (!deps.epic)
        throw new Error("Arm benötigt die eingerichtete Projekt-App.");
      if (
        info.repo === "ringert/codex-projektvorlage" ||
        info.directory !== join(info.checkout, ".local", "ralph", info.repo)
      )
        throw new Error(
          "Setup nur im Zielprojekt mit dem privaten Projektprofil ausführen.",
        );
      await deps.epic.github.preflight();
      if (missingJournal) {
        const api = await deps.sessions();
        await api.checkChat({ directory: info.checkout, requireUnbound: true });
        const history = await deps.epic.github.recoveryEvidence(
          git(info.checkout, "branch", "--show-current"),
        );
        if (history.active.length || history.merged) {
          throw new Error(
            "Vorhandene Ralph-Arbeit ohne Journal. Wiederanlauf im Setup abgleichen; kein neues arm.",
          );
        }
      }
    } else if (deps.epic) {
      throw new Error(
        "Epic-Modus mit npm run setup vorbereiten und mit npm run ralph starten.",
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
        worktree: command === "arm" ? info.checkout : info.worktree,
        target,
        goal: values.goal?.trim(),
        armedAt: command === "arm" ? Date.now() : null,
      });

      journal.edit((fresh) => {
        if (values.setup) {
          const flow = fresh.epicLifecycle;
          if (
            !flow?.setupPending ||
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
        if (
          fresh.channel !== "opencode" ||
          fresh.repo !== info.repo ||
          fresh.checkout !== info.checkout
        )
          throw new Error("Bestehenden Ralph-Lauf im Setup abgleichen.");
      });
    } else if (launch) {
      const run = journal.read();
      if (
        run.repo !== info.repo ||
        run.checkout !== info.checkout ||
        run.channel !== "opencode"
      ) {
        throw new Error(
          "Vorhandenen Lauf und Chat-Zuordnung im Setup übernehmen. Kein automatischer Kanalwechsel.",
        );
      }
      return await foreground(info, journal, {
        filename,
        output,
        env,
        beforeStart: (run) => checkFirstStart(info, journal, run, adapters),
      });
    } else if (command === "tick" || command === "chat-tick") {
      const run = journal.read();
      if (
        run.repo !== info.repo ||
        run.checkout !== info.checkout ||
        run.channel !== "opencode"
      ) {
        throw new Error("Lauf und Projektchat zuerst im Setup abgleichen.");
      }
      const config = effectiveConfig(info, run);
      const deps = await adapters(
        { ...info, checkout: run.checkout, worktree: run.worktree },
        config,
        run,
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
            chatOnly: command === "chat-tick",
            activate: (last) => {
              const next = last.epicLifecycle.pendingSettings;
              const candidate = effectiveConfig(
                info,
                null,
                readSettings(info.checkout, next.sha),
              );
              return journal.edit(
                (fresh) =>
                  fresh.epicLifecycle?.pendingSettings?.profile ===
                    next.profile && activateSettings(fresh, candidate),
              );
            },
            foregroundId: env.RALPH_FOREGROUND_ID,
            restartSession: (run) => stageRalphRestart(info, journal, run),
          }),
        ),
      );

      return;
    } else if (["pause", "stop", "resume"].includes(command)) {
      control(journal, command);
    } else if (assignment) {
      const run = journal.read();
      if (
        run.repo !== info.repo ||
        !run.epicLifecycle ||
        run.checkout !== info.checkout
      ) {
        throw new Error(
          "Neuanfang und Verzicht erfordern den Epic-Modus im Projektordner.",
        );
      }
      const deps = await adapters(
        { ...info, worktree: run.worktree },
        effectiveConfig(info, run),
        run,
      );
      await changeAssignment(
        journal,
        run,
        { ...deps, intakeChat },
        command,
        target,
        values.request,
      );
    } else {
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
        const sessions = async () => {
          const deps = await adapters(
            { ...info, worktree: run.worktree },
            effectiveConfig(info, run),
            run,
          );
          return deps.sessions();
        };
        output(
          JSON.stringify(
            await receive(journal, { action: command, ...values }, sessions),
          ),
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
