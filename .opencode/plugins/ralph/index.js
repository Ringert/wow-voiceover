import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const empty = { type: "object", properties: {}, additionalProperties: false };
const rpc = {
  id: "ralph.chat",
  events: {},
  methods: {
    ready: { input: empty, output: empty },
    notify: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          id: { type: "string" },
          event: { type: "string" },
          clear: { type: "boolean" },
        },
        required: ["sessionID", "id", "event"],
        additionalProperties: false,
      },
      output: empty,
    },
  },
};

// Keep build links, private paths, product details and replies off lock screens.
const labels = {
  start: "Ralph ist gestartet.",
  decision: "Eine Entscheidung ist offen.",
  merge: "Der geprüfte PR wartet auf deinen Merge.",
  test: "Ein Teststand wartet auf deine Rückmeldung.",
  complete: "Die Abnahme ist abgeschlossen.",
  blocked: "Ralph braucht deine Hilfe.",
  idle: "Ralph wartet auf eine ausführbare Aufgabe.",
  work: "Ralph hat eine Aufgabe übernommen.",
  pr: "Ein Pull Request ist offen.",
  automation: "Eine optionale Prüfung ist fehlgeschlagen.",
};

export default {
  id: "ralph-chat",
  async setup(ctx) {
    const directory = ctx.location.directory;
    // Product branches in a linked worktree may predate this plugin. Use the
    // plugin's own helper, keeping the session directory as the working path.
    const script = fileURLToPath(
      new URL("../../../tools/communication/context.mjs", import.meta.url),
    );
    const primary = async (sessionID) => {
      const session = await ctx.session.get({ sessionID });
      return (
        session.id === sessionID &&
        session.metadata?.ralph?.key &&
        !session.parentID &&
        !session.fork &&
        session.agent === "orchestrator" &&
        session.location.directory === directory &&
        session.projectID === ctx.location.project.id &&
        session.time.archived == null &&
        !session.revert
      );
    };
    const context = async (sessionID, formID) => {
      if (!(await primary(sessionID))) return null;
      const { stdout } = await execute(
        "node",
        ["--no-warnings", script, sessionID, ...(formID ? [formID] : [])],
        {
          cwd: directory,
          timeout: 8000,
          maxBuffer: 16384,
        },
      );
      return JSON.parse(stdout);
    };
    await ctx.session.hook("prompt", async (event) => {
      // The hook can run repeatedly before admission. Only tag the draft;
      // the worker processes admitted messages from durable history.
      const metadata = { ...event.metadata };
      delete metadata.ralphInput;
      event.metadata = metadata;
      if (metadata.ralphInternal || /^msg_[a-f0-9]{64}$/.test(event.messageID))
        return;
      const route = await context(event.sessionID).catch(() => null);
      if (route) event.metadata.ralphInput = { ...route, at: Date.now() };
    });
    await ctx.session.hook("context", async ({ tools, sessionID }) => {
      // Only a primary chat presents questions or design choices. Keep
      // permission prompts under OpenCode's own permission handling.
      const direct = Object.keys(tools).filter(
        (name) => name === "question" || name.startsWith("penpot_image_"),
      );
      if (!direct.length || !(await ctx.session.get({ sessionID })).parentID)
        return;
      for (const name of direct) delete tools[name];
    });

    await ctx.rpc.register(rpc, {
      ready: async () => ({}),
      notify: async ({ sessionID, id, event, clear }) => {
        if (
          !Object.hasOwn(labels, event) ||
          !/^ralph-[a-f0-9]{40}$/.test(id) ||
          !(await context(sessionID))
        )
          throw new Error("Unbekannte Ralph-Meldung.");
        const key = `${sessionID}:${id}`;
        if (clear) await ctx.experimental.push.clear([key]);
        else
          await ctx.experimental.push.send({
            sessionID,
            id: key,
            body: labels[event],
            attention: ["decision", "merge", "test", "blocked"].includes(event),
          });
        return {};
      },
    });
    await ctx.experimental.push.hook("send", async (event) => {
      if (event.directory !== directory || event.type === "plugin") return;
      if (
        event.type === "form" &&
        event.data.replySessionID &&
        event.data.replySessionID !== event.sessionID
      ) {
        event.skip = true;
        return;
      }
      if (!(await primary(event.sessionID))) return;
      if (event.type === "turn" && event.data.outcome === "succeeded") {
        // Native replies to a person's question still belong on their phone.
        // The plugin API exposes session.context, not the HTTP message client.
        // Stop at the preceding idle marker, even for long tool-heavy turns.
        const messages = await ctx.session.context({
          sessionID: event.sessionID,
        });
        const end = event.data.idleMessageID
          ? messages.findLastIndex(
              (item) => item.id === event.data.idleMessageID,
            )
          : messages.length - Number(messages.at(-1)?.type === "idle");
        let human = false;
        for (let i = end - 1; i >= 0; i--) {
          const item = messages[i];
          if (item.type === "idle") break;
          if (item.type !== "user" && item.type !== "synthetic") continue;
          human =
            item.type === "user" &&
            item.metadata?.ralphInput?.sessionID === event.sessionID &&
            !item.metadata?.ralphInternal &&
            !/^msg_[a-f0-9]{64}$/.test(item.id);
          break;
        }
        if (!human) event.skip = true;
      }
      if (event.type === "form") {
        const route = await context(event.sessionID);
        if (!route?.notifyDecision) event.skip = true;
      }
    });
    const controller = new AbortController();
    // Forms have a short retention period. Persist the actual API result even
    // when the foreground terminal is closed. Polling covers a missed event.
    void (async () => {
      for await (const event of ctx.event.subscribe({
        types: ["form.replied", "form.cancelled"],
        signal: controller.signal,
      })) {
        if (event.location?.directory !== directory || !event.data?.id)
          continue;
        const { sessionID, id } = event.data;
        if (id.startsWith("frm_ralph")) {
          await context(sessionID, id).catch(() => null);
        } else if (id.startsWith("frm_image")) {
          const save = fileURLToPath(
            new URL("../../../tools/penpot/save-answer.mjs", import.meta.url),
          );
          await execute("node", ["--no-warnings", save, sessionID, id], {
            cwd: directory,
            env: { ...process.env, RALPH_PENPOT_WORKTREE: directory },
            timeout: 20000,
            maxBuffer: 16384,
          }).catch(() => null);
        }
      }
    })().catch(() => {});
    return () => controller.abort();
  },
};
