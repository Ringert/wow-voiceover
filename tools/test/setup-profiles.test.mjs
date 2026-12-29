import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { locate, main } from "../ralph/cli.mjs";
import { bootstrapApp } from "../ralph/bootstrap-app.mjs";
import { prepareClassicChat, projectCommand } from "../ralph/classic-chat.mjs";
import { effectiveConfig, validateSettings } from "../ralph/settings.mjs";
import { Journal } from "../ralph/state.mjs";
import {
  branchRequirements,
  checkBranchRules,
  verifyBranches,
} from "../setup/branches.mjs";
import { inventory, savedRun } from "../setup/inventory.mjs";
import { ralphSessionId } from "../runtime/contracts.mjs";
import { routeFor } from "../communication/context.mjs";

const repo = "example/app";
const target = `https://github.com/${repo}`;
const settings = {
  schemaVersion: 1,
  phase: "development",
  design: "none",
  ralph: { mode: "epic", merge: "ralph", feedback: "required" },
  github: {
    requirePullRequest: false,
    personalApprovals: 0,
    protectMain: false,
    staging: false,
  },
  automation: [],
  communication: {
    channel: "opencode",
    notifications: ["decision"],
    reminderMinutes: 0,
  },
};

function fixture(t, mode) {
  const home = mkdtempSync(join(tmpdir(), "setup-profile-"));
  const checkout = join(home, "project");
  const state = join(checkout, ".local/ralph");
  // Inventory and chat preparation also consult the process environment.
  // Keep the container's own checkout and home out of these synthetic runs.
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const [name, value] of Object.entries({
    HOME: home,
    XDG_STATE_HOME: join(home, ".local/state"),
    RALPH_STATE_DIR: state,
  })) {
    const previous = process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    process.env[name] = value;
  }
  const directory = join(state, repo);
  const info = { checkout, directory, repo };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const git = (...args) => execFileSync("git", args, { cwd: checkout });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", target);
  writeFileSync(join(checkout, ".gitignore"), ".local/\n");
  const change = (ralph) =>
    writeFileSync(
      join(checkout, "project.config.json"),
      JSON.stringify({ ...settings, ralph }),
    );
  change({ mode });
  const app = join(directory, "app-profile.json");
  writeFileSync(
    app,
    JSON.stringify({
      branch: "dev",
      appId: 3,
      ownerId: 4,
      owner: "example",
      appLogin: "bot[bot]",
    }),
  );
  const output = [];
  const invoke = (...argv) =>
    main(argv, {
      cwd: checkout,
      env: { RALPH_STATE_DIR: state },
      output: (s) => output.push(JSON.parse(s)),
      adapters: () => assert.fail("Keine externe Aktion"),
      foreground: () => assert.fail("Kein Start"),
    });
  return { info, invoke, output, change, app };
}

