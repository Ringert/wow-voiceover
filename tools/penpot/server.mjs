import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { importCode, requireSharp } from "./assets.mjs";
import { chatTool } from "./chat.mjs";
import { checkGroup, checkStaging, publish, snapshot } from "./gallery.mjs";
import { prepareRound } from "./proposals.mjs";
import { workspace } from "./workspace.mjs";
import { maxScreenshots } from "../runtime/screenshots.mjs";

// Use the pinned MCP SDK shipped in the Dev Container. Listing tools needs
// neither a running Docker daemon nor a Penpot account.
const require = createRequire("/opt/codex-runtime/package.json");
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const {
  StdioServerTransport,
} = require("@modelcontextprotocol/sdk/server/stdio.js");

const {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} = require("@modelcontextprotocol/sdk/types.js");

const string = { type: "string", minLength: 1 };
const number = { type: "integer", minimum: 1 };
const images = {
  type: "array",
  items: string,
  minItems: 1,
  maxItems: maxScreenshots,
};
const definitions = [
  [
    "image_preview",
    "Nur Original-Hauptchat, ohne open: 1–4 geprüfte eigene Bilder aus .local/screenshots/ als PNGs im Chat zeigen. Dateinamen und SHA-256 in gleicher Reihenfolge. reviewed erst nach Sicht- und Datenschutzprüfung setzen. Für eine Frage blockerKey aus prepare_round oder bild:<thema>:<runde> angeben; danach image_question.",
    {
      screenshots: images,
      sha256: images,
      reviewed: { type: "boolean", const: true },
      blockerKey: string,
    },
  ],
  [
    "image_question",
    "Nur Original-Hauptchat: nach image_preview genau eine native Fragekarte mit eigener Antwort öffnen. captions beschreiben die Bilder in Reihenfolge. Danach image_status mit wait:true.",
    { handle: string, title: string, question: string, captions: images },
  ],
  [
    "image_status",
    "Nur Original-Hauptchat: offene Bildrunde lesen, mit wait:true bis zu zehn Minuten auf die Antwort derselben Karte warten. Bei uncertain keine zweite Frage.",
    { wait: { type: "boolean" } },
  ],
  [
    "image_finish",
    "Nur Original-Hauptchat: nach Sicherung der Antwort oder des Abbruchs die Karte abschließen. Nur eine ausdrückliche Wahl erlaubt die Übernahme eines Entwurfs.",
    { handle: string },
  ],
  [
    "open",
    "Startet das selbst gehostete Penpot für eine App im Dev Container. Das App-Kürzel bestimmt den Ordner unter mockups/. Nur ein Designer je Worktree.",
    { app: string },
  ],
  [
    "high_level_overview",
    "Penpot-MCP-Anleitung nach open lesen, bevor du den Entwurf bearbeitest.",
    {},
  ],
  [
    "api_info",
    "Penpot-Plugin-API zu einem Typ und optional einem Mitglied nachschlagen.",
    { type: string, member: string },
  ],
  [
    "execute_code",
    "JavaScript im aktiven Penpot-Plugin ausführen. Nutze penpot, penpotUtils, storage und return. Nur die geöffnete Datei bearbeiten. Vorher high_level_overview lesen, nach Änderungen an Tokenwerten apply_tokens aufrufen.",
    { code: string },
  ],
  [
    "apply_tokens",
    "Nach Änderungen an Design-Tokens: aktive Werte auf verknüpfte Ebenen aller Seiten übertragen. Anschließend die betroffenen Screens prüfen.",
    {},
  ],
  [
    "import_image",
    "Ein freigegebenes PNG, JPEG oder WebP aus .local/penpot-assets/ als Bildfläche auf der aktiven Seite einbetten. Nur Dateiname, bis 6 MiB. Anschließend über shapeId im Board platzieren.",
    { file: string },
  ],
  [
    "export_shape",
    "Die Ansicht einer Penpot-Form oder eines Boards als PNG prüfen. shapeId ist die UUID, page oder selection.",
    { shapeId: string },
  ],
  [
    "prepare_round",
    "Grunddesign: 1–4 oberste Boards „vorschlag / Kurzname“ in der angegebenen Reihenfolge als PNGs in .local/screenshots/ ablegen. Liefert choices, blockerKey, screenshots und sha256 für den Hauptchat. Kein Versand, kein Galerieexport.",
    {
      round: number,
      boards: {
        type: "array",
        items: string,
        minItems: 1,
        maxItems: maxScreenshots,
        uniqueItems: true,
      },
    },
  ],
  [
    "save",
    "Exportiert die .penpot-Datei und alle markierten Boards nach mockups/. group ist setup (gewähltes Grunddesign), system, epic-<nummer>, bug-<nummer> oder direct. Bei gewollten Löschungen die entfallenden PNG-Pfade in remove nennen. Danach Bilder öffnen und Änderungen prüfen.",
    {
      group: string,
      remove: { type: "array", items: string, uniqueItems: true },
    },
  ],
  [
    "close",
    "Editor und lokale Penpot-Dienste beenden. Bei der Designwahl nach prepare_round direkt schließen. Für die spätere Git-Übergabe zuvor save verwenden. Lokale Volumes bleiben erhalten.",
    {},
  ],
];

