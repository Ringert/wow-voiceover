import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { currentProfile, main } from "../ralph/cli.mjs";
import { createDelivery } from "../ralph/delivery.mjs";
import { stepEpic } from "../ralph/epic-engine.mjs";
import { checkIntegratedPull, mergeEpic } from "../ralph/epic-merge.mjs";
import { epicPolicy } from "../ralph/epic-policy.mjs";
import { applyFeedback } from "../ralph/epic-state.mjs";
import {
  activateSettings,
  deliveryOverride,
  effectiveConfig,
  profileHash,
  setHold,
  stageSettings,
} from "../ralph/settings.mjs";
import { control, Journal, receive } from "../ralph/state.mjs";
import { project } from "./fixtures/profiles-project.mjs";

const sessionID = "ses_main";
const projectID = "project";
const item = { kind: "epic", number: 12, id: "I12", title: "Notiz speichern" };

function fixture(
  t,
  {
    merge = "ralph",
    feedback = "required",
    external = false,
    initial = false,
  } = {},
) {
  const files = project(t, merge, feedback, external);
  const { info, head, integrated, original } = files;
  const { repo, directory, checkout } = info;
  const journal = new Journal(directory);
  t.after(() => journal.close());
  const read = () => journal.read();
  journal.initialize({
    repo,
    checkout,
    worktree: checkout,
    armedAt: 1,
    policy: original.policy,
    recovery: initial
      ? null
      : {
          active: {
            item,
            operation: "op",
            sessionID,
            phase: "working",
            handledReviewIds: [],
          },
        },
  });
  journal.edit((run) => {
    Object.assign(run, {
      sessionID,
      chatReady: true,
      chatProject: projectID,
      pushDevices: 0,
      workspaceReady: true,
    });
    Object.assign(run.epicLifecycle, {
      projectID,
      settings: original,
      communication: original.project.communication,
    });
  });
  const pr = {
    number: 24,
    html_url: `https://github.com/${repo}/pull/24`,
    head: { sha: head, ref: "feature/epic-12" },
    base: { ref: "dev" },
    merged: false,
    state: "open",
    draft: false,
    mergeable: true,
    mergeable_state: "clean",
  };
  const mergePull = () =>
    Object.assign(pr, {
      merged: true,
      state: "closed",
      merge_commit_sha: integrated,
      merged_at: "2026-01-02T03:04:05Z",
    });
  const calls = [];
  const api = {
    sessionMissing: () => false,
    checkChat: () => ({ projectID, pushDevices: 0 }),
    ensure: () => ({ sessionID, projectID }),
    inspect: () => ({ state: "idle" }),
    messages: () => ({ messages: [] }),
    announce: () => true,
    notify: async () => {},
  };
  const config = effectiveConfig(info, read());
  const gh = {
    preflight: async () => true,
    snapshot: async () => structuredClone(pr),
    review: async () => ({ state: "ready" }),
    merge: async (_item, pull, { reviewedHead }, stillCurrent) => {
      assert.equal(reviewedHead, head);
      return mergeEpic({
        pr: pull,
        policy: original.policy,
        method: "squash",
        root: `repos/${repo}`,
        readPull: gh.snapshot,
        readReview: gh.review,
        stillCurrent,
        gh: async (endpoint, args) => {
          assert.equal(endpoint, `repos/${repo}/pulls/24/merge`);
          assert.ok(args.includes(`sha=${head}`));
          calls.push("merge");
          mergePull();
          return { merged: true, sha: integrated };
        },
      });
    },
    verifyMerge: async (_item, pull) =>
      checkIntegratedPull(
        async (path) => {
          assert.equal(path, `repos/${repo}/compare/${integrated}...dev`);
          return {
            status: "identical",
            merge_base_commit: { sha: integrated },
          };
        },
        `repos/${repo}`,
        pull,
        { policy: original.policy },
      ),
    finish: async (_item, sha, current) => {
      assert.ok(current());
      assert.equal(sha, integrated);
      calls.push("finish");
    },
    completeAutomatic: async (active, result, current) => {
      assert.ok(current());
      assert.equal(result.acceptance.sha, active.completion.sha);
      calls.push("automatic");
    },
    recordBetaApproval: async (proof, current) => {
      assert.ok(current());
      assert.equal(proof.sha, integrated);
      calls.push("approval");
    },
  };
  const delivery = (deployment, targets) =>
    createDelivery({
      projectRoot: checkout,
      handoffRoot: join(directory, "handoffs"),
      deployment,
      integrationBranch: "dev",
      targets,
    });

  const deps = {
    now: Date.now,
    profile: original.profile,
    workspace: () => {},
    sessions: async () => api,
    epic: {
      config: { policy: original.policy },
      github: gh,
      currentProfile: () => currentProfile(info, original.project),
    },
    github: {
      verifyEpic: async () => true,
      select: async ({ completed }) => {
        assert.deepEqual(
          completed.map(({ number }) => number),
          [12],
        );
        return { ...item, number: 13, id: "I13" };
      },
    },
    delivery: delivery(config.deployment, original.policy.targets),
  };
  const step = () => stepEpic(journal, read(), deps);
  const stage = (next) =>
    journal.edit((run) =>
      stageSettings(run, next, run.epicLifecycle.settings.profile),
    );

  async function worker() {
    let result;
    await main(["tick"], {
      cwd: checkout,
      adapters: async (target, active, run) => {
        assert.equal(target.checkout, checkout);
        const policy = epicPolicy(repo, active.epicPolicy, active.deployment);
        const override = deliveryOverride(target, run);

        return {
          ...deps,
          profile: profileHash(active),
          delivery: delivery(
            override?.deployment ?? active.deployment,
            override?.policy.targets ?? policy.targets,
          ),
          epic: {
            ...deps.epic,
            config: { policy },
            deliveryOverride: override && {
              sha: override.sha,
              profile: override.profile,
              targets: override.policy.targets,
              valid: () =>
                currentProfile(target, override.project) === override.profile,
            },
            currentProfile: () => currentProfile(target, active.settings),
          },
        };
      },
      output: (line) => {
        result = JSON.parse(line);
      },
    });

    return result;
  }

  async function review() {
    await step();
    assert.match(read().active.dispatch.text, /code_reviewer/);
    assert.deepEqual(calls, []);
    receive(journal, {
      action: "progress",
      session: sessionID,
      operation: "op",
      receipt: "review",
      message: "Review abgeschlossen",
      review: [`24:${head}`],
    });
    await step();
    assert.equal(
      read().active.phase,
      merge === "owner" ? "owner-merge" : "merge",
    );
    assert.equal(read().active.mergeHead, head);
  }

  async function integrate() {
    await review();
    if (merge === "owner") {
      assert.equal(await step(), false);
      assert.deepEqual(calls, []);
      mergePull();
    } else {
      await step();
      assert.deepEqual(calls, ["merge"]);
      assert.equal(read().active.completion, undefined);
    }
    await step();
    assert.equal(read().active.phase, "deploy");
    assert.equal(read().active.completion.sha, integrated);
    assert.deepEqual(files.log("checks"), []);
  }

  return {
    ...files,
    read,
    journal,
    api,
    deps,
    step,
    stage,
    worker,
    review,
    integrate,
    calls,
  };
}

