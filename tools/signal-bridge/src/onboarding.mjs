import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import QRCode from "qrcode";
import {
  readOriginalThread,
  connectOriginal,
  processIdentity,
  canWakeRalph,
} from "./runtime.mjs";
import { requireValue } from "./contracts.mjs";

function signalRoute({ projectId, groupId, account, allowedSenderAci }) {
  return createHash("sha256")
    .update(JSON.stringify([projectId, groupId, account, allowedSenderAci]))
    .digest("hex");
}

function projectName(remote) {
  let repository;
  try {
    const url = new URL(remote);
    repository = url.pathname;
  } catch {
    repository = remote.match(/^[^@\s]+@[^:\s]+:(.+)$/)?.[1];
  }
  requireValue(
    typeof repository === "string",
    "project_remote_name_unavailable",
  );
  const parts = repository
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/, "")
    .split("/");

  requireValue(
    parts.length === 2 && parts.every((part) => /^[A-Za-z0-9_.-]+$/.test(part)),
    "project_remote_name_unavailable",
  );

  return parts[1];
}

export class Onboarding {
  constructor({
    service,
    transport,
    stateDir,
    inspect = readOriginalThread,
    bind = connectOriginal,
    linkTimeoutMs = 120000,
  }) {
    Object.assign(this, {
      service,
      transport,
      stateDir,
      inspect,
      bind,
      linkTimeoutMs,
    });
    this.jobs = new Map();
    this.shared = null;
    service.store.db.exec(
      "CREATE TABLE IF NOT EXISTS onboarding_goals(id TEXT PRIMARY KEY,state TEXT NOT NULL,data TEXT NOT NULL)",
    );
    service.store.run(
      "UPDATE onboarding_goals SET state='degraded' WHERE state IN ('checking','link_pending')",
    );
    service.store.run(
      "UPDATE setup_operations SET state='degraded' WHERE id='onboarding:link' AND state IN ('checking','link_pending')",
    );
  }

  save(key, state, data) {
    this.service.store.run(
      "INSERT INTO onboarding_goals VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,data=excluded.data",
      key,
      state,
      JSON.stringify(data),
    );
  }

  response(key) {
    const row = this.service.store.get(
      "SELECT * FROM onboarding_goals WHERE id=?",
      key,
    );

    const data = JSON.parse(row.data);
    const status =
      row.state === "ready" && this.transport.status !== "ready"
        ? "degraded"
        : row.state;

    return {
      ...data,
      status,
      connected: status === "ready",
      optional: true,
      ...(status !== "ready"
        ? {
            fallback: "chat",
            reason:
              data.reason ||
              "Signal ist optional; die Arbeit im Chat fortsetzen.",
          }
        : {}),
    };
  }

  async connect({ identity, threadId }) {
    const original = await this.inspect(identity, threadId);
    if (original.ralphSource && !this.ralphProject(identity, original)) {
      return {
        status: "setup_required",
        optional: true,
        fallback: "chat",
        reason: "Signal zuerst im ursprünglichen Projektcheckout koppeln.",
      };
    }
    const key = JSON.stringify([threadId, original.goalId]);
    const saved = this.service.store.get(
      "SELECT * FROM onboarding_goals WHERE id=?",
      key,
    );

    if (saved) {
      const data = JSON.parse(saved.data);
      if (
        original.ralphSource &&
        saved.state === "degraded" &&
        !data.bindingId
      ) {
        const account = await this.account();
        requireValue(account, "linked_account_missing");
        await this.finish(key, identity, original, account, true);

        return this.response(key);
      }
      const recoveredBinding =
        saved.state === "degraded" &&
        data.bindingId &&
        this.transport.status === "ready";

      if (saved.state !== "ready" && !recoveredBinding) {
        return this.response(key);
      }
      try {
        requireValue(
          data.cwd === original.cwd && data.remote === original.remote,
          "onboarding_target_changed",
        );
        if (this.transport.status !== "ready") {
          const account = await this.account();
          requireValue(account, "linked_account_missing");
          await this.finish(key, identity, original, account, true);
        } else {
          const project = this.service.store
            .all("SELECT data FROM projects")
            .map((row) => JSON.parse(row.data))
            .find((p) =>
              p.checkouts.some(
                (c) =>
                  c.hostId === identity.hostId &&
                  c.cwd === original.cwd &&
                  c.remote === original.remote,
              ),
            );

          if (project && project.name !== projectName(original.remote)) {
            await this.finish(key, identity, original, project.account, true);

            return this.response(key);
          }
          const bound = await this.bind(this.service, identity, threadId);
          this.save(key, "ready", { ...bound, goalId: original.goalId });
        }
      } catch (error) {
        this.save(key, "degraded", {
          ...data,
          reason: error.code || "signal_optional_unavailable",
        });
      }

      return this.response(key);
    }
    this.save(key, "checking", { threadId, goalId: original.goalId });
    const job = this.prepare(key, identity, original)
      .catch((error) =>
        this.save(key, "degraded", {
          threadId,
          goalId: original.goalId,
          reason: error.code || "signal_optional_unavailable",
        }),
      )
      .finally(() => this.jobs.delete(key));

    this.jobs.set(key, job);
    await Promise.race([
      job,
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]);

    return this.response(key);
  }

