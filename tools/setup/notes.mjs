import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isUtf8 } from "node:buffer";

const heading = "## Projekteinrichtung";
const route = /^Setup-Chat: (ses_[a-zA-Z0-9]{1,150})$/;
const path = ".local/tools/setup/TODO.md";
const digest = (content) => createHash("sha256").update(content).digest("hex");

function directory(root, create = false) {
  let current = root;
  for (const part of [".local", "tools", "setup"]) {
    current = join(current, part);
    if (create && !lstatSync(current, { throwIfNoEntry: false })) {
      mkdirSync(current, { mode: 0o700 });
    }
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) {
      return null;
    }
    if (!stat.isDirectory()) {
      throw new Error(
        "Lokale Einrichtungsnotizen brauchen reguläre Verzeichnisse.",
      );
    }
  }

  return current;
}

export function readNotes(root) {
  const file = join(root, path);
  const stat = directory(root) && lstatSync(file, { throwIfNoEntry: false });
  if (!stat) {
    return null;
  }
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error(`${path} muss eine reguläre, eigenständige Datei sein.`);
  }
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  let content;
  try {
    const bytes = readFileSync(fd);
    if (!isUtf8(bytes)) {
      throw new Error("Lokale Notizen vor der Bearbeitung als UTF-8 prüfen.");
    }
    content = bytes.toString("utf8");
  } finally {
    closeSync(fd);
  }
  const sections = content.split(/^(?=#{1,2} )/m);
  const matches = sections.filter(
    (part) => part.split(/\r?\n/, 1)[0] === heading,
  );

  const section = matches.length === 1 ? matches[0] : null;
  const hints =
    section?.split(/\r?\n/).filter((line) => route.test(line)) ?? [];

  return {
    content,
    section,
    ambiguous: matches.length > 1,
    revision: digest(content),
    sessionID: hints.length === 1 ? (route.exec(hints[0])?.[1] ?? null) : null,
  };
}

function render(step, newline) {
  const fields = {
    goal: "Ziel und Kontext",
    decision: "Vorgaben und offene Fragen",
    evidence: "Stand und Quellen",
    next: "Zuständigkeit und nächster Schritt",
    check: "Abschlusskriterium",
  };

  if (
    typeof step?.id !== "string" ||
    !/^[a-z][a-z0-9-]{0,62}$/.test(step.id) ||
    typeof step.done !== "boolean" ||
    ["title", ...Object.keys(fields)].some((key) => {
      const text = step[key];

      return (
        typeof text !== "string" ||
        !text.trim() ||
        /[\r\n\0\u2028\u2029]|<!--|-----BEGIN .*PRIVATE KEY-----|github_pat_|gh[pousr]_|\bbearer\s+\S+|(?:password|passwort|token|secret|api[_-]?key)\s*[:=]\s*\S+|https?:\/\/[^/\s]+@/i.test(
          text,
        )
      );
    })
  ) {
    throw new Error(
      "Je Schritt ID, Titel, Stand, Entscheidungen, nächste Aktion, Abschlusskriterium und done ohne Geheimnisse angeben.",
    );
  }

  const body = [
    `### [${step.done ? "x" : " "}] ${step.title}`,
    "",
    ...Object.entries(fields).map(
      ([field, label]) => `- ${label}: ${step[field]}`,
    ),
  ].join(newline);

  return [
    `<!-- setup:${step.id} -->`,
    body,
    `<!-- revision:${digest(body)} -->`,
    `<!-- /setup:${step.id} -->`,
  ].join(newline);
}

function managedBody(current) {
  const saved =
    /^\r?\n([\s\S]*?)\r?\n<!-- revision:([a-f0-9]{64}) -->\r?\n$/.exec(current);

  return saved && digest(saved[1]) === saved[2] ? saved[1] : null;
}

function update(note, steps, sessionID) {
  const n = note?.content.includes("\r\n") ? "\r\n" : "\n";
  if (
    note?.ambiguous ||
    !Array.isArray(steps) ||
    !steps.length ||
    new Set(steps.map((step) => step?.id)).size !== steps.length ||
    (sessionID && !route.test(`Setup-Chat: ${sessionID}`))
  ) {
    throw new Error(
      "Einrichtungsabschnitt, Chatverweis oder Schrittliste nicht eindeutig.",
    );
  }
  let section = note?.section ?? heading;
  const routes = section.split(/\r?\n/).filter((line) => route.test(line));
  if (routes.length > 1) {
    throw new Error("Mehrere Setup-Chat-Verweise prüfen.");
  }
  const previous = routes[0];
  for (const step of steps) {
    const block = render(step, n);
    const start = `<!-- setup:${step.id} -->`;
    const end = `<!-- /setup:${step.id} -->`;
    const from = section.indexOf(start);
    const to = section.indexOf(end);
    if (from === -1 && to === -1) {
      section += (section.endsWith(n + n) ? "" : n + n) + block + n + n;
      continue;
    }
    if (
      from === -1 ||
      to < from ||
      from !== section.lastIndexOf(start) ||
      to !== section.lastIndexOf(end)
    ) {
      throw new Error("Geänderte Schrittmarken prüfen. Keine Notiz ersetzt.");
    }
    const current = section.slice(from + start.length, to);
    if (!managedBody(current)) {
      throw new Error(
        "Alten oder manuell geänderten Schritt abgleichen und unter neuer ID fortschreiben.",
      );
    }
    section = section.slice(0, from) + block + section.slice(to + end.length);
  }
  // Superseded manual blocks remain verbatim and cannot keep a chat open.
  const blocks = section.matchAll(
    /^<!-- setup:([a-z0-9-]+) -->([\s\S]*?)<!-- \/setup:\1 -->$/gm,
  );

  const open = blocks.some((match) =>
    managedBody(match[2])?.startsWith("### [ ]"),
  );

  const next = open && sessionID ? `Setup-Chat: ${sessionID}` : "";
  if (previous) {
    section = section.replace(/^Setup-Chat: ses_[a-zA-Z0-9]{1,150}$/m, next);
  } else if (next) {
    section = heading + n + n + next + section.slice(heading.length);
  }

  if (!note?.section) {
    return (note?.content ?? "# TODO") + n + n + section;
  }
  const offset = note.content.search(/^## Projekteinrichtung\r?$/m);

  return (
    note.content.slice(0, offset) +
    section +
    note.content.slice(offset + note.section.length)
  );
}

// Updating a named step keeps the remainder of TODO.md, including hand-written
// sections. A competing writer or a manual edit invalidates the caller's read.
export async function saveNotes(root, revision, steps, sessionID) {
  execFileSync("git", ["check-ignore", "-q", "--", path], {
    cwd: root,
    stdio: "ignore",
  });
  const { lock } = await import("../ralph/state.mjs");
  const dir = directory(root, true);
  const lockFile = lstatSync(join(dir, "notes.lock"), {
    throwIfNoEntry: false,
  });

  if (lockFile && (!lockFile.isFile() || lockFile.nlink !== 1)) {
    throw new Error("Ungültige Sperrdatei für Einrichtungsnotizen.");
  }
  const unlock = lock(dir, "notes");
  if (!unlock) {
    throw new Error("Ein anderer Setup-Chat aktualisiert die Notizen.");
  }
  const temporary = join(dir, `.notes-${randomUUID()}`);
  const snapshot = () => {
    const note = readNotes(root);
    if ((note?.revision ?? "new") !== revision) {
      throw new Error(
        "Die lokalen Notizen wurden geändert. Neu lesen und abgleichen.",
      );
    }

    return note;
  };

  try {
    const content = update(snapshot(), steps, sessionID);
    const fd = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    snapshot();
    renameSync(temporary, join(root, path));
    const saved = readNotes(root);
    if (saved?.content !== content) {
      throw new Error("Geschriebene Einrichtungsnotizen erneut prüfen.");
    }

    return saved.revision;
  } finally {
    rmSync(temporary, { force: true });
    unlock();
  }
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../..");
  const [revision, ...extra] = process.argv.slice(2);
  try {
    if (extra.length) {
      throw new Error("Nur den gelesenen Notizstand angeben.");
    }
    console.log(
      revision
        ? await saveNotes(
            root,
            revision,
            JSON.parse(readFileSync(0, "utf8")),
            process.env.OPENCODE_SESSION_ID,
          )
        : (readNotes(root)?.revision ?? "new"),
    );
  } catch (error) {
    console.error(
      error instanceof SyntaxError
        ? "Schrittliste ist kein gültiges JSON."
        : error.message,
    );
    process.exitCode = 1;
  }
}