for (const merge of ["owner", "ralph"]) {
  for (const feedback of ["required", "continue"]) {
    test(`${merge} / ${feedback}: Review, Merge, lokale Abnahme und nächster Auftrag`, async (t) => {
      const { integrate, step, read, calls, journal, integrated, log } =
        fixture(t, { merge, feedback });
      await integrate();
      await step();
      assert.equal(read().lastDelivery.deployment.acceptance.sha, integrated);
      assert.equal(read().active, null);
      const expected = merge === "owner" ? [] : ["merge"];
      if (feedback === "required") {
        const { beta } = read().epicLifecycle;
        assert.equal(beta.sha, integrated);
        control(journal, "pause");
        control(journal, "resume");
        assert.equal(await step(), false);
        assert.deepEqual(read().epicLifecycle.beta, beta);
        assert.deepEqual(calls, [...expected, "finish"]);
        journal.edit((run) =>
          applyFeedback(run, {
            id: "msg_release",
            action: "approve",
            build: beta.build,
          }),
        );
        await step();
        assert.equal(read().epicLifecycle.approved.messageID, "msg_release");
        expected.push("finish", "approval");
      } else {
        assert.equal(read().epicLifecycle.acceptance.sha, integrated);
        assert.equal(read().epicLifecycle.approved, undefined);
        expected.push("automatic");
      }
      assert.equal(read().epicLifecycle.beta, null);
      await step();
      assert.equal(read().active.item.number, 13);
      assert.equal(read().active.sessionID, sessionID);
      assert.deepEqual(calls, expected);
      assert.deepEqual(log("checks"), [`epic:${integrated}`]);
      assert.equal(journal.completed().length, 1);
    });
  }
}

