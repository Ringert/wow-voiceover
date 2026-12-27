import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { findPackageJSON } from "node:module";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import bridge from "../package.json" with { type: "json" };
import { BridgeError, requireValue } from "./contracts.mjs";

const openCodeVersion = bridge.dependencies["@opencode/client"];

// A checkout may retain an older node_modules across container rebuilds.
async function loadClient() {
  const manifests = new Set();
  try {
    manifests.add(findPackageJSON("@opencode/client", import.meta.url));
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") {
      throw error;
    }
  }
  manifests.add(
    "/opt/codex-signal-bridge/node_modules/@opencode/client/package.json",
  );

  for (const manifest of manifests) {
    const pkg = JSON.parse(await readFile(manifest, "utf8"));
    if (pkg.name !== "@opencode/client" || pkg.version !== openCodeVersion) {
      continue;
    }

    const base = pathToFileURL(manifest);

    return Promise.all(
      [".", "./service"].map(
        (key) => import(new URL(pkg.exports[key].import, base)),
      ),
    );
  }
  throw new BridgeError("unsupported_opencode_client");
}

const [{ OpenCode, isMessageNotFoundError }, { fallback, headers }] =
  await loadClient();

async function localRegistration(file, expectedPid) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    requireValue(
      stat.isFile() &&
        stat.uid === process.getuid() &&
        (stat.mode & 0o077) === 0 &&
        stat.size < 16384,
      "unsafe_opencode_registration",
    );
    const registration = JSON.parse(await handle.readFile("utf8"));
    const url = new URL(registration.url);
    requireValue(
      (expectedPid === undefined || registration.pid === expectedPid) &&
        Number.isSafeInteger(registration.pid) &&
        registration.pid > 0 &&
        registration.version === openCodeVersion &&
        typeof registration.password === "string" &&
        registration.password.length > 0,
      "original_process_unavailable",
    );
    requireValue(
      url.protocol === "http:" &&
        url.pathname === "/" &&
        !url.search &&
        !url.hash &&
        !url.username &&
        !url.password &&
        ["127.0.0.1", "localhost", "[::1]", "0.0.0.0", "[::]"].includes(
          url.hostname,
        ),
      "unsafe_opencode_endpoint",
    );
    url.hostname = ["[::1]", "[::]"].includes(url.hostname)
      ? "[::1]"
      : "127.0.0.1";

    return {
      pid: registration.pid,
      baseUrl: url.origin,
      headers: headers({
        auth: {
          type: "basic",
          username: "opencode",
          password: registration.password,
        },
      }),
    };
  } finally {
    await handle.close();
  }
}

function page(result) {
  return { items: result.data, nextCursor: result.cursor.next ?? null };
}

function checkedGoal(output) {
  requireValue(
    output === null ||
      (typeof output?.id === "string" &&
        typeof output.objective === "string" &&
        ["active", "paused", "complete"].includes(output.status) &&
        Number.isSafeInteger(output.updatedAt)),
    "unsupported_goal_contract",
  );

  return output;
}

async function* followGoals(client, directory, signal) {
  const changed = "rpc.opencode.goal.changed";
  const expiry = new AbortController();
  const combined = signal
    ? AbortSignal.any([expiry.signal, signal])
    : expiry.signal;

  // OpenCode emits keepalive comments every 15s. Reconnect after a lost
  // connection even when TCP has not observed the peer disconnecting.
  const timer = setTimeout(() => expiry.abort(), 45000);
  timer.unref();
  try {
    for await (const event of client.event.subscribe({
      types: [changed],
      signal: combined,
      onActivity: () => timer.refresh(),
    })) {
      if (event.type === "server.connected") {
        yield { type: "ready" };
      } else if (
        event.type === changed &&
        event.location?.directory === directory
      ) {
        requireValue(
          typeof event.data?.sessionID === "string",
          "unsupported_goal_contract",
        );
        yield {
          type: "changed",
          sessionID: event.data.sessionID,
          goal: checkedGoal(event.data.goal),
        };
      }
    }
  } finally {
    clearTimeout(timer);
    expiry.abort();
  }
}

export function queueMessageId(sessionID, attemptId) {
  return (
    "msg_" +
    createHash("sha256")
      .update(JSON.stringify([sessionID, attemptId]))
      .digest("hex")
  );
}

// An interrupted submission can already be in the inbox or in chat history.
// Only absence of this exact message permits a fresh attempt.
export async function queueAccepted(client, sessionID, id, text, options) {
  const inbox = await client.session.inbox.list({ sessionID }, options);
  const queued = inbox.find((item) => item.id === id);
  if (queued) {
    requireValue(
      queued.sessionID === sessionID &&
        queued.type === "user" &&
        queued.payload.text === text,
      "queue_receipt_mismatch",
    );

    return true;
  }
  try {
    const delivered = await client.session.message.get(
      { sessionID, messageID: id },
      options,
    );

    requireValue(
      delivered.id === id &&
        delivered.type === "user" &&
        delivered.text === text,
      "queue_receipt_mismatch",
    );

    return true;
  } catch (error) {
    if (
      isMessageNotFoundError(error) &&
      error.sessionID === sessionID &&
      error.messageID === id
    ) {
      return false;
    }
    throw error;
  }
}

