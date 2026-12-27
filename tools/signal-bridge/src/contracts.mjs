import { createHash } from "node:crypto";
import path from "node:path";

export class BridgeError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function requireValue(condition, code = "invalid_arguments") {
  if (!condition) {
    throw new BridgeError(code);
  }
}

export function text(value, max = 8000) {
  requireValue(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= max &&
      !value.includes("\0"),
  );

  return value;
}

export function identifier(value) {
  text(value, 200);
  requireValue(/^[a-zA-Z0-9._:-]+$/.test(value));

  return value;
}

// Both the supervisor and Signal identify the one project automation chat.
export function ralphSessionId(directory, key) {
  return (
    "ses_" +
    createHash("sha256")
      .update(JSON.stringify(["ralph-v1", directory, identifier(key)]))
      .digest("hex")
  );
}

export function aci(value) {
  requireValue(
    typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      ),
  );

  return value.toLowerCase();
}

export function goalFingerprint({ objective, createdAt, threadId }) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        text(objective, 100000),
        text(String(createdAt), 100),
        identifier(threadId),
      ]),
    )
    .digest("hex");
}

export function checkoutPath(value, platform) {
  text(value, 4000);
  const api = platform === "win32" ? path.win32 : path.posix;
  requireValue(api.isAbsolute(value));
  const normalized = api.normalize(value).replace(/[\\/]$/, "");

  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function githubUrl(value) {
  const url = new URL(text(value, 2000));
  requireValue(
    url.protocol === "https:" &&
      url.hostname === "github.com" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/[^/]+\/[^/]+\/(issues|pull)\/\d+$/.test(url.pathname),
  );

  return url.href;
}