const tools = definitions.map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    additionalProperties: false,
    required: Object.keys(properties).filter(
      (key) => !["member", "remove", "blockerKey", "wait"].includes(key),
    ),
  },
}));

const server = new Server(
  { name: "penpot-workspace", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

let active;
let busy = false;
const stopping = new AbortController();
let idle;

function text(value) {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value),
      },
    ],
  };
}

async function open(app, owner, signal) {
  if (active) {
    throw new Error(
      `Penpot ist bereits für ${active.app} geöffnet. Erst die laufende Bearbeitung abschließen.`,
    );
  }

  checkStaging();
  const { base, source } = snapshot(app);
  requireSharp();
  const stack = await workspace();
  try {
    const editor = await stack.start(app, base, source, signal);
    active = { app, owner, base, editor, stack };

    return text({
      app,
      fileId: editor.fileId,
      revision: editor.revision,
      source: editor.resumed ? "local" : source ? "git" : "new",
      unexported: editor.savedRevision !== editor.revision,
    });
  } catch (error) {
    await stack.stop();
    throw error;
  }
}

async function close() {
  if (!active) {
    return;
  }
  const { editor, stack } = active;
  active = undefined;
  try {
    await editor.close();
  } finally {
    await stack.stop();
  }
}

function call(name, args) {
  return active.editor.request({
    action: "call",
    params: { name, arguments: args },
  });
}

function execute(code) {
  active.editor.checkBranch();
  if (typeof code !== "string" || !code.trim()) {
    throw new Error("JavaScript für das Penpot-Plugin angeben.");
  }

  return call("execute_code", {
    code: `if (penpot.currentFile?.id !== ${JSON.stringify(active.editor.fileId)}) { throw Error("Falsche Datei"); }\n${code}`,
  });
}

// Sent to the plugin as JavaScript. A page switch during an edit or token
// propagation can leave text on inactive pages without measured positions.
async function measureText(penpot, boards) {
  await penpot.waitForLayoutUpdate();
  await penpot.waitForSave();

  const original = penpot.currentPage.id;
  try {
    for (const page of penpot.currentFile.pages) {
      if (
        page.id === original ||
        (boards &&
          !page.root.children.some((shape) => boards.includes(shape.id))) ||
        !page.findShapes({ type: "text" }).length
      ) {
        continue;
      }
      await penpot.openPage(page);
      await penpot.waitForLayoutUpdate();
      await penpot.waitForSave();
    }
  } finally {
    if (penpot.currentPage.id !== original) {
      await penpot.openPage(original);
    }
  }
}

async function updateDesignTokens(penpot, measure) {
  const catalog = penpot.library.local.tokens;
  const themes = catalog.themes.filter((theme) => theme.active);
  const sets = catalog.sets.filter((set) => set.active);
  if (!sets.length) {
    throw new Error("Zuerst ein Token-Set aktivieren.");
  }

  // Reapplying the existing selection propagates values without switching themes.
  const current = themes[0] ?? sets[0];
  current.active = true;
  await measure(penpot);

  return {
    activeThemes: themes.map((theme) => theme.name),
    activeSets: sets.map((set) => set.name),
  };
}

async function applyTokens(signal) {
  // Penpot 2.20 schedules its token library sync five seconds after an edit.
  await delay(5000, undefined, { signal });

  return execute(`return (${updateDesignTokens})(penpot, ${measureText});`);
}

async function overview() {
  const result = await call("high_level_overview", {});
  if (!result.isError) {
    result.content.unshift({
      type: "text",
      text: "Lokale Vorlage: Der Editor ist bereits verbunden. Nur die geöffnete Datei bearbeiten. Dateiverwaltung über penpot_open, penpot_save und penpot_close. Nutze penpot_execute_code, penpot_api_info, penpot_export_shape und penpot_import_image mit den lokalen Werkzeugparametern. Nach Änderungen an Tokenwerten penpot_apply_tokens aufrufen. Für die private Designwahl penpot_prepare_round verwenden, vor penpot_save alle Vorschlagsboards entfernen.",
    });
  }

  return result;
}

async function render(shapeId) {
  const response = await call("export_shape", { shapeId });
  const image = response.content[0];
  if (response.isError || image?.mimeType !== "image/png") {
    throw new Error(
      `Penpot konnte Board ${shapeId} nicht als PNG exportieren.`,
    );
  }

  return Buffer.from(image.data, "base64");
}

async function exportState(signal, boards) {
  const { base, editor } = active;
  const file = await execute("return penpot.currentFile?.id");

  if (
    file.isError ||
    JSON.parse(file.content[0].text).result !== editor.fileId
  ) {
    throw new Error(
      "Die aktive Penpot-Datei hat gewechselt. Vor dem Export erneut öffnen.",
    );
  }

  let revision = await editor.request({ action: "revision" });
  if (base === "empty" || revision !== editor.savedRevision) {
    const layout = await execute(
      `await (${measureText})(penpot, ${JSON.stringify(boards)}); return true;`,
    );
    if (layout.isError) {
      throw new Error("Textpositionen vor dem Penpot-Export prüfen.");
    }
    // Let Penpot persist its own layout changes before pinning the revision.
    revision = await editor.request({ action: "revision" });
  }
  signal.throwIfAborted();
  editor.checkBranch();
  const verify = async () => {
    if (revision !== (await editor.request({ action: "revision" }))) {
      throw new Error(
        "Penpot wurde während des Exports geändert. Entwurf prüfen und erneut speichern.",
      );
    }
    signal.throwIfAborted();
    editor.checkBranch();
  };

  return { revision, verify };
}

