import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import plugin from "../../.opencode/plugins/ralph/index.js";
import {
  chatControl,
  intakeChat,
  mergeReminder,
  publishNotice,
  queueNotice,
  reconcileQuestions,
} from "../communication/chat.mjs";
import {
  currentNotice,
  messageKey,
  notificationAllowed,
  pendingForm,
  routeFor,
  storeAnswer,
} from "../communication/context.mjs";
import { bindResponse } from "../ralph/epic-engine.mjs";
import { tick } from "../ralph/engine.mjs";
import { newBeta } from "../ralph/epic-state.mjs";
import { admittedInput, readMessages } from "../ralph/session.mjs";
import { setHold } from "../ralph/settings.mjs";
import { control, Journal } from "../ralph/state.mjs";

const repo = "example/app";
const sessionID = "ses_test";
const sha = "b".repeat(40);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ralph-chat-"));
  const journal = new Journal(dir);
  t.after(() => {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let time = 1_000_000;
  const now = () => time;
  const calls = [];
  journal.initialize({ repo, worktree: dir, checkout: dir, armedAt: 1 });
  journal.edit((fresh) => {
    Object.assign(fresh, { sessionID, chatReady: true, workspaceReady: true });
    Object.assign(fresh.epicLifecycle, {
      started: true,
      setupPending: false,
      communication: {
        reminderMinutes: 1,
        notifications: ["test", "decision", "blocked"],
      },
      policy: { feedback: "required" },
      beta: {
        ...newBeta({ issue: 1, sha, build: "dev-001", localTest: "Öffnen" }),
        operation: "op",
        mergedAt: time - 1000,
      },
    });
  });
  const read = () => journal.read();
  const api = {
    classify: () => assert.fail("Unerwartete Einordnung"),
    inspect: () => ({ state: "idle" }),
    form: (_, form) => ({ ...form, state: { status: "pending" } }),
    closeForm: (_, id) => calls.push(["close", id]),
    notify: async (_, id, event, clear) =>
      calls.push([clear ? "clear" : event, id]),
    announce: (_, notice) => {
      calls.push(["announce", notice.messageKey]);
      return true;
    },
  };
  const sync = () => reconcileQuestions(journal, read(), api, now);
  const publish = () => publishNotice(journal, read(), api, now);
  const user = (text, id = "msg_" + ++time) => ({
    ...routeFor(read()),
    id,
    text,
    timestamp: time,
    receivedAt: time,
  });
  const intake = (...messages) =>
    intakeChat(
      journal,
      read(),
      {
        ...api,
        messages: () => ({
          messages: [...messages],
          latest: messages.at(-1)?.id,
        }),
      },
      { bindResponse },
      now,
    );
  const reply = (form, text = "Passt, weiter") =>
    storeAnswer(
      journal,
      sessionID,
      form.id,
      {
        ...form,
        state: { status: "answered", answer: { answer: text } },
      },
      now(),
    );
  return {
    journal,
    calls,
    read,
    api,
    sync,
    publish,
    user,
    intake,
    reply,
    now,
    advance: (ms) => (time += ms),
  };
}

test("Nur zugestellte Nutzernachrichten im ursprünglichen Hauptchat zählen, auch über Seitengrenzen", async () => {
  const make = (n) => ({
    type: "user",
    id: `msg_${n}`,
    text: "Pause",
    time: { created: n },
    metadata: {
      ralphInput: { sessionID, repo, at: n, mode: "running", epoch: 1 },
    },
  });
  const internal = make(4);
  internal.metadata.ralphInternal = true;
  const request = make(5);
  request.id = `msg_${"a".repeat(64)}`;
  const synthetic = { ...make(6), type: "synthetic" };
  const other = make(7);
  other.metadata.ralphInput.sessionID = "ses_other";
  for (const msg of [
    internal,
    request,
    synthetic,
    other,
    make(0),
    { ...make(1), metadata: {} },
  ])
    assert.equal(admittedInput(msg, repo, sessionID, 1), null);
  const pages = [];
  const client = {
    message: {
      list: ({ cursor }) => {
        pages.push(cursor);
        return cursor
          ? { data: [make(2), make(1), make(0)] }
          : {
              data: [other, synthetic, request, internal, make(3)],
              cursor: { next: "two" },
            };
      },
    },
  };
  const result = await readMessages(client, {
    sessionID,
    repo,
    since: 0,
    after: "msg_1",
  });
  assert.deepEqual(
    result.messages.map((msg) => msg.id),
    ["msg_2", "msg_3"],
  );
  assert.equal(result.latest, "msg_7");
  assert.deepEqual(pages, [undefined, "two"]);
});

test("Pause entwertet offene Karten und zurückgehaltene Freigaben, der Teststand bleibt erhalten", async (t) => {
  const f = fixture(t);
  const initial = pendingForm(f.read());
  assert.equal(f.reply(initial), false, "Die Karte wurde noch nicht angelegt");
  await f.sync();
  const old = f.user("Passt, weiter");
  control(f.journal, "pause");
  const during = f.user("Test freigegeben");
  assert.equal(f.reply(initial), false);
  assert.equal(pendingForm(f.read()), null);
  await f.sync();
  assert.deepEqual(f.calls[0], ["close", initial.id]);
  assert.equal(f.calls[1][0], "clear");
  await f.intake(f.user("Hebe die Pause auf."));
  assert.equal(f.read().mode, "running");
  await f.intake(old, during);
  const next = pendingForm(f.read());
  assert.notEqual(next.id, initial.id);
  await f.sync();
  assert.equal(f.reply(initial), false);
  assert.equal(f.read().epicLifecycle.beta.approvalId, undefined);
  assert.equal(f.reply(next), true);
  assert.equal(f.reply(next), false);
  await f.intake();
  control(f.journal, "pause");
  control(f.journal, "resume");
  assert.equal(f.read().epicLifecycle.beta.approvalId, next.id);
  assert.equal(f.read().epicLifecycle.beta.sha, sha);
});

test("Stopp und Pause haben Vorrang bei ausgefallenem Modell, eine alte Antwort erteilt keine Freigabe", async (t) => {
  for (const [command, mode] of [
    ["Mach bitte eine Pause.", "paused"],
    ["Stopp die Arbeit.", "stopped"],
  ]) {
    const f = fixture(t);
    await f.sync();
    assert.ok(f.reply(pendingForm(f.read())));
    await f.intake(f.user("Ein unklarer Hinweis"), f.user(command));
    assert.equal(f.read().mode, mode);
    assert.equal(f.read().epicLifecycle.beta.approvalId, undefined);
    f.journal.edit((run) => {
      run.control = null;
    });
    control(f.journal, "resume");
    await f.intake();
    assert.equal(f.read().epicLifecycle.beta.approvalId, undefined);
    assert.ok(pendingForm(f.read()));
  }
});

test("Widerruf während einer Pause bleibt wirksam; Weiter allein schließt keinen Test ab", async (t) => {
  const f = fixture(t);
  const approve = f.user("Test freigegeben");
  await f.intake(approve);
  assert.equal(f.read().epicLifecycle.beta.approvalId, approve.id);
  await f.intake(f.user("Pause"));
  await f.intake(f.user("Freigabe widerrufen"));
  await f.intake(f.user("Weiter"));
  await f.intake(approve, f.user("Weiter"));
  assert.equal(f.read().mode, "running");
  assert.equal(f.read().epicLifecycle.beta.approvalId, undefined);
  assert.equal(f.read().epicLifecycle.beta.hold, true);
  assert.equal(pendingForm(f.read()), null);
  assert.equal(chatControl("Bitte weiter, wenn alle Tests grün sind."), null);
});

test("Der dokumentierte Widerruf wirkt ohne Modell in Pause und Stopp, auch beim laufenden Testbuild", async (t) => {
  for (const command of ["pause", "stop"]) {
    for (const building of [false, true]) {
      const f = fixture(t);
      if (building)
        f.journal.edit((run) => {
          const { mergedAt, operation } = run.epicLifecycle.beta;
          run.epicLifecycle.beta = null;
          run.active = {
            item: { number: 1 },
            phase: "deploy",
            operation,
            completion: { sha, mergedAt },
          };
        });
      const round = () =>
        f.read().active?.testResponse ?? f.read().epicLifecycle.beta;
      const yes = f.user("Test freigegeben");
      await f.intake(yes);
      assert.equal(round().approvalId, yes.id);
      control(f.journal, command);
      f.journal.edit((run) => {
        run.control = null;
      });
      const no = f.user("Warte noch, ich teste weiter.");
      const old = f.user(no.text);
      old.target.operation = "anderer-auftrag";
      await f.intake(old);
      assert.equal(round().approvalId, yes.id);
      await f.intake(no);
      assert.equal(round().approvalId, undefined);
      assert.equal(round().hold, true);
      assert.equal(
        f.journal.db
          .prepare("SELECT action FROM chat_receipts WHERE id=?")
          .get(no.id).action,
        "hold",
      );
      control(f.journal, "resume");
      await f.intake(yes, no);
      assert.equal(round().hold, true);
      assert.equal(round().sha, sha);
    }
  }
});

test("Während der Pause kann Freitext eine Freigabe zurücknehmen, aber weder erteilen noch Arbeit starten", async (t) => {
  const f = fixture(t);
  const approved = f.user("Passt, weiter");
  await f.intake(approved);
  control(f.journal, "pause");
  for (const action of ["approve", "feedback-approve", "fix", "chat"]) {
    f.api.classify = () => action;
    await f.intake(f.user("Bitte mit dem nächsten Epic weiter"));
    const round = f.read().epicLifecycle.beta;
    assert.equal(round.approvalId, approved.id);
    assert.deepEqual(round.feedback, []);
  }
  f.api.classify = () => "feedback-hold";
  const no = f.user("Speichern hängt. Ich nehme die Freigabe zurück.");
  await f.intake(no, no);
  const round = f.read().epicLifecycle.beta;
  assert.equal(f.read().mode, "paused");
  assert.equal(round.hold, true);
  assert.equal(round.approvalId, undefined);
  assert.deepEqual(round.feedback, [{ id: no.id, text: no.text }]);
  assert.equal(round.phase, "waiting");
});

test("Setup-Sperren erhalten Steuerbefehle; ein früherer Laufabschnitt darf sie nicht nachholen", async (t) => {
  for (const [command, expected] of [
    ["Pause", "paused"],
    ["Stopp die Arbeit.", "stopped"],
  ]) {
    const f = fixture(t);
    const unclear = f.user("Ein unklarer Hinweis");
    const interrupt = f.user(command);
    const outdated = f.user(command);
    f.journal.edit((run) => setHold(run, "delivery", true));
    await f.intake(unclear, interrupt);
    assert.equal(f.read().mode, expected);
    assert.equal(f.read().epicLifecycle.holds.delivery, true);
    f.journal.edit((run) => {
      run.control = null;
    });
    const resume = f.user("Fortsetzen");
    const staleResume = f.user("Weiter");
    f.journal.edit((run) => setHold(run, "merge", true));
    await f.intake(resume);
    assert.equal(f.read().mode, "running");
    await f.intake(interrupt, outdated);
    assert.equal(f.read().mode, "running");
    control(f.journal, expected === "paused" ? "pause" : "stop");
    f.journal.edit((run) => {
      run.control = null;
    });
    await f.intake(staleResume);
    assert.equal(f.read().mode, expected);
  }
});

test("Stopp hat Vorrang vor einer noch ungelesenen Pause", async (t) => {
  const f = fixture(t);
  await f.intake(f.user("Pause"), f.user("Stopp"));
  assert.equal(f.read().mode, "stopped");
  assert.equal(f.read().control.command, "stop");
});

test("Jede Freigabe gehört zu genau einem Test, auch bei Modellfehlern und zwischenzeitlichem Wechsel", async (t) => {
  const f = fixture(t);
  f.api.classify = async () => "approve";
  for (const text of [
    "Status?",
    "Soll ich den Test freigeben?",
    "Nicht weiter!",
    "Wenn das passt, weiter",
    "„Freigegeben“",
    "Sieht gut aus",
  ])
    await f.intake(f.user(text));
  for (const field of ["build", "sha", "operation", "issue"]) {
    const msg = f.user("Passt, weiter");
    msg.target[field] = "anderer Stand";
    await f.intake(msg);
  }
  const stale = f.user("Test freigegeben");
  stale.timestamp = 1;
  await f.intake(stale);
  assert.equal(f.read().epicLifecycle.beta.approvalId, undefined);
  f.api.classify = () => {
    control(f.journal, "pause");
    return "approve";
  };
  await f.intake(f.user("Bitte mit dem nächsten Epic weiter"));
  assert.equal(f.read().epicLifecycle.beta.approvalId, undefined);
  assert.equal(f.read().mode, "paused");
});

test("Erinnerungen richten sich nach Intervall und Ereignis, unabhängige Sperren erhalten die Karte", async (t) => {
  const f = fixture(t);
  await f.sync();
  const id = pendingForm(f.read()).id;
  f.journal.edit((fresh) => setHold(fresh, "merge", true));
  assert.equal(pendingForm(f.read()).id, id);
  f.advance(59_999);
  await f.sync();
  assert.deepEqual(f.calls, []);
  f.advance(1);
  await f.sync();
  await f.sync();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0], "test");
  f.journal.edit((run) => {
    run.epicLifecycle.communication.notifications = [];
  });
  f.advance(60_000);
  await f.sync();
  assert.equal(f.calls.length, 1);
  f.journal.edit((run) => {
    run.epicLifecycle.communication = {
      notifications: ["test"],
      reminderMinutes: 0,
    };
  });
  await f.sync();
  assert.equal(f.calls.length, 1);
});

