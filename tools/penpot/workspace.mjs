import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const root = resolve(import.meta.dirname, "../..");
const fingerprint = (text) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

const project = `penpot-${fingerprint(root)}`;
const state = resolve(homedir(), ".local/share", project);
const compose = [
  "--host",
  "unix:///var/run/docker.sock",
  "compose",
  "--env-file",
  "/dev/null",
  "-p",
  project,
  "-f",
  resolve(import.meta.dirname, "compose.yaml"),
];

function branch() {
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

  return git("branch", "--show-current") || git("rev-parse", "HEAD");
}

function readState(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

function credentials() {
  const path = resolve(state, "credentials.json");
  const existing = readState(path);
  if (existing) {
    return existing;
  }

  const keys = {
    PENPOT_SECRET_KEY: randomBytes(64).toString("base64url"),
    PENPOT_DB_PASSWORD: randomBytes(32).toString("base64url"),
    password: `Aa7!${randomBytes(32).toString("base64url")}`,
  };

  writeFileSync(path, JSON.stringify(keys), { mode: 0o600, flag: "wx" });

  return keys;
}

async function docker(args, options) {
  try {
    await promisify(execFile)("docker", [...compose, ...args], {
      ...options,
      timeout: 600000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch (error) {
    throw new Error(
      `Penpot Compose: ${error.stderr?.trim().slice(-600) || error.code}`,
    );
  }
}

async function startServices(options, signal) {
  const args = [
    "--parallel",
    "2",
    "up",
    "-d",
    "--quiet-pull",
    "--wait",
    "--wait-timeout",
    "180",
    "penpot-frontend",
  ];

  try {
    await docker(args, { ...options, signal });
  } catch (error) {
    // Docker Hub can return a transient gateway error on a cold pull.
    // Retry Compose once, before any file is opened or edited.
    if (
      !/registry|pull|resolve reference/i.test(error.message) ||
      !/\b50[234]\b/.test(error.message)
    ) {
      throw error;
    }
    await delay(2000, undefined, { signal });
    await docker(args, { ...options, signal });
  }
}

export async function workspace() {
  // Abstract Unix socket: one editor per worktree, released even after a crash.
  const lock = createServer((socket) => socket.destroy());
  try {
    await once(lock.listen(`\0${project}`), "listening");
  } catch (error) {
    if (error.code === "EADDRINUSE") {
      throw new Error(
        "Ein anderer Chat bearbeitet in diesem Worktree bereits Penpot.",
      );
    }
    throw error;
  }

  try {
    mkdirSync(state, { recursive: true, mode: 0o700 });
    const { password, ...env } = credentials();
    const options = {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: homedir(), ...env },
    };

    return {
      async start(app, base, source, signal) {
        // A branch switch with an identical (possibly empty) Git source must
        // not resume another assignment's unpublished work.
        const ref = branch();
        const draftPath = (digest) =>
          resolve(state, `${app}-${fingerprint(ref)}-${digest}.json`);

        let path = draftPath(base);
        const previous = readState(path);
        await startServices(options, signal);
        signal.throwIfAborted();
        const editor = connect(options);

        try {
          const opened = await editor.request({
            action: "open",
            password,
            app,
            previous: previous?.fileId,
            source: source?.toString("base64"),
          });

          const checkBranch = () => {
            if (ref !== branch()) {
              throw new Error(
                "Branch gewechselt. Zur Bearbeitung in den Ausgangsbranch zurückkehren.",
              );
            }
          };

          const remember = (digest, revision) => {
            const next = draftPath(digest);
            const draft = { fileId: opened.fileId, revision };
            writeFileSync(`${next}.tmp`, JSON.stringify(draft), {
              mode: 0o600,
            });
            renameSync(`${next}.tmp`, next);
            if (next !== path) {
              rmSync(path, { force: true });
              path = next;
            }
          };

          const revision = opened.resumed ? previous.revision : opened.revision;
          remember(base, revision);
          signal.throwIfAborted();
          checkBranch();

          return {
            ...editor,
            ...opened,
            remember,
            checkBranch,
            savedRevision: revision,
          };
        } catch (error) {
          await editor.close();
          throw error;
        }
      },
      async stop() {
        try {
          await docker(
            ["--profile", "editor", "down", "--timeout", "10"],
            options,
          );
        } finally {
          lock.close();
        }
      },
    };
  } catch (error) {
    lock.close();
    throw error;
  }
}

function connect(options) {
  const child = spawn(
    "docker",
    [...compose, "run", "--rm", "--no-deps", "-T", "browser"],
    options,
  );

  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();

  const ended = new Promise((done) => child.once("close", done));
  let diagnostics = "";
  const onError = (error) => {
    diagnostics = error.message;
  };

  child.on("error", onError);
  child.stdin.on("error", onError);
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    diagnostics = (diagnostics + chunk).slice(-600);
  });

  return {
    async request(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
      const { value, done } = await lines.next();
      if (done) {
        throw new Error(
          `Penpot-Browser beendet. Erneut öffnen. ${diagnostics}`,
        );
      }

      const { result, error } = JSON.parse(value);
      if (error) {
        throw new Error(error);
      }

      return result;
    },
    async close() {
      child.stdin.end();
      const timeout = setTimeout(() => child.kill(), 10000);
      try {
        await ended;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

if (import.meta.main && process.argv[2] === "stop") {
  await (await workspace()).stop();
}
