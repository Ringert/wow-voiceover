import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, locate, readConfig } from "./project-profile.mjs";
import { controllerRequest, requireIsolated } from "./controller-link.mjs";
import { epicPolicy } from "./epic-policy.mjs";
import { epicProfile } from "./epic-state.mjs";
import { appOrigin } from "./git-access.mjs";

// Always resolve the mounted project, even for an acceptance clone or a
// command issued from a linked worktree. Never infer a login from the caller.
export function workspaceApp() {
  const project = fileURLToPath(new URL("../../", import.meta.url));
  const { checkout, repo, directory } = locate(project);
  const config = readConfig(directory);
  const profile = epicProfile(config.epicFlow);
  const policy = epicPolicy(repo, config.epicPolicy);
  const isolated = policy?.merge === "ralph";
  const helper = join(checkout, ".secrets", "ralph-github-app-token");

  appOrigin(checkout, repo);
  if (
    checkout !== realpathSync(project) ||
    (policy && !profile) ||
    isolated !== (profile?.isolated === true) ||
    (profile && profile.owner !== repo.split("/")[0])
  ) {
    throw new Error("App-Profil und Projektzuordnung prüfen.");
  }
  if (isolated) {
    requireIsolated(checkout);
  } else {
    for (const file of [
      "ralph-github-app.json",
      "ralph-github-app.pem",
      "ralph-github-app-token",
    ]) {
      git(checkout, "check-ignore", "-q", "--", ".secrets/" + file);
    }
    const stat = lstatSync(helper);
    if (
      (profile && profile.appTokenCommand !== helper) ||
      realpathSync(helper) !== helper ||
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid() ||
      stat.mode & 0o077 ||
      !readFileSync(helper).equals(
        readFileSync(new URL("./github-app-token.mjs", import.meta.url)),
      )
    ) {
      throw new Error("Privaten Projekt-App-Helfer prüfen.");
    }
    const app = JSON.parse(
      readFileSync(join(checkout, ".secrets", "ralph-github-app.json"), "utf8"),
    );

    if (
      !app?.repositories?.[repo] ||
      Object.keys(app.repositories).length !== 1 ||
      (profile && app.appId !== profile.appId)
    ) {
      throw new Error("Private App-Zuordnung passt nicht zum Projekt.");
    }
  }

  return {
    checkout,
    repo,
    policy,
    profile,
    async token() {
      if (isolated) {
        return controllerRequest(repo, "workspace");
      }
      const value = execFileSync(process.execPath, [helper, repo], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 35000,
        maxBuffer: 4096,
      }).replace(/\r?\n$/, "");

      if (!/^[\x21-\x7e]+$/.test(value)) {
        throw new Error("Ungültiger App-Zugang.");
      }

      return value;
    },
  };
}