test("Beide Zustellwege prüfen rundengenau Kategorie, Wartezeit, Pause, Stopp und Antwort", async (t) => {
  const f = fixture(t);
  await f.sync();
  const { id: formID, lastAt } = f.read().chatForm;
  const request = { formID, event: "test", id: messageKey(formID) };
  const check = (input = request) =>
    notificationAllowed(f.read(), input, null, f.now());
  assert.equal(check(), true);
  assert.equal(check({ ...request, id: messageKey("other") }), false);
  assert.equal(check({ ...request, event: "decision" }), false);
  const reminder = { ...request, reminder: lastAt };
  assert.equal(check(reminder), false);
  f.advance(60_000);
  assert.equal(check(reminder), true);
  assert.equal(check({ ...reminder, reminder: lastAt - 1 }), false);
  for (const change of [
    (run) => {
      run.mode = "paused";
    },
    (run) => {
      run.mode = "stopped";
    },
    (run) => {
      run.control = { command: "stop" };
    },
    (run) => {
      run.chatReady = false;
    },
    (run) => {
      run.epicLifecycle.communication.notifications = [];
    },
    (run) => {
      run.epicLifecycle.beta.operation = "other";
    },
    (run) => {
      run.epicLifecycle.beta.approvalId = "other";
    },
    (run) => {
      run.epicLifecycle.beta.lastForm = formID;
    },
    (run) => {
      run.epicLifecycle.beta.hold = true;
    },
    (run) => {
      run.decisionBarrier = 8;
    },
  ]) {
    const run = f.read();
    change(run);
    assert.equal(notificationAllowed(run, request), false);
    assert.equal(notificationAllowed(run, reminder, null, f.now()), false);
  }
  f.reply(pendingForm(f.read()));
  assert.equal(check(), false);
  assert.equal(check(reminder), false);
});