async function inspectBoards(ids) {
  const result = await execute(`const ids = ${JSON.stringify(ids)};
    return penpot.currentFile.pages.flatMap(page => page.root.children
      .filter(shape => shape.type === "board" && ids.includes(shape.id))
      .map(({id, name, width, height}) => ({id, name, width, height})));`);

  if (result.isError) {
    throw new Error("Vorschlagsboards in der geöffneten App-Datei prüfen.");
  }

  return JSON.parse(result.content[0].text).result;
}

async function save({ group, remove }, signal) {
  const { app, base, editor } = active;
  const { revision, verify } = await exportState(signal);
  // Even an unchanged Penpot export includes new metadata and asset IDs.
  // Keep the Git archive and its PNGs byte-identical on a read-only visit.
  if (base !== "empty" && revision === editor.savedRevision) {
    const current = snapshot(app);
    if (base !== current.base || remove?.length) {
      throw new Error(
        "Keine passende Änderung in Penpot. Git-Stand und Auftrag prüfen.",
      );
    }
    checkGroup(current.screens, group);

    return text({
      path: `mockups/${app}`,
      revision,
      screens: current.screens,
      changed: [],
      removed: [],
      unchanged: true,
    });
  }

  const source = Buffer.from(
    await editor.request({ action: "archive" }),
    "base64",
  );

  const result = await publish({
    app,
    base,
    source,
    group,
    remove,
    render: (id) => {
      signal.throwIfAborted();

      return render(id);
    },
    verify,
  });

  active.base = result.base;
  editor.remember(result.base, revision);
  editor.savedRevision = revision;

  return text({ path: `mockups/${app}`, revision, ...result });
}

async function perform({ name, arguments: args = {}, _meta }, signal) {
  const owner = _meta?.["ai.opencode/sessionID"];
  if (typeof owner !== "string" || !owner) {
    throw new Error("Eine OpenCode-Sitzung wird benötigt.");
  }
  if (name.startsWith("image_") && tools.some((tool) => tool.name === name)) {
    const { projectOpenCode } = await import("../runtime/opencode.mjs");
    return chatTool(
      resolve(import.meta.dirname, "../.."),
      owner,
      name,
      args,
      await projectOpenCode(),
      signal,
    );
  }
  if (name === "open") {
    return open(args.app, owner, signal);
  }
  if (!active || active.owner !== owner) {
    throw new Error(
      "Keine eigene Penpot-Sitzung. Zuerst penpot_open aufrufen.",
    );
  }

  switch (name) {
    case "close":
      await close();

      return text("Penpot beendet.");
    case "save":
      return save(args, signal);
    case "prepare_round": {
      const { verify } = await exportState(signal, args.boards);

      return text(
        await prepareRound(args, {
          app: active.app,
          inspect: inspectBoards,
          render,
          verify,
        }),
      );
    }
    case "high_level_overview":
      return overview();
    case "api_info":
      return call("penpot_api_info", { type: args.type, member: args.member });
    case "execute_code":
      return execute(args.code);
    case "apply_tokens":
      return applyTokens(signal);
    case "import_image":
      return execute(await importCode(args.file));
    case "export_shape":
      if (!/^(?:[\da-f-]{36}|page|selection)$/.test(args.shapeId)) {
        throw new Error("Board-ID, page oder selection angeben.");
      }

      return call(name, { shapeId: args.shapeId });
    default:
      throw new Error("Unbekanntes Penpot-Werkzeug.");
  }
}

async function release() {
  clearTimeout(idle);
  if (busy) {
    return;
  }
  busy = true;
  try {
    await close();
  } catch (error) {
    console.error(error.message);
  } finally {
    busy = false;
  }
}

function shutdown() {
  stopping.abort();
  process.stdin.pause();
  void release();
}

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
server.setRequestHandler(
  CallToolRequestSchema,
  async ({ params }, { signal }) => {
    if (busy || stopping.signal.aborted) {
      return {
        ...text("Penpot-Werkzeuge nacheinander aufrufen."),
        isError: true,
      };
    }
    clearTimeout(idle);
    busy = true;
    try {
      return await perform(params, AbortSignal.any([signal, stopping.signal]));
    } catch (error) {
      return { ...text(error.message ?? String(error)), isError: true };
    } finally {
      busy = false;
      if (stopping.signal.aborted) {
        await release();
      } else if (active) {
        idle = setTimeout(release, 20 * 60 * 1000).unref();
      }
    }
  },
);
process.stdin.once("end", shutdown);
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
server.onclose = shutdown;
await server.connect(new StdioServerTransport());
