import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// A Git child can inherit the caller's worktree, index or clone destination.
// Resolve profile and credentials from the mounted source project instead.
export function clearGitDirectory() {
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_COMMON_DIR",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_PREFIX",
  ]) {
    delete process.env[key];
  }
}

function git(checkout, ...args) {
  const result = spawnSync("git", args, {
    cwd: checkout,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 60000,
  });

  if (result.status !== 0) {
    throw new Error("GitHub-Projektzugang über die App prüfen.");
  }

  return result.stdout;
}

function gitConfig(checkout) {
  return git(checkout, "config", "--null", "--list")
    .split("\0")
    .filter(Boolean);
}

// Check both the configuration and the expanded URLs. An insteadOf rule,
// a second push URL or a URL containing credentials must not change identity.
export function appOrigin(checkout, repo) {
  const url = "https://github.com/" + repo;
  const urls = [url, url + ".git"];
  const entries = gitConfig(checkout);
  const origin = git(checkout, "remote", "get-url", "--all", "origin");
  const push = git(checkout, "remote", "get-url", "--push", "--all", "origin");

  if (
    !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]*$/.test(repo) ||
    ![origin, push].every((value) =>
      urls.some((allowed) => value.toLowerCase() === allowed + "\n"),
    ) ||
    entries.some(
      (entry) =>
        (/^remote\.origin\.(?:url|pushurl)(?:\n|$)/i.test(entry) &&
          !urls.includes(entry.slice(entry.indexOf("\n") + 1).toLowerCase())) ||
        (/^(?:remote\.pushdefault|branch\..*\.pushremote)(?:\n|$)/i.test(
          entry,
        ) &&
          !entry.endsWith("\norigin")),
    )
  ) {
    throw new Error(
      "Direkte HTTPS-Adresse des Projekts für origin und genau ein Pushziel einrichten.",
    );
  }

  return { origin: origin.trim(), entries };
}

// Inspect the configuration of the invoking Git process as well as that of
// the mounted project. A handoff clone can have its own HTTP configuration.
export function checkHttpConfig(entries = gitConfig(process.cwd())) {
  const transport =
    /^(?:remote\.origin\.(?:vcs|receivepack|uploadpack|mirror|push)|core\.(?:gitproxy|sshcommand)|http(?:\..*)?\.(?:extraheader|cookiefile|sslverify|emptyauth|proactiveauth|followredirects|sslcert|sslkey))(\n|$)/i;

  if (
    entries.some(
      (entry) =>
        transport.test(entry) &&
        entry !== "http.https://github.com.proactiveauth\nbasic" &&
        entry !== "http.https://github.com.followredirects\nfalse",
    )
  ) {
    throw new Error(
      "Zusätzliche Git- und HTTP-Vorgaben für das Projekt prüfen.",
    );
  }
}

function checkBinding(directory, repo, remote, binding) {
  const { origin, entries } = appOrigin(directory, repo);
  checkHttpConfig(entries);
  const credentials = entries.filter((entry) =>
    /^credential(\..*)?\.(helper|usehttppath)(\n|$)/i.test(entry),
  );

  if (
    origin !== remote ||
    realpathSync(directory) !== directory ||
    git(directory, "rev-parse", "--show-toplevel") !== directory + "\n" ||
    credentials.slice(-3).join("\0") !== binding.join("\0")
  ) {
    throw new Error("HTTPS-Adresse und Projekt-App-Helfer prüfen.");
  }
}

// An existing run may finish in a linked worktree. Both checkouts must
// belong to the same repository and use the mounted project's helper.
export function appGitOptions(worktree, repo, remote) {
  const checkout = realpathSync(new URL("../../", import.meta.url));
  const key = "credential.https://github.com.";
  const helper = `!node ${checkout}/tools/ralph/git-app-credential.mjs`;
  const binding = [
    key + "helper\n",
    key + "helper\n" + helper,
    key + "usehttppath\ntrue",
  ];

  if (
    !/^\/[\w./-]+$/.test(checkout) ||
    lstatSync(join(homedir(), ".netrc"), { throwIfNoEntry: false }) ||
    [
      "GIT_WORK_TREE",
      "GIT_DIR",
      "GIT_SSH",
      "GIT_SSH_COMMAND",
      "GIT_SSH_VARIANT",
      "GIT_SSL_NO_VERIFY",
      "GIT_SSL_CERT",
      "GIT_SSL_KEY",
    ].some((name) => process.env[name])
  ) {
    throw new Error(
      "HTTPS mit dem Projekt-App-Helfer des Dev Containers einrichten. Git-Vorgaben und weitere Anmeldungen prüfen.",
    );
  }

  checkBinding(checkout, repo, remote, binding);
  if (worktree !== checkout) {
    const common = (dir) =>
      git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");

    checkBinding(worktree, repo, remote, binding);
    if (common(worktree) !== common(checkout)) {
      throw new Error("Ralph-Arbeitsordner gehört nicht zum Projekt.");
    }
  }

  return binding.flatMap((entry) => ["-c", entry.replace("\n", "=")]);
}

export function checkContainer({ checkout, repo }) {
  const remote = git(checkout, "remote", "get-url", "origin").trim();
  appGitOptions(checkout, repo, remote);
  if (
    process.env.GIT_EXEC_PATH !== "/opt/ralph-git" ||
    process.env.GH_CONFIG_DIR !== "/etc/ralph-gh" ||
    !existsSync("/opt/ralph-git/git-remote-https") ||
    !existsSync("/usr/local/bin/gh") ||
    [
      "GH_TOKEN",
      "GITHUB_TOKEN",
      "GH_ENTERPRISE_TOKEN",
      "GITHUB_ENTERPRISE_TOKEN",
    ].some((name) => process.env[name]) ||
    git(checkout, "config", "--get", "protocol.ssh.allow") !== "never\n" ||
    git(checkout, "config", "--get-urlmatch", "http.proactiveAuth", remote) !==
      "basic\n" ||
    git(
      checkout,
      "config",
      "--get-urlmatch",
      "http.followRedirects",
      remote,
    ) !== "false\n"
  ) {
    throw new Error("Dev Container neu bauen und App-Konfiguration prüfen.");
  }
}

export function checkGitAccess({ checkout, repo, config, dev }) {
  const isolated = config.policy.merge === "ralph";
  if (
    config.policy.git !== "app" ||
    config.policy.repo !== repo ||
    config.contents !== "write" ||
    !config.restricted ||
    isolated !== (config.isolated === true) ||
    (isolated
      ? config.appTokenCommand != null
      : config.appTokenCommand !==
        join(checkout, ".secrets", "ralph-github-app-token"))
  ) {
    throw new Error(
      "Projekt-App, Rechte und Trennung des Merge-Controllers prüfen.",
    );
  }

  checkContainer({ checkout, repo });
  if (
    git(
      checkout,
      "ls-remote",
      "--exit-code",
      "--heads",
      "origin",
      "refs/heads/dev",
    ) !== `${dev}\trefs/heads/dev\n`
  ) {
    throw new Error(
      "Dev Container neu bauen und App-Zugriff auf den aktuellen dev-Stand prüfen.",
    );
  }
}
