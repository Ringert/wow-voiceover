import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkTestAccess } from "./epic-state.mjs";
import { orderedTargets } from "./epic-policy.mjs";

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function repair(error) {
  error.code = "RALPH_REPAIR";

  return error;
}

function verifyItem({ repo, issue, sha }, setup = false) {
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    (setup ? issue !== undefined : !Number.isSafeInteger(issue) || issue < 1) ||
    !/^[a-f0-9]{40}$/.test(sha)
  ) {
    throw new Error(
      "Delivery requires owner/repo, an issue number and a full GitHub commit SHA.",
    );
  }
}

function requireActive(item) {
  item.signal?.throwIfAborted();
  if (item.stillRunning && !item.stillRunning()) {
    throw new Error("Delivery paused before starting its next operation.");
  }
}

function timeout(value, fallback) {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 1 || result > 2147483647) {
    throw new Error(
      "Configure timeoutMs as a positive number of milliseconds.",
    );
  }

  return result;
}

// Run argv directly. A timed out test must also release descendants holding
// its pipes. Long-lived project services are shut down by the stop hook.
async function execute(
  command,
  {
    label,
    cwd,
    env = process.env,
    signal,
    timeoutMs,
    input,
    capture = false,
    repairOnFailure = false,
  },
) {
  signal?.throwIfAborted();
  const child = spawn(command[0], command.slice(1), {
    cwd,
    env,
    detached: true,
    stdio: [input ? "pipe" : "ignore", capture ? "pipe" : "ignore", "ignore"],
  });

  let output = Buffer.alloc(0);
  let reason;

  function kill(error) {
    reason = error;
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (failure) {
        if (failure.code !== "ESRCH") {
          throw failure;
        }
      }
    }
  }

  const abort = () => kill(new Error(label + " interrupted."));
  const timer = setTimeout(
    () => kill(new Error(label + " timed out.")),
    timeoutMs,
  );

  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (input) {
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
    child.stdout?.on("data", (chunk) => {
      if (output.length + chunk.length > 2 ** 20) {
        kill(new Error(label + " returned excessive output."));
      } else {
        output = Buffer.concat([output, chunk]);
      }
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", () => reject(new Error(label + " could not start.")));
      child.once("close", resolve);
    });

    if (reason || code !== 0) {
      throw reason ?? new Error(label + " failed (exit " + code + ").");
    }

    return output.toString("utf8").trim();
  } catch (error) {
    if (repairOnFailure && !signal?.aborted) {
      throw repair(error);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function acceptanceConfig(config) {
  const fields = [
    "setup",
    "start",
    "check",
    "stop",
    "startInstructions",
    "entryPoint",
    "timeoutMs",
    "stories",
  ];

  if (
    !config ||
    typeof config !== "object" ||
    Object.keys(config).some((field) => !fields.includes(field))
  ) {
    throw new Error(
      "Local acceptance must contain only project acceptance settings.",
    );
  }
  if (!nonempty(config.startInstructions)) {
    throw new Error(
      "Configure acceptance.startInstructions, start and check before local handoff.",
    );
  }
  for (const stage of ["setup", "start", "check", "stop"]) {
    const argv = config[stage];
    if (argv === undefined && ["setup", "stop"].includes(stage)) {
      continue;
    }
    if (
      !Array.isArray(argv) ||
      !nonempty(argv[0]) ||
      !argv.every((arg) => typeof arg === "string" && !arg.includes("\0"))
    ) {
      throw new Error(
        "Configure acceptance." + stage + " as an executable argv array.",
      );
    }
  }
  if (config.entryPoint !== undefined && !nonempty(config.entryPoint)) {
    throw new Error(
      "Configure acceptance.entryPoint as a URL or a local entry point.",
    );
  }
  if (
    config.stories !== undefined &&
    (!Array.isArray(config.stories) ||
      config.stories.some((n) => !Number.isSafeInteger(n) || n < 1) ||
      new Set(config.stories).size !== config.stories.length)
  ) {
    throw new Error(
      "In acceptance.stories nur die geprüften Story-Nummern angeben.",
    );
  }
}

async function readOptional(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }

    return null;
  }
}

