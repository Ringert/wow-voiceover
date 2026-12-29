import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { requireSharp } from "../penpot/assets.mjs";
import { chatTool } from "../penpot/chat.mjs";
import { saveAnswer } from "../penpot/save-answer.mjs";
import { designSession, pendingRound } from "../setup/design-session.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const parse = (result) => JSON.parse(result.content[0].text);

const sample = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
function syntheticImage(bytes, options) {
  assert.deepEqual(options, { limitInputPixels: 24000000, failOn: "warning" });
  assert.deepEqual(bytes, sample);
  return {
    metadata: async () => ({ format: "png" }),
    autoOrient() {
      return this;
    },
    png() {
      return this;
    },
    toBuffer: async () => sample,
  };
}

async function fixture(t, real = false) {
  const root = mkdtempSync(join(tmpdir(), "image-round-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  writeFileSync(join(root, ".gitignore"), ".local/\n");
  const dir = join(root, ".local/screenshots");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, ".local/tools/setup"), { recursive: true });
  writeFileSync(
    join(root, ".local/tools/setup/TODO.md"),
    "## Projekteinrichtung\nSetup-Chat: ses_main\n",
  );
  const bytes = real
    ? await requireSharp()({
        create: { width: 3, height: 2, channels: 3, background: "red" },
      })
        .withMetadata()
        .png()
        .toBuffer()
    : sample;
  const file = join(dir, "test.png");
  writeFileSync(file, bytes);
  const preview = {
    screenshots: ["test.png"],
    sha256: [hash(bytes)],
    reviewed: true,
  };
  const session = {
    id: "ses_main",
    agent: "project_setup",
    location: { directory: root },
    projectID: "synthetic",
    time: {},
  };
  const cards = [];
  const form = {
    list: async () => cards.filter((item) => item.state.status === "pending"),
    create: async (request) => {
      const card = {
        ...request,
        state: { status: "pending" },
      };
      cards.push(card);
      return card;
    },
    get: async ({ formID }) => cards.find((item) => item.id === formID),
  };
  const service = {
    api: {
      getSession: async () => session,
      getProjectId: async () => "synthetic",
    },
    client: {
      session: { form },
      event: {
        async *subscribe() {
          yield { type: "server.connected" };
          cards[0].state = {
            status: "answered",
            answer: { choice: "Bitte heller" },
          };
          yield {
            type: "form.replied",
            data: { sessionID: session.id, id: cards[0].id },
          };
        },
      },
    },
  };
  const call = (name, args = {}) =>
    chatTool(
      root,
      session.id,
      `image_${name}`,
      args,
      service,
      new AbortController().signal,
      real ? undefined : syntheticImage,
    );
  return {
    root,
    dir,
    file,
    session,
    bytes,
    preview,
    call,
    cards,
    form,
    service,
  };
}

test("Setup öffnet ausschließlich den Besitzer und erkennt gelöschte Sitzungen", async (t) => {
  const { root, preview, call, service } = await fixture(t);
  const { handle } = parse(
    await call("preview", { ...preview, blockerKey: "bild:beispiel:1" }),
  );
  await call("question", {
    handle,
    title: "App",
    question: "Auswahl?",
    captions: ["Variante"],
  });
  service.api.getGoal = async () => null;
  service.client.agent = { get: async () => ({ data: { mode: "primary" } }) };
  service.client.session.active = async () => ({});
  service.client.session.inbox = { list: async () => [] };
  const resume = () => designSession(root, "ses_other", async () => service);
  assert.deepEqual(await resume(), {
    sessionID: "ses_main",
    handle,
    orphaned: false,
    busy: true,
  });
  service.api.getSession = async () => {
    throw new Error("offline");
  };
  await assert.rejects(resume(), /nicht erreichbar/);
  service.api.getSession = async (sessionID) => {
    assert.equal(sessionID, "ses_main");
    throw Object.assign(new Error(), {
      _tag: "SessionNotFoundError",
      sessionID,
    });
  };
  assert.deepEqual(await resume(), {
    sessionID: null,
    handle,
    orphaned: true,
    busy: false,
  });
  assert.equal(pendingRound(root).sessionID, "ses_main");
});