test("Eine fehlgeschlagene Erinnerung behält die Versandkennung bis beide Wege fertig sind", async (t) => {
  const f = fixture(t);
  f.api.notifyCard = async () => "accepted";
  await f.sync();
  await f.sync();
  const original = f.read().chatForm;
  const sent = [];
  f.api.notify = async (_, id, event, clear, details) => {
    sent.push({ id, event, clear, details });
    if (sent.length === 1) throw new Error("offline");
    return "accepted";
  };
  f.advance(60_000);
  await f.sync();
  assert.equal(f.read().chatForm.lastAt, original.lastAt);
  f.advance(9999);
  await f.sync();
  assert.equal(sent.length, 1);
  f.advance(1);
  await f.sync();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(sent[1].details, {
    formID: original.id,
    reminder: original.lastAt,
  });
  assert.equal(f.read().chatForm.lastAt, f.now());
  assert.equal(f.read().chatForm.retryAt, undefined);
  f.advance(60_000);
  await f.sync();
  assert.notEqual(sent[2].details.reminder, original.lastAt);
});

test("Ungewisser Push bleibt sichtbar, der nächste Termin für den offenen Merge bleibt erhalten", async (t) => {
  const f = fixture(t);
  f.journal.edit((run) => {
    delete run.epicLifecycle.beta;
    run.epicLifecycle.communication.notifications.push("merge");
    run.active = { operation: "op", phase: "owner-merge", mergeHead: sha };
    queueNotice(f.journal, run, "merge-1", "Merge?", f.now, "merge");
  });
  const attempts = [];
  f.api.notify = async (_, id, event, clear, details) => {
    attempts.push(details?.reminder);
    return "uncertain";
  };
  const first = f.now();
  await f.publish();
  assert.equal(f.read().lastNotification.state, "uncertain");
  assert.equal(f.read().pendingNotifications, 0);
  assert.equal(f.read().mergeReminder.lastAt, first);
  f.advance(60_000);
  await f.publish();
  for (let i = 0; i < 2; i++)
    await mergeReminder(f.journal, f.read(), f.api, f.now, true);
  assert.deepEqual(attempts, [undefined, first]);
  assert.equal(f.read().mergeReminder.lastAt, f.now());
  assert.equal(f.read().mergeReminder.delivery, "uncertain");
});