function sessionMethods(client, pid) {
  const getSession = (sessionID) => client.session.get({ sessionID });

  async function getGoal(sessionID, cwd) {
    const { output } = await client.rpc.call({
      rpcID: "opencode.goal",
      method: "get",
      input: { sessionID },
      location: { directory: cwd },
    });

    return checkedGoal(output);
  }

  const getProjectId = async (cwd) =>
    (await client.location.get({ location: { directory: cwd } })).project.id;

  return {
    pid,
    getSession,
    getGoal,
    getProjectId,
    goalEvents: (directory, signal) => followGoals(client, directory, signal),
    async listSessions(directory, cursor) {
      // The opaque cursor carries both the directory and the original filters.
      return page(
        await client.session.list(
          cursor
            ? { cursor, limit: 5 }
            : { directory, parentID: null, limit: 5 },
        ),
      );
    },
    async listMessages(sessionID, cursor) {
      return page(
        await client.message.list({
          sessionID,
          ...(cursor ? { cursor } : { order: "asc" }),
          limit: 5,
        }),
      );
    },
    async enqueue(
      sessionID,
      text,
      attemptId,
      signal,
      expectedCwd,
      beforeSubmit,
      ownInterrupt,
    ) {
      try {
        // OpenCode uses this ID in both inbox and history. Replaying the same ID
        // is idempotent even when the connection drops after admission.
        const id = queueMessageId(sessionID, attemptId);

        const options = { signal };
        const session = await getSession(sessionID);
        requireValue(
          session.id === sessionID &&
            !session.parentID &&
            !session.fork &&
            (!expectedCwd || expectedCwd === session.location.directory),
          "queue_target_changed",
        );
        if (await queueAccepted(client, sessionID, id, text, options)) {
          return { queueId: id };
        }
        const goal = await getGoal(sessionID, session.location.directory);
        const current = await getSession(sessionID);
        requireValue(
          current.id === sessionID &&
            !current.parentID &&
            !current.fork &&
            current.projectID === session.projectID &&
            current.location.directory === session.location.directory,
          "queue_target_changed",
        );
        requireValue(
          current.time.archived == null &&
            (current.outcome !== "interrupted" ||
              current.time.busy > (current.time.idle ?? 0) ||
              ownInterrupt?.(current, goal) === true) &&
            goal?.status !== "paused",
          "queue_suspended",
        );
        if (beforeSubmit) {
          await beforeSubmit();
        }
        const receipt = await client.session.prompt(
          { sessionID, id, text, delivery: "queue" },
          options,
        );

        requireValue(
          receipt.id === id &&
            receipt.sessionID === sessionID &&
            receipt.payload.text === text,
          "queue_receipt_mismatch",
        );

        return { queueId: id };
      } catch (error) {
        if (error?.reason === "Transport" || signal?.aborted) {
          throw new BridgeError("queue_submission_unavailable");
        }
        throw error;
      }
    },
  };
}

export async function localOpenCode(
  expectedPid,
  registrationFile = fallback(),
) {
  let connection;
  try {
    connection = await localRegistration(registrationFile, expectedPid);
  } catch (error) {
    if (error instanceof BridgeError) {
      throw error;
    }
    throw Object.assign(new BridgeError("original_process_unavailable"), {
      cause: error,
    });
  }
  const client = OpenCode.make({
    baseUrl: connection.baseUrl,
    headers: connection.headers,
    fetch(input, init) {
      const url = new URL(
        input instanceof globalThis.Request ? input.url : input,
      );

      const caller =
        init?.signal ??
        (input instanceof globalThis.Request ? input.signal : undefined);

      return fetch(input, {
        ...init,
        redirect: "error",
        signal:
          url.pathname === "/api/event"
            ? caller
            : AbortSignal.any([
                ...(caller ? [caller] : []),
                AbortSignal.timeout(
                  url.pathname === "/api/experimental/generate/text"
                    ? 35000
                    : 8000,
                ),
              ]),
      });
    },
  });

  const info = await client.server.info();
  requireValue(
    info.pid === connection.pid && info.version === openCodeVersion,
    "original_process_unavailable",
  );

  return { client, api: sessionMethods(client, info.pid) };
}

export async function openCodeService(expectedPid, registrationFile) {
  requireValue(
    Number.isSafeInteger(expectedPid) && expectedPid > 0,
    "original_process_unavailable",
  );

  return (await localOpenCode(expectedPid, registrationFile)).api;
}

export async function projectOpenCode(startIfMissing = false) {
  try {
    return await localOpenCode();
  } catch (error) {
    const missing =
      error.cause?.code === "ENOENT" ||
      (error.reason === "Transport" &&
        error.cause?.cause?.code === "ECONNREFUSED");

    if (!startIfMissing || !missing) {
      throw error;
    }
    const run = promisify(execFile);
    const version = await run("opencode", ["--version"], { timeout: 10000 });
    requireValue(
      version.stdout.trim() === `opencode v${openCodeVersion}`,
      "unsupported_opencode_service",
    );
    await run("opencode", ["service", "start"], { timeout: 60000 });

    return localOpenCode();
  }
}
