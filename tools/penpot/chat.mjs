import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readlink } from "node:fs/promises";
import { join } from "node:path";
import {
  maxImageBytes,
  maxScreenshots,
  screenshotSelection,
} from "../runtime/screenshots.mjs";
import { readNotes } from "../setup/notes.mjs";
import { maxPixels, requireSharp } from "./assets.mjs";
import { discardMissing, imageFormID, reserve, transition } from "./rounds.mjs";
import { checkCard, owner, readAnswer } from "./save-answer.mjs";

async function pixels(root, name, digest, remaining, decode) {
  const file = join(root, ".local", "screenshots", name);
  execFileSync("git", ["check-ignore", "-q", "--", file], {
    cwd: root,
    stdio: "ignore",
  });
  const fd = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await fd.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      !stat.size ||
      stat.size > remaining ||
      (await readlink(`/proc/self/fd/${fd.fd}`)) !== file
    )
      throw new Error("Eigene Screenshots bis zusammen 12 MiB verwenden.");

    const bytes = Buffer.alloc(stat.size);
    if (
      (await fd.read(bytes)).bytesRead !== stat.size ||
      createHash("sha256").update(bytes).digest("hex") !== digest
    ) {
      throw new Error("Bild geändert. Aktuelle Fassung zuerst prüfen.");
    }

    const image = decode(bytes, {
      limitInputPixels: maxPixels,
      failOn: "warning",
    });
    const { format, pages } = await image.metadata();
    const extension = name.split(".").at(-1).toLowerCase();
    if (
      (pages ?? 1) !== 1 ||
      format !== (extension === "jpg" ? "jpeg" : extension)
    ) {
      throw new Error(
        "Einzelnes PNG, JPEG oder WebP mit passender Endung verwenden.",
      );
    }
    return { size: stat.size, png: await image.autoOrient().png().toBuffer() };
  } finally {
    await fd.close();
  }
}

function text(value) {
  return { type: "text", text: JSON.stringify(value) };
}

async function preview(
  root,
  session,
  scope,
  { screenshots, sha256, blockerKey = "", reviewed },
  decode,
) {
  if (
    !Array.isArray(screenshots) ||
    !screenshots.length ||
    screenshots.length > maxScreenshots ||
    new Set(screenshots).size !== screenshots.length ||
    !screenshots.every(
      (name) =>
        typeof name === "string" &&
        name.length <= 180 &&
        /^[\p{L}\d_-][\p{L}\d_. -]*\.(png|jpe?g|webp)$/iu.test(name),
    )
  ) {
    throw new Error(
      "Ein bis vier verschiedene Bildnamen aus .local/screenshots/ angeben.",
    );
  }
  if (
    reviewed !== true ||
    !Array.isArray(sha256) ||
    sha256.length !== screenshots.length
  ) {
    throw new Error(
      "Alle Bilder prüfen und SHA-256 in Bildreihenfolge angeben.",
    );
  }
  const design = blockerKey.startsWith("grunddesign:");
  if (design || screenshots.some((name) => /^grunddesign-/i.test(name))) {
    screenshotSelection(screenshots, { blockerKey });
  }
  if (
    design &&
    (scope !== "setup" || readNotes(root)?.sessionID !== session.id)
  ) {
    throw new Error("Grunddesign nur im gespeicherten Setup-Chat zeigen.");
  }
  if (
    blockerKey &&
    !design &&
    !/^bild:[a-z0-9-]{1,80}:[1-9]\d*$/.test(blockerKey)
  ) {
    throw new Error("Schlüssel bild:<thema>:<runde> verwenden.");
  }

  const content = [];
  let input = maxImageBytes;
  let output = maxImageBytes;
  for (const [index, name] of screenshots.entries()) {
    const { size, png } = await pixels(
      root,
      name,
      sha256[index],
      input,
      decode,
    );
    input -= size;
    output -= png.length;
    if (output < 0)
      throw new Error("Vorschauen auf zusammen 12 MiB verkleinern.");
    content.push({
      type: "image",
      mimeType: "image/png",
      data: png.toString("base64"),
    });
  }
  if (blockerKey) {
    const handle = reserve(
      root,
      scope,
      session,
      blockerKey,
      screenshots.length,
    );
    content.unshift(
      text({ handle, blockerKey, next: "penpot_image_question" }),
    );
  }
  return { content };
}

