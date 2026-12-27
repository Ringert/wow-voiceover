import { sign } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { join } from "node:path";

const positive = (value) => Number.isSafeInteger(value) && value > 0;
const opaque = (value) =>
  typeof value === "string" && value && !/[^\x21-\x7e]/.test(value);

export class SetupError extends Error {}

async function privateFile(path, label) {
  const stat = await lstat(path).catch(() => null);
  if (
    !stat?.isFile() ||
    stat.mode & 0o077 ||
    stat.uid !== process.getuid() ||
    stat.nlink !== 1
  ) {
    throw new SetupError(
      label + " fehlt, ist ein Link oder ist nicht privat (600).",
    );
  }

  return readFile(path);
}

async function github(path, auth, label, body) {
  let response;
  try {
    response = await fetch("https://api.github.com" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: "Bearer " + auth,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2026-03-10",
        "content-type": "application/json",
      },
      redirect: "error",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new SetupError(
      label + ": GitHub ist nicht erreichbar (Netzwerk, TLS oder Zeitlimit).",
    );
  }
  if (!response.ok) {
    throw new SetupError(
      label +
        ": GitHub HTTP " +
        response.status +
        ". App-ID, Installations-ID, PEM und App-Berechtigungen prüfen.",
    );
  }

  return response.json().catch(() => {
    throw new SetupError(
      label + ": GitHub hat kein gültiges JSON zurückgegeben.",
    );
  });
}

// Git, gh and Ralph all request the same repository token. GitHub supplies
// the installation's permissions, including Workflows when granted.
export async function projectAccess(
  checkout,
  repository,
  { check = false } = {},
) {
  const here = join(checkout, ".secrets");
  let config;
  const bytes = await privateFile(
    join(here, "ralph-github-app.json"),
    "App-JSON",
  );

  try {
    config = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new SetupError("App-JSON enthält ungültiges JSON.");
  }
  const entry = config?.repositories?.[repository];
  if (
    !positive(config?.appId) ||
    !positive(entry?.installationId) ||
    Object.keys(config.repositories).length !== 1 ||
    (entry.repositoryId !== undefined && !positive(entry.repositoryId))
  ) {
    throw new SetupError(
      "App-JSON: App-ID und Installation für dieses Repository fehlen oder sind ungültig.",
    );
  }
  const key = await privateFile(join(here, "ralph-github-app.pem"), "App-PEM");
  const now = Math.floor(Date.now() / 1000);
  const pack = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");

  const prefix =
    pack({ alg: "RS256", typ: "JWT" }) +
    "." +
    pack({ iat: now - 30, exp: now + 300, iss: String(config.appId) });

  let jwt;
  try {
    jwt =
      prefix +
      "." +
      sign("RSA-SHA256", Buffer.from(prefix), key).toString("base64url");
  } catch {
    throw new SetupError(
      "App-PEM enthält keinen lesbaren privaten RSA-Schlüssel.",
    );
  }
  const installationPath = "/app/installations/" + entry.installationId;
  const result = await github(
    installationPath + "/access_tokens",
    jwt,
    "Token erstellen",
    positive(entry.repositoryId)
      ? { repository_ids: [entry.repositoryId] }
      : { repositories: [repository.split("/")[1]] },
  );
  const repo = result?.repositories?.[0];
  if (
    !opaque(result?.token) ||
    result.repositories?.length !== 1 ||
    repo?.full_name?.toLowerCase() !== repository ||
    (entry.repositoryId !== undefined && repo.id !== entry.repositoryId)
  ) {
    throw new SetupError(
      "GitHub hat keinen auf das Projekt beschränkten Installationstoken geliefert.",
    );
  }
  if (!check) {
    return result.token;
  }

  const installation = await github(
    installationPath,
    jwt,
    "Installation prüfen",
  );

  const slug = installation?.app_slug;
  if (
    installation?.id !== entry.installationId ||
    installation?.app_id !== config.appId ||
    installation?.repository_selection !== "selected" ||
    installation?.suspended_at ||
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,90}$/.test(slug ?? "")
  ) {
    throw new SetupError(
      "GitHub-App muss aktiv und auf ausgewählte Repositories beschränkt sein.",
    );
  }
  return {
    branch: "dev",
    appId: config.appId,
    appLogin: slug + "[bot]",
    owner: repo.owner.login,
    ownerId: repo.owner.id,
  };
}
