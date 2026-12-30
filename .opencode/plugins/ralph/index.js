import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  allows,
  attention,
  labels,
  openQuestion,
  outcomes,
  privatePreview,
  request,
  sendOnce,
  string,
} from "../../../tools/communication/iphone/protocol.js";
import {
  ownsChat,
  trackReplies,
} from "../../../tools/communication/iphone/replies.js";
import { ralphSessionId } from "../../../tools/runtime/contracts.mjs";

const execute = promisify(execFile);
const empty = { type: "object", properties: {}, additionalProperties: false };
const rpc = {
  id: "ralph.chat",
  events: {},
  methods: {
    ready: { input: empty, output: empty },
    allows,
    notify: {
      input: {
        ...request,
        properties: {
          ...request.properties,
          clear: { type: "boolean" },
        },
        required: ["sessionID", "id", "event"],
      },
      output: { ...empty, properties: { status: string } },
    },
  },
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
    const primary = (sessionID, session) => {
      return (
        ownsChat(ctx, sessionID, session) &&
        session.metadata?.ralph?.key &&
        ralphSessionId(directory, session.metadata.ralph.key) === sessionID
      );
    };
    const context = async (sessionID, ...args) => {
      if (!primary(sessionID, await ctx.session.get({ sessionID })))
        return null;
      const { stdout } = await execute(
        "node",
        ["--no-warnings", script, sessionID, ...args],
        {
          cwd: directory,
          timeout: 8000,
          maxBuffer: 16384,
        },
      );
      return JSON.parse(stdout);
    };
    const allowed = async ({ sessionID, event, id, formID, reminder }) =>
      Object.hasOwn(labels, event) &&
      (id === undefined || /^ralph-[a-f0-9]{40}$/.test(id)) &&
      (formID === undefined || /^frm_[a-zA-Z0-9_-]{1,200}$/.test(formID)) &&
      Boolean(id || formID) &&
      (await context(
        sessionID,
        "--push",
        JSON.stringify({ event, id, formID, reminder }),
      )) === true;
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
        (name) =>
          name === "question" ||
          name === "notify_phone" ||
          name.startsWith("penpot_image_"),
      );
      if (!direct.length || !(await ctx.session.get({ sessionID })).parentID)
        return;
      for (const name of direct) delete tools[name];
    });

    await ctx.rpc.register(rpc, {
      ready: async () => ({}),
      allows: async (input) => ({ allowed: await allowed(input) }),
      notify: async (input) => {
        const { sessionID, id, event, clear } = input;
        if (
          !Object.hasOwn(labels, event) ||
          !/^ralph-[a-f0-9]{40}$/.test(id) ||
          (clear && !(await context(sessionID)))
        )
          throw new Error("Unbekannte Ralph-Meldung.");
        const key = `${sessionID}:${id}`;
        if (clear) {
          await ctx.experimental.push.clear([key]);
          return {};
        }
        const status = await sendOnce(
          ctx.storage,
          `native:${sessionID}`,
          `${id}:${input.reminder ?? ""}`,
          async () => {
            if (!(await allowed(input))) return "off";
            if (
              input.formID &&
              !(await openQuestion(ctx, sessionID, input.formID, true))
            )
              return "off";
            await ctx.experimental.push.send({
              sessionID,
              id: key,
              title: "Ralph",
              body: labels[event],
              attention: attention(event),
            });
            return "submitted";
          },
        );
        return { status };
      },
    });
    const controller = new AbortController();
    const reply = await trackReplies(ctx, controller.signal);
    await ctx.experimental.push.hook("send", async (event) => {
      if (
        event.directory !== directory ||
        !["form", "turn"].includes(event.type)
      )
        return;
      if (
        event.type === "form" &&
        event.data.replySessionID &&
        event.data.replySessionID !== event.sessionID
      ) {
        event.skip = true;
        return;
      }
      const session = await ctx.session.get({ sessionID: event.sessionID });
      const ralph = Boolean(session.metadata?.ralph);
      if (ralph && !primary(event.sessionID, session)) {
        event.skip = true;
        return;
      }
      const title = ralph ? "Ralph" : "OpenCode";
      if (event.type === "turn") {
        privatePreview(event, title);
        const result = await reply(
          session,
          event.data.idleMessageID,
          event.data.outcome,
        );
        if (!result.prompt || result.separate) event.skip = true;
      }
      if (event.type === "form") {
        const formID = event.data.formID;
        const category =
          ralph && formID?.startsWith("frm_ralph")
            ? (await context(event.sessionID))?.target?.kind === "beta"
              ? "test"
              : "decision"
            : "decision";
        if (
          ralph &&
          !(await allowed({
            sessionID: event.sessionID,
            formID,
            event: category,
          }))
        )
          event.skip = true;
        privatePreview(event, title, category);
      }
    });
    // OpenCode 2.6.7 holds the native turn alert while *any* child runs.
    // A reply with only unrelated children left takes this path instead.
    // Both routes make the same decision even if a job finishes in between.
    const separateReply = async ({ data: { sessionID }, id }) => {
      const session = await ctx.session.get({ sessionID });
      const ralph = Boolean(session.metadata?.ralph);
      if (
        ralph
          ? !primary(sessionID, session)
          : !ownsChat(ctx, sessionID, session)
      )
        return;
      const idleID = id.replace(/^evt_/, "msg_");
      const { prompt, separate } = await reply(session, idleID, "succeeded");
      if (!separate || (await ctx.session.form.list({ sessionID })).length)
        return;
      await sendOnce(
        ctx.storage,
        `native:${sessionID}`,
        prompt.id,
        async () => {
          const current = await ctx.session.get({ sessionID });
          if (
            !ownsChat(ctx, sessionID, current) ||
            current.metadata?.ralph?.key !== session.metadata?.ralph?.key
          )
            return "off";
          const active = await reply(current, idleID, "succeeded");
          if (
            controller.signal.aborted ||
            !active.separate ||
            active.prompt.id !== prompt.id
          )
            return "off";
          await ctx.experimental.push.send({
            sessionID,
            id: sessionID,
            title: ralph ? "Ralph" : "OpenCode",
            body: outcomes.succeeded,
          });
          return "submitted";
        },
      );
    };
    // Forms have a short retention period. Persist the actual API result even
    // when the foreground terminal is closed. Polling covers a missed event.
    void (async () => {
      for await (const event of ctx.event.subscribe({
        types: [
          "form.replied",
          "form.cancelled",
          "session.execution.succeeded",
        ],
        signal: controller.signal,
      })) {
        if (event.type === "session.execution.succeeded") {
          if (!event.location || event.location.directory === directory)
            void separateReply(event).catch(() => {});
          continue;
        }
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