// git clone does not inherit the checkout's includeIf. Pass only our
// independently constructed helper for this one command, never any tokens.
async function appCloneOptions(projectRoot, origin, repo, options) {
  const prefix = "https://github.com/";
  const name = repo.toLowerCase();
  const helper = `!node ${projectRoot}/tools/ralph/git-app-credential.mjs`;
  const key = "credential.https://github.com.";
  const entries = await execute(["git", "config", "--null", "--list"], {
    ...options,
    cwd: projectRoot,
    capture: true,
    label: "Read project App binding",
  });

  const binding = entries
    .split("\0")
    .filter((entry) =>
      /^credential(\..*)?\.(helper|usehttppath)(\n|$)/i.test(entry),
    )
    .slice(-3);

  if (
    !/^\/[\w./-]+$/.test(projectRoot) ||
    !/^[a-z0-9][a-z0-9-]{0,38}\/[\w.-]+$/.test(name) ||
    /\/\.{1,2}$/.test(name) ||
    ![prefix + name, prefix + name + ".git"].includes(origin) ||
    binding[0] !== key + "helper\n" ||
    binding[1] !== key + "helper\n" + helper ||
    binding[2] !== key + "usehttppath\ntrue"
  ) {
    throw new Error("App-Helfer für den integrierten Checkout erneut prüfen.");
  }

  return [
    "-c",
    key + "helper=",
    "-c",
    key + "helper=" + helper,
    "-c",
    key + "useHttpPath=true",
  ];
}

// The setup preflight checks the key and origin. Clone runs outside the
// source repository's Git config; bind only the exact project command.
async function cloneSettings(projectRoot, remote, repo, options) {
  const origin = remote.toLowerCase();
  const prefix = ["git@github.com:", "ssh://git@github.com/"].find((value) =>
    origin.startsWith(value),
  );

  if (!prefix) {
    return [];
  }
  const name = repo.toLowerCase();
  const home = homedir();
  const expected = `/usr/bin/ssh -F ${home}/.project-github/${name}/config`;
  const command = await execute(
    ["git", "config", "--local", "--null", "--get-all", "core.sshCommand"],
    {
      ...options,
      cwd: projectRoot,
      capture: true,
      label: "Read project SSH binding",
    },
  );

  if (
    !/^\/[\w./-]+$/.test(home) ||
    !/^[a-z0-9][a-z0-9-]{0,38}\/[\w.-]+$/.test(name) ||
    /\/\.{1,2}$/.test(name) ||
    ![name, name + ".git"].includes(origin.slice(prefix.length)) ||
    command !== expected + "\0" ||
    ["GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT"].some(
      (key) => key in process.env,
    )
  ) {
    throw new Error("Projekt-SSH für den integrierten Checkout erneut prüfen.");
  }

  return ["--config", "core.sshCommand=" + expected];
}

