#!/usr/bin/env node
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  currentProfile,
  locate,
  setupHead,
  setupIntegrations,
} from "../ralph/cli.mjs";
import { checkTestAccess } from "../ralph/epic-state.mjs";
import { devRevision } from "../ralph/project-profile.mjs";
import { Journal, lock } from "../ralph/state.mjs";
import { oid, positiveNumber, requireValue } from "../story-link/contracts.mjs";
import { runCommand } from "../story-link/github.mjs";
import { pendingRound } from "./design-session.mjs";
import {
  readSettings,
  setHold,
  snapshot,
  stageSettings,
} from "../ralph/settings.mjs";
import { verifyBranches } from "./branches.mjs";
import { savedRun } from "./inventory.mjs";
import { observeAutomation } from "../ralph/automation.mjs";

const root = resolve(import.meta.dirname, "../..");
const git = (...args) => runCommand("git", ["-C", root, ...args]).trim();
const usage = `npm run setup:check -- design <Entwurfs-SHA> <app> [weitere Apps]
npm run setup:check -- dev <Entwurfs-SHA> <app> [weitere Apps]
npm run setup:check -- ready [Ticketnummer] <Entwurfs-SHA> <app> [weitere Apps]
npm run setup:check -- apply
npm run setup:check -- adopt|recover
npm run setup:check -- mobile [install [Paket.tgz]|prepare|test|repeat]
npm run setup:check -- hold|release merge|delivery
npm run setup:check -- discard
Ohne geplante Oberfläche: bei dev und ready statt SHA und Apps --no-ui angeben.
dev und ready führen die lokalen Projektbefehle auf dem integrierten dev-Stand aus.
ready bereitet den ersten Aufruf von npm run ralph vor. Ein freies Ticket ist optional.
apply prüft die Einstellungen von origin/dev ohne Branchwechsel und merkt sie vor.
adopt übernimmt einen zugeordneten Altbestand, recover rekonstruiert ein verlorenes Journal anhand von Chat und GitHub.
discard verwirft vorgemerkte Änderungen. Explizite Sperren bleiben erhalten.`;

function checkSelection() {
  requireValue(
    !pendingRound(root),
    "Offene Bildfrage zuerst im ursprünglichen Setup-Chat abschließen.",
  );
}

async function checkDesign(args, allowHeadless) {
  checkSelection();
  const [reviewed, ...apps] = args;
  const folders = readdirSync(join(root, "mockups")).filter(
    (name) => name !== "README.md",
  );
  if (allowHeadless && reviewed === "--no-ui" && !apps.length) {
    requireValue(
      !folders.length,
      "Vorhandene Entwürfe prüfen und die Apps angeben.",
    );
    return null;
  }

  requireValue(apps.length, usage);
  const { checkGallery, checkGroup, checkStaging } =
    await import("../penpot/gallery.mjs");
  checkStaging();
  const commit = oid(reviewed);
  requireValue(
    git("cat-file", "-t", commit) === "commit" &&
      git("rev-parse", "--verify", commit) === commit,
    "Den geprüften Entwurfscommit angeben.",
  );
  requireValue(
    apps.length === folders.length &&
      new Set(apps).size === apps.length &&
      folders.every((name) => apps.includes(name)),
    "Alle App-Ordner unter mockups/ genau einmal angeben.",
  );

  const galleries = [];
  for (const app of apps) {
    const { screens } = await checkGallery(app);
    const path = `mockups/${app}`;
    if (!screens.some((name) => name.startsWith("setup/"))) {
      // Older approved galleries keep their original, already linked paths.
      requireValue(
        screens.some((name) => !name.startsWith("system/")),
        `Ansichten für ${app} fehlen.`,
      );
      if (
        !allowHeadless &&
        git("rev-parse", `HEAD:${path}`) !==
          git("rev-parse", `refs/remotes/origin/dev:${path}`)
      ) {
        checkGroup(screens, "setup");
      }
    }

    // The setup PR may be squashed. Compare the full gallery tree, not
    // ancestry or the later application commit's SHA.
    const files = new Set(
      git("ls-tree", "-r", "--name-only", "HEAD", "--", path).split("\n"),
    );
    requireValue(
      ["design.penpot", "README.md", ...screens].every((file) =>
        files.has(`${path}/${file}`),
      ) &&
        git("rev-parse", `${commit}:${path}`) ===
          git("rev-parse", `HEAD:${path}`) &&
        !git("diff", "--name-only", "HEAD", "--", path),
      `Galerie ${app} vollständig sichern und mit der Designfreigabe abgleichen.`,
    );
    galleries.push({ app, screens });
  }

  return { commit, galleries };
}

