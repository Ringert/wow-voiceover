import { git } from "./project-profile.mjs";

// Git calls credential helpers with the caller's worktree or clone destination.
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

export function appOrigin(checkout, repo) {
  const origin = git(checkout, "remote", "get-url", "--all", "origin");
  const push = git(checkout, "remote", "get-url", "--push", "--all", "origin");
  const url = "https://github.com/" + repo;
  if (
    ![origin, push].every((value) =>
      [url, url + ".git"].includes(value.toLowerCase()),
    )
  ) {
    throw new Error(
      "HTTPS-Adresse des Projekts für origin und Pushziel prüfen.",
    );
  }
  return origin;
}

export function checkGitAccess({ checkout, repo, dev }) {
  appOrigin(checkout, repo);
  if (
    git(
      checkout,
      "ls-remote",
      "--exit-code",
      "--heads",
      "origin",
      "refs/heads/dev",
    ) !== `${dev}\trefs/heads/dev`
  ) {
    throw new Error("App-Zugriff und aktuellen Stand von dev prüfen.");
  }
}