test("Erster App-Bootstrap ohne RALPH_STATE_DIR erzeugt ein auffindbares privates Epic-Profil im Projekt", async (t) => {
  const { info, change, app } = fixture(t, "epic");
  change(settings.ralph);
  const profile = JSON.parse(readFileSync(app, "utf8"));
  rmSync(info.directory, { recursive: true });
  const home = mkdtempSync(join(tmpdir(), "setup-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { XDG_STATE_HOME: home };
  const external = join(home, "ralph", repo);
  const check = () =>
    bootstrapApp(info.checkout, {
      env,
      loadProfile: () => profile,
      output() {},
    });
  assert.equal(locate(info.checkout, env).directory, external);
  mkdirSync(external, { recursive: true });
  for (const name of [
    "config.json",
    "app-profile.json",
    "journal.sqlite",
    "journal.sqlite-wal",
    "journal.sqlite-shm",
    "journal.sqlite-journal",
  ]) {
    const file = join(external, name);
    writeFileSync(file, "bestehende Zuordnung");
    await assert.rejects(check(), /Profil|Journal/);
    assert.equal(readFileSync(file, "utf8"), "bestehende Zuordnung");
    assert.equal(existsSync(app), false);
    rmSync(file);
  }
  env.RALPH_STATE_DIR = join(home, "anderes-profil");
  await assert.rejects(check(), /RALPH_STATE_DIR/);
  assert.equal(existsSync(env.RALPH_STATE_DIR), false);
  delete env.RALPH_STATE_DIR;
  for (const mode of ["classic", "disabled"]) {
    change({ mode });
    await check();
    assert.equal(existsSync(app), false);
    assert.equal(existsSync(join(external, "app-profile.json")), false);
  }
  change(settings.ralph);
  mkdirSync(info.directory, { recursive: true });
  const pending = join(info.directory, "journal.sqlite-wal");
  writeFileSync(pending, "Unvollständiges Journal");
  await assert.rejects(check(), /SQLite-Restdateien/);
  assert.equal(existsSync(app), false);
  rmSync(pending);
  await check();
  assert.equal(locate(info.checkout, env).directory, info.directory);
  assert.deepEqual(JSON.parse(readFileSync(app, "utf8")), profile);
  assert.equal(existsSync(join(external, "app-profile.json")), false);
  const adapter = join(info.directory, "config.json");
  writeFileSync(adapter, '{"acceptance":{}}');
  await check();
  assert.equal(readFileSync(adapter, "utf8"), '{"acceptance":{}}');
  assert.equal(savedRun(info), null);
});

test("Fork inventory and start guard work on master without dev or a new journal", async (t) => {
  const { info, invoke } = fixture(t, "disabled");
  execFileSync("git", ["symbolic-ref", "HEAD", "refs/heads/master"], {
    cwd: info.checkout,
  });
  const profile = readFileSync(
    new URL("../../project.config.json", import.meta.url),
  );
  writeFileSync(join(info.checkout, "project.config.json"), profile);
  const status = inventory(info.checkout);
  assert.deepEqual(status.gaps, []);
  assert.equal(status.branch, "master");
  assert.equal(status.ralph.mode, "disabled");
  assert.equal(status.desired.communication.channel, "opencode");
  assert.deepEqual(status.desired.automation, []);
  await assert.rejects(invoke("arm", target, "--setup"), /deaktiviert/);
  assert.throws(() => readFileSync(join(info.directory, "journal.sqlite")), {
    code: "ENOENT",
  });
});

test("Klassische Integration behält ihre privaten Befehle und aktiviert kein altes dev-Profil", (t) => {
  const { info, app } = fixture(t, "classic");
  const privateFile = join(info.directory, "config.json");
  const before = readFileSync(app);
  writeFileSync(
    privateFile,
    JSON.stringify({ acceptance: { check: ["sh", "test.sh"] } }),
  );
  const config = effectiveConfig(info);
  assert.equal(config.epicFlow, undefined);
  assert.deepEqual(config.acceptance.check, ["sh", "test.sh"]);
  assert.deepEqual(readFileSync(app), before);
  assert.throws(
    () => effectiveConfig(info, { epicLifecycle: { started: true } }),
    /Moduswechsel/,
  );
  assert.throws(() =>
    validateSettings({
      ...settings,
      ralph: { ...settings.ralph, mode: "classic" },
    }),
  );
});

test("Der zugeordnete klassische Worktree findet das Projektjournal auch ohne RALPH_STATE_DIR", async (t) => {
  const { info, change } = fixture(t, "classic");
  const env = { ...process.env, HOME: info.checkout };
  delete env.RALPH_STATE_DIR;
  delete env.XDG_STATE_HOME;
  const worktree = join(info.directory, "worktree");
  const git = (...args) =>
    execFileSync("git", args, { cwd: info.checkout, env, stdio: "pipe" });
  git("add", ".gitignore", "project.config.json");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=t@example.org",
    "commit",
    "-qm",
    "start",
  );
  const journal = new Journal(info.directory);
  t.after(() => journal.close());
  journal.initialize({ ...info, worktree, target });
  journal.edit((fresh) => {
    fresh.sessionID = ralphSessionId(worktree, fresh.sessionKey);
    fresh.active = {
      item: { number: 9 },
      phase: "working",
      sessionID: fresh.sessionID,
      operation: "op",
    };
  });
  git("worktree", "add", "--detach", worktree, "HEAD");
  const run = journal.read();
  const context = (id) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--no-warnings",
          join(import.meta.dirname, "../communication/context.mjs"),
          id,
        ],
        { cwd: worktree, env },
      ),
    );
  assert.deepEqual(
    context(run.sessionID),
    JSON.parse(JSON.stringify(routeFor(run))),
  );
  assert.equal(context("ses_wrong"), null);
  await main(
    [
      "wait",
      "--operation",
      "op",
      "--session",
      run.sessionID,
      "--receipt",
      "q",
      "--message",
      "Welche Größe?",
    ],
    {
      cwd: worktree,
      env,
      output() {},
    },
  );
  assert.equal(journal.read().active.question.message, "Welche Größe?");
  await assert.rejects(main(["tick"], { cwd: worktree, env }), /Zuordnung/);
  assert.equal(
    locate(worktree, {
      ...env,
      RALPH_STATE_DIR: join(info.checkout, ".local/ralph"),
    }).directory,
    info.directory,
  );
  await main(["pause"], { cwd: worktree, env, output() {} });
  change({ mode: "disabled" });
  await assert.rejects(main(["resume"], { cwd: worktree, env }), /deaktiviert/);
  assert.equal(journal.read().mode, "paused");
  journal.edit((fresh) => {
    fresh.checkout = worktree;
  });
  await assert.rejects(main(["status"], { cwd: worktree, env }), /Zuordnung/);
  const conflict = join(worktree, ".local/ralph", repo);
  mkdirSync(conflict, { recursive: true });
  for (const suffix of ["-wal", "-journal", ""]) {
    const file = join(conflict, "journal.sqlite" + suffix);
    writeFileSync(file, "Fremder Zustand");
    for (const from of [worktree, info.checkout])
      assert.throws(() => locate(from, env), /Weiteres Ralph-Journal/);
    rmSync(file);
  }
});

