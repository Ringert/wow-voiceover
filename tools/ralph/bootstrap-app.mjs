import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { constants } from "node:fs";
import { locate } from "./project-profile.mjs";
import { epicProfile } from "./epic-state.mjs";
import { readSettings, settingsFile } from "./settings.mjs";
import { appOrigin } from "./git-access.mjs";
import { projectAccess, SetupError } from "./github-app-token.mjs";

const exec = promisify(execFile);

class BootstrapError extends Error {}

export async function makePrivate(path) {
  const label = basename(path);
  const st = await lstat(path).catch(() => null);
  if (!st?.isFile()) {
    throw new BootstrapError(label + " fehlt oder ist keine echte Datei.");
  }
  if ((st.mode & 0o777) === 0o600 && st.uid === process.getuid()) return;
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
    if (error instanceof BootstrapError) throw error;
    throw new BootstrapError(
      label +
        " konnte nicht privat gespeichert werden. Schreibrechte und Dateisystem prüfen.",
    );
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

export async function bootstrapApp(
  project,
  { env = process.env, loadProfile = localProfile, output = console.log } = {},
) {
  const configured = (
    await lstat(join(project, settingsFile)).catch(() => null)
  )?.isFile();
  const epic =
    configured && (readSettings(project).ralph.mode ?? "epic") === "epic";
  const info = locate(project, env, { initializeEpic: epic });
  appOrigin(info.checkout, info.repo);
  const profile = await loadProfile(project, info);
  if (!epic) {
    output("GitHub-App geprüft. Kein Epic-Profil angelegt.");

    return;
  }
  // App validation can take time. Recheck the target before the first write.
  if (
    locate(project, env, { initializeEpic: true }).directory !==
      info.directory ||
    (readSettings(project).ralph.mode ?? "epic") !== "epic"
  )
    throw new BootstrapError("Projekt oder Betriebsmodus hat sich geändert.");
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
  output(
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
  const ids = ["ralph-github-app.json", "ralph-github-app.pem"];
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
  for (const file of ids) await makePrivate(join(secrets, file));

  return epicProfile(await projectAccess(project, info.repo, { check: true }));
}

if (import.meta.main) {
  process.umask(0o077);
  bootstrapApp(process.argv[2]).catch((error) => {
    console.error(
      "Ralph-Setup-Fehler: " +
        (error instanceof BootstrapError || error instanceof SetupError
          ? error.message
          : "Workspace-Profil nicht eingerichtet. origin, Dateisystem und bestehenden Ralph-Zustand prüfen."),
    );
    process.exitCode = 1;
  });
}
