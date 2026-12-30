import { createHash } from "node:crypto";

export class RuntimeError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function requireValue(condition, code = "invalid_arguments") {
  if (!condition) {
    throw new RuntimeError(code);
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

// Keep the supervisor's existing project session stable across rebuilds.
export function ralphSessionId(directory, key) {
  return (
    "ses_" +
    createHash("sha256")
      .update(JSON.stringify(["ralph-v1", directory, identifier(key)]))
      .digest("hex")
  );
}
