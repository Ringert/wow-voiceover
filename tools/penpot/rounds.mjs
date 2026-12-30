import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function imageFormID(handle) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(handle)) {
    throw new Error("Ungültige Bildrunde.");
  }
  return `frm_image${handle.replaceAll("-", "")}`;
}

// Keep answers out of routing lookups and setup diagnostics.
function store(root, write, action) {
  const directory = join(root, ".local");
  const file = join(directory, "image-rounds.sqlite");
  if (write) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  const parent = lstatSync(directory, { throwIfNoEntry: false });
  if (!parent) return null;
  if (!parent.isDirectory()) throw new Error("Lokales Verzeichnis prüfen.");

  let stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat && !write) return null;
  if (write) {
    execFileSync("git", ["check-ignore", "-q", "--", file], {
      cwd: root,
      stdio: "ignore",
    });
    if (!stat) {
      writeFileSync(file, "", { flag: "wx", mode: 0o600 });
      stat = lstatSync(file);
    }
  }
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077
  ) {
    throw new Error(
      "Private SQLite-Datei für Bildrunden mit Modus 0600 erforderlich.",
    );
  }

  const db = new DatabaseSync(file, { readOnly: !write, timeout: 5000 });
  try {
    if (write) {
      db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS rounds (
        handle TEXT PRIMARY KEY, scope TEXT, sessionID TEXT, projectID TEXT,
        directory TEXT, blockerKey TEXT UNIQUE, count INTEGER,
        phase TEXT DEFAULT 'preview', formID TEXT, outcome TEXT, started INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS pending ON rounds(scope) WHERE phase != 'closed'`);
      const columns = db
        .prepare("PRAGMA table_info(rounds)")
        .all()
        .map((row) => row.name);
      if (!columns.includes("outcome"))
        db.exec("ALTER TABLE rounds ADD COLUMN outcome TEXT");
      if (!columns.includes("started"))
        db.exec("ALTER TABLE rounds ADD COLUMN started INTEGER");
    }
    const result = action(db);
    if (write) db.exec("COMMIT");
    return result;
  } finally {
    db.close();
  }
}

export function currentRound(root, scope) {
  return store(root, false, (db) => {
    const round = db
      .prepare(
        `SELECT handle,scope,sessionID,projectID,directory,blockerKey,count,phase,formID
        FROM rounds WHERE scope=? AND phase!='closed'`,
      )
      .get(scope);
    if (!round) return null;
    if (
      round.directory !== root ||
      !/^ses_[A-Za-z0-9]+$/.test(round.sessionID) ||
      !round.projectID ||
      !round.handle ||
      !["preview", "creating", "asked"].includes(round.phase) ||
      (round.formID?.startsWith("frm_image") &&
        round.formID !== imageFormID(round.handle))
    ) {
      throw new Error("Bildrunde und ursprünglichen Projektchat prüfen.");
    }
    return round;
  });
}

export function reserve(root, scope, session, blockerKey, count) {
  const handle = randomUUID();
  store(root, true, (db) => {
    const result = db
      .prepare(
        `INSERT OR IGNORE INTO rounds
        (handle,scope,sessionID,projectID,directory,blockerKey,count)
        VALUES (?,?,?,?,?,?,?)`,
      )
      .run(
        handle,
        scope,
        session.id,
        session.projectID,
        root,
        blockerKey,
        count,
      );
    if (!result.changes) {
      throw new Error("Runde schon vergeben. Zuerst image_status prüfen.");
    }
  });
  return handle;
}

function identity(root, round) {
  return [
    round.handle,
    round.sessionID,
    round.projectID,
    root,
    round.scope,
    round.formID,
  ];
}

const match =
  "handle=? AND sessionID=? AND projectID=? AND directory=? AND scope=? AND formID IS ?";

// Claim before the API call. A lost response must never create a second card.
export function transition(root, round, phase) {
  store(root, true, (db) => {
    const creating = phase === "creating";
    const result = db
      .prepare(
        `UPDATE rounds SET phase=?, formID=?, started=COALESCE(started,?)
         WHERE ${match} AND phase=? AND (? != 'closed' OR outcome IS NOT NULL)`,
      )
      .run(
        phase,
        creating ? imageFormID(round.handle) : round.formID,
        Date.now(),
        ...identity(root, round),
        round.phase,
        phase,
      );
    if (!result.changes) throw new Error("Bildrunde erneut lesen.");
  });
}

export function savedOutcome(root, round) {
  return store(root, false, (db) => {
    if (
      !db
        .prepare("PRAGMA table_info(rounds)")
        .all()
        .some((row) => row.name === "outcome")
    )
      return null;
    const row = db
      .prepare(`SELECT outcome FROM rounds WHERE ${match}`)
      .get(...identity(root, round));
    return row?.outcome ? JSON.parse(row.outcome) : null;
  });
}

// Plugin and foreground can observe the same reply concurrently. First write wins.
export function rememberOutcome(root, round, state) {
  const value = JSON.stringify(state);
  store(root, true, (db) => {
    const result = db
      .prepare(
        `UPDATE rounds SET outcome=? WHERE ${match}
      AND phase IN ('creating','asked') AND outcome IS NULL`,
      )
      .run(value, ...identity(root, round));
    if (
      !result.changes &&
      db
        .prepare(`SELECT outcome FROM rounds WHERE ${match}`)
        .get(...identity(root, round))?.outcome !== value
    ) {
      throw new Error("Abweichende Bildantwort. Stand im Originalchat prüfen.");
    }
  });
}

export function discardMissing(root, round) {
  store(root, true, (db) => {
    // Let an in-flight create finish or time out before releasing its slot.
    const result = db
      .prepare(
        `UPDATE rounds SET phase='closed', outcome='{"status":"discarded"}'
      WHERE ${match} AND phase=? AND outcome IS NULL AND (started IS NULL OR started<=?)`,
      )
      .run(...identity(root, round), round.phase, Date.now() - 30000);
    if (!result.changes)
      throw new Error(
        "Nach mindestens 30 Sekunden die Bildrunde erneut prüfen.",
      );
  });
}
