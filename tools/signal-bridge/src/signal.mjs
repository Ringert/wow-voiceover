import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { aci, BridgeError, requireValue } from "./contracts.mjs";
import { imageSendTimeoutMs, maxImageBytes } from "./screenshots.mjs";

export class SignalError extends BridgeError {
  constructor(code, definitelyNotSent = false) {
    super(code);
    this.definitelyNotSent = definitelyNotSent;
  }
}

export class SignalRpc extends EventEmitter {
  constructor({
    command,
    args,
    maxFrameBytes = 1024 * 1024,
    timeoutMs = 15000,
  }) {
    super();
    this.pending = new Map();
    this.timeoutMs = timeoutMs;
    this.maxFrameBytes = maxFrameBytes;
    this.closed = false;
    this.child = spawn(command, args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = Buffer.alloc(0);
    this.child.stderr.on("data", () => {}); // signal-cli may print contact details; never forward raw diagnostics.
    this.child.on("error", () => this.fail("signal_unavailable"));
    this.child.stdin.on("error", () => this.fail("signal_write_failed"));
    this.child.on("exit", () => this.fail("signal_exited"));
    this.child.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > maxFrameBytes) {
        this.fail("signal_frame_too_large");
        this.child.kill();

        return;
      }
      let end;
      while ((end = buffer.indexOf(10)) >= 0) {
        const line = buffer.subarray(0, end).toString("utf8");
        buffer = buffer.subarray(end + 1);
        if (!line.trim()) {
          continue;
        }
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          this.fail("signal_invalid_json");
          this.child.kill();

          return;
        }
        if (message.jsonrpc !== "2.0") {
          continue;
        }
        if (message.id !== undefined) {
          const pending = this.pending.get(message.id);
          if (!pending) {
            continue;
          }
          if (message.error) {
            pending.finish(
              new SignalError(
                "signal_rpc_rejected",
                [-32600, -32601, -32602].includes(message.error.code),
              ),
            );
          } else {
            pending.finish(null, message.result);
          }
        } else if (message.method === "receive") {
          this.emit("receive", message);
        }
      }
    });
  }

  fail(code) {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const pending of this.pending.values()) {
      pending.finish(new SignalError(code));
    }
    this.emit("unavailable", code);
  }

  call(method, params = {}, { signal, timeoutMs = this.timeoutMs } = {}) {
    if (this.closed) {
      return Promise.reject(new SignalError("signal_unavailable", true));
    }
    if (this.pending.size >= 32) {
      return Promise.reject(new SignalError("signal_busy", true));
    }

    return new Promise((resolve, reject) => {
      const id = randomUUID();
      let done = false;
      const finish = (error, result) => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
        this.pending.delete(id);
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      };

      const aborted = () => finish(new SignalError("signal_interrupted"));
      const timer = setTimeout(
        () => finish(new SignalError("signal_timeout")),
        timeoutMs,
      );

      this.pending.set(id, { finish });
      signal?.addEventListener("abort", aborted, { once: true });
      if (signal?.aborted) {
        finish(new SignalError("signal_interrupted", true));

        return;
      }
      const frame =
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

      // Only a bounded outgoing image send needs room for base64.
      const frameLimit =
        method === "send" && params.attachments?.length
          ? 65536 + 4 * Math.ceil(maxImageBytes / 3)
          : 65536;

      if (
        Buffer.byteLength(frame) > frameLimit ||
        this.child.stdin.writableLength > 65536
      ) {
        finish(new SignalError("signal_backpressure", true));

        return;
      }
      this.child.stdin.write(frame, (error) => {
        if (error) {
          finish(new SignalError("signal_write_failed"));
        }
      });
    });
  }

  async close() {
    if (
      !this.child.pid ||
      this.child.exitCode !== null ||
      this.child.signalCode !== null
    ) {
      return;
    }
    this.fail("signal_stopped");
    this.child.stdin.end();
    await new Promise((resolve) => {
      const timer = setTimeout(() => this.child.kill("SIGKILL"), 1000);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      this.child.kill();
    });
  }
}