test("Bei gleichem PR-Head gilt eine Erinnerung nur für den laufenden Auftrag und Öffnungszyklus", async (t) => {
  const f = fixture(t);
  const id = f.journal.edit((run) => {
    delete run.epicLifecycle.beta;
    run.epicLifecycle.communication.notifications.push("merge");
    run.active = { operation: "op", phase: "owner-merge", mergeHead: sha };
    return queueNotice(f.journal, run, "merge-1", "Merge?", f.now, "merge");
  });
  const notice = f.journal.dueNotice(f.now());
  const allowed = (run, extra = {}) =>
    notificationAllowed(run, { id, event: "merge", ...extra }, notice, f.now());
  assert.equal(allowed(f.read()), false);
  await f.publish();
  notice.admitted = true;
  assert.equal(allowed(f.read()), true);
  const time = f.read().mergeReminder.lastAt;
  f.advance(60_000);
  assert.equal(allowed(f.read(), { reminder: time }), true);
  const sent = [];
  f.api.notify = async (_, key, event, clear, details) => {
    sent.push({ key, event, clear, details });
    if (sent.length === 1) throw new Error("offline");
  };
  const remind = () => mergeReminder(f.journal, f.read(), f.api, f.now, true);
  await remind();
  await remind();
  assert.equal(sent.length, 1);
  f.advance(10_000);
  await remind();
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(allowed(f.read(), { reminder: time }), false);
  const reminder = f.now();
  f.advance(60_000);
  for (const patch of [
    { operation: "op2" },
    { reopened: "cycle2" },
    { phase: "closed-pr" },
  ]) {
    const run = f.read();
    Object.assign(run.active, patch);
    assert.equal(currentNotice(run, notice), false);
    assert.equal(allowed(run, { reminder }), false);
  }
  f.journal.edit((fresh) => {
    fresh.active.reopened = "cycle2";
  });
  await remind();
  assert.equal(sent[2].clear, true);
  assert.equal(f.read().mergeReminder, undefined);
});