test("Klassische Chat-Konfiguration wird nur für das zugeordnete Paar angelegt und behält fremde Dateien", (t) => {
  const { info } = fixture(t, "classic");
  const { checkout, directory } = info;
  const worktree = join(directory, "worktree");
  const git = (...args) =>
    execFileSync("git", args, { cwd: checkout, stdio: "pipe" });
  git("add", ".gitignore");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=t@example.org",
    "commit",
    "-qm",
    "Produkt",
  );
  const journal = new Journal(directory);
  t.after(() => journal.close());
  journal.initialize({ ...info, worktree, target });
  git("worktree", "add", "--detach", worktree, "HEAD");
  for (const [dir, name] of [
    [".opencode/plugins/ralph", "index.js"],
    ["tools/communication", "context.mjs"],
  ]) {
    mkdirSync(join(checkout, dir), { recursive: true });
    writeFileSync(join(checkout, dir, name), "");
  }
  writeFileSync(join(checkout, "opencode.json"), "{}");
  const folder = join(directory, ".opencode");
  const config = join(folder, "opencode.json");
  const use = (overrides = {}) =>
    prepareClassicChat(
      worktree,
      { checkout, stateDirectory: directory, ...overrides },
      repo,
    );
  assert.throws(() => use({ checkout: worktree }), /ursprüngliches/);
  assert.throws(() => use({ stateDirectory: checkout }), /Zuordnung/);
  assert.equal(existsSync(folder), false);
  const foreign = join(checkout, "fremd");
  mkdirSync(foreign);
  symlinkSync(foreign, folder);
  assert.throws(use, /Konfiguration/);
  assert.equal(existsSync(join(foreign, "opencode.json")), false);
  unlinkSync(folder);
  mkdirSync(folder);
  for (const file of [join(directory, "opencode.json"), config, config + "c"]) {
    writeFileSync(file, "fremder Inhalt");
    assert.throws(use, /Konfiguration/);
    assert.equal(readFileSync(file, "utf8"), "fremder Inhalt");
    rmSync(file);
  }
  use();
  const first = lstatSync(config);
  assert.equal(first.mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(config, "utf8")).mcp, undefined);
  use();
  assert.equal(lstatSync(config).ctimeMs, first.ctimeMs);
  linkSync(config, join(foreign, "Kopie"));
  assert.throws(use, /Konfiguration/);
  assert.equal(git("-C", worktree, "status", "--porcelain").toString(), "");
});