test("Grunddesign: Bilder, Zuordnung, eigene Antwort und Abschluss", async (t) => {
  const { root, dir, session, preview, call, bytes, cards } = await fixture(t);
  assert.equal(await designSession(root, null), null);
  const screenshots = [
    "grunddesign-app-r1-1A.png",
    "grunddesign-app-r1-1B.png",
  ];
  for (const name of screenshots) writeFileSync(join(dir, name), bytes);
  const args = {
    ...preview,
    screenshots,
    sha256: [hash(bytes), hash(bytes)],
    blockerKey: "grunddesign:app:1:2",
  };
  await assert.rejects(
    call("preview", { ...args, screenshots: [...screenshots].reverse() }),
  );
  await assert.rejects(call("preview", { ...args, blockerKey: "" }));
  const result = await call("preview", args);
  assert.deepEqual(
    result.content.map((item) => item.type),
    ["text", "image", "image"],
  );
  const { handle } = parse(result);
  assert.equal(pendingRound(root).handle, handle);
  session.id = "ses_other";
  await assert.rejects(call("status"), /Originalchat/);
  session.id = "ses_main";
  const ask = {
    handle,
    title: "App",
    question: "Welche Variante?",
    captions: ["Liste", "Raster"],
  };
  const attempts = await Promise.allSettled([
    call("question", ask),
    call("question", ask),
  ]);
  assert.equal(
    attempts.filter((item) => item.status === "fulfilled").length,
    1,
  );
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, `frm_image${handle.replaceAll("-", "")}`);
  assert.deepEqual(cards[0].metadata, { kind: "question", imageRound: handle });
  assert.equal(cards[0].fields[0].custom, true);
  assert.deepEqual(
    cards[0].fields[0].options.map((x) => x.value),
    ["1A", "1B", "refine", "new"],
  );
  await assert.rejects(call("finish", { handle }), /offen/);
  assert.equal(
    parse(await call("status", { wait: true })).answer.choice,
    "Bitte heller",
  );
  assert.equal(pendingRound(root).sessionID, "ses_main");
  cards.length = 0;
  assert.equal(parse(await call("status")).answer.choice, "Bitte heller");
  await call("finish", { handle });
  assert.equal(pendingRound(root), null);
  await assert.rejects(call("preview", args), /vergeben/);
});

test("Sharp dekodiert eigene Pixel und entfernt EXIF", async (t) => {
  try {
    requireSharp();
  } catch (error) {
    return t.skip(error.message);
  }
  const { preview, call } = await fixture(t, true);
  const { content } = await call("preview", preview);
  const metadata = await requireSharp()(
    Buffer.from(content[0].data, "base64"),
  ).metadata();
  assert.equal(metadata.width, 3);
  assert.equal(metadata.exif, undefined);
});

test("Spontanes Bild ohne Editor: nur geprüfte Inhalte als PNG", async (t) => {
  const { session, preview, call, file, bytes, dir, root } = await fixture(t);
  session.agent = "orchestrator";
  session.parentID = "ses_parent";
  await assert.rejects(call("preview", preview), /Hauptchat/);
  delete session.parentID;
  const { content } = await call("preview", preview);
  assert.equal(content.length, 1);
  assert.equal(content[0].mimeType, "image/png");
  assert.deepEqual(Buffer.from(content[0].data, "base64"), bytes);
  assert.equal(pendingRound(root), null);
  await assert.rejects(call("preview", { ...preview, reviewed: false }));
  await assert.rejects(call("preview", { ...preview, sha256: ["changed"] }));
  await assert.rejects(
    call("preview", { ...preview, screenshots: ["../test.png"] }),
  );
  symlinkSync(file, join(dir, "link.png"));
  await assert.rejects(
    call("preview", { ...preview, screenshots: ["link.png"] }),
  );
  linkSync(file, join(dir, "hard.png"));
  await assert.rejects(call("preview", preview));
  rmSync(join(dir, "hard.png"));
  const broken = bytes.subarray(0, 20);
  writeFileSync(file, broken);
  await assert.rejects(call("preview", { ...preview, sha256: [hash(broken)] }));
  truncateSync(file, 12 * 1024 * 1024 + 1);
  await assert.rejects(call("preview", preview), /12 MiB/);
});

test("Verlorene Antwort auf create: offene Karte wiederfinden, nie doppelt fragen", async (t) => {
  const { session, preview, call, cards, form, root } = await fixture(t);
  session.agent = "orchestrator";
  const { handle } = parse(
    await call("preview", { ...preview, blockerKey: "bild:liste:2" }),
  );
  const create = form.create;
  form.create = async (request) => {
    await create(request);
    throw new Error("offline");
  };
  const ask = {
    handle,
    title: "Liste",
    question: "Übernehmen?",
    captions: ["Liste"],
  };
  await assert.rejects(call("question", ask), /offline/);
  await assert.rejects(call("question", ask));
  assert.equal(parse(await call("status")).status, "pending");
  assert.equal(cards.length, 1);
  cards[0].state = { status: "cancelled" };
  assert.equal(parse(await call("finish", { handle })).status, "cancelled");
  assert.equal(pendingRound(root), null);
});