function waitingForSetup(info, run) {
  const flow = run.epicLifecycle;
  requireValue(
    run.repo === info.repo &&
      run.worktree === root &&
      run.checkout === root &&
      run.mode === "running" &&
      run.channel === "opencode" &&
      !run.control &&
      !run.lastDelivery &&
      flow?.started === false &&
      (flow.setupPending || flow.setupReady) &&
      !flow.beta &&
      !flow.nextRecovered &&
      !run.active,
    "Die Setup-Übergabe ist nur vor dem ersten Start im Projektordner möglich.",
  );

  return flow;
}

export async function prepareStart(
  info,
  deps,
  journal,
  waiting,
  expected,
  sha,
) {
  const item = await deps.github.select({
    completed: journal.completed(),
    epicOnly: false,
    setup: true,
  });
  if (expected)
    requireValue(
      item?.number === expected,
      `Auswahl stimmt nicht mit #${expected} überein. ${item ? `Vorrang hat #${item.number}.` : "Kein freies Epic oder eigenständiger Bug gefunden."} Backlog und Zugriff prüfen.`,
    );
  if (item)
    requireValue(
      item.setupRevision && (await deps.github.verifyEpic(item)),
      `Ziel, Beschreibung und Verfügbarkeit von #${item.number} prüfen. Epics brauchen einen offenen Milestone.`,
    );
  const api = await deps.sessions();
  // No Ralph session, prompt, message or worker is needed for this probe.
  const { projectID, pushDevices, mobile } = await api.checkChat({
    directory: root,
    sessionID: waiting.sessionID,
  });

  requireValue(
    projectID &&
      (!waiting.sessionID ||
        (await api.inspect({ directory: root, sessionID: waiting.sessionID }))
          .state === "idle"),
    "OpenCode-Projekt und vorhandene Ralph-Sitzung prüfen.",
  );

  requireValue(
    setupHead(info, item) === sha && currentProfile(info) === deps.profile,
    "Dev-Stand, Profil und freie Branches erneut prüfen.",
  );
  checkSelection();
  const settings = snapshot(deps.config, sha);
  journal.edit((fresh) => {
    const flow = waitingForSetup(info, fresh);
    requireValue(
      fresh.epoch === waiting.epoch && fresh.sessionID === waiting.sessionID,
      "Ralph-Zustand hat sich während der Prüfung geändert.",
    );
    delete flow.setupPending;
    flow.policy = deps.epic.config.policy;
    flow.settings = settings;
    flow.communication = settings.project.communication;
    flow.setupReady = {
      projectID,
      sha,
      profile: deps.profile,
      number: item?.number ?? null,
    };
  });

  return {
    nextEpic: item?.number ?? null,
    backlog: item ? "available" : "waiting",
    pushDevices,
    mobile,
    start: "npm run ralph",
  };
}

function integratedHead() {
  const line = git("ls-remote", "--heads", "origin", "refs/heads/dev");
  return devRevision(root, line);
}

async function checkRequiredCI(info, deps, sha) {
  const ci = deps.settings.automation.filter(
    (entry) => entry.kind === "ci" && entry.required,
  );
  const rows = await observeAutomation({
    settings: { automation: ci },
    repo: info.repo,
    sha,
    pull: null,
    runGitHub: deps.epic.github.runGitHub,
  });
  const open = rows.filter((entry) => entry.state !== "success");
  requireValue(
    !open.length,
    `Pflicht-CI für dev ${sha} prüfen: ${open.map((entry) => entry.workflow).join(", ")}.`,
  );
}

