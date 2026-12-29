import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { automation } from "../setup/automation.mjs";

const cli = join(import.meta.dirname, "../setup/automation.mjs");
const sha = "a".repeat(40);
const ci = {
  kind: "ci",
  name: "quality",
  workflow: "quality.yml",
  branch: "dev",
  trigger: "pull_request",
  state: "planned",
  required: false,
};

const build = {
  ...ci,
  kind: "builds",
  name: "android",
  trigger: "push",
  workflow: "android.yml",
};

const beta = {
  ...build,
  kind: "releases",
  name: "internal",
  trigger: "manual",
  workflow: "beta.yml",
};

const backend = {
  ...build,
  kind: "deployments",
  branch: "staging",
  name: "api",
  workflow: "api.yml",
};

function project(t, ...entries) {
  const root = mkdtempSync(join(tmpdir(), "automation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../project.config.json"),
      "utf8",
    ),
  );

  config.github.staging = true;
  config.ralph = { mode: "epic", merge: "owner", feedback: "required" };
  config.automation = entries;
  writeFileSync(join(root, "project.config.json"), JSON.stringify(config));
  mkdirSync(join(root, "tools", "automation"), { recursive: true });
  for (const { kind, name } of [ci, build, beta]) {
    writeFileSync(
      join(root, "tools", "automation", `${kind}-${name}.sh`),
      "exit 1\n",
    );
  }

  return root;
}

function file(root, entry) {
  return join(root, ".github", "workflows", entry.workflow);
}

test("CLI erzeugt genau eine unprivilegierte PR-CI und prüft reproduzierbar", (t) => {
  const root = project(t, ci, build);
  const invoke = (mode) =>
    execFileSync(process.execPath, [cli, mode, ci.workflow], {
      cwd: root,
      encoding: "utf8",
    });

  assert.match(invoke("generate"), /erstellt/);
  assert.match(invoke("generate"), /unverändert/);
  assert.match(invoke("check"), /unverändert/);
  assert.equal(existsSync(file(root, build)), false);
  const yaml = readFileSync(file(root, ci), "utf8");
  if (process.env.ACTIONLINT === "1") {
    execFileSync("actionlint", [file(root, ci)], { stdio: "inherit" });
  }
  assert.match(yaml, /pull_request:\n {4}branches: \[dev\]/);
  assert.match(yaml, /contents: read/);
  assert.match(yaml, /persist-credentials: false/);
  assert.doesNotMatch(
    yaml,
    /write|pull_request_target|push:|self-hosted|secrets|environment:/,
  );
});