test("Im klassischen Auftrag steuern die Projekteinstellungen Push und Erinnerungen, die Frage bleibt bedienbar", async (t) => {
  const f = fixture(t);
  f.journal.edit((run) => {
    delete run.epicLifecycle;
    run.active = {
      item: { number: 7 },
      operation: "story",
      phase: "waiting",
      question: {
        message: "Welches Gerät?",
        requestId: "device",
        reference: "device",
      },
    };
  });
  const projectID = "project";
  const settings = {
    communication: {
      channel: "opencode",
      notifications: [],
      reminderMinutes: 1,
    },
  };
  const chat = () =>
    tick(f.journal, {
      now: f.now,
      chatOnly: true,
      foregroundId: "one",
      settings,
      sessions: async () => ({
        ...f.api,
        sessionMissing: () => false,
        checkChat: () => ({ projectID, pushDevices: 1 }),
        ensure: () => ({ sessionID, projectID }),
        messages: () => ({ messages: [] }),
      }),
    });
  for (let n = 0; n < 4; n++) assert.equal((await chat()).error, undefined);
  const form = pendingForm(f.read());
  assert.equal(f.read().chatForm.id, form.id);
  assert.deepEqual(
    f.calls.map(([event]) => event),
    ["announce"],
  );
  assert.equal(routeFor(f.read()).notifyDecision, false);
  f.advance(600_000);
  await chat();
  assert.equal(f.calls.length, 1);
  settings.communication.notifications = ["decision"];
  settings.communication.reminderMinutes = 0;
  await chat();
  await chat();
  assert.equal(routeFor(f.read()).notifyDecision, true);
  assert.equal(f.calls.length, 1);
  settings.communication.reminderMinutes = 1;
  await chat();
  await chat();
  f.advance(59_999);
  await chat();
  assert.deepEqual(
    f.calls.map(([event]) => event),
    ["announce", "decision"],
  );
  f.advance(1);
  await chat();
  assert.equal(f.calls.at(-1)[1], f.calls[1][1]);
  assert.equal(f.calls.length, 3);
  assert.equal(f.read().chatForm.id, form.id);
  assert.equal(f.reply(form, "Tablet"), true);
  assert.equal(f.read().active.question.answer.text, "Tablet");
});