async function applySettings(info, journal) {
  const run = journal.read();
  const flow = run.epicLifecycle;
  requireValue(
    run.repo === info.repo &&
      run.worktree === info.checkout &&
      run.channel === "opencode" &&
      flow?.started &&
      flow.settings,
    "Erste Übergabe mit ready vorbereiten oder den Altbestand im Setup abgleichen.",
  );
  const sha = integratedHead();
  git("fetch", "--no-tags", "--no-write-fetch-head", "origin", sha);
  const project = readSettings(info.checkout, sha);
  const deps = await setupIntegrations(info, project);
  requireValue(
    await deps.epic?.github.preflight({ access: true }),
    "App und dev prüfen.",
  );
  verifyBranches(info, project);
  await checkRequiredCI(info, deps, sha);
  const { projectID, pushDevices, mobile } = await (
    await deps.sessions()
  ).checkChat({ directory: root, sessionID: run.sessionID });
  requireValue(
    projectID && (!flow.projectID || projectID === flow.projectID),
    "OpenCode-Projektzuordnung prüfen.",
  );
  const stillRunning = () => {
    const fresh = journal.read();
    return (
      fresh.epoch === run.epoch &&
      fresh.epicLifecycle.settings.profile === flow.settings.profile
    );
  };
  // checkDev executes the local test and only looks up external evidence.
  // A delivery hold must not require sending an old job to verify a new route.
  requireValue(stillRunning(), "Lauf während der Prüfung geändert.");
  const result = await deps.delivery.checkDev({
    repo: info.repo,
    sha,
    stillRunning,
  });
  requireValue(
    result.status === "available" &&
      result.sha === sha &&
      stillRunning() &&
      integratedHead() === sha &&
      currentProfile(info, project) === deps.profile,
    "Abnahme, Projektprofil oder dev haben sich geändert. Aktives Profil bleibt erhalten.",
  );
  checkTestAccess(result);
  const checked = snapshot(deps.config, sha);
  const state = journal.edit((fresh) => {
    requireValue(
      fresh.epoch === run.epoch,
      "Lauf während der Abnahme geändert.",
    );
    return stageSettings(fresh, checked, flow.settings.profile);
  });
  return {
    stage: "apply",
    sha,
    state,
    pushDevices,
    mobile,
    targets: checked.policy.targets,
  };
}