function question(round, { title, question, captions }) {
  if (
    !Array.isArray(captions) ||
    captions.length !== round.count ||
    ![title, question, ...captions].every(
      (s) => typeof s === "string" && s.trim() && s.length <= 500,
    )
  ) {
    throw new Error(
      "Titel, Frage und eine kurze Beschreibung pro Bild angeben.",
    );
  }
  const number = round.blockerKey.split(":")[2];
  const options = captions.map((description, index) => {
    const value = `${number}${"ABCD"[index]}`;
    return { value, label: `${value} · Bild ${index + 1} wählen`, description };
  });
  options.push(
    { value: "refine", label: "Überarbeiten" },
    { value: "new", label: "Neue Vorschläge" },
  );
  return {
    id: imageFormID(round.handle),
    sessionID: round.sessionID,
    title,
    metadata: { kind: "question", imageRound: round.handle },
    fields: [
      {
        key: "choice",
        type: "string",
        title: question,
        required: true,
        maxLength: 8000,
        options,
        custom: true,
      },
    ],
  };
}

// Use the calling session supplied by OpenCode, never an ID from tool arguments.
export async function chatTool(
  root,
  sessionID,
  name,
  args,
  { api, client },
  signal,
  decode = (bytes, options) => requireSharp()(bytes, options),
) {
  const { session, scope, round } = await owner(root, sessionID, api);
  if (name === "image_preview" && !round)
    return preview(root, session, scope, args, decode);
  if (name === "image_status" && !round)
    return { content: [text({ status: "none" })] };
  const discard =
    name === "image_finish" && args.handle === `discard:${round?.handle}`;
  if (
    !round ||
    (!discard && name !== "image_status" && round.handle !== args.handle)
  ) {
    throw new Error(
      "Keine passende Bildrunde. Offenen Stand mit penpot_image_status prüfen.",
    );
  }

  const form = client.session.form;
  const { handle, blockerKey } = round;
  if (name === "image_question") {
    if (round.phase !== "preview" || (await form.list({ sessionID })).length) {
      throw new Error(
        "Vorhandene Frage zuerst prüfen. Keine zweite Karte erstellen.",
      );
    }
    const request = question(round, args);
    signal.throwIfAborted();
    transition(root, round, "creating");
    const result = await form.create(request);
    const claimed = { ...round, phase: "creating", formID: request.id };
    checkCard(claimed, result);
    transition(root, claimed, "asked");
    return {
      content: [
        text({ handle, status: "created", next: "penpot_image_status" }),
      ],
    };
  }

  let state =
    round.phase === "preview"
      ? { status: "preview" }
      : await readAnswer(root, round, form);
  if (name === "image_status" && args.wait && state.status === "pending") {
    // Leave time for one last API read within OpenCode's ten-minute retention.
    const timeout = AbortSignal.timeout(540000);
    async function refresh() {
      const { round: current } = await owner(root, sessionID, api);
      if (current?.handle !== handle || current.formID !== round.formID) {
        throw new Error("Bildrunde hat gewechselt. Stand erneut lesen.");
      }
      return readAnswer(root, current, form);
    }
    try {
      for await (const event of client.event.subscribe({
        types: ["form.replied", "form.cancelled"],
        signal: AbortSignal.any([signal, timeout]),
      })) {
        if (
          event.type !== "server.connected" &&
          (event.data?.sessionID !== sessionID ||
            event.data.id !== round.formID)
        )
          continue;
        state = await refresh();
        if (state.status !== "pending") break;
      }
    } catch (error) {
      if (!timeout.aborted) throw error;
    }
    signal.throwIfAborted();
    if (state.status === "pending") state = await refresh();
  }
  if (discard) {
    if (
      state.status !== "uncertain" ||
      (await form.list({ sessionID })).length
    ) {
      throw new Error("Karte oder Antwort vorhanden. Stand erneut prüfen.");
    }
    discardMissing(root, round);
    state = { status: "discarded" };
  } else if (name === "image_finish") {
    if (!["answered", "cancelled"].includes(state.status)) {
      throw new Error("Frage noch offen. Zuordnung bleibt erhalten.");
    }
    transition(root, round, "closed");
  }
  if (state.status === "uncertain") {
    state.next =
      "Keine Auswahl ableiten. Im Originalchat Verlauf und offene Karten prüfen. Nur auf ausdrücklichen Nutzerwunsch nach mindestens 30 Sekunden mit penpot_image_finish und handle discard:<Kennung> ohne Wahl schließen.";
  }
  return { content: [text({ handle, blockerKey, ...state })] };
}
