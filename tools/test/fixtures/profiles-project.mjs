import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { locate } from "../../ralph/cli.mjs";
import {
  effectiveConfig,
  readSettings,
  snapshot,
} from "../../ralph/settings.mjs";

const repo = "example/app";
const tools = resolve(import.meta.dirname, "../..");

export function project(t, merge, feedback, external) {
  const base = mkdtempSync(join(tmpdir(), "profiles-"));
  const checkout = join(base, "project");
  const state = join(checkout, ".local", "ralph");
  const directory = join(state, repo);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const previous = process.env;
  const home = previous.HOME;
  t.after(() => {
    process.env = previous;
    if (home === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = home;
    }
    rmSync(base, { recursive: true, force: true });
  });
  // os.homedir() reads the native environment, even with a separate JS env.
  process.env.HOME = base;
  assert.equal(homedir(), base);
  process.env = {
    HOME: base,
    PATH: `${base}:${dirname(process.execPath)}:/usr/bin:/bin`,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    RALPH_STATE_DIR: state,
  };
  const git = (...args) =>
    execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim();
  const write = (file, value) => writeFileSync(file, JSON.stringify(value));
  const log = (name) => {
    const file = join(base, name);
    return existsSync(file)
      ? readFileSync(file, "utf8").trim().split("\n")
      : [];
  };
  // Identity checks see the project URL. Only a local clone is permitted.
  writeFileSync(
    join(base, "git"),
    `#!/bin/sh
case "$1" in
  clone) exec /usr/bin/git -c "url.file://${checkout}.insteadOf=https://github.com/${repo}" "$@" ;;
  push) exit 99 ;;
  *) exec /usr/bin/git "$@" ;;
esac
`,
    { mode: 0o700 },
  );
  const adapter = join(base, "provider");
  writeFileSync(
    adapter,
    `#!/bin/sh\nexec node "${join(import.meta.dirname, "profiles-provider.mjs")}" "$@"\n`,
    { mode: 0o700 },
  );
  const setAdapter = (target) =>
    write(join(directory, "config.json"), {
      adapters: {
        beta: { adapter, target, environment: "test" },
        alternate: { adapter, target: "alternate", environment: "test" },
      },
    });
  setAdapter("preview");
  write(join(directory, "app-profile.json"), {
    branch: "dev",
    appLogin: "test[bot]",
    appId: 7,
    owner: "example",
    ownerId: 1,
  });
  writeFileSync(join(checkout, ".gitignore"), ".local/\n");
  write(join(checkout, "ralph.acceptance.json"), {
    startInstructions: "Lokaler Test",
    start: ["sh", "-ec", 'test "$(git rev-parse HEAD)" = "$RALPH_SHA"'],
    check: [
      "sh",
      "-ec",
      'test "$RALPH_ISSUE" = 12 && cat revision >> "$1/checks" && echo "$RALPH_SHA" >> "$1/checks" && test ! -f "$1/fail"',
      "check",
      base,
    ],
  });
  const initial = JSON.parse(
    readFileSync(join(tools, "../project.config.json"), "utf8"),
  );
  const settings = {
    ...initial,
    design: "none",
    ralph: { merge, feedback, adapter: "beta" },
    automation: external
      ? [
          {
            kind: "builds",
            name: "ios",
            branch: "dev",
            state: "active",
            trigger: "push",
            required: true,
          },
        ]
      : [],
  };
  git("init", "-q", "-b", "dev");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  git("remote", "add", "origin", `https://github.com/${repo}`);
  const info = locate(checkout);
  const candidate = (sha) =>
    snapshot(effectiveConfig(info, null, readSettings(checkout, sha)), sha);
  const commit = (value) => {
    write(join(checkout, "project.config.json"), value);
    git("add", ".");
    git("commit", "-qm", "settings");
    return candidate(git("rev-parse", "HEAD"));
  };
  const original = commit(settings);
  git("switch", "-qc", "feature/epic-12");
  writeFileSync(join(checkout, "revision"), "epic:");
  git("add", "revision");
  git("commit", "-qm", "epic");
  const head = git("rev-parse", "HEAD");
  git("switch", "-q", "dev");
  git("merge", "-q", "--no-ff", "-m", "integration", "feature/epic-12");
  const integrated = git("rev-parse", "HEAD");

  // checkSetup locates its own checkout from import.meta.url.
  async function discard() {
    const dir = join(checkout, "tools/setup");
    mkdirSync(dir, { recursive: true });
    for (const name of [
      "ralph",
      "story-link",
      "setup/design-session.mjs",
      "setup/branches.mjs",
      "setup/inventory.mjs",
    ]) {
      symlinkSync(join(tools, name), join(checkout, "tools", name));
    }
    const file = join(dir, "check.mjs");
    copyFileSync(join(tools, "setup/check.mjs"), file);
    const { checkSetup } = await import(pathToFileURL(file));
    return checkSetup(["discard"]);
  }

  return {
    info,
    settings,
    original,
    head,
    integrated,
    commit,
    setAdapter,
    discard,
    log,
    failAcceptance: () => writeFileSync(join(base, "fail"), ""),
    withdraw: () => writeFileSync(join(base, "withdraw"), ""),
  };
}
