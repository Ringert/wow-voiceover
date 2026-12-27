import { parseLifecycleCommand } from "../signal-bridge/src/lifecycle-command.mjs";

export { parseLifecycleCommand };

export function readLifecycleCommands(
  db,
  { directory, sessionID, after = 0, since = 0 },
) {
  if (
    !Number.isSafeInteger(after) ||
    after < 0 ||
    !Number.isSafeInteger(since) ||
    since < 0
  ) {
    throw new TypeError("Invalid Signal lifecycle cursor.");
  }
  // Limit SQL results to potential commands; filtering in JS handles exact
  // grammar while preserving deterministic SQLite receive order.
  const rows = db
    .prepare(
      `
    SELECT i.id, i.rowid AS sequence, i.data, r.created_at AS receivedAt
    FROM inbound i
    JOIN projects p ON p.id=i.project_id
    JOIN requests r ON r.id=i.request_id
    JOIN bindings b ON b.id=r.binding_id AND b.project_id=p.id
    JOIN ralph_bindings rb ON rb.binding_id=b.id
    WHERE b.active=1 AND b.cwd=? AND b.thread_id=? AND i.rowid>?
      AND i.reason='automatic' AND json_extract(r.data,'$.kind')='incoming'
      AND json_extract(i.data,'$.account')=json_extract(p.data,'$.account')
      AND json_extract(i.data,'$.groupId')=json_extract(p.data,'$.groupId')
      AND json_extract(i.data,'$.senderAci')=json_extract(p.data,'$.allowedSenderAci')
      AND json_extract(i.data,'$.replyToTimestamp') IS NULL
      AND json_extract(i.data,'$.timestamp')>=?
    ORDER BY i.rowid
  `,
    )
    .all(directory, sessionID, after, since);

  return rows.flatMap(({ id, sequence, data, receivedAt }) => {
    const input = JSON.parse(data);
    if (!Number.isSafeInteger(input.timestamp)) {
      return [];
    }
    const command = parseLifecycleCommand(input.text);

    return command
      ? [{ id, sequence, timestamp: input.timestamp, receivedAt, ...command }]
      : [];
  });
}
