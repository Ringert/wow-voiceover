import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const source = resolve(import.meta.dirname, "../..");
const repo = "example/app";

function project(t) {
  const base = mkdtempSync(join(tmpdir(), "setup-start-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "target project");
  const bin = join(base, "bin");
  const state = join(root, ".local", "ralph");
  const profile = join(state, repo);
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  mkdirSync(bin);
  const env = {
    HOME: base,
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_TERMINAL_PROMPT: "0",
    RALPH_STATE_DIR: state,
    npm_config_offline: "true",
  };
  const run = (command, ...args) =>
    execFileSync(command, args, {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 30000,
    }).trim();
  const git = (...args) => run("git", ...args);
  const write = (file, value) =>
    writeFileSync(join(root, file), JSON.stringify(value));
  const executable = (name, body) =>
    writeFileSync(join(bin, name), `#!/bin/sh\nset -eu\n${body}\n`, {
      mode: 0o700,
    });

  // Keep the canonical HTTPS origin for identity checks. Transport is file-only.
  executable(
    "git",
    `case " $* " in
    *" push "*) exit 99 ;;
    *" clone "*|*" ls-remote "*|*" fetch "*)
      exec /usr/bin/git -c "url.file://$HOME/origin.git.insteadOf=https://github.com/${repo}" "$@" ;;
    *) exec /usr/bin/git "$@" ;;
  esac`,
  );
  executable(
    "gh",
    `case "$*" in
    "api --hostname github.com repos/${repo}/branches/main")
      echo '{"name":"main","commit":{"sha":"${"b".repeat(40)}"}}' ;;
    "api --hostname github.com repos/${repo}/rules/branches/dev"|"api --hostname github.com repos/${repo}/rules/branches/main")
      echo '[{"type":"deletion"},{"type":"non_fast_forward"},{"type":"pull_request"}]' ;;
    *) exit 98 ;;
  esac`,
  );
  executable("opencode", `printf '%s\\n' "$PWD" "$@" > "$HOME/launch"`);

  for (const file of [
    "package.json",
    ".npmrc",
    ".gitignore",
    "tools/package.json",
  ]) {
    if (file === ".npmrc" && !existsSync(join(source, file))) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(source, file), join(root, file));
  }
  for (const name of [
    "setup",
    "ralph",
    "communication",
    "story-link",
    "runtime",
    "penpot",
  ]) {
    const dir = join("tools", name);
    mkdirSync(join(root, dir));
    for (const file of readdirSync(join(source, dir))) {
      if (file.endsWith(".mjs") || file === "package.json") {
        copyFileSync(join(source, dir, file), join(root, dir, file));
      }
    }
  }
  mkdirSync(join(root, "mockups"));
  const settings = JSON.parse(
    readFileSync(join(source, "project.config.json"), "utf8"),
  );
  write("project.config.json", {
    ...settings,
    github: {
      requirePullRequest: true,
      personalApprovals: 0,
      protectMain: true,
      staging: false,
    },
    ralph: { mode: "epic", merge: "owner", feedback: "required" },
    design: "none",
    automation: [],
  });
  write(".local/ralph/example/app/app-profile.json", {
    branch: "dev",
    appLogin: "test[bot]",
    appId: 7,
    owner: "example",
    ownerId: 1,
  });
  const step = (stage) => [
    "sh",
    "-ec",
    `printf '%s %s %s\\n' '${stage}' "$RALPH_SHA" "$PWD" >> "$1/steps"
     test "$(git rev-parse HEAD)" = "$RALPH_SHA"
     test "$RALPH_REPO" = "${repo}"
     ${stage === "check" ? 'test ! -f "$1/fail"' : ":"}`,
    "accept",
    base,
  ];
  write("ralph.acceptance.json", {
    startInstructions: "Lokaler Test",
    start: step("start"),
    check: step("check"),
    stop: step("stop"),
  });
  git("init", "-q", "-b", "dev");
  git("remote", "add", "origin", `https://github.com/${repo}`);
  const commit = (name) =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      name,
    );
  commit("base");
  git("add", ".");
  commit("dev");
  git("clone", "-q", "--bare", ".", join(base, "origin.git"));
  const sha = git("rev-parse", "HEAD");
  assert.equal(git("ls-remote", "--heads", "origin"), `${sha}\trefs/heads/dev`);

  return { base, root, run, sha };
}

for (const scenario of ["backlog", "recheck", "apply"]) {
  test(
    scenario === "backlog"
      ? "Setup wartet bei blockiertem Backlog und übernimmt später das freie Epic"
      : scenario === "apply"
        ? "apply prüft das neue dev getrennt vom laufenden Auftrag und erhält lokale Änderungen"
        : "Fehlende Abnahme und geänderter dev-Stand erhalten die Übergabe",
    (t) => {
      const { base, root, run, sha } = project(t);
      run("script", "-qec", "npm run setup", "/dev/null");
      const launch = readFileSync(join(base, "launch"), "utf8").split("\n");
      assert.deepEqual(launch.slice(0, 4), [
        root,
        "mini",
        "--agent",
        "project_setup",
      ]);
      assert.match(
        launch[launch.indexOf("--prompt") + 1],
        /Projektsetup beginnen/,
      );
      const status = () =>
        JSON.parse(run("npm", "run", "--silent", "setup", "--", "--status"));
      assert.equal(status().ralph.state, "inactive");
      const driver = join(import.meta.dirname, "fixtures/setup-driver.mjs");
      run(
        process.execPath,
        "--experimental-test-module-mocks",
        driver,
        scenario,
        sha,
      );
      const after = status();
      assert.equal(after.repo, repo);
      assert.equal(after.ralph.active, sha);
      assert.equal(
        after.ralph.state,
        scenario === "recheck" ? "ready" : "running",
      );
      const steps = readFileSync(join(base, "steps"), "utf8")
        .trim()
        .split("\n");
      const checkout = steps[0].slice(`start ${sha} `.length);
      assert.ok(
        checkout.startsWith(join(root, ".local/ralph", repo, "handoffs/")),
      );
      const cycle = ["start", "check", "stop"].map(
        (stage) => `${stage} ${sha} ${checkout}`,
      );
      if (scenario === "apply") {
        assert.deepEqual(steps.slice(0, 3), cycle);
        assert.equal(steps.length, 9);
        assert.deepEqual(steps.slice(3, 6), steps.slice(6));
        assert.ok(
          steps
            .slice(3)
            .every((step) => !step.includes(sha) && !step.includes(checkout)),
        );
      } else
        assert.deepEqual(
          steps,
          scenario === "backlog" ? cycle : [...cycle, ...cycle],
        );
    },
  );
}
