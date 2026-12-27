#!/usr/bin/env node
import { sign } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, isAbsolute } from "node:path";

const positive = (value) => Number.isSafeInteger(value) && value > 0;
const opaque = (value) =>
  typeof value === "string" && value && !/[^\x21-\x7e]/.test(value);

class SetupError extends Error {}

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

async function main() {
  const repository = process.argv[2]?.toLowerCase();
  const flag = process.argv[3];
  const check = flag === "--check";
  const limited = flag === "--workspace";
  const push = flag === "--push";
  if (
    !repository ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
    (flag !== undefined && !check && !limited && !push) ||
    process.argv.length > 4
  ) {
    throw new SetupError(
      "Aufruf: ralph-github-app-token OWNER/REPO [--check|--workspace|--push].",
    );
  }
  const script = fileURLToPath(import.meta.url);
  const here = dirname(script);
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
  const conventionalKey = join(here, "ralph-github-app.pem");
  const privateKey = config.privateKey ?? conventionalKey;
  if (typeof privateKey !== "string" || !isAbsolute(privateKey)) {
    throw new SetupError(
      "App-JSON: privateKey weglassen oder einen absoluten Container-Pfad angeben.",
    );
  }
  if (check && privateKey !== conventionalKey) {
    throw new SetupError(
      "Für die Ersteinrichtung muss die PEM neben der JSON als ralph-github-app.pem liegen.",
    );
  }
  const key = await privateFile(privateKey, "App-PEM");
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
  if (limited || push) {
    // Only the controller uses the push credential, never the workspace.
    // GitHub must echo the narrowed scope for the exact repo and operation.
    const permissions = push
      ? { metadata: "read", contents: "write" }
      : {
          metadata: "read",
          actions: "read",
          administration: "read",
          checks: "read",
          contents: "read",
          issues: "write",
          pull_requests: "read",
          statuses: "read",
        };

    if (!positive(entry.repositoryId)) {
      throw new SetupError(
        "Repository-ID für den geschützten Controller fehlt.",
      );
    }
    const result = await github(
      installationPath + "/access_tokens",
      jwt,
      "Eingeschränkten App-Zugang prüfen",
      { repository_ids: [entry.repositoryId], permissions },
    );

    if (
      !opaque(result?.token) ||
      (result.repository_selection !== undefined &&
        result.repository_selection !== "selected") ||
      Object.keys(result.permissions ?? {}).length !==
        Object.keys(permissions).length ||
      !Object.entries(permissions).every(
        ([name, level]) => result.permissions?.[name] === level,
      ) ||
      result.repositories?.length !== 1 ||
      result.repositories[0].id !== entry.repositoryId ||
      result.repositories[0].full_name?.toLowerCase() !== repository
    ) {
      throw new SetupError(
        "GitHub hat den eingeschränkten Arbeitszugang nicht bereitgestellt.",
      );
    }
    process.stdout.write(result.token + "\n");

    return;
  }
  if (!check) {
    const result = await github(
      installationPath + "/access_tokens",
      jwt,
      "Token erstellen",
      positive(entry.repositoryId)
        ? { repository_ids: [entry.repositoryId] }
        : { repositories: [repository.split("/")[1]] },
    );

    if (
      !opaque(result?.token) ||
      (result.repository_selection !== undefined &&
        result.repository_selection !== "selected") ||
      result.repositories?.length !== 1 ||
      result.repositories[0].full_name?.toLowerCase() !== repository ||
      (entry.repositoryId !== undefined &&
        result.repositories[0].id !== entry.repositoryId)
    ) {
      throw new SetupError(
        "GitHub hat keinen auf das Projekt beschränkten Installationstoken geliefert.",
      );
    }
    process.stdout.write(result.token + "\n");

    return;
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
  const permissions = installation.permissions ?? {};
  for (const [name, level] of [
    ["administration", "read"],
    ["checks", "read"],
    ["contents", "read"],
    ["statuses", "write"],
    ["issues", "write"],
    ["pull_requests", "write"],
  ]) {
    if (
      permissions[name] !== level &&
      !(level === "read" && permissions[name] === "write")
    ) {
      throw new SetupError(
        "GitHub-App-Berechtigung fehlt: " + name + " (" + level + ").",
      );
    }
  }
  // An unfiltered installation token is used only to count the real scope;
  // never print it and never fetch another repository's code.
  const result = await github(
    installationPath + "/access_tokens",
    jwt,
    "Token prüfen",
    {},
  );

  if (!opaque(result?.token)) {
    throw new SetupError(
      "GitHub hat keinen gültigen Installationstoken geliefert.",
    );
  }
  const page = await github(
    "/installation/repositories?per_page=1",
    result.token,
    "Repo-Zugriff prüfen",
  );

  const repo = page?.repositories?.[0];
  const owner = repo?.owner;
  if (
    page?.total_count !== 1 ||
    repo?.full_name?.toLowerCase() !== repository ||
    (entry.repositoryId !== undefined && repo.id !== entry.repositoryId) ||
    !positive(owner?.id) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(owner?.login ?? "")
  ) {
    throw new SetupError(
      "GitHub-App muss ausschließlich im Projekt-Repository " +
        repository +
        " installiert sein.",
    );
  }
  process.stdout.write(
    JSON.stringify({
      branch: "dev",
      appId: config.appId,
      appLogin: slug + "[bot]",
      owner: owner.login,
      ownerId: owner.id,
      appTokenCommand: script,
      contents: permissions.contents,
      checks: permissions.checks,
      actions: permissions.actions,
      restricted: Object.entries(permissions).every(
        ([name, level]) =>
          ["contents", "issues", "pull_requests", "statuses"].includes(name) ||
          (["metadata", "actions", "administration", "checks"].includes(name) &&
            level === "read"),
      ),
    }) + "\n",
  );
}

main().catch((error) => {
  process.stderr.write(
    (error instanceof SetupError
      ? error.message
      : "GitHub-App-Token konnte nicht erstellt werden. Private Zuordnung und Rechte prüfen.") +
      "\n",
  );
  process.exitCode = 1;
});