async function accept(
  projectRoot,
  handoffRoot,
  override,
  item,
  branch,
  setup = false,
  projectAccess = false,
) {
  verifyItem(item, setup);
  requireActive(item);
  const { repo, issue, sha, signal } = item;
  const key = digest([
    repo.toLowerCase(),
    issue ?? "setup",
    sha,
    override ?? "integrated-contract",
    ...(branch === "dev" ? [branch] : []),
  ]);

  const directory = join(handoffRoot, key);
  const checkout = join(directory, "checkout");
  const started = join(directory, "starting");
  const receipt = join(directory, "accepted.json");
  const options = { cwd: checkout, signal, timeoutMs: 600000 };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // A setup check is a fresh rehearsal, never evidence for a later Epic.
  const saved = setup ? null : await readOptional(receipt);
  if (saved !== null) {
    const result = parseJSON(saved, "Invalid local acceptance receipt.");
    if (branch === "dev") {
      if (
        result.sha !== sha ||
        result.location !== checkout ||
        !result.steps?.some((step) => step.stage === "check") ||
        !Number.isFinite(Date.parse(result.verifiedAt))
      ) {
        throw new Error(
          "Lokaler Abnahmebeleg passt nicht zum integrierten Stand.",
        );
      }
      await verifyCheckout();
    }

    return result;
  }

  const env = {
    PATH: process.env.PATH,
    HOME: join(directory, "check-home"),
    COMPOSE_PROJECT_NAME: "ralph-" + key.slice(0, 24),
    RALPH_SHA: sha,
    RALPH_REPO: repo,
    ...(setup ? {} : { RALPH_ISSUE: String(issue) }),
  };

  await mkdir(env.HOME, { recursive: true, mode: 0o700 });

  async function loadConfig() {
    let config = override;
    try {
      if (config == null) {
        const content = await execute(
          ["git", "show", sha + ":ralph.acceptance.json"],
          {
            ...options,
            capture: true,
            label: "Read integrated ralph.acceptance.json",
          },
        );

        config = parseJSON(
          content,
          "Invalid integrated ralph.acceptance.json.",
        );
      }
      acceptanceConfig(config);
      options.timeoutMs = timeout(config.timeoutMs, 600000);
    } catch (error) {
      if (override == null && !signal?.aborted) {
        throw repair(error);
      }
      throw error;
    }

    return config;
  }

  async function stop(config) {
    if (config.stop) {
      await execute(config.stop, {
        ...options,
        signal: undefined,
        env,
        label: "Acceptance stop",
        repairOnFailure: true,
      });
    }
    await rm(started, { force: true });
  }

  // The worker serializes this repository. A previous process can have
  // started Compose and died before recording local acceptance.
  if ((await readOptional(started)) !== null) {
    await stop(await loadConfig());
  }
  await rm(checkout, { recursive: true, force: true });
  await mkdir(checkout);
  const remote = await execute(["git", "remote", "get-url", "origin"], {
    ...options,
    cwd: projectRoot,
    label: "Resolve origin",
    capture: true,
  });

  const appOptions =
    projectAccess && /^https:/i.test(remote)
      ? await appCloneOptions(projectRoot, remote.toLowerCase(), repo, options)
      : [];

  const settings = projectAccess
    ? await cloneSettings(projectRoot, remote, repo, options)
    : [];

  requireActive(item);
  await execute(
    [
      "git",
      ...appOptions,
      "clone",
      ...settings,
      "--no-local",
      "--no-checkout",
      "--no-tags",
      "--single-branch",
      "--branch",
      branch,
      "--",
      remote,
      checkout,
    ],
    {
      ...options,
      cwd: projectRoot,
      label: "Clone integrated " + branch,
    },
  );
  await execute(
    ["git", "merge-base", "--is-ancestor", sha, "origin/" + branch],
    {
      ...options,
      label: "Verify integrated SHA",
    },
  );
  await execute(
    ["git", "-c", "core.hooksPath=/dev/null", "checkout", "--detach", sha],
    { ...options, label: "Checkout integrated SHA" },
  );
  const config = await loadConfig();
  const steps = [];

  async function step(stage) {
    if (config[stage]) {
      requireActive(item);
      await execute(config[stage], {
        ...options,
        env,
        label: "Acceptance " + stage,
        repairOnFailure: true,
      });
      steps.push({ stage, argv: config[stage] });
    }
  }

  // Setup may also allocate resources before start. Preserve the marker
  // until teardown succeeds, including when the worker is interrupted.
  await writeFile(started, sha, { mode: 0o600 });
  try {
    await step("setup");
    await step("start");
    await step("check");
  } finally {
    await stop(config);
    if (config.stop) {
      steps.push({ stage: "stop", argv: config.stop });
    }
  }

  async function verifyCheckout() {
    const head = await execute(["git", "rev-parse", "HEAD"], {
      ...options,
      capture: true,
      label: "Verify accepted HEAD",
    });

    if (head !== sha) {
      throw repair(new Error("Acceptance changed the integrated HEAD."));
    }
    await execute(["git", "diff", "--quiet", "HEAD", "--"], {
      ...options,
      label: "Verify committed handoff sources",
      repairOnFailure: true,
    });
  }

  await verifyCheckout();
  requireActive(item);
  const result = {
    sha,
    location: checkout,
    entryPoint: config.entryPoint ?? null,
    startInstructions: config.startInstructions,
    ...(config.stories ? { stories: config.stories } : {}),
    steps,
    verifiedAt: new Date().toISOString(),
  };

  if (setup) {
    await rm(directory, { recursive: true, force: true });
  } else {
    const temporary = receipt + "." + randomUUID();
    await writeFile(temporary, JSON.stringify(result), { mode: 0o600 });
    await rename(temporary, receipt);
  }

  return result;
}

function usableURL(value) {
  if (!nonempty(value) || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);

  return (
    ["http:", "https:"].includes(url.protocol) && !url.password && !url.username
  );
}

function parseJSON(text, message) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(message);
  }
}

