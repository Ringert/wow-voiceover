import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
const host =
  "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n";

class AccessError extends Error {}

function requireAccess(ok, message) {
  if (!ok) {
    throw new AccessError(message);
  }
}

function run(program, args, cwd, env) {
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 25000,
  });

  requireAccess(
    result.status === 0,
    `${program} für den GitHub-Projektzugang fehlgeschlagen.`,
  );

  return result.stdout;
}

function project(checkout, repo) {
  const home = homedir();
  const git = (...args) => run("git", args, checkout);
  requireAccess(
    process.platform === "linux" &&
      git("rev-parse", "--show-toplevel") === realpathSync(checkout) + "\n" &&
      /^\/[\w./-]+$/.test(home) &&
      realpathSync(home) === home &&
      home !== realpathSync(checkout) &&
      !home.startsWith(realpathSync(checkout) + "/") &&
      /^[a-z0-9][a-z0-9-]{0,38}\/[\w.-]+$/.test(repo) &&
      repo === repo.toLowerCase() &&
      !/\/\.{1,2}$/.test(repo),
    "Linux-Container mit privatem Home und owner/repo in Kleinschreibung erforderlich.",
  );
  const dir = join(home, ".project-github", repo);

  return {
    checkout,
    repo,
    home,
    dir,
    command: `/usr/bin/ssh -F ${dir}/config`,
    git,
  };
}

function checkOrigin({ git, repo }, mode) {
  const prefixes = {
    app: ["https://github.com/"],
    ssh: ["git@github.com:", "ssh://git@github.com/"],
  };

  const urls = prefixes[mode].flatMap((prefix) => [
    prefix + repo,
    prefix + repo + ".git",
  ]);

  const raw = git(
    "config",
    "--null",
    "--get-regexp",
    "^remote\\.origin\\.(url|pushurl)$",
  )
    .split("\0")
    .filter(Boolean);

  requireAccess(
    raw.every((entry) =>
      urls.includes(entry.slice(entry.indexOf("\n") + 1).toLowerCase()),
    ),
    "Direkte GitHub-Adresse für origin und Pushziel erforderlich.",
  );
  for (const flags of [[], ["--push"]]) {
    const url = git("remote", "get-url", "--all", ...flags, "origin");
    requireAccess(
      urls.some((value) => url.toLowerCase() === value + "\n"),
      `origin und einziges Pushziel müssen zum GitHub-Projekt passen (${mode}).`,
    );
  }
}

function checkTransport(ctx, config, bind = false) {
  const { checkout, command, git } = ctx;
  const mode = config.policy.git;
  checkOrigin(ctx, mode);
  const entries = git("config", "--null", "--list").split("\0").filter(Boolean);
  const values = (name) =>
    entries
      .filter((s) => s === name || s.startsWith(name + "\n"))
      .map((s) => s.slice(name.length + 1));

  requireAccess(
    entries.every(
      (entry) =>
        !/^(remote\.pushdefault|branch\..*\.pushremote)(\n|$)/i.test(entry) ||
        entry.endsWith("\norigin"),
    ),
    "Abweichendes Standard-Pushziel. remote.pushDefault und branch.*.pushRemote prüfen.",
  );
  requireAccess(
    !entries.some((s) =>
      /^(remote\.origin\.(vcs|receivepack|uploadpack|mirror)|core\.gitproxy|ssh\.variant)(\n|$)/i.test(
        s,
      ),
    ) &&
      ![
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_SSH",
        "GIT_SSH_COMMAND",
        "GIT_SSH_VARIANT",
      ].some((key) => key in process.env),
    "Abweichende Git-Transportvorgaben prüfen.",
  );
  if (mode === "ssh") {
    const commands = values("core.sshcommand");
    if (bind && !commands.length) {
      git("config", "--local", "--add", "core.sshCommand", command);
    } else {
      requireAccess(
        commands.length === 1 && commands[0] === command,
        "Projektbezogene core.sshCommand fehlt oder weicht ab. SSH-Bindung prüfen.",
      );
    }

    return;
  }

  const helper = `!node ${checkout}/tools/ralph/git-app-credential.mjs`;
  const credentials = entries.filter((s) =>
    /^credential(\..*)?\.(helper|usehttppath)(\n|$)/i.test(s),
  );

  requireAccess(
    config.contents === "write" &&
      config.appTokenCommand ===
        join(checkout, ".secrets", "ralph-github-app-token") &&
      credentials.slice(-3).join("\0") ===
        [
          "credential.https://github.com.helper\n",
          "credential.https://github.com.helper\n" + helper,
          "credential.https://github.com.usehttppath\ntrue",
        ].join("\0") &&
      !entries.some((s) =>
        /^http(\..*)?\.(extraheader|cookiefile|sslverify|emptyauth|proactiveauth|followredirects)(\n|$)/i.test(
          s,
        ),
      ) &&
      !lstatSync(join(homedir(), ".netrc"), { throwIfNoEntry: false }) &&
      !process.env.GIT_SSL_NO_VERIFY,
    "HTTPS-Push braucht ausschließlich den Projekt-App-Helfer des Dev Containers und Contents: write. HTTP-Vorgaben und .netrc prüfen.",
  );
}