export function decodeReply(notification, projects) {
  const payload = notification?.params?.result ?? notification?.params;
  const envelope = payload?.envelope;
  const account = payload?.account;
  if (!envelope || typeof account !== "string") {
    return null;
  }
  const message = envelope.dataMessage ?? envelope.syncMessage?.sentMessage;
  const groupId = message?.groupInfo?.groupId;
  const matches = projects.filter((p) => p.groupId === groupId);
  const project = matches.length === 1 ? matches[0] : null;
  if (
    !project ||
    project.account !== account ||
    typeof message.message !== "string" ||
    !message.message.trim() ||
    message.message.length > 8000
  ) {
    return null;
  }
  try {
    const senderAci = aci(envelope.sourceUuid);
    if (senderAci !== project.allowedSenderAci) {
      return null;
    }
    if (
      !Number.isSafeInteger(message.timestamp) ||
      message.timestamp <= 0 ||
      !Number.isSafeInteger(envelope.timestamp)
    ) {
      return null;
    }
    let quote = {};
    if (message.quote !== undefined && message.quote !== null) {
      const timestamp = message.quote.id;
      if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
        return null;
      }
      const replyToAuthor = aci(message.quote.authorUuid);
      quote = { replyToTimestamp: String(timestamp), replyToAuthor };
    }

    // Do not trust a phone-number display alias as an ACI.
    return {
      account,
      groupId,
      senderAci,
      envelopeId: `${senderAci}:${envelope.sourceDevice}:${message.timestamp}`,
      timestamp: message.timestamp,
      ...quote,
      text: message.message,
    };
  } catch {
    return null;
  }
}

// accounts.json indexes accounts by ACI, whereas getUserStatus may return a PNI.
// The directory is supplied by the daemon's actual signal-cli --config binding.
export async function localAccountIdentity(signalDataDir, rpc, account) {
  const accounts = await rpc.call("listAccounts");
  requireValue(
    Array.isArray(accounts) &&
      accounts.filter((entry) => entry.number === account).length === 1,
    "signal_account_not_local",
  );
  try {
    const directory = path.join(signalDataDir, "data");
    const indexFile = path.join(directory, "accounts.json");
    requireValue(
      !fs.lstatSync(indexFile).isSymbolicLink(),
      "signal_local_identity_unverified",
    );
    const entries = JSON.parse(fs.readFileSync(indexFile, "utf8")).accounts;
    const matches = entries.filter(
      (entry) =>
        entry.number === account &&
        (entry.environment == null || entry.environment === "LIVE"),
    );

    requireValue(matches.length === 1, "signal_local_identity_unverified");
    const entry = matches[0];
    const identity = aci(entry.uuid);
    requireValue(
      typeof entry.path === "string" &&
        /^[a-zA-Z0-9_+.-]+$/.test(entry.path) &&
        ![".", ".."].includes(entry.path),
      "signal_local_identity_unverified",
    );
    const accountFile = path.join(directory, entry.path);
    requireValue(
      !fs.lstatSync(accountFile).isSymbolicLink(),
      "signal_local_identity_unverified",
    );
    const data = JSON.parse(fs.readFileSync(accountFile, "utf8"));
    requireValue(
      data.number === account &&
        data.registered === true &&
        (data.serviceEnvironment == null ||
          data.serviceEnvironment === "LIVE") &&
        aci(data.aciAccountData?.serviceId) === identity,
      "signal_local_identity_unverified",
    );
    const pni = data.pniAccountData?.serviceId;
    requireValue(
      pni == null || (typeof pni === "string" && pni.startsWith("PNI:")),
      "signal_local_identity_unverified",
    );

    return {
      account,
      aci: identity,
      pni: pni == null ? null : aci(pni.slice(4)),
    };
  } catch {
    throw new BridgeError("signal_local_identity_unverified");
  }
}

export class SignalTransport extends EventEmitter {
  constructor({ factory, service, identityForAccount, restartDelayMs = 1000 }) {
    super();
    this.factory = factory;
    this.service = service;
    this.identityForAccount = identityForAccount;
    this.restartDelayMs = restartDelayMs;
    this.status = "stopped";
    this.authors = new Map();
    this.stopping = false;
    this.rpc = null;
    service.changes?.on("change", () => this.drainReplies());
  }