async function opened(t, lost = false) {
  const data = await fixture(t);
  const { call, preview, form, cards } = data;
  const { handle } = parse(
    await call("preview", { ...preview, blockerKey: "bild:wahl:1" }),
  );
  if (lost) {
    const create = form.create;
    form.create = async (request) => {
      await create(request);
      throw new Error("offline");
    };
  }
  const asking = call("question", {
    handle,
    title: "App",
    question: "Wahl?",
    captions: ["Liste"],
  });
  if (lost) await assert.rejects(asking, /offline/);
  else await asking;
  const card = cards[0];
  const save = (id = card.id) =>
    saveAnswer(data.root, data.session.id, id, async () => data.service);
  return { ...data, handle, card, save };
}

test("Plugin speichert sofort nach unklarem create; Wiederholung und Ablauf ändern nichts", async (t) => {
  const { root, card, call, form, handle, save } = await opened(t, true);
  card.state = {
    status: "answered",
    answer: { choice: "1A", private: "auslassen" },
  };
  assert.equal(await save(), true);
  form.get = async () => {
    throw new Error("abgelaufen");
  };
  assert.equal(await save(), true);
  assert.deepEqual(parse(await call("status")).answer, { choice: "1A" });
  assert.equal(pendingRound(root).outcome, undefined);
  const file = join(root, ".local/image-rounds.sqlite");
  assert.equal(statSync(file).mode & 0o077, 0);
  await call("finish", { handle });
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(
      JSON.parse(db.prepare("SELECT outcome FROM rounds").get().outcome),
      { status: "answered", answer: { choice: "1A" } },
    );
  } finally {
    db.close();
  }
});

test("Abbruch privat sichern, keine Wiederholung oder fremde Zuordnung", async (t) => {
  const { card, call, session, save, form, handle } = await opened(t);
  assert.equal(await save("frm_image" + "0".repeat(32)), false);
  assert.equal(await save(), false);
  card.state = { status: "cancelled", message: "privat" };
  session.parentID = "ses_parent";
  await assert.rejects(save(), /Hauptchat/);
  delete session.parentID;
  session.projectID = "foreign";
  await assert.rejects(save(), /Hauptchat/);
  session.projectID = "synthetic";
  const original = form.get;
  for (const change of [
    { id: "frm_other" },
    { sessionID: "ses_foreign" },
    { metadata: { ...card.metadata, imageRound: "other" } },
    { metadata: { ...card.metadata, kind: "other" } },
  ]) {
    form.get = async () => ({ ...card, ...change });
    await assert.rejects(save(), /Zuordnung/);
    await assert.rejects(call("status"), /Zuordnung/);
  }
  form.get = original;
  assert.equal(await save(), true);
  form.get = async () => {
    throw new Error("expired");
  };
  const result = parse(await call("finish", { handle }));
  assert.equal(result.status, "cancelled");
  assert.equal(result.message, undefined);
  assert.equal(await save(), false);
});

test("Fehlende Karte nur nach erneutem Abgleich ausdrücklich ohne Wahl verwerfen", async (t) => {
  const { root, call, handle, form, card, cards } = await opened(t, true);
  const discard = () => call("finish", { handle: `discard:${handle}` });
  form.get = async () => {
    throw Object.assign(new Error(), {
      _tag: "FormNotFoundError",
      id: "frm_foreign",
    });
  };
  await assert.rejects(discard());
  form.get = async () => {
    throw Object.assign(new Error(), {
      _tag: "FormNotFoundError",
      id: card.id,
    });
  };
  assert.equal(parse(await call("status")).status, "uncertain");
  await assert.rejects(call("finish", { handle }), /offen/);
  await assert.rejects(discard(), /vorhanden/);
  cards.length = 0;
  await assert.rejects(discard(), /30 Sekunden/);
  const db = new DatabaseSync(join(root, ".local/image-rounds.sqlite"));
  try {
    db.exec("UPDATE rounds SET started=0");
  } finally {
    db.close();
  }
  assert.equal(parse(await discard()).status, "discarded");
  assert.equal(pendingRound(root), null);
  assert.equal(cards.length, 0);
});

test("Bei verpasstem Ereignis liest der Hauptchat die Karte erneut", async (t) => {
  const { call, card, service, form } = await opened(t);
  service.client.event.subscribe = async function* () {
    yield { type: "server.connected" };
    card.state = { status: "answered", answer: { choice: "refine" } };
  };
  const result = parse(await call("status", { wait: true }));
  assert.equal(result.answer.choice, "refine");
  form.get = async () => assert.fail("Antwort muss bereits vorliegen");
  assert.equal(parse(await call("status")).answer.choice, "refine");
});

test("Handler lehnt fremde Argumente ohne Ausgabe ab", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--no-warnings",
      join(import.meta.dirname, "../penpot/save-answer.mjs"),
      "ses_main",
      "frm_other",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout + result.stderr, "");
});