function inspect(path, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) {
    return false;
  }
  requireAccess(
    stat.uid === process.getuid() &&
      (directory
        ? stat.isDirectory() && !(stat.mode & 0o077)
        : stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o022)),
    "SSH-Dateityp, Eigentümer oder Rechte unsicher.",
  );

  return stat;
}

function identity({ home, repo, dir }, prepare = false) {
  let parent = home;
  for (const part of [".project-github", ...repo.split("/")]) {
    parent = join(parent, part);
    if (prepare && !inspect(parent, true)) {
      mkdirSync(parent, { mode: 0o700 });
    }
    requireAccess(
      inspect(parent, true),
      "GitHub-Projektschlüssel zuerst vorbereiten.",
    );
  }
  const key = join(dir, "id_ed25519");
  const pub = key + ".pub";
  requireAccess(
    !lstatSync(key + "-cert.pub", { throwIfNoEntry: false }),
    "Zusätzliches SSH-Zertifikat am Projektschlüssel.",
  );
  if (prepare && !inspect(key) && !inspect(pub)) {
    run(
      "/usr/bin/ssh-keygen",
      ["-q", "-t", "ed25519", "-N", "", "-C", repo, "-f", key],
      dir,
    );
  }
  const privateFile = inspect(key);
  requireAccess(
    privateFile && !(privateFile.mode & 0o077) && inspect(pub),
    "Projekt-Schlüsselpaar fehlt, ist unvollständig oder zu weit lesbar.",
  );
  const derived = run("/usr/bin/ssh-keygen", ["-y", "-P", "", "-f", key], dir)
    .trim()
    .split(" ")
    .slice(0, 2)
    .join(" ");

  const published = readFileSync(pub, "utf8").trim();
  requireAccess(
    derived.startsWith("ssh-ed25519 ") &&
      !/[\r\n]/.test(published) &&
      published.split(" ").slice(0, 2).join(" ") === derived,
    "SSH-Schlüsselpaar stimmt nicht überein.",
  );

  const config = `Host github.com
  User git
  IdentityFile ${key}
  IdentitiesOnly yes
  IdentityAgent none
  BatchMode yes
  PreferredAuthentications publickey
  StrictHostKeyChecking yes
  HostKeyAlgorithms ssh-ed25519
  UserKnownHostsFile ${dir}/known_hosts
  GlobalKnownHostsFile /dev/null
  UpdateHostKeys no
`;

  for (const [file, text] of [
    ["known_hosts", host],
    ["config", config],
  ]) {
    const path = join(dir, file);
    if (prepare && !inspect(path)) {
      writeFileSync(path, text, { flag: "wx", mode: 0o600 });
    }
    requireAccess(
      inspect(path) && readFileSync(path, "utf8") === text,
      `Projekt-SSH: ${file} fehlt oder weicht ab. Keine automatische Ersetzung.`,
    );
  }

  return derived;
}

