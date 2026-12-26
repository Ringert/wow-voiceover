// Runs inside the pinned exporter image. Only this process holds the browser
// session and the MCP bearer token. No host browser, CDP port or profile mount.
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const origin = "http://localhost:8080";
const browser = await chromium.launch();
const page = await browser.newPage({ locale: "en-US" });
let token;
let projectId;
let fileId;

// Penpot 2.20 sends one JSON data line per event, including progress before
// the terminal import/export event. A successful HTTP status alone is not enough.
function event(text, name) {
  const record = text
    .replaceAll("\r\n", "\n")
    .split("\n\n")
    .find((part) => part.startsWith(`event: ${name}\n`));

  const data = record?.split("\n").find((line) => line.startsWith("data: "));
  if (!data) {
    throw new Error(`Penpot: Ereignis ${name} fehlt.`);
  }

  return JSON.parse(data.slice(6));
}

async function command(method, data, multipart = false) {
  const response = await page.request.post(
    `${origin}/api/main/methods/${method}`,
    {
      headers: { accept: "application/json" },
      ...(multipart ? { multipart: data } : { data }),
      timeout: 120000,
    },
  );

  try {
    if (!response.ok()) {
      const { code } = await response.json().catch(() => ({}));
      throw new Error(`${method}: HTTP ${response.status()} ${code ?? ""}`);
    }

    if (response.headers()["content-type"]?.startsWith("text/event-stream")) {
      return event(await response.text(), "end");
    }

    return await response.json();
  } finally {
    await response.dispose();
  }
}

async function login(password) {
  const account = { email: "studio@example.test", password };
  let profile;
  try {
    profile = await command("login-with-password", account);
  } catch (error) {
    if (!error.message.endsWith(" wrong-credentials")) {
      throw error;
    }

    const registration = await command("prepare-register-profile", {
      ...account,
      fullname: "Design Studio",
    });

    await command("register-profile", { token: registration.token });
    profile = await command("login-with-password", account);
  }

  projectId = profile.defaultProjectId;
  await command("update-profile-props", {
    props: {
      mcpEnabled: true,
      onboardingViewed: true,
      onboardingQuestionsAnswered: true,
      workspaceVisited: true,
      nitrateOnboardingViewed: true,
      renderer: "svg",
    },
  });
  const keys = await command("get-access-tokens", {});
  const key = keys.find((item) => item.type === "mcp" && !item.expiresAt);
  token =
    key?.token ??
    (await command("create-access-token", { name: "MCP", type: "mcp" })).token;

  return profile.defaultTeamId;
}

async function file() {
  const files = await command("get-project-files", { projectId });

  return files.find((item) => item.id === fileId);
}

async function load(app, source) {
  if (!source) {
    return (await command("create-file", { name: app, projectId })).id;
  }

  const result = await command(
    "import-binfile",
    {
      "project-id": projectId,
      name: app,
      file: {
        name: "design.penpot",
        mimeType: "application/zip",
        buffer: Buffer.from(source, "base64"),
      },
    },
    true,
  );

  const ids = result["~:file-ids"];
  if (ids?.length !== 1 || !ids[0].startsWith("~u")) {
    throw new Error(
      "Pro App wird eine einzelne Penpot-Datei mit eingebetteten Bibliotheken benötigt.",
    );
  }

  return ids[0].slice(2);
}

async function download() {
  const result = await command("export-binfile", {
    fileId,
    type: "merge-libraries",
  });

  const url = new URL(result["~#uri"]);
  if (
    url.origin !== origin ||
    !/^\/assets\/by-id\/[\da-f-]{36}$/.test(url.pathname)
  ) {
    throw new Error("Unerwartetes Penpot-Exportziel.");
  }

  const response = await page.request.get(url.href, { maxRedirects: 0 });
  try {
    if (!response.ok()) {
      throw new Error(`Penpot-Export: HTTP ${response.status()}`);
    }

    return (await response.body()).toString("base64");
  } finally {
    await response.dispose();
  }
}

async function rpc(method, params) {
  const response = await fetch("http://penpot-mcp:4401/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(130000),
  });

  if (!response.ok) {
    throw new Error(`Penpot MCP: HTTP ${response.status}`);
  }

  const message = event(await response.text(), "message");
  if (message.error || !message.result) {
    throw new Error(`Penpot MCP: ${method} fehlgeschlagen.`);
  }

  const result = message.result;
  if (result.content?.[0]?.text?.startsWith("Tool execution failed:")) {
    result.isError = true;
  }

  return result;
}

async function open({ app, password, previous, source }) {
  const team = await login(password);
  fileId = previous;
  const draft = previous && (await file());
  if (!draft) {
    fileId = await load(app, source);
  }

  await page.goto(
    `${origin}/?screen=workspace&team-id=${team}&file-id=${fileId}`,
  );
  await page.getByTestId("mcp-btn").click();
  await page.getByText("Connect", { exact: true }).click();
  await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "penpot-workspace", version: "1.0.0" },
  });

  // Only retry this read: a timed-out design edit may already be persisted.
  const deadline = Date.now() + 20000;
  do {
    const check = await rpc("tools/call", {
      name: "execute_code",
      arguments: { code: "return penpot.currentFile?.id" },
    });

    if (!check.isError && JSON.parse(check.content[0].text).result === fileId) {
      return { fileId, revision: (await file()).revn, resumed: Boolean(draft) };
    }
    await delay(350);
  } while (Date.now() < deadline);
  throw new Error(
    "Penpot MCP: Editor und geöffnete Datei stimmen nicht überein.",
  );
}

async function handle(request) {
  switch (request.action) {
    case "open":
      return open(request);
    case "revision":
      return (await file()).revn;
    case "archive":
      return download();
    case "call":
      return rpc("tools/call", request.params);
    default:
      throw new Error("Unbekannte Editoraktion.");
  }
}

try {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      const result = await handle(JSON.parse(line));
      console.log(JSON.stringify({ result }));
    } catch (error) {
      // Playwright errors can include request headers or bodies.
      const message = error.message.split("\n")[0];
      console.log(JSON.stringify({ error: message.slice(0, 180) }));
    }
  }
} finally {
  await browser.close();
}
