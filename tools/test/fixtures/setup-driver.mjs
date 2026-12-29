import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";

// Node's default test discovery may also load files below test/fixtures.
if (import.meta.main && process.argv.length > 2) {
  await exercise(...process.argv.slice(2));
}

async function exercise(scenario, sha) {
  const root = process.cwd();
  const base = process.env.HOME;
  assert.equal(root, join(base, "target project"));
  assert.equal(process.env.GIT_ALLOW_PROTOCOL, "file");
  const repo = "example/app";
  const target = `https://github.com/${repo}`;
  const tools = (file) => pathToFileURL(join(root, "tools", file)).href;
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  const projectID = "project-test";
  const sessionID = "ses_test";
  const prompts = [];
  const events = [];
  const labels = [];
  let blocked = true;
  let sessions = 0;
  const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });

  // Keep the production selector and revision checks, mocking only remote data.
  function runGitHub(command, args) {
    assert.equal(command, "gh");
    const endpoint = args[3];
    if (endpoint === `repos/${repo}`) {
      return JSON.stringify({ full_name: repo, default_branch: "dev" });
    }
    if (endpoint === `repos/${repo}/labels?per_page=100`)
      return JSON.stringify(labels);
    if (endpoint === `repos/${repo}/labels`) {
      labels.push({
        name: args.find((field) => field.startsWith("name=")).slice(5),
      });
      return "{}";
    }
    if (endpoint === `repos/${repo}/collaborators/author/permission`)
      return '{"permission":"write"}';
    assert.equal(endpoint, "graphql");
    const repository = {
      id: "R",
      nameWithOwner: repo,
      defaultBranchRef: { name: "dev", target: { oid: sha } },
    };
    const issue = {
      repository,
      id: "I",
      number: 12,
      title: "Notiz speichern",
      url: `${target}/issues/12`,
      body: "Eine Notiz lokal speichern und erneut öffnen.",
      state: "OPEN",
      parent: null,
      author: { login: "author" },
      milestone: { id: "M", state: "OPEN" },
      labels: page([{ name: "type:epic" }]),
      issueDependenciesSummary: { blockedBy: blocked ? 1 : 0 },
      assignedActors: { totalCount: 0 },
      linkedBranches: { totalCount: 0 },
      closedByPullRequestsReferences: { totalCount: 0 },
      reopenings: { totalCount: 0 },
    };
    const issues = page(args.includes("label=type:epic") ? [issue] : []);
    return JSON.stringify({
      data: {
        viewer: { login: "test" },
        repository: { ...repository, issue, issues },
      },
    });
  }

  const epic = tools("ralph/epic-github.mjs");
  mock.module(epic, {
    namedExports: {
      ...(await import(epic)),
      createEpicGitHub({ directory }) {
        assert.equal(directory, root);
        return {
          runGitHub,
          preflight: async () => true,
          recoveryEvidence: async () => ({ active: [], merged: null }),
        };
      },
    },
  });
  const chat = {
    checkChat({ directory }) {
      assert.equal(directory, root);
      return { projectID, pushDevices: 0 };
    },
    ensure({ directory, sourceDirectory }) {
      assert.equal(directory, root);
      assert.equal(sourceDirectory, root);
      sessions++;
      return { sessionID, projectID };
    },
    sessionMissing: () => false,
    inspect: () => ({ state: "idle" }),
    messages: () => ({ messages: [] }),
    announce(session, notice, current) {
      assert.equal(session.sessionID, sessionID);
      assert.ok(current());
      events.push(notice.event);
      return true;
    },
    notify: async () => {},
    async prompt({ directory, sessionID: id, stillCurrent, text }) {
      assert.equal(directory, root);
      assert.equal(id, sessionID);
      assert.equal(await stillCurrent(), true);
      assert.equal(git("branch", "--show-current"), "feature/epic-12");
      assert.equal(git("rev-parse", "HEAD"), sha);
      prompts.push(text);
    },
  };
  mock.module(tools("ralph/session.mjs"), {
    namedExports: { connectSessions: async () => chat },
  });

  const { main, locate, supervise } = await import(tools("ralph/cli.mjs"));
  const { checkSetup } = await import(tools("setup/check.mjs"));
  const { savedRun } = await import(tools("setup/inventory.mjs"));
  const info = locate(root);
  assert.equal(info.checkout, root);
  assert.equal(info.directory, join(root, ".local/ralph", repo));
  const read = () => savedRun(info);
  const ready = () => checkSetup(["ready", "--no-ui"]);

  // Run the supervisor and CLI in one process. Advance only the polling clock.
  async function foreground(info, journal, options) {
    const controller = new AbortController();
    let clock = Date.now();
    let iterations = 0;
    let result;
    await supervise(info, journal, {
      ...options,
      signal: controller.signal,
      now: () => clock,
      async runWorker(command, [filename, action], { cwd, env }) {
        assert.equal(command, process.execPath);
        assert.equal(filename, join(root, "tools/ralph/cli.mjs"));
        assert.equal(cwd, root);
        assert.ok(env.RALPH_FOREGROUND_ID);
        let stdout;
        await main([action], {
          cwd,
          env,
          output: (line) => {
            stdout = line;
          },
        });
        result = JSON.parse(stdout);
        return { stdout };
      },
      delay(ms) {
        assert.ok(
          ++iterations <= 24,
          "Kein Arbeitsauftrag nach 24 Prüfschritten",
        );
        const run = journal.read();
        assert.ifError(run.error);
        assert.ifError(result.error);
        clock += ms;
        if (run.active?.phase === "working") controller.abort();
        if (
          blocked &&
          run.epicLifecycle.idle &&
          !run.pendingNotifications &&
          !result.changed
        ) {
          assert.equal(run.active, null);
          assert.equal(run.sessionID, sessionID);
          assert.equal(run.epicLifecycle.setupReady.sha, sha);
          assert.deepEqual(events, ["start", "idle"]);
          assert.deepEqual(prompts, []);
          assert.equal(git("branch", "--show-current"), "dev");
          blocked = false;
        }
      },
    });
  }

  async function cli(...args) {
    await main(args, {
      foreground,
      output: () => {},
    });
  }

  await assert.rejects(
    cli("arm", "https://github.com/example/other", "--setup"),
    /checkout repository/,
  );
  assert.equal(read(), null);
  await cli("arm", target, "--setup");
  assert.equal(read().epicLifecycle.setupPending, true);
  await assert.rejects(cli(), /Einrichtung noch offen/);
  const checked = await ready();
  assert.equal(checked.sha, sha);
  assert.equal(checked.test, "local");
  assert.equal(checked.backlog, "waiting");
  assert.equal(checked.nextEpic, null);
  const before = read();
  assert.equal(before.epicLifecycle.started, false);
  assert.equal(before.epicLifecycle.setupReady.sha, sha);
  assert.equal(before.epicLifecycle.setupReady.projectID, projectID);
  assert.equal(before.sessionID, null);
  assert.equal(sessions, 0);

  if (scenario === "recheck") {
    writeFileSync(join(base, "fail"), "");
    await assert.rejects(ready(), /Acceptance check/);
    assert.deepEqual(read(), before);
    git(
      "--git-dir",
      join(base, "origin.git"),
      "update-ref",
      "refs/heads/dev",
      `${sha}^`,
    );
    await assert.rejects(cli(), /Übergabe/);
    assert.deepEqual(read(), before);
    assert.equal(sessions, 0);
    assert.deepEqual(prompts, []);
  } else {
    assert.ok(["backlog", "apply"].includes(scenario));
    await cli();
    assert.equal(read().epicLifecycle.started, true);
    assert.equal(blocked, false);
    assert.equal(read().active.phase, "working");
    assert.equal(read().active.item.number, 12);
    assert.equal(read().epicLifecycle.setupReady, undefined);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(`#12 in ${repo}`));
    assert.ok(prompts[0].includes(root));
    if (scenario === "apply") {
      // A separate setup PR reached dev while the product branch still has
      // local work. No checkout, reset or dispatch is permitted by apply.
      const setup = join(base, "maintenance");
      const origin = join(base, "origin.git");
      git("clone", "-q", "--branch", "dev", origin, setup);
      const path = join(setup, "project.config.json");
      const project = JSON.parse(readFileSync(path, "utf8"));
      project.ralph.merge = "ralph";
      project.ralph.feedback = "continue";
      project.communication.reminderMinutes = 0;
      writeFileSync(path, JSON.stringify(project));
      git(
        "-C",
        setup,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qam",
        "profile",
      );
      git("--git-dir", origin, "fetch", "-q", setup, "dev:dev");
      const next = git("-C", setup, "rev-parse", "HEAD");
      writeFileSync("project.config.json", "unfinished");
      writeFileSync("product-change", "work");
      const before = read();
      const result = await checkSetup(["apply"]);
      assert.equal(result.state, "pending");
      assert.equal(result.sha, next);
      const current = read();
      assert.equal(current.epicLifecycle.settings.sha, sha);
      assert.equal(current.epicLifecycle.pendingSettings.sha, next);
      assert.equal(current.epicLifecycle.communication.reminderMinutes, 0);
      assert.equal(current.epicLifecycle.policy.merge, "owner");
      assert.equal(current.epicLifecycle.policy.feedback, "required");
      assert.deepEqual(current.active, before.active);
      assert.equal(current.sessionID, before.sessionID);
      assert.equal(git("branch", "--show-current"), "feature/epic-12");
      assert.equal(readFileSync("product-change", "utf8"), "work");
      assert.equal(readFileSync("project.config.json", "utf8"), "unfinished");
      assert.equal(prompts.length, 1);
      writeFileSync(join(base, "fail"), "");
      await assert.rejects(checkSetup(["apply"]), /Acceptance check/);
      assert.deepEqual(read(), current);
      await checkSetup(["hold", "delivery"]);
      await checkSetup(["discard"]);
      assert.equal(read().epicLifecycle.pendingSettings, undefined);
      assert.equal(read().epicLifecycle.holds.delivery, true);
      assert.deepEqual(
        read().epicLifecycle.communication,
        before.epicLifecycle.communication,
      );
      await checkSetup(["release", "delivery"]);
      assert.deepEqual(read().epicLifecycle.holds, {});
    }
  }
}
