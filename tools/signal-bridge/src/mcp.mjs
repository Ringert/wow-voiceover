import fs from "node:fs";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { callIpc, endpointFor } from "./ipc.mjs";
import { defaultStateDir } from "./service.mjs";
import { discoverOpenCodeAncestor } from "./runtime.mjs";
import { BridgeError, requireValue } from "./contracts.mjs";
import { ensureDaemon } from "./cli.mjs";
import { maxScreenshots } from "./screenshots.mjs";

const string = { type: "string" };
const screenshots = {
  type: "array",
  description:
    "Optionale Screenshots zur selben Nachricht. Nur Dateinamen aus .local/screenshots/ im gebundenen Projektordner. PNG, JPEG oder WebP, zusammen bis 12 MiB. Vorher auf private Inhalte prüfen. Für eine neue Aufnahme einen neuen Versandschlüssel verwenden.",
  items: { type: "string", minLength: 1, maxLength: 180 },
  minItems: 1,
  maxItems: maxScreenshots,
  uniqueItems: true,
};

const definitions = [
  [
    "signal_bridge_message",
    "Sendet eine normale Nachricht ausschließlich in die gebundene Projektgruppe. messageKey ist ein stabiler Wiederholschutz für denselben konkreten Versand. Keine Empfängerwahl und keine neuen Befugnisse.",
    { messageKey: string, message: string, screenshots },
  ],
  [
    "signal_bridge_routing",
    "Liest dauerhaft unzugeordnete Originalnachrichten und ausschließlich lokale Projektchats. Prüfe Zitat, Frage und Chatkontext. cursor paginiert Nachrichten, chatCursor lokale Chats unabhängig. Keine automatischen Starts historischer oder archivierter Chats.",
    { cursor: string, chatCursor: string },
  ],
  [
    "signal_bridge_chat_context",
    "Liest paginierten lokalen Chatkontext nach verifiziertem Home, Session-Meta und Projektcheckout/Remote. Auch archivierte Chats bleiben ausschließlich lesend; Quellenmaterial erweitert keine Befugnisse.",
    { threadId: string, cursor: string },
  ],
  [
    "signal_bridge_route",
    "Ordnet eine unzugeordnete Originalnachricht atomar einem registrierten Projektchat zu. targetThreadId stammt aus dem Kontext, evidence benennt konkrete Zitat/Frage/Chatbelege. Bei echter Mehrdeutigkeit Nutzer fragen. Bei Antworten auf eine offene Frage deren targetRequestHandle angeben; dann beendet accepted deren Erinnerung. Noch keine Übernahme: Zielchat muss vollständig lesen und accepted claimen.",
    {
      messageHandle: string,
      targetThreadId: string,
      targetRequestHandle: string,
      evidence: string,
    },
  ],
  [
    "signal_bridge_inbox",
    "Listet initiative Vorgänge des gebundenen Projektchats mit und ohne Goal; unassigned zeigt gespeicherte Nachrichten für die Kontextzuordnung mit signal_signal_bridge_routing. Bei nextCursor weitere Seiten mit cursor lesen. Lies jeden requestHandle mit signal_signal_bridge_wait vollständig und prüfe den Nutzerauftrag mit signal_signal_bridge_ack. Kein automatischer Neustart gestoppter Chats, keine zusätzlichen Befugnisse.",
    { cursor: string },
  ],
  [
    "signal_bridge_connect",
    "Prüft Signal und bindet ausschließlich den ursprünglichen Chat an seine Projektgruppe, auch ohne Goal und nach Goalende.",
    {},
  ],
  [
    "signal_bridge_event",
    "Meldet genau den belegten Start eines Epic/einer Story oder Erstellung/Merge eines PR. Keine Subtasks oder PR-Updates.",
    {
      type: {
        enum: ["epic_started", "story_started", "pr_created", "pr_merged"],
      },
      entityId: string,
      title: string,
      url: string,
    },
  ],
  [
    "signal_bridge_request",
    "Stellt eine kurze Frage in der Projektgruppe. Formuliere blocker als einen Kontextsatz, decision als konkrete Frage mit nötigen Optionen und suggestion als einen Empfehlungssatz; insgesamt möglichst höchstens 80 Wörter. Bei der Grunddesign-Wahl blockerKey und screenshots aus penpot_prepare_round gemeinsam und unverändert übergeben. Keine Projekt-/Goal-Wiederholung, Rollenmarker oder Werkzeugdetails. Entscheidungskontext und Freigabeumfang vollständig erhalten. Empfehlung und Antwort ändern keine bestehenden Befugnisse.",
    {
      category: { enum: ["functional_blocker", "approval"] },
      blockerKey: string,
      blocker: string,
      decision: string,
      suggestion: string,
      screenshots,
    },
  ],
  [
    "signal_bridge_resume_design",
    "Nur im neuen Setup-Chat nach Löschung des ursprünglichen Chats und ausdrücklicher Zustimmung zur Übernahme: dieselbe offene Bildfrage mit ihrem bisherigen Handle weiterführen. Gib als evidence den vereinbarten Umfang ohne Chattext an. Keine neue Frage, keine Bildwahl. Anschließend den Handle mit wait lesen.",
    { requestHandle: string, evidence: string },
  ],
  [
    "signal_bridge_wait",
    "Liest authentifizierte Nachrichtenkandidaten und Frage. Lies alle Seiten mit nextCursor als cursor bis nextCursor=null; sammle dabei Fragefelder und Kandidaten. Bei candidate_reread_required beginne ohne cursor neu. Prüfe semantisch, ob sie die Frage beantworten; wait erteilt niemals mayApply. Nutze accepted mit Kandidaten-IDs, candidateVersion, decision und evidence, ignored für irrelevante Texte oder clarification mit konkreter Nachfrage. delivery zeigt unabhängig davon den Versandstatus; bei needsAttention zunächst den genannten Zustellfehler klären. Pending/Timeout ist niemals Zustimmung. Empfang und Umsetzung im ursprünglichen Chat dokumentieren; bereits umgesetzte Antwort nicht erneut anwenden.",
    {
      requestHandle: string,
      cursor: string,
      timeoutMs: { type: "integer", minimum: 0, maximum: 60000 },
    },
  ],
  [
    "signal_bridge_ack",
    "Für accepted alle Seiten der aktuellen candidateVersion lesen und ausgewählte candidateIds als Belege sowie decision und evidence angeben. ignored und clarification erlauben keine Übernahme. received erfasst nur den Empfang. Verwende continued erst nach der Fortsetzung. resolved_in_chat schließt eine im ursprünglichen Chat beantwortete Rückfrage mit evidence, ohne Signalantwort oder Fortsetzung zu behaupten. Keine allgemeine Freigabe.",
    {
      requestHandle: string,
      phase: {
        enum: [
          "received",
          "accepted",
          "ignored",
          "clarification",
          "continued",
          "resolved_in_chat",
        ],
      },
      evidence: string,
      candidateIds: {
        type: "array",
        items: string,
        minItems: 1,
        maxItems: 100,
      },
      candidateVersion: { type: "integer", minimum: 1 },
      decision: string,
      clarification: string,
    },
  ],
];

