#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { LinkError, oid, positiveNumber, requireValue } from "./contracts.mjs";
import { GitHub, repositoryFromRemote, runCommand } from "./github.mjs";
import { StoryLink } from "./service.mjs";

const HELP = `Local native GitHub Story and standalone bug linking (Node 24, git and authenticated gh).
Run from a checkout with a github.com origin. PROJECT_KEY is read from repository variables; unset means PROJECT.

  node tools/story-link/cli.mjs branch <issue> [--repo owner/repo]
  node tools/story-link/cli.mjs pr <issue> [--title text] [--body-file path] [--repo owner/repo]
  node tools/story-link/cli.mjs check <issue> --head <full 40- or 64-character commit ID> [--pr number] [--repo owner/repo]

branch creates a remote native linked branch from the current remote main; it does not switch your checkout.
pr creates or updates one same-repository PR against main. Push your commits first.
For creation supply --title and optionally --body-file; references are inserted automatically.
For existing PRs, omit --body-file to preserve all text and append only missing references.
Competing/ambiguous references and unlinked existing branches require explicit resolution; nothing is deleted or overwritten to fix conflicts.
check is read-only, checks fresh metadata and prints the actual verified PR head. Run it again immediately before merge.
Exit 0 means confirmed success. Exit 1 means failure or an unconfirmed/partial operation; rerun to reconcile before taking further actions.
GitHub write operations require Contents, Issues and Pull requests write permissions; repository variables require read access. No Actions run is needed.
`;

export async function main(
  argv = process.argv.slice(2),
  {
    run = runCommand,
    output = console.log,
    error = console.error,
    read = readFileSync,
  } = {},
) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        repo: { type: "string" },
        title: { type: "string" },
        "body-file": { type: "string" },
        head: { type: "string" },
        pr: { type: "string" },
      },
    });

    if (values.help) {
      output(HELP);

      return 0;
    }
    requireValue(
      positionals.length === 2 &&
        ["branch", "pr", "check"].includes(positionals[0]),
      "Expected branch, pr or check and one Story or bug number. Use --help.",
    );
    const [command, number] = positionals;
    const story = positiveNumber(number, "Story number");
    requireValue(
      command === "pr" ||
        (values.title === undefined && values["body-file"] === undefined),
      "--title and --body-file are only valid for pr.",
    );
    requireValue(
      command === "check" ||
        (values.head === undefined && values.pr === undefined),
      "--head and --pr are only valid for check.",
    );
    if (command === "check") {
      oid(values.head);
    }
    const pr =
      values.pr === undefined
        ? undefined
        : positiveNumber(values.pr, "PR number");

    let body;
    if (values["body-file"] !== undefined) {
      try {
        body = read(values["body-file"], "utf8");
      } catch {
        throw new LinkError("Cannot read --body-file.");
      }
    }
    const repo = repositoryFromRemote(
      run("git", ["remote", "get-url", "origin"]),
    );

    requireValue(
      !values.repo || values.repo.toLowerCase() === repo.toLowerCase(),
      "--repo must match the checkout origin repository.",
    );
    run("gh", ["auth", "status", "--hostname", "github.com"]);
    const github = new GitHub(repo, run);
    const key = github.projectKey();
    const context = github.issueContext(story, key);
    const service = new StoryLink(github, context);
    let result;
    switch (command) {
      case "branch":
        result = await service.branch();
        break;
      case "pr":
        result = await service.pr({ title: values.title, body });
        break;
      case "check":
        result = service.check(values.head, pr);
        break;
    }

    output(JSON.stringify(result, null, 2));

    return 0;
  } catch (failure) {
    error(
      failure instanceof LinkError
        ? failure.message
        : "Invalid arguments or unexpected local failure. Use --help; inspect local prerequisites and rerun to reconcile.",
    );

    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main();
}
