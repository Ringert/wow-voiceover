import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { workspaceApp } from "./workspace-app.mjs";
import { controllerRequest } from "./controller-link.mjs";
import { policyId } from "./epic-policy.mjs";
import { maxPack, setupBranch } from "./publish-branch.mjs";

async function push() {
  const { checkout, repo, policy } = workspaceApp();
  if (
    process.argv.length !== 2 ||
    realpathSync(process.cwd()) !== checkout ||
    policy?.merge !== "ralph"
  ) {
    throw new Error();
  }
  const options = {
    cwd: checkout,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 90000,
  };

  const git = (...args) =>
    execFileSync("git", args, { ...options, encoding: "utf8" }).trim();

  const branch = git("branch", "--show-current");
  const epic = /^feature\/epic-([1-9]\d*)(?:-r([1-9]\d*))?$/.exec(branch);
  const head = git("rev-parse", "HEAD");
  if (!epic && branch !== setupBranch) {
    throw new Error();
  }
  const fields = { head, policyId: policyId(policy) };
  if (epic) {
    fields.issue = Number(epic[1]);
    fields.cycle = Number(epic[2] ?? 0);
    if (
      !Number.isSafeInteger(fields.issue) ||
      !Number.isSafeInteger(fields.cycle)
    ) {
      throw new Error();
    }
  }
  const pack = execFileSync("git", ["pack-objects", "--stdout", "--revs"], {
    ...options,
    maxBuffer: maxPack,
    input: `${head}\n^refs/remotes/origin/dev\n`,
  });

  await controllerRequest(
    repo,
    epic ? "push" : "setup-push",
    fields,
    undefined,
    pack,
  );
  console.log(`GitHub-App: ${branch} auf ${head} geprüft.`);
}

push().catch(() => {
  console.error(
    "App-Push: Profil, Auftrag, Branch, Paketgröße und aktuellen dev-Stand prüfen. Vor Wiederholung Remote-Head abgleichen.",
  );
  process.exitCode = 1;
});
