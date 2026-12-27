#!/usr/bin/env node
// Install a reviewed copy on a separate host, never in the coding container.
// The only entry point is a repository-specific, restricted SSH command.
import { execFile } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { createEpicGitHub, epicBranch } from "./epic-github.mjs";
import { publishBranch, setupBranch } from "./publish-branch.mjs";
import { epicProfile } from "./epic-state.mjs";
import { createGitHub } from "./github.mjs";
import { epicPolicy, policyId } from "./epic-policy.mjs";
import { readReply } from "./review-reply.mjs";

const execute = promisify(execFile);
const here = import.meta.dirname;
const positive = (n) => Number.isSafeInteger(n) && n > 0;

function parseCommand(value, repo) {
  const encoded = /^ralph-v1:([a-zA-Z0-9_-]{1,1024})$/.exec(value ?? "")?.[1];
  if (!encoded) {
    throw new Error("Unbekannter Befehl.");
  }
  const data = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  const { action, number, head, issue, cycle } = data;
  const length = Object.keys(data).length;
  const upload =
    typeof head === "string" &&
    /^[0-9a-f]{40}$/.test(head) &&
    typeof data.policyId === "string" &&
    /^[0-9a-f]{64}$/.test(data.policyId);

  if (
    data.repo === repo &&
    ((["workspace", "profile", "seed"].includes(action) && length === 2) ||
      (action === "setup-push" && length === 4 && upload) ||
      (((action === "open" && length === 4) ||
        (action === "push" && length === 6 && upload)) &&
        positive(issue) &&
        Number.isSafeInteger(cycle) &&
        cycle >= 0) ||
      (((["pending", "success", "merge"].includes(action) && length === 4) ||
        (action === "merge" && length === 5 && data.mergeRecheck === 1) ||
        (action === "reply" && length === 5 && positive(data.comment))) &&
        positive(number) &&
        typeof head === "string" &&
        /^[0-9a-f]{40}$/.test(head)))
  ) {
    return data;
  }
  throw new Error("Ungültiger Controller-Auftrag.");
}

async function provider(repo, ...args) {
  const result = await execute(
    process.execPath,
    [join(here, "github-app-token.mjs"), repo, ...args],
    { cwd: here, timeout: 38000, maxBuffer: 8192 },
  );

  return result.stdout.trim();
}

async function confirmMerge() {
  if (process.stdin.readableEnded || process.stdout.destroyed) {
    return false;
  }
  process.stdout.write('{"confirm":true}\n');

  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), 25000);
    let reply = "";

    function finish(allow) {
      clearTimeout(timer);
      process.stdin.destroy();
      resolve(allow);
    }

    process.stdin.once("end", () => finish(false));
    process.stdin.once("error", () => finish(false));
    process.stdin.on("data", (chunk) => {
      if (chunk.length > 3 - reply.length) {
        finish(false);

        return;
      }
      reply += chunk.toString("utf8");
      if (reply === "go\n" || !"go\n".startsWith(reply)) {
        finish(reply === "go\n");
      }
    });
  });
}

