import { realpathSync } from "node:fs";
import { appOrigin } from "./git-access.mjs";
import { projectAccess } from "./github-app-token.mjs";
import { git } from "./project-profile.mjs";
import { repositoryFromRemote } from "../story-link/github.mjs";

// Authentication works before any Ralph profile or journal exists.
export function workspaceApp() {
  const checkout = realpathSync(new URL("../../", import.meta.url));
  const repo = repositoryFromRemote(
    git(checkout, "remote", "get-url", "origin"),
  ).toLowerCase();
  appOrigin(checkout, repo);

  return { checkout, repo, token: () => projectAccess(checkout, repo) };
}