test("Nach fehlgeschlagenem Push bleibt die Chatmeldung einmalig, ein überholter Hinweis entfällt", async (t) => {
  const f = fixture(t);
  f.journal.edit((run) => {
    for (let i = 0; i < 2; i++)
      queueNotice(f.journal, run, "x", "Hilfe", f.now);
  });
  const send = f.api.notify;
  f.api.notify = () => {
    throw new Error("offline");
  };
  assert.equal(await f.publish(), false);
  assert.equal(f.read().pendingNotifications, 1);
  f.api.notify = send;
  f.advance(10_000);
  assert.equal(await f.publish(), true);
  assert.deepEqual(
    f.calls.map(([kind]) => kind),
    ["announce", "blocked"],
  );
  f.journal.edit((run) => {
    queueNotice(f.journal, run, "t", "Test", f.now, "test");
    run.epicLifecycle.beta = null;
  });
  await f.publish();
  assert.equal(f.calls.length, 2);
  assert.equal(f.read().pendingNotifications, 0);
  assert.equal(f.read().lastNotification.state, "obsolete");
});

test("Die Testkarte wartet nur auf ihre Anleitung im Chat, auch wenn der Start-Push dauerhaft ausfällt", async (t) => {
  const f = fixture(t);
  const pushed = [];
  const cards = [];
  f.api.notify = async (_, id, event) => {
    pushed.push([id, event]);
    throw new Error("offline");
  };
  f.api.form = (_, form) => {
    cards.push(form.id);
    return { ...form, state: { status: "pending" } };
  };
  const start = f.journal.edit((run) => {
    run.epicLifecycle.communication.notifications.push("start");
    return queueNotice(f.journal, run, "start", "Beginn", f.now, "start");
  });
  assert.equal(await f.publish(), false);
  const instructions = f.journal.edit((run) =>
    queueNotice(f.journal, run, `beta:${sha}`, "Testanleitung", f.now, "test"),
  );
  const announce = f.api.announce;
  f.api.announce = () => false;
  assert.equal(await f.publish(), false);
  assert.equal(await f.sync(), false);
  assert.equal(f.read().chatForm, undefined);
  f.api.announce = announce;
  assert.equal(await f.publish(), true);
  assert.equal(f.read().pendingNotifications, 1);
  assert.equal(await f.sync(), true);
  const id = pendingForm(f.read()).id;
  await f.sync();
  assert.deepEqual(cards, [id]);
  f.advance(60_000);
  await f.sync();
  await f.sync();
  assert.deepEqual(
    pushed.map(([, event]) => event),
    ["start", "test"],
  );
  await f.publish();
  assert.equal(f.read().chatForm.id, id);
  assert.equal(f.read().chatForm.reminderFailed, true);
  assert.deepEqual(f.calls, [
    ["announce", start],
    ["announce", instructions],
  ]);
  assert.equal(pushed.at(-1)[0], start);
  f.advance(60_000);
  await f.sync();
  assert.equal(pushed.at(-1)[1], "test");
  assert.ok(f.reply(pendingForm(f.read())));
  await f.intake();
  await f.sync();
  assert.equal(f.read().chatForm, undefined);
  assert.equal(f.read().epicLifecycle.beta.approvalId, id);
});