function providerRecord(request, data) {
  if (
    data?.key !== request.key ||
    data.sha !== request.sha ||
    data.target !== request.target ||
    (request.targets && !isDeepStrictEqual(data.targets, request.targets)) ||
    (data.retryable !== undefined && typeof data.retryable !== "boolean") ||
    !["missing", "failed", "processing", "available"].includes(data.status)
  ) {
    throw new Error(
      "Test provider returned a mismatched operation, target, SHA or status.",
    );
  }
  if (data.status === "missing") {
    return { ...request, status: "missing" };
  }
  if (
    !nonempty(data.receipt) ||
    (data.testUrl != null && !usableURL(data.testUrl)) ||
    (data.localTest != null &&
      (data.testUrl != null ||
        !nonempty(data.localTest) ||
        data.localTest.length > 1200))
  ) {
    throw new Error(
      "Test provider must identify the build and supply a valid test URL when present.",
    );
  }
  if (
    data.status === "available" &&
    !data.testUrl &&
    !(
      nonempty(data.build) &&
      (nonempty(data.testerGroup) || nonempty(data.localTest))
    )
  ) {
    throw new Error(
      "Test availability requires a test URL or the available build and its test access.",
    );
  }
  if (data.status === "failed" && data.retryable === false) {
    throw repair(
      new Error(
        "Test provider reported a permanent failure at " + request.sha + ".",
      ),
    );
  }
  if (request.targets && data.status !== "available") {
    return { ...request, status: data.status, receipt: data.receipt };
  }

  const evidence = [];
  if (request.targets && data.status === "available") {
    checkTestAccess(data);
    if (
      !Array.isArray(data.evidence) ||
      data.evidence.length !== request.targets.length
    ) {
      throw new Error(
        "Für jedes gewählte Ziel genau einen Testnachweis liefern.",
      );
    }
    for (const target of request.targets) {
      const matches = data.evidence.filter((entry) => entry?.target === target);

      const [entry] = matches;
      if (
        matches.length !== 1 ||
        entry.sha !== request.sha ||
        entry.status !== "available" ||
        !nonempty(entry.receipt) ||
        entry.receipt.length > 200
      ) {
        throw new Error(
          `Testnachweis für ${target} an der gewählten Revision fehlt oder ist nicht eindeutig.`,
        );
      }
      evidence.push({
        target,
        sha: request.sha,
        status: "available",
        receipt: entry.receipt,
      });
    }
  }

  return {
    ...request,
    status: data.status,
    receipt: data.receipt,
    testUrl: data.testUrl ?? null,
    build: data.build ?? null,
    testerGroup: request.targets ? null : (data.testerGroup ?? null),
    ...(data.localTest != null ? { localTest: data.localTest } : {}),
    ...(evidence.length ? { evidence } : {}),
  };
}

async function ensureTestTag(request, item, api) {
  const slug =
    request.target
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "environment";

  const tag = ["ralph-test", slug, request.issue, request.key].join("/");
  const ref = "refs/tags/" + tag;
  const route = "repos/" + request.repo + "/git/";

  function matches(existing) {
    if (
      existing?.ref !== ref ||
      existing.object?.type !== "commit" ||
      existing.object.sha !== request.sha
    ) {
      throw new Error(
        "Existing Ralph test tag does not identify the requested commit: " +
          ref,
      );
    }

    return true;
  }

  async function lookup() {
    // matching-refs returns an array, including possible longer names.
    // Only an authoritative empty/exact-match result may precede creation.
    const refs = await api("GET", route + "matching-refs/tags/" + tag);
    if (!Array.isArray(refs)) {
      throw new Error("GitHub returned invalid test refs.");
    }
    const exact = refs.find((entry) => entry.ref === ref);

    return exact ? matches(exact) : false;
  }

  if (!(await lookup())) {
    requireActive(item);
    try {
      matches(await api("POST", route + "refs", { ref, sha: request.sha }));
    } catch (error) {
      // A conflict or a lost response can mean that creation succeeded.
      // Never update or force an existing tag to another commit.
      if (!(await lookup())) {
        throw error;
      }
    }
  }

  return tag;
}

