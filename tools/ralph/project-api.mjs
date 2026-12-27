#!/usr/bin/env node
// The operator's private GitHub CLI login never needs to enter the coding
// container. Pass the limited token to one gh api invocation, without a shell.
import { spawnSync } from "node:child_process";
import { controllerRequest } from "./controller-link.mjs";
import { locate } from "./project-profile.mjs";
import { workspaceApp } from "./workspace-app.mjs";
import { readReply } from "./review-reply.mjs";

export async function projectApi(
  repo,
  argv,
  request = controllerRequest,
  run = spawnSync,
  input = process.stdin,
) {
  const [method, resource, ...options] = argv;
  const reply = /^pulls\/([1-9]\d*)\/comments\/([1-9]\d*)\/replies$/.exec(
    resource,
  );

  if (method === "POST" && reply) {
    const number = Number(reply[1]);
    const comment = Number(reply[2]);
    const [option, head] = options;
    if (
      !Number.isSafeInteger(number) ||
      !Number.isSafeInteger(comment) ||
      options.length !== 2 ||
      option !== "--head" ||
      !/^[0-9a-f]{40}$/.test(head)
    ) {
      throw new Error(
        "Review-Antwort benötigt PR, Kommentar und --head <SHA>.",
      );
    }
    const body = await readReply(input);

    return request(repo, "reply", { number, comment, head, body });
  }
  const [path] = (resource ?? "").split("?");
  const read = method === "GET";
  const write =
    (method === "POST" &&
      /^(?:issues|issues\/[1-9]\d*\/(?:comments|sub_issues|dependencies\/blocked_by)|milestones|labels)$/.test(
        resource,
      )) ||
    (method === "PATCH" && /^(?:issues|milestones)\/[1-9]\d*$/.test(resource));

  if (
    (!read && !write) ||
    !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(path) ||
    path.split("/").some((part) => [".", ".."].includes(part)) ||
    /[{}#\s]/u.test(resource)
  ) {
    throw new Error("Relative GitHub-Ressource im eigenen Repo angeben.");
  }
  const args = [
    "api",
    "--hostname",
    "github.com",
    "-X",
    method,
    `repos/${repo}/${resource}`,
  ];

  if (read && options[0] === "--paginate") {
    args.push(options.shift());
  }
  if (options.length) {
    if (options.length !== 2 || options[0] !== "--jq" || !options[1]) {
      throw new Error(
        "Optional --paginate bei GET und --jq <Filter> verwenden.",
      );
    }
    args.push(...options);
  }
  if (write) {
    args.push("--input", "-");
  }
  const token = await request(repo, "workspace");
  const binary =
    process.env.GH_CONFIG_DIR === "/etc/ralph-gh" ? "/usr/bin/gh" : "gh";

  const result = run(binary, args, {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GH_CONFIG_DIR: "/etc/ralph-gh",
      GH_TOKEN: token,
      GH_PROMPT_DISABLED: "1",
    },
    stdio: [write ? "inherit" : "ignore", "inherit", "ignore"],
    timeout: 60000,
  });

  if (result.status !== 0) {
    throw new Error("GitHub-Aufruf fehlgeschlagen.");
  }
}

if (import.meta.main) {
  try {
    const { repo, policy } = workspaceApp();
    if (policy?.merge !== "ralph" || locate(process.cwd()).repo !== repo) {
      throw new Error("Projekt und Controller-Profil prüfen.");
    }
    const id = await projectApi(repo, process.argv.slice(2));

    if (id) {
      console.log(JSON.stringify({ id }));
    }
  } catch {
    console.error(
      "Projektzugang: Controller, Zielrepo, API-Pfad und Rechte prüfen. Vor Wiederholung die Wirkung nachlesen.",
    );
    process.exitCode = 1;
  }
}
