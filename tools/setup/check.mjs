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
import { Journal, lock } from "../ralph/state.mjs";
import { oid, positiveNumber, requireValue } from "../story-link/contracts.mjs";
import { runCommand } from "../story-link/github.mjs";
import { pendingRound } from "./design-session.mjs";

const root = resolve(import.meta.dirname, "../..");
const git = (...args) => runCommand("git", ["-C", root, ...args]).trim();
const usage = `npm run setup:check -- design <Entwurfs-SHA> <app> [weitere Apps]
npm run setup:check -- dev <Entwurfs-SHA> <app> [weitere Apps]
npm run setup:check -- ready <Produkt-Epic-Nummer> <Entwurfs-SHA> <app> [weitere Apps]
Ohne geplante Oberfläche: bei dev und ready statt SHA und Apps --no-ui angeben.
dev und ready führen die lokalen Projektbefehle auf dem integrierten dev-Stand aus.
ready bereitet den ersten Aufruf von npm run ralph:run vor. Ralph bleibt aus.`;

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
    git("cat-file", "-t", commit) === "commit",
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
      run.signal &&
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

async function prepareStart(info, deps, journal, waiting, expected, sha) {
  const item = await deps.github.select({
    completed: journal.completed(),
    epicOnly: true,
    setup: true,
  });

  requireValue(
    item?.number === expected,
    `Auswahl stimmt nicht mit #${expected} überein. ${item ? `Vorrang hat #${item.number}.` : "Kein freies Produkt-Epic gefunden."} Backlog und Zugriff prüfen.`,
  );
  requireValue(
    item.setupRevision && (await deps.github.verifyEpic(item)),
    `Produktziel, Beschreibung, offenen Milestone und Verfügbarkeit von #${expected} prüfen.`,
  );
  const api = await deps.sessions();
  // No Ralph session, prompt, message or worker is needed for this probe.
  const { route } = await api.checkSetupSignal({
    directory: root,
    remote: git("remote", "get-url", "origin"),
  });

  requireValue(
    /^[a-f0-9]{64}$/.test(route) &&
      (!waiting.sessionID ||
        (await api.inspect({ directory: root, sessionID: waiting.sessionID }))
          .state === "idle"),
    "Signal-Projektgruppe und vorhandene Ralph-Sitzung prüfen.",
  );

  requireValue(
    setupHead(info, item) === sha && currentProfile(info) === deps.profile,
    `Dev-Stand, Profil und freie Branches für #${expected} erneut prüfen.`,
  );
  checkSelection();
  journal.edit((fresh) => {
    const flow = waitingForSetup(info, fresh);
    requireValue(
      flow.setupPending &&
        fresh.epoch === waiting.epoch &&
        fresh.sessionID === waiting.sessionID,
      "Ralph-Zustand hat sich während der Prüfung geändert.",
    );
    delete flow.setupPending;
    flow.policy = deps.epic.config.policy;
    flow.profile = deps.profile;
    flow.setupReady = {
      start: "terminal",
      signalRoute: route,
      sha,
      profile: deps.profile,
      id: item.id,
      number: item.number,
      revision: item.setupRevision,
    };
  });

  return { nextEpic: item.number, start: "npm run ralph:run" };
}

export async function checkSetup([stage, ...args]) {
  requireValue(["design", "dev", "ready"].includes(stage), usage);
  const expected =
    stage === "ready" ? positiveNumber(args.shift(), "Produkt-Epic") : null;

  if (stage === "design") {
    return { design: await checkDesign(args, false) };
  }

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
  const release = lock(info.directory, "setup-check");
  requireValue(release, "Eine andere Abschlussprüfung läuft bereits.");
  let journal, supervisor, worker;
  try {
    let waiting;
    if (expected) {
      supervisor = lock(info.directory, "supervisor");
      requireValue(
        supervisor,
        "Ralph läuft bereits. Den aktuellen Lauf prüfen.",
      );
      worker = lock(info.directory, "worker");
      requireValue(worker, "Ein Ralph-Prüfschritt läuft noch.");
      requireValue(
        existsSync(join(info.directory, "journal.sqlite")),
        "Ralph zuerst mit arm --signal --setup vorbereiten.",
      );
      journal = new Journal(info.directory);
      waiting = journal.edit((fresh) => {
        // A failed recheck must not leave the old handoff open.
        const flow = waitingForSetup(info, fresh);
        flow.setupPending = true;
        delete flow.setupReady;
        delete flow.setupReadyAt;
        delete flow.setupTerminal;
        delete flow.statusReply;

        return fresh;
      });
    }

    const deps = await setupIntegrations(info);
    requireValue(
      deps.epic && deps.signal,
      "GitHub-App und Signal-Profil einrichten.",
    );
    requireValue(
      deps.epic.config.policy,
      "Git-Zugang, Merge-Schutz und Testfreigabe im privaten Profil festlegen.",
    );
    const design = await checkDesign(args, true);
    const sha = setupHead(info);
    requireValue(
      sha,
      "Sauberen Projekt-Checkout auf dem aktuellen origin/dev bereitstellen.",
    );
    requireValue(
      await deps.epic.github.preflight({ access: true }),
      "Git-Zugang und Branchschutz für dev prüfen.",
    );
    const result = await deps.delivery.checkDev({ repo: info.repo, sha });
    requireValue(
      result.sha === sha && result.status === "available",
      `Teststand für dev ${sha} noch nicht verfügbar (${result.status}).`,
    );
    if (!result.local) {
      checkTestAccess(result);
    }
    const ready = expected
      ? await prepareStart(info, deps, journal, waiting, expected, sha)
      : {};

    if (!expected) {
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
