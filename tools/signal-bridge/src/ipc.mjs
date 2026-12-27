import net from "node:net";
import fs from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { BridgeError } from "./contracts.mjs";

export const MAX_FRAME_BYTES = 65536;

export function endpointFor(stateDir) {
  const hash = createHash("sha256").update(stateDir).digest("hex").slice(0, 24);

  return process.platform === "win32"
    ? `\\\\.\\pipe\\codex-signal-${hash}`
    : `${stateDir}/bridge.sock`;
}

function authorized(actual, expected) {
  if (typeof actual !== "string") {
    return false;
  }
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);

  return a.length === b.length && timingSafeEqual(a, b);
}

// One outstanding operation per connection. A new connection can wait without blocking other clients.
export async function listenIpc({
  endpoint,
  token,
  dispatch,
  maxFrameBytes = MAX_FRAME_BYTES,
  idleTimeoutMs = 65000,
}) {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    const abort = new AbortController();
    let buffer = Buffer.alloc(0);
    let busy = false;
    const stop = () => {
      abort.abort();
      sockets.delete(socket);
    };

    socket.once("close", stop);
    socket.on("error", () => socket.destroy());
    socket.setTimeout(idleTimeoutMs, () => socket.destroy());
    const reply = (result) => {
      if (socket.destroyed) {
        return;
      }
      const frame = Buffer.from(JSON.stringify(result) + "\n");
      if (frame.length > maxFrameBytes) {
        socket.destroy();

        return;
      }
      socket.write(frame, () => {
        busy = false;
        socket.resume();
      });
    };

    socket.on("data", (chunk) => {
      if (busy || buffer.length + chunk.length > maxFrameBytes) {
        socket.destroy();

        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      const newline = buffer.indexOf(10);
      if (newline < 0) {
        return;
      }
      if (newline !== buffer.length - 1) {
        socket.destroy();

        return;
      }
      const line = buffer.subarray(0, newline).toString("utf8");
      buffer = Buffer.alloc(0);
      let request;
      try {
        request = JSON.parse(line);
      } catch {
        socket.destroy();

        return;
      }
      if (!authorized(request?.token, token)) {
        socket.destroy();

        return;
      }
      if (
        request.v !== 1 ||
        typeof request.id !== "string" ||
        request.id.length > 100 ||
        typeof request.method !== "string" ||
        !request.params ||
        typeof request.params !== "object" ||
        Array.isArray(request.params)
      ) {
        reply({
          v: 1,
          id: typeof request.id === "string" ? request.id.slice(0, 100) : "",
          error: "invalid_request",
        });

        return;
      }
      busy = true;
      socket.pause();
      Promise.resolve()
        .then(() =>
          dispatch(request.method, request.params, { signal: abort.signal }),
        )
        .then((result) => reply({ v: 1, id: request.id, result }))
        .catch((error) =>
          reply({
            v: 1,
            id: request.id,
            error: error instanceof BridgeError ? error.code : "internal_error",
          }),
        );
    });
  });

  server.maxConnections = 128;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint, resolve);
  });
  if (process.platform !== "win32") {
    fs.chmodSync(endpoint, 0o600);
  }

  return {
    endpoint,
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export function callIpc({
  endpoint,
  token,
  method,
  params = {},
  timeoutMs = 65000,
  signal,
}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint);
    let buffer = Buffer.alloc(0);
    let settled = false;
    const finish = (error, result) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
      socket.destroy();
      if (error) {
        reject(error);
      } else {
        resolve(result);
      }
    };

    const aborted = () => finish(new BridgeError("aborted"));
    const timer = setTimeout(
      () => finish(new BridgeError("ipc_timeout")),
      timeoutMs,
    );

    signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) {
      aborted();

      return;
    }
    socket.on("error", () => finish(new BridgeError("ipc_unavailable")));
    socket.on("close", () => finish(new BridgeError("ipc_disconnected")));
    socket.once("connect", () => {
      const message = Buffer.from(
        JSON.stringify({ v: 1, id: "1", token, method, params }) + "\n",
      );

      if (message.length > MAX_FRAME_BYTES) {
        finish(new BridgeError("payload_too_large"));

        return;
      }
      socket.write(message);
    });
    socket.on("data", (chunk) => {
      if (buffer.length + chunk.length > MAX_FRAME_BYTES) {
        finish(new BridgeError("payload_too_large"));

        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      if (!buffer.includes(10)) {
        return;
      }
      try {
        const response = JSON.parse(buffer.toString("utf8").trim());
        if (response.v !== 1 || response.id !== "1") {
          throw new Error();
        }
        finish(
          response.error ? new BridgeError(response.error) : null,
          response.result,
        );
      } catch {
        finish(new BridgeError("invalid_response"));
      }
    });
  });
}
