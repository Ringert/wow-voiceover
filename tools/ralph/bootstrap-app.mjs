import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { constants } from "node:fs";
import { locate } from "./project-profile.mjs";
import { epicProfile } from "./epic-state.mjs";
import { controllerProfile } from "./controller-link.mjs";
import { epicPolicy } from "./epic-policy.mjs";
import { appOrigin } from "./git-access.mjs";

const exec = promisify(execFile);

class BootstrapError extends Error {}

export async function makePrivate(path) {
  const label = basename(path);
  const st = await lstat(path).catch(() => null);
  if (!st?.isFile()) {
    throw new BootstrapError(label + " fehlt oder ist keine echte Datei.");
  }
  if ((st.mode & 0o777) === 0o600 && st.uid === process.getuid()) {
    return;
  }
  const tmp = join(path, "..", ".setup-" + randomUUID());
  try {
    const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let bytes;
    try {
      bytes = await input.readFile();
    } finally {
      await input.close();
    }
    const handle = await open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.chmod(0o600);
      const ready = await handle.stat();
      if ((ready.mode & 0o777) !== 0o600 || ready.uid !== process.getuid()) {
        throw new BootstrapError(
          label +
            ": Der Workspace erlaubt keine Dateirechte 600 für den Container-Benutzer.",
        );
      }
    } finally {
      await handle.close();
    }
    const current = await lstat(path);
    if (
      !current.isFile() ||
      current.ino !== st.ino ||
      !bytes.equals(await readFile(path))
    ) {
      throw new BootstrapError(
        label +
          " wurde während der Einrichtung geändert. Bitte erneut starten.",
      );
    }
    await rename(tmp, path);
  } catch (error) {
    if (error instanceof BootstrapError) {
      throw error;
    }
    throw new BootstrapError(
      label +
        " konnte nicht privat gespeichert werden. Schreibrechte und Dateisystem prüfen.",
    );
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

async function main() {
  process.umask(0o077);
  const project = process.argv[2];
  const info = locate(project);
  appOrigin(info.checkout, info.repo);
  const config = await readFile(
    join(info.directory, "config.json"),
    "utf8",
  ).catch((error) => {
    if (error.code !== "ENOENT") {
      throw error;
    }

    return "{}";
  });

  const settings = JSON.parse(config);
  const policy = epicPolicy(info.repo, settings?.epicPolicy);
  const existing = await lstat(join(info.directory, "app-profile.json")).catch(
    (error) => {
      if (error.code !== "ENOENT") {
        throw error;
      }

      return null;
    },
  );

  const profile =
    policy?.merge === "ralph"
      ? await controllerProfile(project, info.repo, undefined, policy).catch(
          (error) => {
            throw new BootstrapError(error.message);
          },
        )
      : await localProfile(project, info);

  if (policy && (!profile.restricted || profile.contents !== "write")) {
    throw new BootstrapError(
      "Projekt-App: Contents zum Schreiben und ausschließlich vereinbarte Rechte erforderlich.",
    );
  }
  if (!policy && !settings?.epicFlow && !existing) {
    console.log(
      "GitHub-App für den bestehenden klassischen Ablauf geprüft. Kein Epic-Profil angelegt.",
    );

    return;
  }
  await mkdir(info.directory, { recursive: true, mode: 0o700 });
  const tmp = join(info.directory, ".app-profile-" + randomUUID());
  try {
    const f = await open(tmp, "wx", 0o600);
    try {
      await f.writeFile(JSON.stringify(profile, null, 2) + "\n");
    } finally {
      await f.close();
    }
    await rename(tmp, join(info.directory, "app-profile.json"));
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
  console.log(
    "Ralph: GitHub-App für " +
      info.repo +
      " geprüft. Kein Entwicklungsauftrag gestartet.",
  );
}

async function localProfile(project, info) {
  const secrets = join(project, ".secrets");
  const directory = await lstat(secrets).catch(() => null);
  if (!directory?.isDirectory()) {
    throw new BootstrapError(
      ".secrets/ fehlt oder ist ein Link. Lege ralph-github-app.json und ralph-github-app.pem dort ab.",
    );
  }
  const ids = [
    "ralph-github-app.json",
    "ralph-github-app.pem",
    "ralph-github-app-token",
  ];

  for (const file of ids) {
    try {
      await exec("git", [
        "-C",
        project,
        "check-ignore",
        "-q",
        "--",
        ".secrets/" + file,
      ]);
    } catch {
      throw new BootstrapError(
        ".secrets/" +
          file +
          " muss von Git ignoriert werden und darf nicht getrackt sein.",
      );
    }
  }
  for (const file of ids.slice(0, 2)) {
    await makePrivate(join(secrets, file));
  }
  const helper = join(secrets, ids[2]);
  const copy = join(secrets, ".setup-" + randomUUID());
  try {
    await copyFile(
      join(project, "tools", "ralph", "github-app-token.mjs"),
      copy,
      constants.COPYFILE_EXCL,
    );
    const f = await open(copy, "r+");
    try {
      await f.chmod(0o700);
    } finally {
      await f.close();
    }
    await rename(copy, helper);
  } finally {
    await rm(copy, { force: true }).catch(() => {});
  }

  let profile;
  try {
    const { stdout } = await exec(
      process.execPath,
      [helper, info.repo, "--check"],
      {
        timeout: 35000,
        maxBuffer: 4096,
      },
    );

    profile = JSON.parse(stdout);
    epicProfile(profile);
  } catch (error) {
    // The setup helper reports only constant labels and HTTP status codes.
    const message = error.stderr?.trim();
    throw new BootstrapError(
      message || "GitHub-App konnte nicht geprüft werden.",
    );
  }

  return profile;
}

if (process.argv[2]) {
  main().catch((error) => {
    console.error(
      "Ralph-Setup-Fehler: " +
        (error instanceof BootstrapError
          ? error.message
          : "Workspace-Profil nicht eingerichtet. origin, Dateisystem und bestehenden Ralph-Zustand prüfen."),
    );
    process.exitCode = 1;
  });
}
