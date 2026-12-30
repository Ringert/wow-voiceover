import { digest, object, serialize, string } from "./protocol.js";

export const title = "OpenCode · Mobiltest";
export const testKey = (projectID, directory) =>
  digest(JSON.stringify(["project-mobile-test", projectID, directory]));
export const testPermissions = [{ action: "*", resource: "*", effect: "deny" }];
export const probeMethod = {
  input: object({
    sessionID: string,
    action: { enum: ["status", "test", "repeat"] },
  }),
  output: object({
    testCard: string,
    testAlert: string,
    testImage: string,
    round: { type: "integer" },
  }),
};

// A 192 x 64 PNG with blue, yellow and green squares. No project material.
const swatch =
  "iVBORw0KGgoAAAANSUhEUgAAAMAAAABACAMAAAB7sojtAAAACVBMVEUThm40Vcv/yE/Nf3U8AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAbklEQVRoge3RQREAIADDsIF/0YjIk8ZBrzvooqkC0DqAOqA6gNYB1AHVAbQOoA6oDqB1AHVAdQCtA6gDqgNoHUAdUB1A6wDqgOoAWgdQB1QH0DqAOqA6gNYB1AHVAbQOoA6oDqB1AHVAdQDt9wMPdFYwATBtZucAAAAASUVORK5CYII=";

// Only an explicit choice on this test card may start a single model turn.
// The service deduplicates this ID both in the inbox and after delivery.
async function imageResult(ctx, session, formID, send) {
  const sessionID = session.id;
  const id = "msg_" + digest(`preview:${formID}`);
  const messages = await ctx.session.context({ sessionID });
  const index = messages.findIndex((entry) => entry.id === id);
  if (index >= 0) {
    const item = messages[index];
    if (
      item.type !== "user" ||
      item.metadata?.mobileTest !== formID ||
      item.files?.length !== 1
    )
      return "uncertain";
    const next = messages
      .slice(index + 1)
      .find((entry) => ["user", "synthetic", "idle"].includes(entry.type));
    if (!next) return "queued";
    return next.type === "idle" ? next.outcome : "uncertain";
  }
  if (!send) return;
  const [rule] = session.permissions ?? [];
  if (
    session.outcome === "interrupted" ||
    session.permissions?.length !== 1 ||
    rule?.effect !== "deny" ||
    rule.action !== "*" ||
    rule.resource !== "*"
  )
    return "blocked";
  const receipt = await ctx.session.prompt({
    sessionID,
    id,
    delivery: "queue",
    text: "OpenCode-Mobiltest: Prüfe nur die Anzeige des angehängten Farbstreifens. Antworte einmal mit „Mobiltest fortgesetzt.“ Verwende keine Werkzeuge und ändere nichts.",
    files: [{ name: "mobiltest.png", uri: "data:image/png;base64," + swatch }],
    metadata: { mobileTest: formID },
  });
  return receipt.id === id && receipt.sessionID === sessionID
    ? "queued"
    : "uncertain";
}

// Keep just the last result. OpenCode removes answered forms after a short
// time. A status read must never recreate a question, even after a restart.
export function probe(ctx, owned, deliver, { sessionID, action }, eventID) {
  const lane = `probe:${sessionID}`;
  return serialize(lane, async () => {
    const session = await owned(sessionID);
    const key = testKey(ctx.location.project.id, ctx.location.directory);
    if (
      session?.id !== `ses_${key}` ||
      session.metadata?.mobileTest !== key ||
      session.metadata.ralph ||
      session.agent !== "project_setup"
    )
      throw new Error("Zuordnung des Mobiltests prüfen.");
    const state = (await ctx.storage.get(lane)) ?? {
      round: 0,
      testCard: "none",
      testAlert: "none",
      testImage: "none",
    };
    const done = ["answered", "unclear", "cancelled", "uncertain"].includes(
      state.testCard,
    );
    if (!state.round && action === "status") return state;
    const start =
      (!state.round && action === "test") || (action === "repeat" && done);
    if (start) {
      if ((await ctx.session.form.list({ sessionID })).length)
        throw new Error("Offene Frage zuerst abschließen.");
      state.round++;
      // Persist before handing off: a lost response followed by form expiry
      // must not silently open the same question a second time.
      state.testCard = "creating";
      state.testAlert = "none";
      state.testImage = "none";
      await ctx.storage.set(lane, state);
    }
    if (!state.round) throw new Error("Zuerst den Mobiltest starten.");
    const formID =
      "frm_mobile" + digest(`${sessionID}:${state.round}`).slice(0, 36);
    if (eventID && eventID !== formID) return state;
    const finish = async () => {
      if (!["requested", "queued", "uncertain"].includes(state.testImage))
        return state;
      const send =
        state.testImage !== "queued" &&
        (eventID === formID || action === "test");
      const image = await imageResult(ctx, session, formID, send).catch(
        () => "uncertain",
      );
      if (image && image !== state.testImage) {
        state.testImage = image;
        await ctx.storage.set(lane, state);
      }
      return state;
    };
    if (done && action !== "repeat") return finish();
    const get = () => ctx.session.form.get({ sessionID, formID });
    let card;
    try {
      card = await get();
    } catch (error) {
      // The in-process plugin host uses the domain tag, unlike the HTTP client.
      if (error._tag !== "Form.NotFoundError" || error.id !== formID)
        throw error;
      if (!start) {
        state.testCard = "uncertain";
        await ctx.storage.set(lane, state);
        return state;
      }
      await ctx.session.form.create({
        id: formID,
        sessionID,
        title,
        metadata: { kind: "question", mobileTest: true },
        fields: [
          {
            type: "string",
            key: "received",
            required: true,
            title:
              "Hat dich die Mitteilung auf dem gesperrten iPhone direkt zu dieser Frage geführt?",
            options: [
              {
                value: "preview",
                label: "Ja, Bildprobe starten",
                description: "Eine Modellantwort mit Testbild, ohne Werkzeuge.",
              },
              { value: "yes", label: "Ja, ohne Bildprobe" },
              { value: "no", label: "Nein, manuell geöffnet" },
            ],
          },
        ],
      });
      card = await get();
    }
    if (
      card.id !== formID ||
      card.metadata?.mobileTest !== true ||
      card.metadata.kind !== "question" ||
      card.sessionID !== sessionID
    )
      throw new Error("Zuordnung der Testfrage prüfen.");
    const before = state.testCard;
    state.testCard = card.state.status;
    if (state.testCard === "answered") {
      const answer = card.state.answer.received;
      if (answer === "preview") state.testImage = "requested";
      else if (answer !== "yes") state.testCard = "unclear";
    }
    if (before !== state.testCard) await ctx.storage.set(lane, state);
    if (
      action !== "status" &&
      state.testCard === "pending" &&
      !["accepted", "generic", "native", "uncertain"].includes(state.testAlert)
    ) {
      state.testAlert = await deliver(session, {
        event: "decision",
        id: formID,
        formID,
      }).catch(() => "failed");
      await ctx.storage.set(lane, state);
    }
    return finish();
  });
}