  async account() {
    if (this.transport.status !== "ready") {
      if (!this.starting) {
        this.starting = this.transport.start().finally(() => {
          this.starting = null;
        });
      }
      await this.starting;
    }
    const accounts = await this.transport.rpc.call(
      "listAccounts",
      {},
      { timeoutMs: 3000 },
    );

    // Multiaccount is not silently routed. An installed single linked account is sufficient.
    requireValue(
      accounts.length <= 1,
      "multiple_accounts_require_local_resolution",
    );

    return accounts[0]?.number;
  }

  link() {
    if (this.shared) {
      return this.shared;
    }
    const store = this.service.store;
    const id = randomUUID();
    const expiresAt = Date.now() + this.linkTimeoutMs;
    store.run(
      "INSERT INTO setup_operations VALUES('onboarding:link','checking',?) ON CONFLICT(id) DO UPDATE SET state='checking',data=excluded.data",
      JSON.stringify({ sessionId: id, expiresAt }),
    );
    const initial = (async () => {
      const { deviceLinkUri } = await this.transport.rpc.call(
        "startLink",
        {},
        { timeoutMs: 3000 },
      );

      requireValue(
        deviceLinkUri?.startsWith("sgnl://linkdevice?"),
        "invalid_link_uri",
      );
      const qrPath = path.join(this.stateDir, `link-${id}.png`);
      await QRCode.toFile(qrPath, deviceLinkUri, { width: 400 });
      fs.chmodSync(qrPath, 0o600);
      const info = { sessionId: id, qrPath, expiresAt };
      store.run(
        "UPDATE setup_operations SET state='link_pending',data=? WHERE id='onboarding:link'",
        JSON.stringify(info),
      );

      return { info, deviceLinkUri };
    })();

    const finished = initial
      .then(async ({ info, deviceLinkUri }) => {
        try {
          await this.transport.rpc.call(
            "finishLink",
            { deviceLinkUri, deviceName: "OpenCode Dev Container" },
            { timeoutMs: Math.max(1, expiresAt - Date.now()) },
          );
          const account = await this.account();
          requireValue(account, "linked_account_missing");
          await this.transport.verifiedIdentity(account);
          store.run(
            "UPDATE setup_operations SET state='ready' WHERE id='onboarding:link'",
          );

          return account;
        } finally {
          if (fs.existsSync(info.qrPath)) {
            fs.unlinkSync(info.qrPath);
          }
        }
      })
      .catch(async (error) => {
        store.run(
          "UPDATE setup_operations SET state='degraded' WHERE id='onboarding:link'",
        );
        await this.transport.rpc.close?.();
        this.transport.status = "unavailable";
        this.shared = null;
        throw error;
      });

    finished.catch(() => {});
    this.shared = { initial, finished };

    return this.shared;
  }

  async prepare(key, identity, original) {
    let account = await this.account();
    if (!account) {
      requireValue(!original.ralphSource, "linked_account_missing");
      const link = this.link();
      const { info } = await link.initial;
      this.save(key, "link_pending", {
        threadId: original.threadId,
        goalId: original.goalId,
        ...info,
        reason:
          "Optional den QR-Code mit Signal scannen. Nicht auf den Scan warten; im Chat weiterarbeiten.",
      });
      account = await link.finished;
    }
    const finish = (this.registration || Promise.resolve())
      .catch(() => {})
      .then(() => this.finish(key, identity, original, account));

    this.registration = finish;
    await finish;
  }

