import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { Store } from "./store.mjs";
import { endpointFor, listenIpc } from "./ipc.mjs";
import { BridgeError, requireValue } from "./contracts.mjs";
import {
  imageSendTimeoutMs,
  loadScreenshots,
  screenshotSelection,
} from "./screenshots.mjs";

export function defaultStateDir() {
  return process.platform === "win32"
    ? path.join(
        process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
        "CodexSignalBridge",
      )
    : path.join(
        process.env.XDG_STATE_HOME ||
          path.join(os.homedir(), ".local", "state"),
        "codex-signal-bridge",
      );
}

export function privateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  requireValue(
    !fs.lstatSync(directory).isSymbolicLink(),
    "unsafe_state_directory",
  );
  if (process.platform === "win32") {
    const output = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      encoding: "utf8",
      windowsHide: true,
    });

    const sid = output.match(/S-1-\d+(?:-\d+)+/u)?.[0];
    requireValue(sid, "state_acl_failed");
    execFileSync(
      "icacls.exe",
      [directory, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`],
      { stdio: "pipe", windowsHide: true },
    );
  } else {
    fs.chmodSync(directory, 0o700);
  }
}

export class BridgeService {
  constructor(store, adapters = {}, { adapterTimeoutMs = 15000 } = {}) {
    this.store = store;
    this.adapters = adapters;
    this.changes = new EventEmitter();
    this.changes.setMaxListeners(256);
    this.flushPromise = null;
    this.stopping = false;
    this.adapterTimeoutMs = adapterTimeoutMs;
    this.inflight = new Set();
    this.imageJobs = 0;
  }

  async adapterCall(fn, input, timeoutMs = this.adapterTimeoutMs) {
    const controller = new AbortController();
    this.inflight.add(controller);
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(() =>
          fn({ ...input, signal: controller.signal }),
        ),
        new Promise((resolve, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(new BridgeError("adapter_interrupted")),
            { once: true },
          );
          timer = setTimeout(() => controller.abort(), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      this.inflight.delete(controller);
    }
  }

  stop() {
    this.stopping = true;
    for (const controller of this.inflight) {
      controller.abort();
    }
  }

  async verifyCurrent(bindingId) {
    requireValue(this.adapters.verifyBinding, "runtime_verifier_unavailable");
    const { binding, project, runtime } = this.store.context(bindingId);
    const checkout = project.checkouts.find(
      (entry) => entry.hostId === runtime.hostId && entry.cwd === binding.cwd,
    );

    const expected = {
      projectId: binding.project_id,
      runtimeId: binding.runtime_id,
      threadId: binding.thread_id,
      cwd: binding.cwd,
      remote: checkout.remote,
      goalFingerprint: binding.goal,
    };

    const verified = await this.adapterCall(
      this.adapters.verifyBinding,
      expected,
    );

    // A replacement may have retained this binding ID during verification.
    const current = this.store.binding(bindingId);
    requireValue(
      current.thread_id === binding.thread_id &&
        current.runtime_id === binding.runtime_id &&
        current.goal === binding.goal,
      "stale_binding",
    );
    if (
      !verified ||
      !Object.keys(expected).every((key) => expected[key] === verified[key])
    ) {
      this.store.transaction(() => this.store.cancelBinding(bindingId));
      this.changes.emit("change");
      throw new BridgeError("runtime_binding_mismatch");
    }
  }

  async submitWithScreenshots(method, params) {
    const binding = this.store.binding(params.bindingId);
    const selection = screenshotSelection(params.screenshots, params);
    const submit = () =>
      this.store[method]({ ...params, screenshots: selection });

    const existing = submit();
    if (existing) {
      return existing;
    }

    // Decode outside the SQLite transaction. A competing call may win the key.
    requireValue(this.imageJobs < 2, "screenshot_busy");
    this.imageJobs++;
    try {
      selection.images = await loadScreenshots(binding.cwd, params.screenshots);
    } finally {
      this.imageJobs--;
    }
    requireValue(!this.stopping, "stopping");
    await this.verifyCurrent(binding.id);
    const current = this.store.binding(binding.id);
    requireValue(
      current.thread_id === binding.thread_id &&
        current.runtime_id === binding.runtime_id &&
        current.cwd === binding.cwd &&
        current.goal === binding.goal,
      "stale_binding",
    );

    return submit();
  }

  async dispatch(method, params, { signal } = {}) {
    if (method === "setup_signal_readiness") {
      requireValue(
        this.adapters.setupSignalReadiness &&
          typeof params.directory === "string" &&
          typeof params.remote === "string" &&
          Object.keys(params).length === 2,
        "setup_signal_unavailable",
      );

      return this.adapterCall(this.adapters.setupSignalReadiness, params);
    }
    if (method === "ralph_signal_readiness") {
      requireValue(
        this.adapters.ralphSignalReadiness &&
          Object.keys(params).every((key) =>
            ["pid", "directory", "sourceDirectory", "sessionID"].includes(key),
          ),
        "restore_unavailable",
      );

      return this.adapterCall(this.adapters.ralphSignalReadiness, params);
    }
    if (method === "restore_ralph") {
      requireValue(
        this.adapters.restoreRalph &&
          Object.keys(params).every((key) =>
            ["bindingId", "pid"].includes(key),
          ),
        "restore_unavailable",
      );

      return this.adapterCall(this.adapters.restoreRalph, params);
    }
    if (method === "runtime_connect") {
      requireValue(
        this.adapters.connectRuntime &&
          Object.keys(params).every((key) =>
            ["identity", "threadId"].includes(key),
          ),
        "runtime_connect_unavailable",
      );

      return this.adapterCall(this.adapters.connectRuntime, params);
    }
    const methods = {
      health: [],
      bind: [
        "projectId",
        "runtimeId",
        "threadId",
        "cwd",
        "remote",
        "goalFingerprint",
      ],
      notify: ["bindingId", "type", "entityId", "title", "url", "goalLabel"],
      request: [
        "bindingId",
        "blockerKey",
        "blocker",
        "decision",
        "suggestion",
        "goalLabel",
        "screenshots",
      ],
      inbox: ["bindingId", "cursor"],
      settle_ralph: ["bindingId", "requestId", "sessionID", "destination"],
      routing: ["bindingId", "cursor", "chatCursor"],
      route_message: [
        "bindingId",
        "messageHandle",
        "targetThreadId",
        "targetRequestHandle",
        "evidence",
      ],
      message: ["bindingId", "messageKey", "message", "screenshots"],
      chat_context: ["bindingId", "threadId", "cursor"],
      assess: [
        "bindingId",
        "requestId",
        "phase",
        "candidateIds",
        "candidateVersion",
        "evidence",
        "decision",
        "clarification",
      ],
      status: ["bindingId", "requestId"],
      receive: ["bindingId", "requestId", "cursor"],
      recover_received: ["bindingId", "requestId"],
      resume_design: ["bindingId", "requestId", "evidence"],
      wait: ["bindingId", "requestId", "timeoutMs", "cursor"],
      continued: ["bindingId", "requestId", "evidence"],
      resolved_in_chat: ["bindingId", "requestId", "evidence"],
    };

    requireValue(Object.hasOwn(methods, method), "unknown_method");
    requireValue(
      Object.keys(params).every((key) => methods[method].includes(key)),
      "invalid_arguments",
    );
    if (this.stopping) {
      throw new BridgeError("stopping");
    }
    if (method === "health") {
      return {
        version: 1,
        signalConfigured: Boolean(this.adapters.sendSignal),
        opencodeConfigured: Boolean(this.adapters.queueOpenCode),
        uncertainSignal: this.store.get(
          "SELECT count(*) AS n FROM outbox WHERE state='uncertain'",
        ).n,
        uncertainOpenCode: this.store.get(
          "SELECT count(*) AS n FROM attempts WHERE state='uncertain'",
        ).n,
        receivedPending: this.store.get(
          "SELECT count(*) AS n FROM requests WHERE state='received'",
        ).n,
        failedSignal: this.store.get(
          "SELECT count(*) AS n FROM outbox WHERE state='failed'",
        ).n,
        signalStatus: this.adapters.signalStatus?.() ?? "not_configured",
      };
    }
    if (method === "bind") {
      requireValue(this.adapters.verifyBinding, "runtime_verifier_unavailable");
      const verified = await this.adapterCall(
        this.adapters.verifyBinding,
        params,
      );

      requireValue(
        verified && methods.bind.every((key) => verified[key] === params[key]),
        "runtime_binding_mismatch",
      );

      return this.store.bindThread(verified);
    }
    await this.verifyCurrent(params.bindingId);
    if (method === "resume_design") {
      requireValue(this.adapters.resumeDesign, "design_recovery_unavailable");
      const result = await this.adapterCall(this.adapters.resumeDesign, params);
      this.changes.emit("change");

      return result;
    }
    if (method === "routing") {
      return {
        ...this.store.routing(params.bindingId, params.cursor),
        ...(this.adapters.projectChats
          ? {
              localChats: await this.adapterCall(this.adapters.projectChats, {
                ...this.store.context(params.bindingId),
                cursor: params.chatCursor,
              }),
            }
          : {}),
      };
    }
    if (method === "chat_context") {
      requireValue(this.adapters.chatContext, "context_reader_unavailable");

      return this.adapterCall(this.adapters.chatContext, {
        ...this.store.context(params.bindingId),
        threadId: params.threadId,
        cursor: params.cursor,
      });
    }
    if (method === "route_message") {
      const result = this.store.routeMessage(params);
      this.changes.emit("change");

      return result;
    }
    if (method === "inbox") {
      return this.store.inbox(params.bindingId, params.cursor);
    }
    if (method === "settle_ralph") {
      const result = this.store.settleRalph(params);
      this.changes.emit("change");

      return result;
    }
    if (method === "assess") {
      const result = this.store.assess(params);
      this.changes.emit("change");

      return result;
    }
    if (method === "resolved_in_chat") {
      const result = this.store.resolvedInChat(params);
      this.changes.emit("change");

      return result;
    }
    if (["message", "notify", "request", "continued"].includes(method)) {
      const result =
        params.screenshots === undefined
          ? this.store[method](params)
          : await this.submitWithScreenshots(method, params);

      if (method === "message") {
        return result;
      }
      this.changes.emit("change");

      return method === "request" && this.adapters.signalStatus?.() !== "ready"
        ? {
            ...result,
            fallback: "chat",
            reason:
              "Signal nicht verfügbar. Rückfrage im ursprünglichen Chat beantworten.",
          }
        : result;
    }
    if (method === "status") {
      return this.store.requestStatus(params.bindingId, params.requestId);
    }
    if (method === "receive") {
      return this.store.receive(
        params.bindingId,
        params.requestId,
        params.cursor,
      );
    }
    if (method === "recover_received") {
      return this.store.recoverReceived(params.bindingId, params.requestId);
    }

    return this.wait(params, signal, () =>
      this.verifyCurrent(params.bindingId),
    );
  }

  acceptReply(reply) {
    const result = this.store.acceptReply(reply);
    if (result.accepted) {
      this.changes.emit("change");
    }

    return result;
  }

  wait(
    { bindingId, requestId, timeoutMs = 30000, cursor },
    signal,
    verify = async () => {},
  ) {
    requireValue(
      Number.isInteger(timeoutMs) && timeoutMs >= 0 && timeoutMs <= 60000,
    );
    // A long poll from the deleted chat cannot consume the replacement's wake-up.
    const { goal } = this.store.binding(bindingId);
    const receive = (nextCursor) => {
      requireValue(
        this.store.binding(bindingId).goal === goal,
        "stale_binding",
      );

      return this.store.receive(bindingId, requestId, nextCursor);
    };

    const immediate = receive(cursor);
    if (immediate.state === "resolved_in_chat") {
      return Promise.resolve({ ...immediate, mayApply: false });
    }
    if (
      immediate.state === "open" &&
      this.adapters.signalStatus &&
      this.adapters.signalStatus() !== "ready"
    ) {
      return Promise.resolve({
        ...immediate,
        fallback: "chat",
        reason: "Signal nicht verfügbar.",
      });
    }
    if (
      cursor !== undefined ||
      immediate.nextCursor ||
      immediate.clarificationDelivery?.needsAttention ||
      immediate.candidates.some((c) => !c.reviewed) ||
      immediate.state !== "open" ||
      immediate.routing ||
      immediate.delivery.needsAttention ||
      timeoutMs === 0
    ) {
      return Promise.resolve(immediate);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let checking = false;
      const finish = (error, result) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.changes.removeListener("change", changed);
        signal?.removeEventListener("abort", aborted);
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      };

      const changed = async () => {
        if (settled || checking) {
          return;
        }
        checking = true;
        try {
          const status = this.store.requestStatus(bindingId, requestId);
          if (
            status.state === "open" &&
            !this.store.get(
              "SELECT id FROM candidates WHERE request_id=? AND reviewed=0",
              requestId,
            )
          ) {
            if (
              status.delivery.needsAttention ||
              status.clarificationDelivery?.needsAttention
            ) {
              finish(null, receive());
            }

            return;
          }
          await verify();
          if (settled || signal?.aborted) {
            return;
          }
          const result = receive();
          if (
            result.state !== "open" ||
            result.nextCursor ||
            result.clarificationDelivery?.needsAttention ||
            result.candidates.some((c) => !c.reviewed)
          ) {
            finish(null, result);
          }
        } catch (error) {
          finish(error);
        } finally {
          checking = false;
        }
      };

      const aborted = () => finish(new BridgeError("aborted"));
      const timer = setTimeout(() => {
        try {
          finish(null, receive());
        } catch (error) {
          finish(error);
        }
      }, timeoutMs);

      this.changes.on("change", changed);
      signal?.addEventListener("abort", aborted, { once: true });
      if (signal?.aborted) {
        aborted();
      } else {
        changed();
      }
    });
  }

  flush() {
    if (this.flushPromise) {
      return this.flushPromise;
    }
    this.flushPromise = this.drain().finally(() => {
      this.flushPromise = null;
    });

    return this.flushPromise;
  }

  async drain() {
    this.store.scheduleReminders();
    for (const project of this.store.all("SELECT id FROM projects")) {
      if (this.store.routePending(project.id)) {
        this.changes.emit("change");
      }
    }
    if (this.adapters.sendSignal) {
      let outbox;
      while (
        !this.stopping &&
        (!this.adapters.signalStatus ||
          this.adapters.signalStatus() === "ready") &&
        (outbox = this.store.claimOutbox())
      ) {
        try {
          if (
            outbox.screenshotCount &&
            outbox.images?.length !== outbox.screenshotCount
          ) {
            this.store.finishOutbox(outbox.id, null, { failure: "failed" });
            this.changes.emit("change");
            continue;
          }
          const receipt = await this.adapterCall(
            this.adapters.sendSignal,
            {
              account: outbox.account,
              groupId: outbox.groupId,
              message: outbox.message,
              outboxId: outbox.id,
              ...(outbox.images ? { images: outbox.images } : {}),
            },
            outbox.images ? imageSendTimeoutMs + 5000 : this.adapterTimeoutMs,
          );

          requireValue(receipt, "missing_receipt");
          this.store.finishOutbox(outbox.id, receipt);
        } catch (error) {
          if (
            error.retryWhenReady === true &&
            error.definitelyNotSent === true
          ) {
            this.store.deferUnsentOutbox(outbox.id);
            this.changes.emit("change");
            break;
          }
          this.store.finishOutbox(outbox.id, null, {
            failure: error.definitelyNotSent ? "failed" : "uncertain",
          });
        }
        this.changes.emit("change");
      }
    }
    if (this.adapters.queueOpenCode) {
      let attempt;
      const deferredBindings = [];
      while (
        !this.stopping &&
        (attempt = this.store.claimAttempt(deferredBindings))
      ) {
        try {
          const context = this.store.context(attempt.binding_id);
          // The adapter queues only a request pointer. The recipient must read and assess candidates before applying a decision.
          const result = await this.adapterCall(this.adapters.queueOpenCode, {
            ...context,
            requestId: attempt.request_id,
            attemptId: attempt.id,
          });

          requireValue(result?.queueId, "missing_queue_receipt");
          this.store.finishAttempt(attempt.id, result.queueId);
        } catch (error) {
          if (
            [
              "queue_suspended",
              "opencode_service_unavailable",
              "queue_submission_unavailable",
              "adapter_interrupted",
              "original_process_unavailable",
              "unsupported_or_missing_thread",
            ].includes(error.code)
          ) {
            this.store.run(
              "UPDATE attempts SET state='pending' WHERE id=?",
              attempt.id,
            );
            deferredBindings.push(attempt.binding_id);
          } else {
            this.store.finishAttempt(attempt.id, null);
          }
        }
      }
    }
  }
}

export async function startService({
  stateDir = defaultStateDir(),
  adapters = {},
  flushIntervalMs = 1000,
  adapterTimeoutMs = 15000,
  adminToken,
  onStop,
} = {}) {
  stateDir = path.resolve(stateDir);
  privateDirectory(stateDir);
  // SQLite's OS lock is released even after a killed process; no stale PID-file takeover race.
  const lease = new DatabaseSync(path.join(stateDir, "process-lock.sqlite"), {
    timeout: 0,
  });

  try {
    lease.exec("BEGIN EXCLUSIVE");
  } catch {
    lease.close();
    throw new BridgeError("already_running");
  }
  let store;
  let ipc;
  let timer;
  try {
    const tokenPath = path.join(stateDir, "ipc-token");
    try {
      fs.writeFileSync(tokenPath, randomBytes(32).toString("hex"), {
        mode: 0o600,
        flag: "wx",
      });
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
    }
    requireValue(!fs.lstatSync(tokenPath).isSymbolicLink(), "unsafe_token");
    if (process.platform !== "win32") {
      fs.chmodSync(tokenPath, 0o600);
    }
    const token = fs.readFileSync(tokenPath, "utf8");
    requireValue(/^[a-f0-9]{64}$/.test(token), "invalid_token");
    store = new Store(path.join(stateDir, "bridge.sqlite"));
    store.recover();
    const service = new BridgeService(store, adapters, { adapterTimeoutMs });
    const endpoint = endpointFor(stateDir);
    if (process.platform !== "win32" && fs.existsSync(endpoint)) {
      requireValue(fs.lstatSync(endpoint).isSocket(), "unsafe_socket");
      fs.unlinkSync(endpoint);
    }
    ipc = await listenIpc({
      endpoint,
      token,
      dispatch: (method, params, context) => {
        if (
          ["admin_delivery_status", "admin_delivery_resolve"].includes(method)
        ) {
          requireValue(
            adminToken && params.adminToken === adminToken,
            "admin_auth_required",
          );
          if (method === "admin_delivery_status") {
            return store.deliveryProblems();
          }
          const resolution = { ...params };
          delete resolution.adminToken;
          const result = store.resolveDelivery(resolution);
          service.changes.emit("change");

          return result;
        }
        if (
          method === "admin_stop" &&
          adminToken &&
          params.adminToken === adminToken &&
          onStop
        ) {
          setImmediate(onStop);

          return { stopping: true };
        }

        return service.dispatch(method, params, context);
      },
    });
    timer = setInterval(() => {
      service
        .flush()
        .catch(() => service.changes.emit("fault", "storage_failure"));
    }, flushIntervalMs);
    timer.unref();
    let closed = false;

    return {
      service,
      endpoint,
      token,
      stateDir,
      async close() {
        if (closed) {
          return;
        }
        closed = true;
        service.stop();
        clearInterval(timer);
        await ipc.close();
        if (service.flushPromise) {
          await service.flushPromise;
        }
        store.close();
        lease.close();
      },
    };
  } catch (error) {
    clearInterval(timer);
    if (ipc) {
      await ipc.close();
    }
    if (store) {
      store.close();
    }
    lease.close();
    throw error;
  }
}
