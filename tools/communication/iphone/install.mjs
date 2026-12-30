import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// OpenCode provides @opencode/plugin/rpc. Only extract the official sender and
// its local dependency. Never execute package scripts or install another SDK.
const version = "0.1.2";
const name = "opencode-mobile-notifications";
const archive = `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`;
const integrity =
  "fXPk2ZpnwmrHNDjpUKU///UrVlmuiA0/zzPId6/Y0F28Vgqc7aR6v3SUi9eo0k9c3lin1DLejsd+xACRM4y+Ag==";
const sha = (data) => createHash("sha256").update(data).digest("hex");
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const conflict =
  "OpenCode: vorhandene Mobil-Erweiterung oder abweichenden Konfigurationspfad im Setup prüfen.";

function directory(path, create = false) {
  if (!stat(path) && create) mkdirSync(path, { mode: 0o700 });
  const info = stat(path);
  if (
    !info?.isDirectory() ||
    info.uid !== process.getuid() ||
    (info.mode & 0o022) !== 0 ||
    realpathSync(path) !== path
  )
    throw new Error(conflict);
}

function file(path) {
  const info = stat(path);
  if (
    !info?.isFile() ||
    info.uid !== process.getuid() ||
    info.nlink !== 1 ||
    (info.mode & 0o022) !== 0 ||
    info.size > 128 * 1024
  )
    throw new Error(conflict);
  return readFileSync(path);
}

export async function download() {
  const response = await fetch(archive, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || Number(response.headers.get("content-length")) > 100000)
    throw new Error("OpenCode: Mobilpaket bei npm nicht verfügbar.");
  return Buffer.from(await response.arrayBuffer());
}

export function senderFiles(bytes) {
  if (createHash("sha512").update(bytes).digest("base64") !== integrity)
    throw new Error("OpenCode: Prüfsumme des Mobilpakets stimmt nicht.");
  return Object.fromEntries(
    ["encryption.ts", "notification.ts"].map((part) => [
      part,
      execFileSync("tar", ["-xzOf", "-", `package/src/${part}`], {
        input: bytes,
        maxBuffer: 128 * 1024,
      }),
    ]),
  );
}

export function mobilePath(home = homedir()) {
  const base = process.env.XDG_CONFIG_HOME || join(home, ".config");
  return join(base, "opencode", "plugins", "project-mobile");
}

// Install only in the dedicated container user's global plugin directory:
// iOS enrolls without a directory header, even for sessions in a worktree.
export async function installMobile({
  destination = mobilePath(),
  load = download,
} = {}) {
  const plugins = join(destination, "..");
  const config = join(plugins, "..");
  directory(join(config, ".."), true);
  directory(config, true);
  directory(plugins, true);
  const local = Object.fromEntries(
    ["index.js", "channel.js", "protocol.js", "probe.js", "replies.js"].map(
      (part) => [part, readFileSync(join(import.meta.dirname, part))],
    ),
  );
  const existing = stat(destination);
  if (existing) {
    directory(destination);
    const parts = [...Object.keys(local), "encryption.ts", "notification.ts"];
    if (
      readdirSync(destination).length !== parts.length + 1 ||
      parts.some((part) => {
        const content = file(join(destination, part));
        return local[part]
          ? !content.equals(local[part])
          : sha(content) !== official[part];
      }) ||
      file(join(destination, "package.json")).toString() !== manifest
    )
      throw new Error(conflict);
    return "unchanged";
  }
  const files = {
    ...local,
    ...senderFiles(await load()),
    "package.json": manifest,
  };
  const temp = mkdtempSync(join(config, ".mobile-"));
  try {
    for (const [part, data] of Object.entries(files))
      writeFileSync(join(temp, part), data, { mode: 0o600, flag: "wx" });
    if (stat(destination)) throw new Error(conflict);
    renameSync(temp, destination);
    return "installed";
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const manifest = JSON.stringify({
  name: "project-opencode-mobile",
  version: "1.0.0",
  private: true,
  type: "module",
  exports: { ".": "./index.js" },
  upstream: `${name}@${version}`,
});
const official = {
  "encryption.ts":
    "63d152281e33d65b15f2567b92e44b49a9771f69652f7d38bf0ed94a7c06a56c",
  "notification.ts":
    "a165ed1276d4ed5e8077efb2c3061dfe0f9bab4945a6a3d9c7de39adaec8566b",
};
