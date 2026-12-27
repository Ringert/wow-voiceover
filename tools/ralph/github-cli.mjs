import { spawnSync } from "node:child_process";
import { workspaceApp } from "./workspace-app.mjs";

// gh auth status normally probes a user account. Installation tokens have
// no user account, so check the installation's repository scope instead.
async function main(args) {
  const status =
    args[0] === "auth" &&
    args[1] === "status" &&
    (args.length === 2 ||
      (args.length === 4 &&
        args[2] === "--hostname" &&
        args[3] === "github.com"));

  if (
    (!status &&
      ![
        "api",
        "pr",
        "issue",
        "label",
        "run",
        "workflow",
        "release",
        "repo",
        "search",
        "status",
        "ruleset",
        "variable",
      ].includes(args[0])) ||
    args.some(
      (arg, index) =>
        /^(?:-H|--header=)?\s*(?:proxy-)?authorization\s*:/i.test(arg) ||
        (arg === "--hostname" && args[index + 1] !== "github.com") ||
        (arg.startsWith("--hostname=") && arg !== "--hostname=github.com"),
    )
  ) {
    throw new Error();
  }
  const app = workspaceApp();
  // Keep the Git binding for commands such as gh pr checkout. Do not copy
  // the caller's GitHub tokens, host selection, debug or login settings.
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) =>
        /^(?:GIT_CONFIG_(?:COUNT|(?:KEY|VALUE)_\d+)|GIT_EXEC_PATH|GIT_TERMINAL_PROMPT|GIT_ASKPASS|RALPH_STATE_DIR|XDG_STATE_HOME)$/.test(
          name,
        ),
      ),
    ),
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    GH_HOST: "github.com",
    GH_CONFIG_DIR: "/etc/ralph-gh",
    GH_PROMPT_DISABLED: "1",
    GH_TOKEN: await app.token(),
    GH_REPO: app.repo,
  };

  const result = spawnSync(
    "/usr/bin/gh",
    status
      ? [
          "api",
          "--hostname",
          "github.com",
          "installation/repositories?per_page=1",
        ]
      : args,
    {
      env,
      stdio: status ? ["ignore", "pipe", "ignore"] : "inherit",
      timeout: 120000,
    },
  );

  if (status) {
    const scope = JSON.parse(result.stdout);
    if (
      result.status !== 0 ||
      scope.total_count !== 1 ||
      scope.repositories?.[0]?.full_name?.toLowerCase() !== app.repo
    ) {
      throw new Error();
    }
    console.log("GitHub-App: " + app.repo);
  }

  return result.status ?? 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch {
  console.error(
    "Im Dev Container nur die Projekt-App verwenden. Zugriff mit npm run setup prüfen.",
  );
  process.exitCode = 1;
}
