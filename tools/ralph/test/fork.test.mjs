import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inventory } from "../../setup/inventory.mjs";
import { main } from "../cli.mjs";
import { createEpicGitHub } from "../epic-github.mjs";
import { epicPolicy } from "../epic-policy.mjs";

const repo = "example/wow-voiceover";

test("Fork inventory and start guard work on master without dev or a new journal", async (t) => {
  const checkout = mkdtempSync(join(tmpdir(), "wow-fork-"));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const state = join(checkout, ".local/ralph");
  const env = {
    HOME: checkout,
    XDG_STATE_HOME: join(checkout, ".local/state"),
    RALPH_STATE_DIR: state,
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    process.env[name] = value;
  }
  const target = `https://github.com/${repo}`;
  execFileSync("git", ["init", "-q", "-b", "master"], { cwd: checkout });
  execFileSync("git", ["remote", "add", "origin", target], { cwd: checkout });
  writeFileSync(join(checkout, ".gitignore"), ".local/\n");
  copyFileSync(
    new URL("../../../project.config.json", import.meta.url),
    join(checkout, "project.config.json"),
  );
  const status = inventory(checkout);
  assert.deepEqual(status.gaps, []);
  assert.equal(status.branch, "master");
  assert.equal(status.ralph.mode, "disabled");
  assert.equal(status.desired.communication.channel, "opencode");
  assert.deepEqual(status.desired.automation, []);
  await assert.rejects(
    main(["arm", target, "--setup"], {
      cwd: checkout,
      env,
      adapters: () => assert.fail("Keine externe Aktion"),
      foreground: () => assert.fail("Kein Start"),
    }),
    /deaktiviert/,
  );
  assert.throws(() => readFileSync(join(state, repo, "journal.sqlite")), {
    code: "ENOENT",
  });
});

test("Epic setup and recovery stay disabled on the public fork", async () => {
  const checkout = realpathSync(tmpdir());
  for (const merge of ["owner", "ralph"]) {
    const repository = { default_branch: "main", allow_squash_merge: true };
    const policy = epicPolicy(repo, {
      repo,
      merge,
      git: "app",
      feedback: "required",
      builds: [],
      releases: [],
      deployments: [],
    });
    const writes = [];
    const github = createEpicGitHub({
      directory: checkout,
      repo,
      config: { branch: "dev", policy },
      workspace: () => ({ repo, checkout, token: async () => "offline" }),
      execute: async (_name, args) => {
        if (args[3] === `repos/${repo}`)
          return { stdout: JSON.stringify(repository) };
        if (args[3] === `repos/${repo}/branches/dev`) {
          return {
            stdout: JSON.stringify({ commit: { sha: "b".repeat(40) } }),
          };
        }
        writes.push(args);
        assert.fail(args[3]);
      },
    });

    await assert.rejects(github.preflight(), /privates Repo/);
    repository.private = false;
    await assert.rejects(github.preflight(), /privates Repo/);
    repository.default_branch = "master";
    await assert.rejects(github.recoveryEvidence("master"), /privates Repo/);
    repository.private = true;
    await assert.rejects(github.preflight(), /main oder dev/);
    repository.default_branch = "dev";
    assert.equal(await github.preflight(), true);
    assert.deepEqual(writes, []);
  }
});