function replacement(f) {
  return f.commit({
    ...f.settings,
    ralph: { merge: "owner", feedback: "continue" },
    communication: { ...f.settings.communication, reminderMinutes: 45 },
    automation: [],
  });
}

test("Vormerkung während der Arbeit, Verwerfen erhält Widerrufe und Auftrag", async (t) => {
  const f = fixture(t, { external: true });
  const before = f.read();
  const next = replacement(f);
  assert.equal(f.stage(next), "pending");
  assert.equal(f.read().epicLifecycle.communication.reminderMinutes, 45);
  assert.equal(
    f.journal.edit((run) =>
      activateSettings(run, effectiveConfig(f.info, null, next.project)),
    ),
    false,
  );
  assert.deepEqual(f.read().epicLifecycle.settings, f.original);
  const result = await f.discard();
  assert.deepEqual(result.holds, { merge: true, delivery: true });
  const run = f.read();
  assert.equal(run.epicLifecycle.pendingSettings, undefined);
  assert.deepEqual(
    run.epicLifecycle.communication,
    before.epicLifecycle.communication,
  );
  assert.deepEqual(run.active, before.active);
  assert.equal(run.sessionID, before.sessionID);
});

function emptyBacklog(f) {
  f.journal.edit((run) => {
    const flow = run.epicLifecycle;
    delete flow.setupPending;
    flow.setupReady = {
      sha: f.original.sha,
      profile: f.original.profile,
      projectID,
      number: null,
    };
    flow.started = true;
    flow.idle = true;
  });
}

test("Erststart gesperrt, danach Wechsel im leeren Backlog und geprüfter Rückweg", async (t) => {
  const f = fixture(t, { initial: true, merge: "owner" });
  const next = replacement(f);
  assert.throws(() => f.stage(next), /Ausgangsstand/);
  assert.equal((await f.worker()).changed, false);
  emptyBacklog(f);
  assert.equal(f.stage(next), "ready");
  control(f.journal, "pause");
  assert.equal((await f.worker()).changed, false);
  assert.deepEqual(f.read().epicLifecycle.settings, f.original);
  control(f.journal, "resume");
  assert.equal((await f.worker()).changed, true);
  const flow = f.read().epicLifecycle;
  assert.deepEqual(flow.previousSettings, f.original);
  assert.deepEqual(flow.settings, next);
  assert.equal(flow.setupReady, undefined);
  assert.equal(flow.pendingSettings, undefined);
  const rollback = f.commit(flow.previousSettings.project);
  assert.equal(f.stage(rollback), "ready");
  assert.equal((await f.worker()).changed, true);
  assert.deepEqual(f.read().epicLifecycle.settings, rollback);
  assert.equal(f.read().sessionID, sessionID);
});

test("Adapterwechsel nach der Vormerkung verhindert die Aktivierung", async (t) => {
  const f = fixture(t, { initial: true });
  emptyBacklog(f);
  const next = f.commit({
    ...f.settings,
    automation: [
      {
        kind: "builds",
        name: "ios",
        branch: "dev",
        state: "active",
        trigger: "push",
        required: true,
      },
    ],
  });
  assert.equal(f.stage(next), "ready");
  f.setAdapter("other");

  assert.match((await f.worker()).error, /Vorgemerktes Profil/);
  const flow = f.read().epicLifecycle;
  assert.deepEqual(flow.settings, f.original);
  assert.deepEqual(flow.pendingSettings, next);
  assert.equal(flow.setupReady.sha, f.original.sha);
  assert.deepEqual(f.log("calls"), []);
});