test("Ralph und Story-Linker verwenden die Originalwerkzeuge aus dem Arbeitsordner", (t) => {
  const checkout = mkdtempSync(join(tmpdir(), "Kopie 'A' $HOME "));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const cwd = join(checkout, "worktree");
  mkdirSync(cwd);
  for (const tool of ["ralph", "story-link"]) {
    const folder = join(checkout, "tools", tool);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "cli.mjs"), "console.log(process.cwd());");
    assert.equal(
      execFileSync("sh", ["-c", projectCommand({ checkout }, tool)], {
        cwd,
        encoding: "utf8",
      }).trim(),
      cwd,
    );
  }
});

test("XDG_STATE_HOME im externen .local bleibt auch mit gleichnamigem privaten Worktree nutzbar", (t) => {
  const { info } = fixture(t, "classic");
  rmSync(info.directory, { recursive: true });
  const home = mkdtempSync(join(tmpdir(), "ralph-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, XDG_STATE_HOME: join(home, ".local") };
  const original = locate(info.checkout, env);
  assert.equal(original.directory, join(home, ".local/ralph", repo));
  const git = (...args) =>
    execFileSync("git", args, { cwd: info.checkout, env, stdio: "pipe" });
  git("add", ".gitignore", "project.config.json");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=t@example.org",
    "commit",
    "-qm",
    "start",
  );
  const journal = new Journal(original.directory);
  t.after(() => journal.close());
  journal.initialize({ ...original, target });
  journal.edit((fresh) => {
    fresh.active = { item: { number: 7 }, phase: "working" };
  });
  git("worktree", "add", "--detach", original.worktree, "HEAD");
  for (const environment of [
    env,
    { HOME: home, RALPH_STATE_DIR: join(home, ".local/ralph") },
  ]) {
    const linked = locate(original.worktree, environment);
    assert.equal(linked.directory, original.directory);
    assert.deepEqual(
      savedRun(linked, { assignedWorktree: true }),
      savedRun(original),
    );
    assert.throws(() => savedRun(linked), /Zuordnung/);
  }
});

test("Ein unabhängiges Repository am privaten Worktree-Pfad darf das Journal des übergeordneten Projekts nicht verwenden", (t) => {
  const { info } = fixture(t, "classic");
  const worktree = join(info.directory, "worktree");
  mkdirSync(worktree);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: worktree });
  execFileSync("git", ["remote", "add", "origin", target], { cwd: worktree });
  assert.throws(() => locate(worktree, {}), /Zuordnung/);
});
test("Ausgeschaltetes Projekt verweigert Erststart, Wiederaufnahme und Worker vor jedem Zugriff", async (t) => {
  const { info, invoke } = fixture(t, "disabled");
  await assert.rejects(invoke("start", target), /deaktiviert/);
  await assert.rejects(invoke("arm", target, "--setup"), /deaktiviert/);
  const journal = new Journal(info.directory);
  t.after(() => journal.close());
  journal.initialize({
    ...info,
    worktree: join(info.directory, "worktree"),
    target,
  });
  journal.edit((fresh) => {
    fresh.mode = "paused";
  });
  for (const args of [[], ["resume"], ["tick"], ["chat-tick"]])
    await assert.rejects(invoke(...args), /deaktiviert/);
  assert.equal(journal.read().mode, "paused");
  assert.equal(inventory(info.checkout).ralph.mode, "disabled");
});

