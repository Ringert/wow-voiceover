import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../initialize-project.mjs";

function harness(t, result = { status: 0 }) {
  const root = mkdtempSync(join(tmpdir(), "project-setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = [];
  const output = [];
  const options = {
    root,
    interactive: true,
    stdout: (line) => output.push(line),
    stderr: (line) => output.push(line),
    launch: (...call) => {
      calls.push(call);
      return result;
    },
  };
  return { root, calls, output, options };
}

test("a fresh setup opens the project agent with an interactive terminal", (t) => {
  const { root, calls, options } = harness(t);
  assert.equal(main([], options), 0);
  assert.equal(calls.length, 1);
  const [[program, args, settings]] = calls;
  assert.equal(program, "opencode");
  assert.deepEqual(args.slice(0, 4), ["mini", "--agent", "project_setup", "--prompt"]);
  assert.match(args[4], /Projektsetup beginnen/);
  assert.deepEqual(settings, { cwd: root, stdio: "inherit" });
});

test("TODO is used to resume but its content is not passed to command arguments", (t) => {
  const { root, calls, options } = harness(t);
  const local = join(root, ".local", "tools", "setup");
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, "TODO.md"), "private setup note");
  assert.equal(main([], options), 0);
  const args = calls[0][1].join(" ");
  assert.match(args, /Projektsetup fortsetzen/);
  assert.ok(args.includes(".local/tools/setup/TODO.md"));
  assert.doesNotMatch(args, /private setup note/);
});

test("invalid inputs, piped sessions and TODO symlinks do not launch the agent", (t) => {
  const { root, calls, output, options } = harness(t);
  assert.equal(main(["--help"], options), 0);
  assert.equal(main(["--auto"], options), 2);
  assert.equal(main([], { ...options, interactive: false }), 2);
  const local = join(root, ".local", "tools", "setup");
  mkdirSync(local, { recursive: true });
  symlinkSync("other.md", join(local, "TODO.md"));
  assert.equal(main([], options), 1);
  assert.match(output.at(-1), /reguläre Datei/);
  assert.equal(calls.length, 0);
});

test("a missing OpenCode install and interruption have distinct exit codes", (t) => {
  const { options, output } = harness(t, { error: { code: "ENOENT" } });
  assert.equal(main([], options), 1);
  assert.match(output.at(-1), /OpenCode wurde nicht gefunden/);
  assert.equal(main([], { ...options, launch: () => ({ signal: "SIGINT" }) }), 130);
});

test("the script starts through an alternate path to the checkout", (t) => {
  const { root } = harness(t);
  const alias = join(root, "initialize-project.mjs");
  const script = fileURLToPath(new URL("../initialize-project.mjs", import.meta.url));
  symlinkSync(script, alias);
  const child = spawnSync(process.execPath, [alias, "--help"], { encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /initialize-project\.mjs/);
});

test("a root TODO stays untouched and does not resume project setup", (t) => {
  const { root, calls, options } = harness(t);
  writeFileSync(join(root, "TODO.md"), "existing project tasks");
  assert.equal(main([], options), 0);
  assert.match(calls[0][1].at(-1), /Projektsetup beginnen/);
});

test("setup does not follow a symlinked state directory", (t) => {
  const { root, calls, output, options } = harness(t);
  mkdirSync(join(root, ".local", "tools"), { recursive: true });
  symlinkSync(root, join(root, ".local", "tools", "setup"), "dir");
  assert.equal(main([], options), 1);
  assert.match(output.at(-1), /regulären Verzeichnissen/);
  assert.equal(calls.length, 0);
});
