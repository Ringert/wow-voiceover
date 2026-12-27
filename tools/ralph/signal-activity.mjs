import { lstatSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { requireValue } from "../signal-bridge/src/contracts.mjs";
import { defaultStateDir } from "../signal-bridge/src/service.mjs";

export function signalRead(stateDir, fallback, read) {
  const file = path.join(stateDir, "bridge.sqlite");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) {
    return fallback;
  }
  const parent = lstatSync(stateDir);
  requireValue(
    parent.isDirectory() &&
      parent.uid === process.getuid() &&
      (parent.mode & 0o077) === 0 &&
      stat.isFile() &&
      stat.uid === process.getuid(),
    "unsafe_signal_state",
  );
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

export function ralphSignalRead(stateDir, fallback, read) {
  return signalRead(stateDir, fallback, (db) =>
    db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ralph_bindings'",
      )
      .get()
      ? read(db)
      : fallback,
  );
}

// Read-only terminal feed for the current authenticated project binding.
export function readSignalActivity(
  run,
  after,
  stateDir = process.env.SIGNAL_BRIDGE_STATE_DIR || defaultStateDir(),
) {
  return ralphSignalRead(stateDir, { cursor: after ?? 0, events: [] }, (db) => {
    const { last } = db
      .prepare("SELECT coalesce(max(id),0) AS last FROM audit")
      .get();

    if (after === null) {
      return { cursor: last, events: [] };
    }
    if (!run?.worktree || !run.sessionID) {
      return { cursor: after, events: [] };
    }
    const events = db
      .prepare(
        `
      WITH scope AS (
        SELECT b.id AS binding_id, b.project_id, p.data
        FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id
        JOIN projects p ON p.id=b.project_id
        WHERE b.active=1 AND b.cwd=? AND b.thread_id=?
      )
      SELECT a.id AS sequence, 'received' AS kind, c.text AS message
        FROM audit a JOIN candidates c ON c.id=a.entity_id
        JOIN requests r ON r.id=c.request_id JOIN scope s ON s.binding_id=r.binding_id
        JOIN inbound i ON i.identity=c.identity AND i.project_id=s.project_id
        WHERE a.kind='candidate_received' AND a.id>? AND a.id<=?
          AND json_extract(i.data,'$.account')=json_extract(s.data,'$.account')
          AND json_extract(i.data,'$.groupId')=json_extract(s.data,'$.groupId')
      UNION ALL
      SELECT a.id AS sequence, a.kind AS kind, json_extract(o.data,'$.message') AS message
        FROM audit a JOIN outbox o ON o.id=a.entity_id
        JOIN scope s ON s.binding_id=o.binding_id
        WHERE a.kind IN ('outbox_sent','outbox_failed','outbox_uncertain')
          AND a.id>? AND a.id<=?
          AND json_extract(o.data,'$.account')=json_extract(s.data,'$.account')
          AND json_extract(o.data,'$.groupId')=json_extract(s.data,'$.groupId')
      ORDER BY sequence LIMIT 80
    `,
      )
      .all(run.worktree, run.sessionID, after, last, after, last);

    return {
      cursor: events.length === 80 ? events.at(-1).sequence : last,
      events,
    };
  });
}