test("Ein vorgemerkter automatischer Merge übernimmt keinen wartenden manuellen PR", async (t) => {
  const f = fixture(t, { merge: "owner" });
  await f.review();
  const next = f.commit({
    ...f.settings,
    ralph: { merge: "ralph", feedback: "continue" },
  });
  assert.equal(f.stage(next), "pending");
  control(f.journal, "pause");
  control(f.journal, "resume");

  assert.equal(await f.step(), false);
  const run = f.read();
  assert.equal(run.active.phase, "owner-merge");
  assert.equal(run.active.mergeHead, f.head);
  assert.deepEqual(run.epicLifecycle.settings, f.original);
  assert.deepEqual(f.calls, []);
});

test("Manuelle Testfreigabe bleibt trotz vorgemerkter Fortsetzung bestehen", async (t) => {
  const f = fixture(t, { merge: "owner" });
  await f.integrate();
  await f.step();
  const beta = f.read().epicLifecycle.beta;
  const next = replacement(f);
  assert.equal(f.stage(next), "pending");
  assert.equal(
    f.journal.edit((run) =>
      activateSettings(run, effectiveConfig(f.info, null, next.project)),
    ),
    false,
  );
  assert.equal(await f.step(), false);
  assert.deepEqual(f.read().epicLifecycle.beta, beta);
  f.journal.edit((run) =>
    applyFeedback(run, { id: "msg_ok", action: "approve", build: beta.build }),
  );
  await f.step();
  assert.equal(
    f.journal.edit((run) =>
      activateSettings(run, effectiveConfig(f.info, null, next.project)),
    ),
    true,
  );
  assert.deepEqual(f.read().epicLifecycle.settings, next);
  assert.equal(f.read().epicLifecycle.approved.messageID, "msg_ok");
});

test("Fehlgeschlagene lokale Abnahme sperrt Anbieter und automatische Fortsetzung", async (t) => {
  const f = fixture(t, { external: true, feedback: "continue" });
  await f.integrate();
  f.failAcceptance();
  await f.step();

  const run = f.read();
  assert.equal(run.active.phase, "diagnosis");
  assert.equal(run.active.completion.sha, f.integrated);
  assert.equal(run.lastDelivery, null);
  assert.deepEqual(f.calls, ["merge"]);
  assert.deepEqual(f.log("checks"), [`epic:${f.integrated}`]);
  assert.deepEqual(f.log("calls"), []);
});

test("Privater Zielwechsel sperrt das aktive Profil", async (t) => {
  const f = fixture(t, { external: true });
  await f.integrate();
  f.setAdapter("other");
  await assert.rejects(f.worker(), /Adapterprofil/);
  assert.equal(await f.step(), false);
  assert.deepEqual(f.log("calls"), []);
  assert.deepEqual(f.read().epicLifecycle.settings, f.original);
});

test("Fremde OpenCode-Sitzung ersetzt den gebundenen Chat nicht", async (t) => {
  const f = fixture(t);
  f.api.ensure = () => ({ projectID, sessionID: "ses_other" });
  assert.match((await f.worker()).error, /Sitzung/);
  assert.equal(f.read().sessionID, sessionID);
  assert.equal(f.read().chatReady, false);
  assert.deepEqual(f.calls, []);
});

test("Ein anderes OpenCode-Projekt stoppt die Aktivierung vor der Sitzungswahl", async (t) => {
  const f = fixture(t, { initial: true });
  emptyBacklog(f);
  const next = replacement(f);
  assert.equal(f.stage(next), "ready");
  f.api.checkChat = () => ({ projectID: "other", pushDevices: 0 });
  f.api.ensure = () => assert.fail("Unerwartete Sitzungswahl");

  assert.match((await f.worker()).error, /OpenCode-Projekt/);
  assert.equal(f.read().sessionID, sessionID);
  assert.deepEqual(f.read().epicLifecycle.settings, f.original);
  assert.deepEqual(f.read().epicLifecycle.pendingSettings, next);
});