  ralphProject(identity, original) {
    const projects = this.service.store
      .all("SELECT data FROM projects")
      .map((row) => JSON.parse(row.data))
      .filter((p) =>
        p.checkouts.some(
          (c) =>
            c.hostId === identity.hostId &&
            c.platform === identity.platform &&
            c.cwd === original.ralphSource &&
            c.remote === original.remote,
        ),
      );

    requireValue(projects.length <= 1, "project_ambiguous");

    return projects[0];
  }

  async restoreRalph({ bindingId, pid }) {
    const store = this.service.store;
    requireValue(
      store.get("SELECT 1 FROM ralph_bindings WHERE binding_id=?", bindingId),
      "ralph_binding_missing",
    );
    const { binding, runtime, project } = store.context(bindingId);
    const process = processIdentity(pid);
    requireValue(
      binding.active &&
        process &&
        runtime.hostId === this.service.adapters.runtimeHostId(),
      "ralph_binding_changed",
    );
    const identity = { ...runtime, ...process };
    const original = await this.inspect(identity, binding.thread_id);
    requireValue(
      original.ralphSource &&
        original.bindingFingerprint === binding.goal &&
        this.ralphProject(identity, original)?.projectId === project.projectId,
      "ralph_binding_changed",
    );
    canWakeRalph(original);
    if (
      this.transport.status === "ready" &&
      runtime.pid === pid &&
      runtime.startedAt === identity.startedAt
    ) {
      return { state: "ready" };
    }
    await this.requireRalphGroup(project);
    const bound = await this.bind(this.service, identity, binding.thread_id);
    requireValue(bound.bindingId === bindingId, "ralph_binding_changed");

    return { state: "ready" };
  }

  async requireRalphGroup(project) {
    const account = await this.account();
    requireValue(
      account === project.account &&
        (await this.transport.verifiedIdentity(account)).aci ===
          project.allowedSenderAci,
      "registered_signal_identity_changed",
    );
    const groups = await this.transport.rpc.call("listGroups", { account });
    requireValue(
      groups.some(
        (g) => g.id === project.groupId && g.isMember && !g.isBlocked,
      ),
      "project_group_unavailable",
    );
  }

  async setupSignalReadiness({ directory, remote }) {
    const identity = {
      hostId: this.service.adapters.runtimeHostId(),
      platform: process.platform,
    };

    const project = this.ralphProject(identity, {
      ralphSource: directory,
      remote,
    });

    requireValue(project, "project_setup_required");
    await this.requireRalphGroup(project);

    return { route: signalRoute(project) };
  }

  async signalReadiness({ pid, directory, sourceDirectory, sessionID }) {
    const native = processIdentity(pid);
    requireValue(native, "original_process_unavailable");
    const identity = {
      ...native,
      hostId: this.service.adapters.runtimeHostId(),
      platform: process.platform,
      kind: "opencode",
      cwd: directory,
    };

    const original = await this.inspect(identity, sessionID);
    requireValue(
      original.ralphSource && original.ralphSource === sourceDirectory,
      "ralph_binding_changed",
    );
    const run = canWakeRalph(original);
    const project = this.ralphProject(identity, original);
    if (!project) {
      return { state: "unpaired" };
    }
    const ready = run.epicLifecycle?.setupReady;
    const firstRun = ready?.start === "terminal";
    if (firstRun) {
      requireValue(
        run.epicLifecycle.started &&
          ready.signalRoute === signalRoute(project) &&
          directory === sourceDirectory,
        "ralph_binding_changed",
      );
    }
    await this.requireRalphGroup(project);
    const bound = this.service.store.get(
      "SELECT b.id FROM bindings b JOIN ralph_bindings r ON b.id=r.binding_id WHERE b.active=1 AND b.project_id=? AND b.thread_id=? AND b.cwd=? AND b.goal=?",
      project.projectId,
      sessionID,
      directory,
      original.bindingFingerprint,
    );

    if (!bound && run.checkoutMove?.recovery) {
      // Reuse only the verified route from the journal, without a model turn.
      const restored = await this.bind(this.service, identity, sessionID);
      requireValue(
        restored.bindingId === run.checkoutMove.bindingId,
        "ralph_binding_changed",
      );

      return { state: "bound" };
    }
    if (!bound && firstRun) {
      // Only bind the exact group checked during setup, without a model turn.
      requireValue(
        !run.checkoutMove && !original.goalStatus,
        "ralph_binding_changed",
      );
      const result = await this.bind(this.service, identity, sessionID);
      requireValue(
        result.projectId === project.projectId,
        "ralph_binding_changed",
      );

      return { state: "bound" };
    }

    return { state: bound ? "bound" : "source_ready" };
  }

