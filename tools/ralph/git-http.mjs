import {
  appGitOptions,
  checkHttpConfig,
  clearGitDirectory,
} from "./git-access.mjs";

// Git calls this guard before git-remote-http(s). It supplies the resolved
// URL separately from the remote name, including for a fresh clone.
try {
  const [, , name, remote] = process.argv;
  const url = new URL(remote);

  if (name === "origin" || /(?:^|\.)github\.com\.?$/i.test(url.hostname)) {
    checkHttpConfig();
    clearGitDirectory();
    const { workspaceApp } = await import("./workspace-app.mjs");
    const { checkout, repo } = workspaceApp();

    appGitOptions(checkout, repo, remote);
  }
} catch {
  console.error(
    "GitHub: HTTPS-Adresse, Git-Vorgaben und Projekt-App im Setup prüfen.",
  );
  process.exitCode = 1;
}