test("Widerruf bei der letzten Prüfung verhindert den Merge-Aufruf", async (t) => {
  const f = fixture(t);
  await f.review();
  const next = replacement(f);
  f.api.inspect = ({ checkQuestions }) => {
    if (checkQuestions) {
      f.stage(next);
    }

    return { state: "idle" };
  };
  await f.step();
  assert.deepEqual(f.calls, []);
  assert.equal(f.read().epicLifecycle.holds.merge, true);
  await f.step();
  assert.equal(f.read().active.phase, "owner-merge");
  assert.deepEqual(f.calls, []);
});

test("Widerruf beim Anbieter-Lookup sperrt ensure; Wiederholung liefert nur einmal aus", async (t) => {
  const f = fixture(t, { external: true });
  await f.integrate();
  f.withdraw();
  assert.equal(await f.step(), false);
  assert.equal(f.read().epicLifecycle.holds.delivery, true);
  assert.equal(await f.step(), false);
  assert.deepEqual(
    f.log("calls").map((line) => line.split(" ")[0]),
    ["lookup"],
  );
  f.journal.edit((run) => setHold(run, "delivery", false));
  const gh = f.deps.epic.github;
  const finish = gh.finish;
  gh.finish = async () => {
    throw new Error("Ausfall nach Abgabe");
  };
  await assert.rejects(f.step(), /Ausfall nach Abgabe/);
  assert.equal(f.journal.completed().length, 0);
  gh.finish = finish;
  await f.step();
  assert.equal(f.journal.completed().length, 1);
  const { deployment } = f.read().lastDelivery;
  assert.deepEqual(
    f.log("calls"),
    ["lookup", "lookup", "ensure", "lookup"].map(
      (op) => `${op} ${deployment.key}`,
    ),
  );
  assert.deepEqual(f.log("checks"), [`epic:${f.integrated}`]);
  assert.equal(deployment.evidence[0].sha, f.integrated);
});

test("Lokaler Ersatz nach Widerruf erhält Merge-Revision und manuelle Freigabe", async (t) => {
  const f = fixture(t, { external: true });
  await f.integrate();
  const next = replacement(f);
  assert.equal(f.stage(next), "pending");
  assert.equal(f.read().epicLifecycle.holds.delivery, true);

  const result = await f.worker();
  assert.ifError(result.error);
  const run = f.read();
  assert.equal(run.lastDelivery.deliverySettings, next.sha);
  assert.equal(run.lastDelivery.deployment.acceptance.sha, f.integrated);
  assert.equal(run.epicLifecycle.beta.sha, f.integrated);
  assert.deepEqual(run.epicLifecycle.settings, f.original);
  assert.deepEqual(f.log("calls"), []);
  assert.deepEqual(f.log("checks"), [`epic:${f.integrated}`]);
});

test("Anderer Anbieter nach Abgabe: nur nachschlagen, keinen zweiten Auftrag anlegen", async (t) => {
  const f = fixture(t, { external: true });
  await f.integrate();
  f.deps.epic.github.finish = async () => {
    throw new Error("Ausfall nach Abgabe");
  };
  await assert.rejects(f.step(), /Ausfall nach Abgabe/);
  const { submission } = f.read().active;
  assert.equal(submission.profile, f.original.profile);
  const next = f.commit({
    ...f.settings,
    ralph: { ...f.settings.ralph, adapter: "alternate" },
  });
  assert.equal(f.stage(next), "pending");
  assert.equal((await f.worker()).changed, false);
  assert.deepEqual(f.log("calls"), [
    `lookup ${submission.key}`,
    `ensure ${submission.key}`,
  ]);

  f.journal.edit((run) => setHold(run, "delivery", false));
  const result = await f.worker();
  assert.ifError(result.error);
  assert.equal(f.read().active.phase, "diagnosis");
  assert.deepEqual(f.read().active.submission, submission);
  const calls = f.log("calls");
  assert.equal(calls.length, 3);
  assert.match(calls[2], /^lookup /);
  assert.notEqual(calls[2], calls[0]);
  assert.equal(f.journal.completed().length, 0);
  assert.deepEqual(f.log("checks"), [`epic:${f.integrated}`]);
});