// Existing containers keep their Git login until the owner selects App pushes.
// One local include activates all three entries together for this checkout.
function bindApp(ctx) {
  const { checkout, git, dir } = ctx;
  checkOrigin(ctx, "app");
  requireAccess(
    /^\/[\w./-]+$/.test(checkout) &&
      git("rev-parse", "--absolute-git-dir") === checkout + "/.git\n",
    "App-Helfer im normalen Projektverzeichnis des Dev Containers einrichten.",
  );
  const file = join(dir, "git-app.inc");
  const include = `includeIf.gitdir:${checkout}/.git.path`;
  const text = `[credential "https://github.com"]
  helper =
  helper = "!node ${checkout}/tools/ralph/git-app-credential.mjs"
  useHttpPath = true
`;

  const local = git("config", "--local", "--no-includes", "--null", "--list")
    .split("\0")
    .filter(Boolean);

  const existing = local.filter(
    (row) =>
      row.startsWith(include.toLowerCase() + "\n") ||
      row.startsWith(`includeif.gitdir:${checkout}/.git.path\n`),
  );

  requireAccess(
    !local.some((row) =>
      /^credential(\..*)?\.(helper|usehttppath)(\n|$)/i.test(row),
    ) &&
      (!existing.length ||
        (existing.length === 1 && existing[0].endsWith("\n" + file))),
    "Vorhandene lokale Git-Anmeldung prüfen. Kein Helfer wurde ersetzt.",
  );
  if (!existing.length && !inspect(file)) {
    writeFileSync(file, text, { flag: "wx", mode: 0o600 });
  }
  requireAccess(
    inspect(file) && readFileSync(file, "utf8") === text,
    "Lokale Git-App-Konfiguration fehlt oder weicht ab.",
  );
  if (!existing.length) {
    git("config", "--local", "--add", include, file);
  }
  // Verify the effective configuration, including higher-priority overrides.
  checkTransport(ctx, {
    policy: { git: "app" },
    contents: "write",
    appTokenCommand: join(checkout, ".secrets", "ralph-github-app-token"),
  });
}

export async function checkGitAccess({ checkout, repo, config, gh }) {
  try {
    const ctx = project(checkout, repo);
    const mode = config.policy.git;
    requireAccess(
      config.policy.merge !== "ralph" || mode === "ssh",
      "Ralph-Merge erfordert getrennten Git-Zugang per SSH.",
    );
    requireAccess(
      ["app", "ssh"].includes(mode) && (config.policy.repo ?? repo) === repo,
      "Git-Profil passt nicht zum Projekt.",
    );
    checkTransport(ctx, config);
    const key = identity(ctx);
    let keys;
    try {
      keys = await gh(`repos/${repo}/keys`, [], { pages: true });
    } catch {
      throw new AccessError(
        "GitHub-App kann Deploy Keys nicht lesen. Administration: read, Installation und GitHub-Zugriff durch Inhaber prüfen.",
      );
    }
    const matches = keys.filter(
      (entry) => entry.key === key || entry.key?.startsWith(key + " "),
    );

    requireAccess(
      matches.length === 1 &&
        matches[0].read_only === (mode === "app") &&
        matches[0].enabled !== false,
      `Inhaber muss den Projekt-Deploy-Key für dieses Repo prüfen (${mode === "app" ? "nur Lesen" : "Lesen und Schreiben"}).`,
    );

    // Keep Git URL rewrites, helpers and SSH overrides out of this read probe.
    run("git", ["ls-remote", `git@github.com:${repo}.git`, "HEAD"], "/", {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_SSH_COMMAND: ctx.command,
      GIT_TERMINAL_PROMPT: "0",
    });
  } catch (error) {
    if (error instanceof AccessError) {
      throw error;
    }
    throw new AccessError("GitHub-Projektzugang konnte nicht geprüft werden.");
  }
}

if (import.meta.main) {
  try {
    const [action, repo, approval, ...rest] = process.argv.slice(2);
    requireAccess(
      !rest.length &&
        approval === "--owner-approved" &&
        ["prepare", "bind-ssh", "bind-app"].includes(action),
      "Aufruf nach Inhaberfreigabe: node tools/setup/github-ssh.mjs prepare|bind-ssh|bind-app owner/repo --owner-approved",
    );
    const ctx = project(process.cwd(), repo);
    if (action === "prepare") {
      const mode = ctx.git("remote", "get-url", "origin").startsWith("https:")
        ? "app"
        : "ssh";

      checkOrigin(ctx, mode);
      identity(ctx, true);
      console.log(
        `Nur der Inhaber registriert den öffentlichen Schlüssel aus ${ctx.dir}/id_ed25519.pub unter Settings → Deploy keys. Standard: nur Lesen.`,
      );
    } else if (action === "bind-app") {
      identity(ctx);
      bindApp(ctx);
      console.log(
        "App-Helfer lokal eingebunden. App-Rechte und Git-Zugang im Preflight prüfen.",
      );
    } else {
      identity(ctx);
      checkTransport(ctx, { policy: { git: "ssh" } }, true);
      console.log(
        "Projekt-SSH lokal gebunden. Git-Zugang im Preflight prüfen.",
      );
    }
  } catch (error) {
    console.error(
      error instanceof AccessError
        ? error.message
        : "SSH-Einrichtung fehlgeschlagen. Container und Dateirechte prüfen.",
    );
    process.exitCode = 1;
  }
}