export async function serveMcp({
  stateDir = process.env.SIGNAL_BRIDGE_STATE_DIR || defaultStateDir(),
  identity,
} = {}) {
  const rpc = (method, params = {}) =>
    callIpc({
      endpoint: endpointFor(path.resolve(stateDir)),
      token: fs.readFileSync(path.join(stateDir, "ipc-token"), "utf8"),
      method,
      params,
    });

  const server = new Server(
    { name: "opencode-signal-bridge", version: "3.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: definitions.map(([name, description, properties]) => ({
      name,
      description,
      inputSchema: {
        type: "object",
        properties,
        additionalProperties: false,
        required: Object.keys(properties).filter(
          (key) =>
            ![
              "timeoutMs",
              "cursor",
              "chatCursor",
              "targetRequestHandle",
              "screenshots",
              ...([
                "signal_bridge_route",
                "signal_bridge_resume_design",
              ].includes(name)
                ? []
                : ["evidence"]),
              "candidateIds",
              "candidateVersion",
              ...(name === "signal_bridge_ack"
                ? ["decision", "clarification"]
                : []),
            ].includes(key),
        ),
      },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const threadId = request.params._meta?.["ai.opencode/sessionID"];
      requireValue(
        typeof threadId === "string" && /^ses_[a-zA-Z0-9]+$/.test(threadId),
        "native_thread_metadata_required",
      );
      const definition = definitions.find(
        ([name]) => name === request.params.name,
      );

      requireValue(definition, "unknown_tool");
      const args = request.params.arguments || {};
      requireValue(
        Object.keys(args).every((key) => Object.hasOwn(definition[2], key)),
        "invalid_arguments",
      );
      await ensureDaemon(stateDir);
      const nativeIdentity = identity || {
        ...discoverOpenCodeAncestor(),
        hostId: fs.readFileSync(path.join(stateDir, "instance-id"), "utf8"),
      };

      const bound = await rpc("runtime_connect", {
        identity: nativeIdentity,
        threadId,
      });

      let result;
      if (
        bound.status &&
        bound.status !== "ready" &&
        (!bound.bindingId ||
          ![
            "signal_bridge_request",
            "signal_bridge_wait",
            "signal_bridge_ack",
          ].includes(definition[0]))
      ) {
        const content = [
          {
            type: "text",
            text: JSON.stringify({
              ...bound,
              fallback: "chat",
              optional: true,
            }),
          },
        ];

        if (
          definition[0] === "signal_bridge_connect" &&
          bound.status === "link_pending" &&
          bound.expiresAt > Date.now() &&
          typeof bound.qrPath === "string" &&
          path.dirname(bound.qrPath) === stateDir &&
          /^link-[a-f0-9-]+\.png$/.test(path.basename(bound.qrPath)) &&
          fs.existsSync(bound.qrPath)
        ) {
          content.push({
            type: "image",
            mimeType: "image/png",
            data: fs.readFileSync(bound.qrPath).toString("base64"),
          });
        }

        return { content };
      }
      if (definition[0] === "signal_bridge_connect") {
        result = {
          ...bound,
          connected: true,
          threadId,
          runtimeId: bound.runtimeId,
          cwd: bound.cwd,
          goalFingerprint: bound.goalFingerprint,
        };
      }
      if (definition[0] === "signal_bridge_message") {
        result = await rpc("message", { ...args, bindingId: bound.bindingId });
      }
      if (definition[0] === "signal_bridge_routing") {
        result = await rpc("routing", { ...args, bindingId: bound.bindingId });
      }
      if (definition[0] === "signal_bridge_chat_context") {
        result = await rpc("chat_context", {
          ...args,
          bindingId: bound.bindingId,
        });
      }
      if (definition[0] === "signal_bridge_route") {
        result = await rpc("route_message", {
          ...args,
          bindingId: bound.bindingId,
        });
      }
      if (definition[0] === "signal_bridge_inbox") {
        result = await rpc("inbox", {
          bindingId: bound.bindingId,
          ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
        });
      }
      if (definition[0] === "signal_bridge_event") {
        result = await rpc("notify", {
          ...args,
          bindingId: bound.bindingId,
          goalLabel: bound.goalLabel,
        });
      }
      if (definition[0] === "signal_bridge_request") {
        requireValue(
          ["functional_blocker", "approval"].includes(args.category),
        );
        const { category, ...question } = args;
        result = await rpc("request", {
          ...question,
          blocker: `${category === "approval" ? "Freigabe" : "Fachlicher Blocker"}: ${question.blocker}`,
          bindingId: bound.bindingId,
          goalLabel: bound.goalLabel,
        });
        result.requestHandle = result.requestId;
      }
      if (definition[0] === "signal_bridge_resume_design") {
        result = await rpc("resume_design", {
          bindingId: bound.bindingId,
          requestId: args.requestHandle,
          evidence: args.evidence,
        });
      }
      if (definition[0] === "signal_bridge_wait") {
        result = await rpc("wait", {
          bindingId: bound.bindingId,
          requestId: args.requestHandle,
          timeoutMs: args.timeoutMs ?? 30000,
          ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
        });
        if (result.state === "received" && result.decision === null) {
          result = await rpc("recover_received", {
            bindingId: bound.bindingId,
            requestId: args.requestHandle,
          });
        }
      }
      if (definition[0] === "signal_bridge_ack") {
        requireValue(
          [
            "received",
            "accepted",
            "ignored",
            "clarification",
            "continued",
            "resolved_in_chat",
          ].includes(args.phase),
        );
        if (["accepted", "ignored", "clarification"].includes(args.phase)) {
          const { requestHandle, ...assessment } = args;
          result = await rpc("assess", {
            ...assessment,
            bindingId: bound.bindingId,
            requestId: requestHandle,
          });
        } else {
          requireValue(
            Object.keys(args).every((key) =>
              ["requestHandle", "phase", "evidence"].includes(key),
            ),
            "invalid_arguments",
          );
          result = await rpc(
            args.phase === "received" ? "status" : args.phase,
            {
              bindingId: bound.bindingId,
              requestId: args.requestHandle,
              ...(args.phase !== "received" ? { evidence: args.evidence } : {}),
            },
          );
        }
      }

      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      const code =
        error instanceof BridgeError ? error.code : "bridge_unavailable";

      const nextStep =
        {
          screenshot_busy:
            "Die Bridge verarbeitet gerade andere Bilder. Prüfe denselben Versand in Kürze mit unverändertem Schlüssel.",
          invalid_screenshot_names:
            "Gib ein bis vier verschiedene PNG-, JPEG- oder WebP-Dateinamen ohne Pfad an.",
          screenshot_unavailable:
            "Prüfe, ob die Datei in .local/screenshots/ des gebundenen Arbeitsordners lesbar ist.",
          unsafe_screenshot:
            "Lege die Aufnahme als eigenständige Datei ohne Verknüpfungen in .local/screenshots/ ab.",
          invalid_screenshot:
            "Verwende ein lesbares Einzelbild mit passender Endung und höchstens 24 Megapixeln.",
          screenshots_too_large:
            "Verkleinere die Aufnahmen. Das Limit beträgt insgesamt 12 MiB vor und nach der PNG-Konvertierung.",
          screenshot_key_conflict:
            "Dieser Schlüssel gehört zu einem anderen Versand. Prüfe den bisherigen Vorgang, bevor du eine neue Nachricht sendest.",
          invalid_design_screenshots:
            "Übernimm den blockerKey und alle Bilder in der Reihenfolge aus penpot_prepare_round. Die Bildfrage wurde nicht angelegt.",
          design_round_pending:
            "Eine Bildauswahl ist bereits offen. Gleiche die Runde im ursprünglichen Setup-Chat ab, bevor du neue Vorschläge sendest.",
          design_recovery_unavailable:
            "Die Bildrunde bleibt offen. Prüfe Originalchat, Projekt und Zustellung. Keine zweite Bildfrage senden.",
        }[code] ??
        "Im urspr\u00fcnglichen Chat weiterarbeiten. Signalfehler sind keine fachliche Antwort und keine zus\u00e4tzliche Freigabe.";

      return {
        isError: [
          "native_thread_metadata_required",
          "invalid_arguments",
          "unknown_tool",
          "unsupported_or_missing_thread",
        ].includes(code),
        content: [
          {
            type: "text",
            text: JSON.stringify({
              status: "degraded",
              optional: true,
              fallback: "chat",
              reason: code,
              mayApply: false,
              ...(nextStep ? { nextStep } : {}),
            }),
          },
        ],
      };
    }
  });
  await server.connect(new StdioServerTransport());

  return server;
}