for (const entry of [
  { ...ci, trigger: "push", branch: "main" },
  { ...ci, trigger: "manual" },
  build,
  { ...build, trigger: "manual" },
  beta,
  backend,
  { ...backend, trigger: "manual", branch: "dev" },
]) {
  test(`${entry.kind} ${entry.branch} ${entry.trigger}`, (t) => {
    const root = project(t, entry);
    automation(root, ["generate", entry.workflow]);
    const yaml = readFileSync(file(root, entry), "utf8");

    assert.doesNotMatch(yaml, /TARGET|BRANCH|contents: write/);
    if (entry.trigger === "manual") {
      assert.match(yaml, /workflow_dispatch:/);
      assert.doesNotMatch(yaml, /push:/);
      assert.ok(yaml.includes(`refs/heads/${entry.branch}`));
    } else {
      assert.ok(yaml.includes(`push:\n    branches: [${entry.branch}]`));
    }
    if (entry.kind === "builds") {
      assert.doesNotMatch(yaml, /beta|secrets|releases-/i);
      assert.match(yaml, /builds-android\.sh/);
    }
    if (entry.kind === "releases") {
      assert.match(yaml, /environment: beta-internal-dev/);
      assert.match(yaml, /\$APPROVED_SHA" == "\$GITHUB_SHA/);
      assert.match(yaml, /cmp -s - "\$candidate\/\.candidate-info"/);
      assert.doesNotMatch(yaml.split("run: |")[1], /\$\{\{/);
    }
    if (entry.kind === "deployments") {
      assert.ok(yaml.includes(`environment: test-api-${entry.branch}`));
      assert.match(yaml, /git merge --ff-only/);
    }
    if (process.env.ACTIONLINT === "1") {
      execFileSync("actionlint", [file(root, entry)], { stdio: "inherit" });
    }
  });
}

test("Fehleingaben erzeugen keine Workflows", (t) => {
  for (const entry of [
    { ...ci, name: "x;echo" },
    { ...ci, name: "${{ secrets.X }}" },
    { ...ci, workflow: "../else.yml" },
    { ...ci, required: "false" },
    { ...ci, runner: "self-hosted" },
    { ...ci, branch: "dev\njobs:" },
    { ...build, trigger: "pull_request" },
    { ...beta, trigger: "push" },
    { ...beta, branch: "main" },
    { ...backend, name: "prod-api" },
    { ...backend, branch: "main" },
    { ...backend, state: "disabled" },
    { ...backend, state: "deferred" },
    { ...backend, state: "irrelevant" },
    { ...ci, name: "missing" },
  ]) {
    const root = project(t, entry);
    assert.throws(() => automation(root, ["generate", entry.workflow]));
    assert.equal(existsSync(join(root, ".github")), false);
  }
  const root = project(t, ci, { ...build, workflow: "QUALITY.yml" });
  assert.throws(
    () => automation(root, ["generate", ci.workflow]),
    /mehrdeutig/,
  );
});

test("Prüfung bleibt lesend, fremde Dateien und Links bleiben erhalten", (t) => {
  const root = project(t, ci);
  assert.throws(() => automation(root, ["check", ci.workflow]));
  const directory = join(root, ".github", "workflows");
  assert.equal(existsSync(directory), false);
  mkdirSync(directory, { recursive: true });
  writeFileSync(file(root, ci), "fremd");
  for (const mode of ["generate", "check"]) {
    assert.throws(() => automation(root, [mode, ci.workflow]), /weicht ab/);
    assert.equal(readFileSync(file(root, ci), "utf8"), "fremd");
  }
  rmSync(directory, { recursive: true });
  symlinkSync(join(root, "tools"), directory, "junction");
  assert.throws(() => automation(root, ["generate", ci.workflow]), /Link/);
  assert.equal(existsSync(join(root, "tools", ci.workflow)), false);
});

test("gh liest nur den jüngsten passenden Lauf; andere SHA, Branch, Event oder Datei zählen nicht", (t) => {
  const root = project(t, build);
  const good = {
    id: 123,
    run_number: 3,
    path: ".github/workflows/android.yml",
    head_sha: sha,
    head_branch: "dev",
    event: "push",
    status: "completed",
    conclusion: "success",
  };

  const query = (...runs) =>
    automation(root, ["status", build.workflow, sha], (cmd, args) => {
      assert.equal(cmd, "gh");
      assert.deepEqual(args, [
        "api",
        "--method",
        "GET",
        `repos/{owner}/{repo}/actions/workflows/android.yml/runs?event=push&head_sha=${sha}&branch=dev&per_page=100`,
      ]);

      return JSON.stringify({ total_count: runs.length, workflow_runs: runs });
    });

  assert.match(query(good), /123 erfolgreich/);
  for (const change of [
    { path: "else.yml" },
    { head_sha: "b".repeat(40) },
    { head_branch: "main" },
    { event: "workflow_dispatch" },
    { conclusion: "failure" },
    { status: "queued" },
  ]) {
    assert.throws(
      () => query({ ...good, ...change }),
      /Kein passender|Lauf 123/,
    );
  }
  assert.throws(
    () =>
      query(good, { ...good, id: 124, run_number: 4, conclusion: "cancelled" }),
    /124: cancelled/,
  );
  assert.throws(
    () =>
      automation(root, ["status", build.workflow, "bad"], () => assert.fail()),
    /OID/,
  );
});

test("Manuelle Beta-Abfrage liest workflow_dispatch für die ausgewählte Revision", (t) => {
  const root = project(t, beta);
  const result = automation(
    root,
    ["status", beta.workflow, sha],
    (_cmd, args) => {
      assert.ok(
        args
          .at(-1)
          .endsWith(
            `?event=workflow_dispatch&head_sha=${sha}&branch=dev&per_page=100`,
          ),
      );
      const item = {
        id: 34,
        run_number: 6,
        path: ".github/workflows/beta.yml",
        event: "workflow_dispatch",
        head_branch: "dev",
        head_sha: sha,
        status: "completed",
        conclusion: "success",
      };

      return JSON.stringify({ total_count: 1, workflow_runs: [item] });
    },
  );

  assert.match(result, /34 erfolgreich/);
});

test("PR-Abgleich nutzt Basisbranch und Head-SHA", (t) => {
  const root = project(t, ci);
  const query = (ref, ...numbers) =>
    automation(root, ["status", ci.workflow, sha, ...numbers], (_cmd, args) => {
      assert.doesNotMatch(args.at(-1), /branch=/);
      const pr = { number: 42, base: { ref, repo: { id: 5 } }, head: { sha } };
      const item = {
        id: 9,
        run_number: 1,
        repository: { id: 5 },
        event: "pull_request",
        head_sha: sha,
        head_branch: "feature",
        path: ".github/workflows/quality.yml",
        pull_requests: [pr],
        status: "completed",
        conclusion: "success",
      };

      const runs = [item];
      if (ref === "dev") {
        runs.push({
          ...item,
          id: 10,
          run_number: 2,
          pull_requests: [{ ...pr, number: 43 }],
        });
      }

      return JSON.stringify({ total_count: runs.length, workflow_runs: runs });
    });

  assert.throws(() => query("dev"), /Mehrere PRs/);
  assert.match(query("dev", "42"), /9 erfolgreich/);
  assert.match(query("dev", "43"), /10 erfolgreich/);
  assert.throws(() => query("dev", "44"), /Kein passender/);
  assert.throws(() => query("main"), /Kein passender/);
});
