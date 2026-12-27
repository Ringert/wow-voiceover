import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { startService, defaultStateDir } from "./service.mjs";
import { endpointFor, callIpc } from "./ipc.mjs";
import { requireValue } from "./contracts.mjs";

export const installRoot = "/opt/codex-signal-bridge";

export function connection(stateDir) {
  return {
    endpoint: endpointFor(stateDir),
    token: fs.readFileSync(path.join(stateDir, "ipc-token"), "utf8"),
  };
}

export async function ensureDaemon(
  stateDir,
  entrypoint = fileURLToPath(import.meta.url),
) {
  try {
    await callIpc({
      ...connection(stateDir),
      method: "health",
      timeoutMs: 300,
    });

    return;
  } catch {
    /* A missing daemon is handled by the explicit fallback below. */
  }
  requireValue(process.platform === "linux", "devcontainer_required");
  const child = spawn(
    process.execPath,
    [entrypoint, "serve", "--state-dir", stateDir],
    { detached: true, stdio: "ignore" },
  );

  child.unref();
  for (let i = 0; i < 100; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await callIpc({
        ...connection(stateDir),
        method: "health",
        timeoutMs: 100,
      });

      return;
    } catch {
      /* A missing daemon is handled by the explicit fallback below. */
    }
  }
  throw Error("optional_bridge_unavailable");
}

export async function run(argv = process.argv.slice(2), output = console.log) {
  const command = argv.shift() || "status";
  const flags = {};
  while (argv.length) {
    const key = argv.shift();
    requireValue(key.startsWith("--") && argv.length, "invalid_option");
    flags[key.slice(2)] = argv.shift();
  }
  const stateDir = path.resolve(flags["state-dir"] || defaultStateDir());
  if (command === "mcp") {
    const { serveMcp } = await import("./mcp.mjs");
    await serveMcp({ stateDir });

    return;
  }
  if (command === "status") {
    try {
      output(
        JSON.stringify({
          running: true,
          ...(await callIpc({
            ...connection(stateDir),
            method: "health",
            timeoutMs: 500,
          })),
        }),
      );
    } catch {
      output(JSON.stringify({ running: false, optional: true }));
    }

    return;
  }
  if (command === "start") {
    await ensureDaemon(stateDir);
    output("Optionaler lokaler Dienst bereit.");

    return;
  }
  if (["stop", "delivery-status", "delivery-resolve"].includes(command)) {
    const adminToken = fs.readFileSync(
      path.join(stateDir, "admin-token"),
      "utf8",
    );

    output(
      JSON.stringify(
        await callIpc({
          ...connection(stateDir),
          method: {
            stop: "admin_stop",
            "delivery-status": "admin_delivery_status",
            "delivery-resolve": "admin_delivery_resolve",
          }[command],
          params: {
            adminToken,
            transport: flags.transport,
            id: flags.id,
            action: flags.action,
            timestamp: flags.timestamp,
            author: flags.author,
            queueId: flags["queue-id"],
          },
        }),
      ),
    );

    return;
  }
  requireValue(
    command === "serve" && process.platform === "linux",
    "devcontainer_required",
  );
  const { SignalRpc, SignalTransport, localAccountIdentity } =
    await import("./signal.mjs");

  const { runtimeAdapters } = await import("./runtime.mjs");
  const { RuntimeMonitor } = await import("./monitor.mjs");
  const { Onboarding } = await import("./onboarding.mjs");
  const installed = JSON.parse(
    fs.readFileSync(`${installRoot}/installation.json`, "utf8"),
  );

  const adminToken = randomBytes(32).toString("hex");
  let transport,
    onboarding,
    timer,
    stopping = false;
  const running = await startService({
    stateDir,
    adminToken,
    onStop: () => stop(),
  });

  const instanceFile = path.join(stateDir, "instance-id");
  if (!fs.existsSync(instanceFile)) {
    fs.writeFileSync(instanceFile, randomBytes(16).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  }
  const runtimeHostId = fs.readFileSync(instanceFile, "utf8");
  fs.writeFileSync(path.join(stateDir, "admin-token"), adminToken, {
    mode: 0o600,
  });
  const factory = () =>
    new SignalRpc({
      command: installed.java,
      args: [
        "-cp",
        `${installed.signalLib}/*`,
        "org.asamk.signal.Main",
        "--config",
        path.join(stateDir, "signal-data"),
        "jsonRpc",
        "--receive-mode=manual",
      ],
      timeoutMs: 5000,
    });

  transport = new SignalTransport({
    factory,
    service: running.service,
    identityForAccount: (rpc, account) =>
      localAccountIdentity(path.join(stateDir, "signal-data"), rpc, account),
    restartDelayMs: 5000,
  });
  Object.assign(
    running.service.adapters,
    runtimeAdapters(running.service.store),
    {
      runtimeHostId: () => runtimeHostId,
      signalStatus: () => transport.status,
      sendSignal: transport.send.bind(transport),
    },
  );
  onboarding = new Onboarding({
    service: running.service,
    transport,
    stateDir,
  });
  running.service.adapters.restoreRalph = (params) =>
    onboarding.restoreRalph(params);
  running.service.adapters.setupSignalReadiness = (params) =>
    onboarding.setupSignalReadiness(params);
  running.service.adapters.ralphSignalReadiness = (params) =>
    onboarding.signalReadiness(params);
  running.service.adapters.connectRuntime = (params) => {
    requireValue(
      params.identity?.hostId === runtimeHostId &&
        params.identity.kind === "opencode" &&
        params.identity.platform === process.platform,
      "runtime_host_mismatch",
    );

    return onboarding.connect(params);
  };
  const monitor = new RuntimeMonitor(running.service.store);
  timer = setInterval(() => {
    monitor
      .poll()
      .catch(() => running.service.changes.emit("fault", "monitoring_failure"));
  }, 5000);
  timer.unref();

  async function stop() {
    if (stopping) {
      return;
    }
    stopping = true;
    clearInterval(timer);
    await monitor.close();
    await transport.close();
    await onboarding.close();
    await running.close();
  }

  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  run().catch(() => {
    console.error(
      "Optionaler Signalbetrieb nicht verfügbar; im Chat weiterarbeiten.",
    );
    process.exitCode = 1;
  });
}