export async function checkSetup([stage, ...args]) {
  if (stage === "mobile") {
    requireValue(
      !args.length ||
        (args.length === 1 &&
          ["install", "prepare", "test", "repeat"].includes(args[0])) ||
        (args.length === 2 &&
          args[0] === "install" &&
          args[1].endsWith(".tgz")),
      usage,
    );
    const { mobileSetup } = await import("./mobile.mjs");
    const { projectOpenCode } = await import("../runtime/opencode.mjs");
    return mobileSetup(root, args[0], await projectOpenCode(false), args[1]);
  }
  requireValue(
    [
      "design",
      "dev",
      "ready",
      "apply",
      "discard",
      "hold",
      "release",
      "adopt",
      "recover",
    ].includes(stage),
    usage,
  );
  const expected =
    stage === "ready" && /^[1-9]\d{0,14}$/.test(args[0])
      ? positiveNumber(args.shift(), "Ticket")
      : null;
  if (stage === "design") return { design: await checkDesign(args, false) };

  const info = locate(root);
  requireValue(
    info.repo !== "ringert/codex-projektvorlage" &&
      info.checkout === root &&
      info.directory === join(root, ".local", "ralph", info.repo),
    "Im eigenen Zielprojekt mit dem privaten Projektprofil ausführen.",
  );
  requireValue(
    existsSync(info.directory),
    "Privates Projektprofil einrichten.",
  );
  if (["hold", "release", "discard", "apply"].includes(stage)) {
    requireValue(
      args.length === (["hold", "release"].includes(stage) ? 1 : 0),
      usage,
    );
    requireValue(
      existsSync(join(info.directory, "journal.sqlite")),
      "Ralph-Lauf fehlt.",
    );
  }
  if (["ready", "hold", "release", "discard", "apply"].includes(stage)) {
    const saved = savedRun(info);
    requireValue(
      !saved ||
        (saved.channel === "opencode" &&
          saved.epicLifecycle &&
          saved.worktree === info.checkout),
      "Bestehenden Lauf und Kommunikationsweg im Setup abgleichen.",
    );
  }
  if (stage === "hold" || stage === "release") {
    const journal = new Journal(info.directory);
    try {
      return journal.edit((run) => {
        requireValue(
          run.repo === info.repo && run.checkout === info.checkout,
          "Projektzuordnung prüfen.",
        );
        setHold(run, args[0], stage === "hold");
        return { stage, holds: run.epicLifecycle.holds };
      });
    } finally {
      journal.close();
    }
  }
  const release = lock(info.directory, "setup-check");
  requireValue(release, "Eine andere Abschlussprüfung läuft bereits.");
  let journal, supervisor, worker;
  try {
    if (stage === "adopt" || stage === "recover") {
      requireValue(!args.length, usage);
      const { recoverProject } = await import("./recover.mjs");
      return await recoverProject(info, stage);
    }
    let waiting;
    if (stage === "apply" || stage === "discard") {
      journal = new Journal(info.directory);
      if (stage === "apply") return await applySettings(info, journal);
      return journal.edit((run) => {
        const flow = run.epicLifecycle;
        requireValue(
          run.repo === info.repo &&
            run.checkout === info.checkout &&
            flow?.pendingSettings,
          "Keine Änderung für dieses Projekt vorgemerkt.",
        );
        delete flow.pendingSettings;
        run.epoch++;
        flow.communication = flow.settings.project.communication;
        return { stage, active: flow.settings.sha, holds: flow.holds ?? {} };
      });
    }
    if (stage === "ready") {
      supervisor = lock(info.directory, "supervisor");
      requireValue(
        supervisor,
        "Ralph läuft bereits. Den aktuellen Lauf prüfen.",
      );
      worker = lock(info.directory, "worker");
      requireValue(worker, "Ein Ralph-Prüfschritt läuft noch.");
      requireValue(
        existsSync(join(info.directory, "journal.sqlite")),
        "Ralph zuerst mit arm --setup vorbereiten.",
      );
      journal = new Journal(info.directory);
      waiting = journal.read();
      waitingForSetup(info, waiting);
    }

    const deps = await setupIntegrations(info);
    requireValue(deps.epic, "GitHub-App einrichten.");
    requireValue(
      deps.epic.config.policy,
      "Git-Zugang, Merge und Testfreigabe im Setup festlegen.",
    );
    const design = await checkDesign(args, true);
    requireValue(
      (deps.settings.design === "none") === !design,
      "Designumfang mit project.config.json abgleichen.",
    );
    const sha = setupHead(info);
    requireValue(
      sha,
      "Sauberen Projekt-Checkout auf dem aktuellen origin/dev bereitstellen.",
    );
    requireValue(
      await deps.epic.github.preflight({ access: true }),
      "Projekt-App und Git-Zugang zu dev prüfen.",
    );
    verifyBranches(info, deps.settings);
    await checkRequiredCI(info, deps, sha);
    const result = await deps.delivery.checkDev({ repo: info.repo, sha });
    requireValue(
      result.sha === sha && result.status === "available",
      `Teststand für dev ${sha} noch nicht verfügbar (${result.status}).`,
    );
    if (!result.local) checkTestAccess(result);
    const ready =
      stage === "ready"
        ? await prepareStart(info, deps, journal, waiting, expected, sha)
        : {};
    if (stage !== "ready") {
      requireValue(
        setupHead(info) === sha && currentProfile(info) === deps.profile,
        "dev oder das Profil hat sich während der Prüfung geändert.",
      );
    }

    return {
      stage,
      sha,
      design,
      test: result.local ? "local" : result.target,
      build: result.build,
      access: result.localTest ?? result.testUrl,
      ...ready,
    };
  } finally {
    journal?.close();
    worker?.();
    supervisor?.();
    release();
  }
}

if (import.meta.main) {
  process.umask(0o077);
  if (process.argv[2] === "--help") {
    console.log(usage);
  } else {
    checkSetup(process.argv.slice(2)).then(
      (result) => console.log(JSON.stringify(result)),
      (error) => {
        console.error(
          error instanceof SyntaxError
            ? "JSON in Projektprofil oder Testantwort prüfen."
            : error.message,
        );
        process.exitCode = 1;
      },
    );
  }
}