test("Status und abgelehnte Starts ändern ein bisheriges Journal und sein Schema nicht", async (t) => {
  const { info, invoke, output } = fixture(t, "classic");
  const journal = new Journal(info.directory);
  t.after(() => journal.close());
  journal.initialize({ ...info, worktree: info.checkout, target });
  journal.edit((run) => {
    run.signal = true;
    run.signalSetupText = "Privater Inhalt";
    delete run.channel;
  });
  journal.db.exec("DROP TABLE chat_receipts");
  const before = journal.read();
  await invoke("status");
  assert.equal(output[0].channel, "migration");
  assert.doesNotMatch(JSON.stringify(output), /Privater Inhalt/);
  for (const args of [
    ["start", target],
    ["arm", target, "--setup"],
    [],
    ["resume"],
    ["tick"],
    ["pause"],
    ["stop"],
    ["progress"],
  ])
    await assert.rejects(invoke(...args), /abgleichen/);
  assert.deepEqual(journal.read(), before);
  assert.equal(
    journal.db
      .prepare("SELECT 1 FROM sqlite_schema WHERE name='chat_receipts'")
      .get(),
    undefined,
  );
});

test("Ein Projektprofil bleibt ohne Container-Umgebung auffindbar, ein weiterer Zustand sperrt den Start", (t) => {
  const { info } = fixture(t, "classic");
  assert.equal(locate(info.checkout, {}).directory, info.directory);
  const other = mkdtempSync(join(tmpdir(), "previous-state-"));
  t.after(() => rmSync(other, { recursive: true, force: true }));
  const state = join(other, "ralph", repo);
  mkdirSync(state, { recursive: true });
  const env = {
    RALPH_STATE_DIR: join(info.checkout, ".local", "ralph"),
    XDG_STATE_HOME: other,
  };
  writeFileSync(join(state, "journal.sqlite-wal"), "unvollständig");
  assert.throws(() => locate(info.checkout, env), /Weiteres Ralph-Journal/);
  rmSync(join(state, "journal.sqlite-wal"));
  writeFileSync(join(info.directory, "journal.sqlite"), "Altbestand");
  assert.throws(
    () => locate(info.checkout, { RALPH_STATE_DIR: join(other, "ralph") }),
    /Weiteres Ralph-Journal/,
  );
  assert.equal(
    readFileSync(join(info.directory, "journal.sqlite"), "utf8"),
    "Altbestand",
  );
});

test("Schutz von dev, PR-Pflicht und persönliche Freigaben bleiben getrennt", () => {
  const basic = [{ type: "deletion" }, { type: "non_fast_forward" }];
  const [dev] = branchRequirements(settings);
  assert.deepEqual(dev, { branch: "dev", pull: false, approvals: 0 });
  checkBranchRules(dev, basic);
  const required = { ...dev, pull: true, approvals: 1 };
  assert.throws(() => checkBranchRules(required, basic), /PR-Pflicht/);
  for (const bad of [0, "1", null, undefined, "?", 1.5]) {
    assert.throws(
      () =>
        checkBranchRules(required, [
          ...basic,
          {
            type: "pull_request",
            parameters: { required_approving_review_count: bad },
          },
        ]),
      /persönliche Freigaben/,
    );
  }
  checkBranchRules(required, basic, {
    required_pull_request_reviews: { required_approving_review_count: 2 },
  });
  assert.throws(() =>
    validateSettings({
      ...settings,
      github: { ...settings.github, personalApprovals: 1 },
    }),
  );
  assert.throws(
    () => checkBranchRules(dev, [{ type: "pull_request" }]),
    /Löschschutz.*Force-Push/,
  );
});

test("Regeln für eine fehlende Staging-Referenz reichen nicht als Nachweis", () => {
  const desired = {
    ...settings,
    github: { ...settings.github, staging: true },
  };
  const paths = [];
  const request = (path) => {
    paths.push(path);
    if (path === "branches/staging") return { name: "staging" };
    if (path.includes("protection"))
      return {
        allow_deletions: { enabled: false },
        allow_force_pushes: { enabled: false },
      };
    return [];
  };
  assert.throws(
    () => verifyBranches({ repo }, desired, request),
    /staging: Branch fehlt/,
  );
  assert.deepEqual(paths, [
    "rules/branches/dev",
    "branches/dev/protection",
    "branches/staging",
  ]);
});