// Neither the repository, the reviewer nor the privileged token command is
// supplied by the caller. Re-read GitHub on this host for every mutation.
export async function serveController(
  command,
  settings,
  { issueToken = provider, confirm = confirmMerge, executeGitHub, input } = {},
) {
  const { repo, reviewer } = settings;
  const order = parseCommand(command, repo);
  const { action } = order;
  const policy = epicPolicy(repo, settings.epicPolicy);
  const setupOnly = settings.setupBase !== undefined;
  if (
    policy?.merge !== "ralph" ||
    (setupOnly && !["profile", "workspace", "setup-push"].includes(action)) ||
    (action === "setup-push" && !setupOnly) ||
    (["push", "setup-push"].includes(action) &&
      order.policyId !== policyId(policy))
  ) {
    throw new Error("Privates Controller-Profil prüfen.");
  }
  const body = action === "reply" ? await readReply(input) : null;
  if (action === "workspace") {
    return { action, repo, result: await issueToken(repo, "--workspace") };
  }
  const checked = JSON.parse(await issueToken(repo, "--check"));
  delete checked.appTokenCommand;
  const profile = epicProfile({ ...checked, isolated: true, reviewer });
  if (
    profile.owner !== repo.split("/")[0] ||
    profile.contents !== "write" ||
    !profile.restricted ||
    profile.checks !== "read" ||
    profile.actions !== "read"
  ) {
    throw new Error("Controller-Rechte prüfen.");
  }
  if (action === "profile") {
    return {
      action,
      repo,
      result: {
        ...profile,
        policyId: policyId(policy),
        mergeRecheck: 1,
        appPush: 1,
        setupOnly,
      },
    };
  }
  const publish = async (branch, verify) => ({
    action,
    repo,
    result: await publishBranch({
      repo,
      branch,
      head: order.head,
      setupBase: settings.setupBase,
      input,
      verify,
      token: () => issueToken(repo, "--push"),
    }),
  });

  if (action === "setup-push") {
    return publish(setupBranch);
  }
  const config = {
    ...profile,
    policy,
  };

  const api = createEpicGitHub({
    repo,
    directory: here,
    config,
    trustedProvider: () => issueToken(repo),
    execute: executeGitHub,
  });

  if (action === "seed") {
    return { action, repo, result: await api.seed() };
  }
  await api.preflight();
  const item = await api.controllerItem(order);
  const tickets = createGitHub({
    repo,
    epicMode: true,
    epicApp: config,
    runGitHub: api.runGitHub,
  });

  const verify = () => tickets.verifyRemoteEpic(item);
  if (!(await verify())) {
    throw new Error("Epic nicht mehr verfügbar.");
  }
  const pr = await api.snapshot(item, {
    create: action === "open",
    prNumber: order.number,
  });

  if (action === "push") {
    if (pr && (pr.state !== "open" || pr.merged !== false)) {
      throw new Error("Epic-PR ist nicht mehr offen.");
    }

    return publish(epicBranch(item), async () => {
      if (!(await verify())) {
        return false;
      }
      const current = await api.snapshot(item);

      return pr
        ? current?.number === pr.number &&
            current.state === "open" &&
            current.merged === false &&
            current.head.sha === pr.head.sha
        : !current;
    });
  }
  if (!pr || pr.state !== "open" || pr.draft !== false || pr.merged !== false) {
    throw new Error("Kein aktiver Epic-PR.");
  }
  if (action === "open") {
    return { action, repo, result: pr.number };
  }
  if (pr.number !== order.number || pr.head.sha !== order.head) {
    throw new Error("Geänderter PR-Stand.");
  }
  if (action === "reply") {
    // Serialize the read/post pair across simultaneous SSH requests. The
    // empty SQLite file stores no review data and releases on process exit.
    const lock = new DatabaseSync(join(homedir(), ".ralph-review.sqlite"));
    try {
      lock.exec("BEGIN IMMEDIATE");
      const result = await api.reply(item, pr, order.comment, body);

      return { action, repo, result };
    } finally {
      lock.close();
    }
  }
  if (action !== "pending") {
    await api.checkControllerFiles(pr);
    if ((await api.review(item, pr, {})).state !== "ready") {
      throw new Error("Unabhängige Prüfung oder Einwände offen.");
    }
  }
  if (action === "merge") {
    const result = await api.merge(
      item,
      pr,
      { reviewedHead: pr.head.sha },
      async () =>
        (await verify()) &&
        (await confirm()) &&
        (await api.recheckMerge(pr)) &&
        (await verify()),
    );

    return { action, repo, result };
  }
  await api.status(pr, action);

  return { action, repo, result: true };
}

if (import.meta.main) {
  try {
    const file = join(here, "controller.json");
    const stat = lstatSync(file);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.mode & 0o077 ||
      stat.uid !== process.getuid()
    ) {
      throw new Error("Privates Controller-Profil fehlt.");
    }
    const settings = JSON.parse(readFileSync(file, "utf8"));
    const response = await serveController(
      process.env.SSH_ORIGINAL_COMMAND,
      settings,
    );

    process.stdout.write(JSON.stringify(response) + "\n");
  } catch {
    // Error objects can contain a child process's argv, stdout or credentials.
    process.stderr.write(
      "Ralph-Controller: Auftrag abgelehnt oder Prüfung fehlgeschlagen.\n",
    );
    process.exitCode = 1;
  }
}