test("Nach Verlust des Hauptchats geht nur die Anleitung des aktuellen Tests vor der neuen Karte erneut ein", async (t) => {
  const f = fixture(t);
  const old = f.journal.edit((run) =>
    queueNotice(f.journal, run, "previous", "Bisherige Runde", f.now, "test"),
  );
  await f.publish();
  const next = f.journal.edit((run) => {
    run.epicLifecycle.beta.operation = "new";
    return queueNotice(f.journal, run, "next", "Neue Runde", f.now, "test");
  });
  assert.equal(await f.sync(), false);
  await f.publish();
  await f.sync();
  const card = f.read().chatForm.id;
  f.journal.edit((run) => {
    run.restartRecovery = { previousSessionID: sessionID };
    run.sessionID = null;
    run.chatReady = false;
    delete run.chatForm;
  });
  const projectID = "project";
  const newSession = "ses_recovered";
  const result = await tick(f.journal, {
    now: f.now,
    sessions: async () => ({
      checkChat: () => ({ projectID, pushDevices: 0 }),
      ensure: () => ({ sessionID: newSession, projectID }),
    }),
  });
  assert.equal(result.changed, true);
  assert.equal(f.read().pendingNotifications, 1);
  assert.equal(f.journal.dueNotice(f.now()).sessionID, newSession);
  assert.equal(await f.sync(), false);
  await f.publish();
  await f.sync();
  assert.deepEqual(f.calls, [
    ["announce", old],
    ["announce", next],
    ["announce", next],
  ]);
  assert.equal(f.read().pendingNotifications, 0);
  assert.notEqual(f.read().chatForm.id, card);
  assert.equal(f.read().chatForm.id, pendingForm(f.read()).id);
});

test("Fachrollen erhalten keine Frage- oder Bildwerkzeuge und lösen keine Formular-Pushs aus", async () => {
  const hooks = {};
  const directory = "/example";
  const dispose = await plugin.setup({
    location: { directory },
    session: {
      get: async () => ({ parentID: sessionID }),
      hook: (name, fn) => {
        hooks[name] = fn;
      },
    },
    rpc: { register() {} },
    experimental: {
      push: {
        hook: (name, fn) => {
          hooks[name] = fn;
        },
      },
    },
    event: { async *subscribe() {} },
  });
  const tools = {
    question: {},
    notify_phone: {},
    penpot_image_preview: {},
    penpot_image_question: {},
    penpot_gallery: {},
    read: {},
  };
  await hooks.context({ sessionID: "child", tools });
  assert.deepEqual(Object.keys(tools), ["penpot_gallery", "read"]);
  const event = {
    type: "form",
    directory,
    sessionID,
    data: { replySessionID: "child" },
  };
  await hooks.send(event);
  assert.equal(event.skip, true);
  dispose();
});