async function githubEnvironment(request, options, trigger, item) {
  if (trigger !== undefined && trigger !== "tag") {
    throw new Error(
      "The GitHub test environment supports the optional trigger tag.",
    );
  }
  const route = "repos/" + request.repo + "/deployments";

  async function api(method, path, fields = {}) {
    const args = ["gh", "api", "--method", method, path];
    for (const [field, value] of Object.entries(fields)) {
      args.push("-f", field + "=" + value);
    }

    return JSON.parse(
      await execute(args, {
        ...options,
        capture: true,
        label: "GitHub test deployment " + method,
      }),
    );
  }

  const tag =
    trigger === "tag" ? await ensureTestTag(request, item, api) : null;

  const acceptedRefs = tag
    ? [tag, "refs/tags/" + tag]
    : ["main", "refs/heads/main", request.sha];

  const records = await api("GET", route, {
    sha: request.sha,
    environment: request.target,
    per_page: 100,
  });

  if (!Array.isArray(records)) {
    throw new Error("GitHub returned invalid test deployment data.");
  }
  const deployment = records.find(
    (entry) =>
      entry.sha === request.sha &&
      entry.environment === request.target &&
      acceptedRefs.includes(entry.ref) &&
      entry.production_environment === false,
  );

  if (!deployment) {
    return { ...request, status: "processing", receipt: tag, testUrl: null };
  }
  if (!Number.isSafeInteger(deployment.id)) {
    throw new Error("GitHub returned an invalid deployment ID.");
  }
  const [latest] = await api("GET", route + "/" + deployment.id + "/statuses", {
    per_page: 1,
  });

  if (latest?.environment && latest.environment !== request.target) {
    throw new Error(
      "Latest GitHub deployment status belongs to another environment.",
    );
  }
  if (["failure", "error", "inactive"].includes(latest?.state)) {
    const error = new Error(
      "GitHub test deployment " +
        deployment.id +
        " reports " +
        latest.state +
        ".",
    );

    throw latest.state === "failure" ? repair(error) : error;
  }
  const available = latest?.state === "success";

  return providerRecord(request, {
    ...request,
    status: available ? "available" : "processing",
    receipt: String(deployment.id),
    testUrl: available ? latest.environment_url : null,
  });
}

function testTarget(config) {
  if (
    config?.environment !== "test" ||
    !nonempty(config.target) ||
    config.target !== config.target.trim() ||
    /^(?:prod(?:uction)?|live)$/i.test(config.target)
  ) {
    throw new Error("Configure a dedicated test environment and target.");
  }

  return config.target;
}

async function deploy(projectRoot, config, item, setup = false, selected) {
  verifyItem(item, setup);
  requireActive(item);
  if (config == null) {
    return { sha: item.sha, status: "skipped" };
  }
  const { issue, sha, signal } = item;
  const repo = item.repo.toLowerCase();
  const target = testTarget(config);
  const targets = selected && orderedTargets(selected);
  const scope = targets ? [targets] : [];
  const key = setup
    ? "ralph-setup-" + digest([repo, sha, target, ...scope])
    : "ralph-v1-" + digest([repo, issue, sha, target, ...scope]);

  const request = {
    repo,
    ...(setup ? { purpose: "setup" } : { issue }),
    sha,
    target,
    ...(targets ? { targets } : {}),
    key,
  };

  const options = {
    cwd: projectRoot,
    signal,
    timeoutMs: timeout(config.timeoutMs, 60000),
  };

  if (config.provider === "github-environment") {
    return githubEnvironment(request, options, config.trigger, item);
  }
  if (config.provider !== undefined || !isAbsolute(config.adapter ?? "")) {
    throw new Error(
      "Configure an absolute external test adapter or provider github-environment.",
    );
  }
  // Execute only the operator's adapter: outside checkouts or in the ignored
  // .secrets directory, never from tracked code or PR/issue data.
  const adapter = await realpath(config.adapter).catch(() => {
    throw new Error("Private test adapter is inaccessible.");
  });

  const trees = await execute(
    ["git", "worktree", "list", "--porcelain", "-z"],
    {
      ...options,
      capture: true,
      label: "Resolve related project checkouts",
    },
  );

  for (const entry of trees.split("\0")) {
    if (entry.startsWith("worktree ")) {
      const pathFromProject = relative(
        entry.slice("worktree ".length),
        adapter,
      );

      if (pathFromProject !== ".." && !pathFromProject.startsWith(".." + sep)) {
        if (dirname(pathFromProject) !== ".secrets") {
          throw new Error(
            "The test adapter must be outside the project checkouts or in ignored .secrets.",
          );
        }
        await execute(
          [
            "git",
            "-C",
            entry.slice("worktree ".length),
            "check-ignore",
            "-q",
            "--",
            pathFromProject,
          ],
          { ...options, label: "Verify private test adapter is ignored" },
        );
      }
    }
  }

  async function invoke(operation) {
    requireActive(item);
    const output = await execute([adapter, operation], {
      ...options,
      cwd: dirname(adapter),
      input: JSON.stringify(request),
      capture: true,
      label: "Test provider " + operation,
    });

    requireActive(item);
    try {
      const record = providerRecord(
        request,
        parseJSON(output, "Invalid test provider JSON."),
      );

      if (operation === "ensure" && record.status === "missing") {
        throw new Error("Test provider returned missing after ensure.");
      }

      return record;
    } catch (error) {
      if (error.code !== "RALPH_REPAIR") {
        error.code = "RALPH_DELIVERY_INVALID";
      }
      throw error;
    }
  }

  const current = await invoke("lookup");
  if (
    setup ||
    current.status === "processing" ||
    current.status === "available"
  ) {
    return current;
  }
  // A journal reconstructed from GitHub does not prove that no earlier
  // delivery was issued. A provider may still have the job under an old key.
  if (item.recovered && targets) {
    const error = new Error(
      "Wiederanlauf: Vor einer neuen Auslieferung beim Anbieter den ursprünglichen Auftrag für diese SHA und alle Ziele abgleichen.",
    );

    error.code = "RALPH_DELIVERY_RECOVERY";
    throw error;
  }
  const submitted = await invoke("ensure");
  if (submitted.status === "processing" || submitted.status === "available") {
    return submitted;
  }
  throw new Error(
    "Test provider could not resume the operation. Retry with lookup.",
  );
}