  async verifiedIdentity(account) {
    requireValue(this.identityForAccount, "signal_local_identity_unavailable");
    const identity = await this.identityForAccount(this.rpc, account);
    requireValue(identity?.account === account, "signal_account_not_local");
    aci(identity.aci);
    this.service.store.reconcileSelfIdentity(identity);
    this.authors.set(account, identity.aci);

    return identity;
  }

  deliverReply(reply) {
    try {
      this.service.acceptReply(reply);
    } catch {
      this.emit("fault", "signal_reply_rejected");
    }
  }

  drainReplies() {
    let routed = 0;
    for (const row of this.service.store.all("SELECT id FROM projects")) {
      routed += this.service.store.routePending(row.id);
    }
    if (routed) {
      this.service.changes.emit("change");
    }
  }

  start() {
    if (this.startPromise) {
      return this.startPromise;
    }
    clearTimeout(this.restartTimer);
    this.startPromise = this.startTransport().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  async startTransport() {
    requireValue(!this.stopping, "signal_stopped");
    requireValue(!this.rpc || this.rpc.closed, "signal_already_started");
    this.status = "starting";
    this.rpc = this.factory();
    const rpc = this.rpc;
    rpc.on("receive", (notification) => {
      const projects = this.service.store
        .all("SELECT data FROM projects")
        .map((row) => JSON.parse(row.data));

      const reply = decodeReply(notification, projects);
      if (!reply) {
        return;
      }
      // The private journal also holds fast sync echoes until the send receipt is reconciled.
      this.deliverReply(reply);
    });
    rpc.once("unavailable", () => {
      this.status = "unavailable";
      this.authors.clear();
      this.emit("fault", "signal_unavailable");
      if (!this.stopping && this.restartDelayMs !== null) {
        this.restartTimer = setTimeout(
          () => this.start().catch(() => {}),
          this.restartDelayMs,
        );
      }
    });
    try {
      const accounts = await rpc.call("listAccounts");
      for (const account of accounts) {
        await this.verifiedIdentity(account.number);
      }
      await rpc.call("subscribeReceive");
      this.status = "ready";
      this.emit("ready");
    } catch (error) {
      await rpc.close();
      throw error;
    }
  }

  async send({ account, groupId, message, images, signal }) {
    if (this.status !== "ready") {
      const error = new SignalError("signal_unavailable", true);
      error.retryWhenReady = true;
      throw error;
    }
    if (!this.authors.has(account)) {
      this.authors.set(account, (await this.verifiedIdentity(account)).aci);
    }
    const params = { account, groupId, message, notifySelf: true };
    if (images) {
      params.attachments = images.map(
        (png, index) =>
          `data:image/png;filename=screenshot-${index + 1}.png;base64,${png.toString("base64")}`,
      );
    }
    const result = await this.rpc.call("send", params, {
      signal,
      ...(images ? { timeoutMs: imageSendTimeoutMs } : {}),
    });

    if (
      !Number.isSafeInteger(result?.timestamp) ||
      result.timestamp <= 0 ||
      !Array.isArray(result.results)
    ) {
      throw new SignalError("signal_invalid_send_receipt");
    }
    const failures = result.results.filter((entry) => entry.type !== "SUCCESS");
    if (failures.length) {
      const definite =
        failures.length === result.results.length &&
        failures.every((entry) =>
          [
            "UNREGISTERED_FAILURE",
            "IDENTITY_FAILURE",
            "RATE_LIMIT_FAILURE",
            "INVALID_PRE_KEY_FAILURE",
          ].includes(entry.type),
        );

      throw new SignalError(
        definite ? "signal_send_rejected" : "signal_send_uncertain",
        definite,
      );
    }

    return {
      timestamp: String(result.timestamp),
      author: this.authors.get(account),
    };
  }

  async close() {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    this.status = "stopped";
    await this.rpc?.close();
  }
}
