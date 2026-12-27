import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { x as untar } from "tar";
import { unzipSync } from "fflate";
import { BridgeError, requireValue } from "./contracts.mjs";

export const SIGNAL_VERSION = "0.14.7";

const MAX_ARCHIVE = 250 * 1024 * 1024;

export function safeEntry(name) {
  requireValue(
    typeof name === "string" &&
      !name.includes("\0") &&
      !name.includes("\\") &&
      !name.startsWith("/") &&
      !/^[a-z]:/i.test(name) &&
      !name.split("/").includes(".."),
    "unsafe_archive_entry",
  );

  return name;
}

export async function extractArchive(file, target) {
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  if (file.endsWith(".zip")) {
    let expanded = 0;
    const contents = unzipSync(fs.readFileSync(file), {
      filter(entry) {
        safeEntry(entry.name);
        expanded += entry.originalSize;
        requireValue(expanded <= 1024 * 1024 * 1024, "archive_too_large");

        return true;
      },
    });

    for (const [name, bytes] of Object.entries(contents)) {
      const output = path.join(target, safeEntry(name));
      if (name.endsWith("/")) {
        fs.mkdirSync(output, { recursive: true, mode: 0o700 });
      } else {
        fs.mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 });
        fs.writeFileSync(output, bytes, { flag: "wx", mode: 0o600 });
      }
    }
  } else {
    let expanded = 0;
    await untar({
      file,
      cwd: target,
      strict: true,
      preservePaths: false,
      filter(name, entry) {
        safeEntry(name);
        expanded += entry.size || 0;
        requireValue(expanded <= 1024 * 1024 * 1024, "archive_too_large");

        return entry.type === "Directory" || entry.type === "File";
      },
    });
  }
}

export async function downloadVerified(url, sha256, target, fetcher = fetch) {
  requireValue(
    new URL(url).protocol === "https:" && /^[a-f0-9]{64}$/.test(sha256),
    "invalid_download",
  );
  const response = await fetcher(url, { signal: AbortSignal.timeout(180000) });
  requireValue(response.ok && response.body, "download_failed");
  const hash = createHash("sha256");
  const output = fs.openSync(target, "wx", 0o600);
  let total = 0;
  try {
    for await (const chunk of response.body) {
      total += chunk.length;
      requireValue(total <= MAX_ARCHIVE, "download_too_large");
      hash.update(chunk);
      fs.writeSync(output, chunk);
    }
  } finally {
    fs.closeSync(output);
  }
  if (hash.digest("hex") !== sha256) {
    fs.unlinkSync(target);
    throw new BridgeError("checksum_mismatch");
  }
}