function localTest({ sha, location, startInstructions, entryPoint }) {
  const instructions = [
    `Im Dev Container im Ordner ${location}:`,
    startInstructions,
    entryPoint,
  ]
    .filter(Boolean)
    .join("\n");

  if (instructions.length > 1200) {
    throw new Error(
      "Lokale Testanleitung mit Einstieg auf 1200 Zeichen kürzen.",
    );
  }

  return {
    sha,
    status: "available",
    build: "dev-" + sha.slice(0, 12),
    localTest: instructions,
  };
}

export function createDelivery({
  projectRoot,
  handoffRoot,
  acceptance,
  deployment,
  automaticAcceptance = false,
  targets,
  integrationBranch = "main",
}) {
  const state =
    process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");

  const handoffs = handoffRoot ?? join(state, "opencode-ralph", "handoffs");
  const local = deployment?.provider === "local";
  if (integrationBranch === "dev") {
    if (targets && (targets.length === 0) !== local) {
      throw new Error(
        "Für ausgewählte Builds, Beta-Releases und Deployments den externen Testadapter einrichten. Ohne Ziele den lokalen Testweg wählen.",
      );
    }
    // Missing or incomplete adapters must never downgrade an opted-in deploy.
    if (local) {
      if (Object.keys(deployment).length !== 1) {
        throw new Error(
          "Lokalen Testweg ohne Adapter oder externes Ziel konfigurieren.",
        );
      }
    } else {
      testTarget(deployment);
      if (
        deployment.provider !== undefined ||
        !isAbsolute(deployment.adapter ?? "")
      ) {
        throw new Error(
          "Für dev den lokalen Testweg oder einen absoluten Testadapter einrichten.",
        );
      }
    }
  }

  // The dev contract must travel with the project. Private overrides belong
  // to the existing main workflow only.
  const runAcceptance = (item, setup = false) =>
    accept(
      projectRoot,
      handoffs,
      integrationBranch === "dev" ? undefined : acceptance,
      item,
      integrationBranch,
      setup,
      integrationBranch === "dev" && targets !== undefined,
    );

  return {
    accept: (item) => runAcceptance(item),
    async deploy(item) {
      if (integrationBranch === "dev" && (local || automaticAcceptance)) {
        const { sha, verifiedAt, ...proof } = await runAcceptance(item);
        const result = local
          ? localTest({ sha, ...proof })
          : await deploy(projectRoot, deployment, item, false, targets);

        return {
          ...result,
          acceptance: {
            sha,
            verifiedAt,
            ...(proof.stories ? { stories: proof.stories } : {}),
          },
        };
      }

      return deploy(projectRoot, deployment, item, false, targets);
    },
    async checkDev({ repo, sha, signal, stillRunning }) {
      if (integrationBranch !== "dev") {
        throw new Error("Epic-Profil fehlt.");
      }
      const item = { repo, sha, signal, stillRunning };
      const rehearsal = await runAcceptance(item, true);
      if (local) {
        const { build } = localTest(rehearsal);

        return {
          sha,
          status: "available",
          build,
          local: true,
          localTest: [rehearsal.startInstructions, rehearsal.entryPoint]
            .filter(Boolean)
            .join("\n"),
        };
      }

      return deploy(projectRoot, deployment, item, true, targets);
    },
  };
}