  async finish(key, identity, original, account, existingOnly = false) {
    const current = await this.inspect(identity, original.threadId);
    requireValue(
      current.cwd === original.cwd && current.remote === original.remote,
      "onboarding_goal_changed",
    );
    const sender = (await this.transport.verifiedIdentity(account)).aci;
    const store = this.service.store;
    let project = store
      .all("SELECT data FROM projects")
      .map((row) => JSON.parse(row.data))
      .find((p) =>
        p.checkouts.some(
          (c) =>
            c.hostId === identity.hostId &&
            c.cwd === current.cwd &&
            c.remote === current.remote,
        ),
      );
    if (current.ralphSource) {
      const source = this.ralphProject(identity, current);
      requireValue(
        source && (!project || project.projectId === source.projectId),
        "registered_project_mismatch",
      );
      if (!project) {
        project = {
          ...source,
          checkouts: [
            ...source.checkouts,
            {
              hostId: identity.hostId,
              platform: identity.platform,
              cwd: current.cwd,
              remote: current.remote,
            },
          ],
        };
      }
    }
    requireValue(project || !existingOnly, "registered_project_missing");
    if (!project) {
      const operationId = `onboarding:project:${JSON.stringify([identity.hostId, current.cwd, current.remote])}`;
      let operation = store.get(
        "SELECT * FROM setup_operations WHERE id=?",
        operationId,
      );
      if (!operation) {
        const projectId = randomUUID();
        store.run(
          "INSERT INTO setup_operations VALUES(?,?,?)",
          operationId,
          "creating",
          JSON.stringify({ projectId, account }),
        );
        try {
          const group = await this.transport.rpc.call("updateGroup", {
            account,
            name: projectName(current.remote),
            member: [account],
          });

          requireValue(group?.groupId, "group_creation_uncertain");
          store.run(
            "UPDATE setup_operations SET state='complete',data=? WHERE id=?",
            JSON.stringify({ projectId, account, groupId: group.groupId }),
            operationId,
          );
        } catch (error) {
          store.run(
            "UPDATE setup_operations SET state='uncertain' WHERE id=?",
            operationId,
          );
          throw error;
        }
        operation = store.get(
          "SELECT * FROM setup_operations WHERE id=?",
          operationId,
        );
      }
      requireValue(
        operation.state === "complete",
        "group_creation_requires_reconciliation",
      );
      const data = JSON.parse(operation.data);
      project = {
        projectId: data.projectId,
        name: projectName(current.remote),
        account,
        groupId: data.groupId,
        allowedSenderAci: sender,
        checkouts: [
          {
            hostId: identity.hostId,
            platform: identity.platform,
            cwd: current.cwd,
            remote: current.remote,
          },
        ],
      };
    }
    requireValue(
      project.account === account && project.allowedSenderAci === sender,
      "registered_signal_identity_changed",
    );
    const groups = await this.transport.rpc.call("listGroups", { account });
    const group = groups.find(
      (g) => g.id === project.groupId && g.isMember && !g.isBlocked,
    );

    requireValue(group, "project_group_unavailable");
    const name = projectName(current.remote);
    requireValue(
      !store
        .all("SELECT data FROM projects WHERE id<>?", project.projectId)
        .map((row) => JSON.parse(row.data))
        .some((p) => p.groupId === project.groupId),
      "project_group_ambiguous",
    );
    if (group.name !== name) {
      await this.transport.rpc.call("updateGroup", {
        account,
        groupId: project.groupId,
        name,
      });
      const renamed = await this.transport.rpc.call("listGroups", { account });
      requireValue(
        renamed.some(
          (g) =>
            g.id === project.groupId &&
            g.name === name &&
            g.isMember &&
            !g.isBlocked,
        ),
        "project_group_rename_unconfirmed",
      );
    }
    project = { ...project, name };
    store.registerProject(project);
    const bound = await this.bind(this.service, identity, current.threadId);
    this.save(key, "ready", { ...bound, goalId: original.goalId });
  }

  async close() {
    await Promise.allSettled([...this.jobs.values()]);
  }
}
