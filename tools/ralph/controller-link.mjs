import { spawn } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { epicProfile } from "./epic-state.mjs";
import { policyId } from "./epic-policy.mjs";

function validResult(action, result, acknowledged, head) {
  switch (action) {
    case "profile":
      return (
        epicProfile(result)?.isolated === true &&
        result.mergeRecheck === 1 &&
        result.appPush === 1 &&
        typeof result.setupOnly === "boolean" &&
        /^[a-f0-9]{64}$/.test(result.policyId)
      );
    case "workspace":
      return typeof result === "string" && /^[\x21-\x7e]+$/.test(result);
    case "push":
    case "setup-push":
      return typeof head === "string" && result === head;
    case "seed":
      return isDeepStrictEqual(result, {
        context: "ralph/epic-review",
        branch: "dev",
        status: "pending",
      });
    case "open":
    case "reply":
      return Number.isSafeInteger(result) && result > 0;
    case "pending":
    case "success":
      return result === true;
    case "merge":
      return (
        ["waiting", "failed", "update"].includes(result) ||
        (result === "submitted" && acknowledged)
      );
    default:
      return false;
  }
}

// The SSH endpoint accepts a single operation through a forced command. It
// has neither a shell nor access to the developer's checkout. A merge waits
// for one final, live acknowledgement from the foreground worker.
export async function controllerRequest(repo, action, pull, current, pack) {
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]*$/.test(repo)) {
    throw new Error("Unbekanntes Controller-Projekt.");
  }
  const file = join(homedir(), ".project-github", repo, "controller.conf");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (
    !stat?.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077 ||
    realpathSync(file) !== file
  ) {
    throw new Error(
      "Privaten SSH-Zugang zum getrennten Ralph-Controller einrichten.",
    );
  }
  const { body: reply, ...fields } = pull ?? {};
  const upload = action === "push" || action === "setup-push";
  if (upload !== Buffer.isBuffer(pack)) {
    throw new Error("Unvollständiger Controller-Auftrag.");
  }
  // Legacy controllers reject unknown fields before asking for permission.
  // Require the new guard on each merge, even after a successful bootstrap.
  if (action === "merge") {
    fields.mergeRecheck = 1;
  }
  const body = Buffer.from(
    JSON.stringify({ repo, action, ...fields }),
  ).toString("base64url");

  const child = spawn(
    "/usr/bin/ssh",
    [
      "-F",
      file,
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "IdentityAgent=none",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ClearAllForwardings=yes",
      "-o",
      "ControlMaster=no",
      "-o",
      "ControlPath=none",
      "-o",
      "ConnectTimeout=10",
      "ralph-controller",
      "ralph-v1:" + body,
    ],
    {
      cwd: "/",
      timeout: upload ? 300000 : 95000,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );

  const finished = new Promise((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });

  child.stdin.on("error", () => {});
  if (action === "reply") {
    child.stdin.end(JSON.stringify({ body: reply }));
  } else if (upload) {
    child.stdin.end(pack);
  }
  const replies = createInterface({ input: child.stdout });
  let acknowledged = false;
  let response;
  try {
    for await (const line of replies) {
      if (line.length > 16384 || response) {
        throw new Error();
      }
      const message = JSON.parse(line);
      if (message?.confirm === true) {
        if (action !== "merge" || acknowledged) {
          throw new Error();
        }
        if (!current || !(await current())) {
          child.stdin.end("stop\n");

          return "waiting";
        }
        acknowledged = true;
        child.stdin.end("go\n");
      } else {
        response = message;
      }
    }
    if (
      !(await finished) ||
      !response ||
      response.action !== action ||
      response.repo !== repo ||
      !validResult(action, response.result, acknowledged, fields.head)
    ) {
      throw new Error();
    }

    return response.result;
  } catch {
    throw new Error(
      "Geschützter Ralph-Controller: Zugriff, Rechte, Review und PR-Stand prüfen.",
    );
  } finally {
    child.stdin.destroy();
    child.kill();
  }
}

export function requireIsolated(checkout) {
  for (const file of [
    "ralph-github-app.pem",
    "ralph-github-app.json",
    "ralph-github-app-token",
  ]) {
    if (existsSync(join(checkout, ".secrets", file))) {
      throw new Error(
        "Der automatische Merge erfordert einen getrennten Controller. Lokale App-Schlüssel und frühere Schreibzugänge beim Inhaber prüfen.",
      );
    }
  }
}

export async function controllerProfile(
  checkout,
  repo,
  expected,
  policy = expected?.policy,
) {
  requireIsolated(checkout);
  const result = await controllerRequest(repo, "profile");
  const profile = epicProfile(result);
  if (
    !policy ||
    (expected && result.setupOnly) ||
    result.policyId !== policyId(policy) ||
    !profile?.isolated ||
    (expected && !isDeepStrictEqual(epicProfile(expected), profile))
  ) {
    throw new Error("Controller-Profil und Projekt-App erneut prüfen.");
  }

  return profile;
}
