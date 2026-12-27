import fs from "node:fs";
import path from "node:path";
import { downloadVerified, extractArchive } from "./bootstrap.mjs";
import { requireValue } from "./contracts.mjs";

const root = "/opt/codex-signal-bridge";
const arch = process.arch === "arm64" ? "aarch64" : "x64";
const response = await fetch(
  `https://api.adoptium.net/v3/assets/latest/25/hotspot?architecture=${arch}&image_type=jre&os=linux&vendor=eclipse`,
);

requireValue(response.ok, "jre_manifest_unavailable");
const [release] = await response.json();
const artifact = release.binary.package;
requireValue(
  new URL(artifact.link).hostname === "github.com" &&
    new URL(artifact.link).pathname.startsWith("/adoptium/temurin25-binaries/"),
  "invalid_jre_manifest",
);
await downloadVerified(artifact.link, artifact.checksum, `${root}/jre.tar.gz`);
await extractArchive(`${root}/jre.tar.gz`, `${root}/jre`);
fs.unlinkSync(`${root}/jre.tar.gz`);
const sha = "0e1eefdf4a2109edf7c899c9d1667167c54ac12c3ec824f27db7c1dac4fa7506";
await downloadVerified(
  "https://github.com/AsamK/signal-cli/releases/download/v0.14.7/signal-cli-0.14.7.tar.gz",
  sha,
  `${root}/signal.tar.gz`,
);
await extractArchive(`${root}/signal.tar.gz`, root);
fs.unlinkSync(`${root}/signal.tar.gz`);
const javaRoot = fs
  .readdirSync(`${root}/jre`)
  .find((name) => fs.existsSync(path.join(root, "jre", name, "bin/java")));

requireValue(javaRoot, "java_missing");
fs.writeFileSync(
  `${root}/installation.json`,
  JSON.stringify(
    {
      node: `${root}/node`,
      application: root,
      java: `${root}/jre/${javaRoot}/bin/java`,
      signalLib: `${root}/signal-cli-0.14.7/lib`,
      signalVersion: "0.14.7",
      jreVersion: release.version.semver,
      checksums: { java: artifact.checksum, signal: sha },
    },
    null,
    2,
  ),
);
