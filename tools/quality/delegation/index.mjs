// OpenCode server plugin. An accepted tool call starts a background
// session. Count the session until it goes idle, not just the tool call.
export const LIMITS = Object.freeze({
  orchestrator: 5,
  project_setup: 1,
  software_developer: 3,
});

const setupRoles = new Set([
  "product_owner",
  "ux_designer",
  "ui_designer",
  "design_reviewer",
  "software_developer",
  "code_reviewer",
]);

function key(sessionID, call) {
  return JSON.stringify([sessionID, call.messageID, call.id]);
}

async function childrenOf(session, parentID) {
  const children = new Map();
  let query = { parentID };
  do {
    const page = await session.list(query);
    for (const child of page.data) {
      if (child.parentID === parentID) {
        children.set(child.id, child);
      }
    }
    query = page.cursor.next ? { cursor: page.cursor.next } : null;
  } while (query);

  return children;
}

function deny(event, message) {
  event.effect = "deny";
  event.message = message;
}

export default {
  id: "project.delegation",
  async setup({ session, tool, permission }) {
    const calls = new Map();
    const starting = new Map();
    const resuming = new Map();

    await tool.hook("execute.before", (event) => {
      if (event.tool === "subagent" && Object.hasOwn(LIMITS, event.agent)) {
        calls.set(key(event.sessionID, event), event.input);
      }
    });

    await permission.hook("evaluate", async (event) => {
      if (event.action !== "subagent" || !Object.hasOwn(LIMITS, event.agent)) {
        return;
      }
      const parent = event.sessionID;
      const id = key(parent, event.source ?? {});
      const input = calls.get(id);
      if (
        !input ||
        input.model ||
        event.resources.length !== 1 ||
        input.agent !== event.resources[0]
      ) {
        return deny(
          event,
          "Rolle und Modellvorgabe des Projektprofils verwenden.",
        );
      }
      if (event.agent === "project_setup" && !setupRoles.has(input.agent)) {
        return deny(
          event,
          "Im Setup nur PO, UX, UI, Entwicklung und die zugehörigen Reviewer beauftragen.",
        );
      }

      // Reserve before awaiting I/O so simultaneous launches cannot all take
      // the last available slot. A child may already be visible during launch.
      const prior = [...starting.values()].filter(
        (entry) => entry.parent === parent,
      );

      const slot = { parent, child: input.sessionID };
      starting.set(id, slot);
      try {
        const children = await childrenOf(session, parent);
        const existing = children.get(input.sessionID);
        if (input.sessionID && existing?.agent !== input.agent) {
          return deny(
            event,
            "Nur die eigene Kind-Sitzung derselben Rolle fortsetzen.",
          );
        }
        const occupied = new Set();
        for (const child of children.values()) {
          // A resumed job can still show its previous idle time before
          // OpenCode records its next execution. Reserve that interval too.
          if (resuming.get(child.id) !== child.time.idle) {
            resuming.delete(child.id);
          }
          if (
            child.time.idle == null ||
            child.time.busy > child.time.idle ||
            resuming.has(child.id)
          ) {
            occupied.add(child.id);
          }
        }
        // An earlier request to resume an idle child is still unverified.
        // Only a live session can receive a follow-up when every slot is full.
        const alreadyActive = occupied.has(input.sessionID);
        if (existing && !alreadyActive) {
          slot.idle = existing.time.idle;
        }
        for (const reservation of prior) {
          occupied.add(reservation.child || reservation);
        }
        if (!alreadyActive && occupied.size >= LIMITS[event.agent]) {
          return deny(
            event,
            "Parallelitätsgrenze erreicht. Vor einem neuen Auftrag eine Rückmeldung abwarten.",
          );
        }
      } catch {
        return deny(event, "Laufende Aufträge konnten nicht geprüft werden.");
      } finally {
        if (event.effect === "deny") {
          starting.delete(id);
        }
      }
    });

    await tool.hook("execute.after", (event) => {
      if (event.tool !== "subagent") {
        return;
      }
      const id = key(event.sessionID, event);
      const reservation = starting.get(id);
      if (reservation && event.status === "completed") {
        reservation.child =
          event.result?.metadata?.sessionID ?? reservation.child;
        if (reservation.idle != null) {
          resuming.set(reservation.child, reservation.idle);
        }
      }
      calls.delete(id);
      starting.delete(id);
    });
  },
};
