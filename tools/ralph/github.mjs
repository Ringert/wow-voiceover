import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  bugCycle,
  connection,
  issueBranch,
  oid,
  positiveNumber,
  priorBugBranch,
  priorBugPR,
  requireValue,
  validateReferences,
} from "../story-link/contracts.mjs";
import { GitHub, repositoryFromRemote } from "../story-link/github.mjs";
import { branchItem, epicBranch } from "./epic-branch.mjs";
import { excludedFromEpicQueue } from "./epic-state.mjs";

const exec = promisify(execFile);
const priorities = ["P0", "P1", "P2", "P3"];
const requiredLabels = [
  ["type:roadmap", "5319e7"],
  ["type:epic", "8250df"],
  ["type:story", "1d76db"],
  ["type:bug", "d73a4a"],
  ["implementation-ready", "0e8a16"],
];

const pageInfo = "pageInfo { hasNextPage endCursor }";
const repoHeader = "id nameWithOwner defaultBranchRef { name target { oid } }";
export const bugFields = `
  id number title body state locked repository { id nameWithOwner }
  parent { id } subIssues(first:1) { totalCount }
  reopenings:timelineItems(itemTypes:[REOPENED_EVENT],last:1){totalCount}
  labels(first:100) { nodes { name } pageInfo { hasNextPage } }
  issueDependenciesSummary { blockedBy }
`;
const issueFields = `
  ${bugFields}
  url createdAt updatedAt stateReason
  author { __typename login } milestone { id state }
  assignedActors(first:1) { totalCount }
  assignees(first:10) { nodes { login } pageInfo { hasNextPage } }
  linkedBranches(first:100) { totalCount nodes { ref {name repository {id}} } pageInfo {hasNextPage} }
  closedByPullRequestsReferences(first:1) { totalCount }
`;

const issueQuery = `query IssueState($owner:String!,$name:String!,$number:Int!) {
  viewer { id login } repository(owner:$owner,name:$name) { ${repoHeader} issue(number:$number){${issueFields}} }
}`;

const issuesQuery = `query Backlog($owner:String!,$name:String!,$label:String!,$cursor:String) {
  viewer {login}
  repository(owner:$owner,name:$name) { ${repoHeader}
    issues(states:[OPEN],labels:[$label],first:50,after:$cursor) { ${pageInfo} nodes { ${issueFields} } }
  }
}`;

const inventoryQuery = `query Inventory($owner:String!,$name:String!,$label:String!,$cursor:String) {
  repository(owner:$owner,name:$name) { ${repoHeader}
    issues(states:[OPEN,CLOSED],labels:[$label],first:100,after:$cursor) { ${pageInfo} nodes { id parent { id } author { login } } }
  }
}`;

const roadmapsQuery = `query Roadmaps($owner:String!,$name:String!,$cursor:String) {
  repository(owner:$owner,name:$name) { ${repoHeader}
    issues(states:[OPEN],labels:["type:roadmap"],first:50,after:$cursor) { ${pageInfo}
      nodes { id number state body author {login} parent {id} repository {id} labels(first:100) { nodes {name} pageInfo {hasNextPage} } }
    }
  }
}`;

const boardQuery = `query Board($owner:String!,$number:Int!,$priority:String!,$status:String!,$cursor:String) {
  repositoryOwner(login:$owner) { ...on ProjectV2Owner { projectV2(number:$number) {
    id url closed
    priorityField:field(name:$priority) { __typename }
    statusField:field(name:$status) { __typename }
    items(first:100,after:$cursor) { ${pageInfo} nodes {
      isArchived content { ...on Issue { id } }
      priority:fieldValueByName(name:$priority) { ...on ProjectV2ItemFieldSingleSelectValue { name } }
      status:fieldValueByName(name:$status) { ...on ProjectV2ItemFieldSingleSelectValue { name } }
    }}
  }}}
}`;

const storiesQuery = `query Stories($id:ID!,$cursor:String) { node(id:$id) { ...on Issue {
  subIssues(first:50,after:$cursor) { ${pageInfo} nodes { ${issueFields} } }
}}}`;

const pullsQuery = `query Deliveries($id:ID!,$cursor:String) { node(id:$id) { ...on Issue {
  closedByPullRequestsReferences(first:50,after:$cursor,includeClosedPrs:true) { ${pageInfo} nodes {
    number state body headRefName headRefOid baseRefName mergedAt mergeCommit { oid } author { login }
    baseRepository { id } headRepository { id }
    closingIssuesReferences(first:2){ pageInfo { hasNextPage } nodes {id} }
  }}
}}}`;

const claimPrefix = "<!-- ralph:claim ";
const claimPattern =
  /^<!-- ralph:claim ([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}) cycle=(\d+) -->$/;

async function command(executable, args) {
  try {
    return (
      await exec(executable, args, {
        encoding: "utf8",
        timeout: 30000,
        maxBuffer: 24 * 1024 * 1024,
      })
    ).stdout;
  } catch {
    throw new Error(
      executable +
        " failed or timed out. Check connectivity, authentication and access before retrying.",
    );
  }
}

async function pages(fetch) {
  const nodes = [];
  const seen = new Set();
  let cursor;
  while (true) {
    const page = await fetch(cursor);
    requireValue(
      Array.isArray(page?.nodes) &&
        typeof page.pageInfo?.hasNextPage === "boolean",
      "Incomplete GitHub page.",
    );
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) {
      return nodes;
    }
    cursor = page.pageInfo.endCursor;
    requireValue(
      typeof cursor === "string" && cursor && !seen.has(cursor),
      "Invalid or repeated GitHub page cursor.",
    );
    seen.add(cursor);
  }
}

function labels(issue) {
  return connection(issue.labels, "issue labels").map((label) =>
    label.name.toLowerCase(),
  );
}

function type(issue) {
  const types = labels(issue).filter((label) => label.startsWith("type:"));

  return types.length === 1 ? types[0].slice(5) : null;
}

export function standaloneBug(issue) {
  const body = issue.body?.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (
    type(issue) !== "bug" ||
    issue.parent !== null ||
    issue.subIssues?.totalCount !== 0 ||
    issue.locked !== false ||
    issue.issueDependenciesSummary?.blockedBy !== 0 ||
    excludedFromEpicQueue(issue) ||
    !issue.title?.trim() ||
    !body ||
    /^_No response_$/i.test(body)
  )
    return false;

  // Free-form reports are allowed. For the repository form, both mandatory
  // answers must survive subsequent edits to the issue.
  const sections = body.split(/^###[ \t]+/m).slice(1);
  const required = ["Was passiert?", "Was sollte passieren?"];
  const form = [...required, "Wie lässt sich der Fehler auslösen?"];
  const answer = (title) =>
    sections.find((part) => part.split(/\r?\n/, 1)[0].trim() === title);
  return (
    !form.some((title) => answer(title) !== undefined) ||
    required.every((title) => {
      const text = answer(title)?.split(/\r?\n/).slice(1).join("\n").trim();
      return text && !/^_No response_$/i.test(text);
    })
  );
}

// Keep the first assignment tied to the agreed content. A comment, for
// example, may change updatedAt without changing the product requirement.
function setupRevision(issue) {
  const { title, body, milestone } = issue;
  if (
    !title?.trim() ||
    !body?.replace(/<!--[\s\S]*?-->/g, "").trim() ||
    (milestone
      ? !milestone.id || milestone.state !== "OPEN"
      : type(issue) !== "bug")
  ) {
    return null;
  }

  return createHash("sha256")
    .update(
      JSON.stringify([
        title,
        body,
        milestone?.id,
        issue.reopenings?.totalCount,
      ]),
    )
    .digest("hex");
}

function roadmapObjective(body) {
  const lines = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim()
    .split(/\r?\n/);

  const objective = lines.findIndex((line) =>
    /^#{1,6}\s+(?:produktziel|releaseziel|projektziel|ziel|product goal|project goal|goal)\s*:?\s*$/i.test(
      line.trim(),
    ),
  );

  const section = objective >= 0 ? lines.slice(objective + 1) : lines;
  const next = section.findIndex((line) => /^#{1,6}\s/.test(line.trim()));
  const text = (next < 0 ? section : section.slice(0, next)).join("\n").trim();
  // A roadmap made only of ticket links or an empty template supplies no product intent.
  const prose = text
    .replace(/https?:\/\/\S+|(?:[\w.-]+\/[\w.-]+)?#\d+/g, "")
    .replace(/[*_\-\s.:?()[\]]+/g, " ")
    .trim();

  if (
    !/\p{L}/u.test(prose) ||
    /^(?:to be defined|tbd|tba|todo|offen|noch offen|folgt|no response|n a)$/i.test(
      prose,
    )
  ) {
    return null;
  }

  return text;
}

function checkRepo(repository, expected, defaultBranches) {
  requireValue(
    repository?.id &&
      repository.nameWithOwner?.toLowerCase() === expected.toLowerCase() &&
      defaultBranches.includes(repository.defaultBranchRef?.name),
    "GitHub repository or default branch differs from the configured checkout.",
  );

  return oid(repository.defaultBranchRef.target?.oid);
}

function cleanProject(project) {
  if (!project) {
    return null;
  }
  const result = {
    priorityField: "Priority",
    priorities,
    statusField: "Status",
    reservedStatuses: ["In Progress", "In Review"],
    ...project,
  };

  requireValue(
    /^[a-z\d-]+$/i.test(result.owner) && typeof result.owner === "string",
    "Invalid GitHub Project owner.",
  );
  result.number = positiveNumber(result.number, "GitHub Project number");
  requireValue(
    Array.isArray(result.priorities) &&
      result.priorities.length === 4 &&
      new Set(result.priorities).size === 4 &&
      result.priorities.every(
        (name) => typeof name === "string" && name.trim(),
      ),
    "Configure four distinct priority options, highest first.",
  );
  requireValue(
    typeof result.priorityField === "string" &&
      result.priorityField &&
      typeof result.statusField === "string" &&
      result.statusField &&
      Array.isArray(result.reservedStatuses) &&
      result.reservedStatuses.every(
        (name) => typeof name === "string" && name.trim(),
      ),
    "Invalid project fields or reserved statuses.",
  );

  return result;
}

function priorityOf(issue, board, project) {
  if (project) {
    const row = board.get(issue.id);
    if (
      !row ||
      row.isArchived ||
      project.reservedStatuses.some(
        (name) => name.toLowerCase() === row.status?.name?.toLowerCase(),
      )
    ) {
      return null;
    }
    if (!row.priority) {
      return 2;
    }
    const rank = project.priorities.indexOf(row.priority.name);
    requireValue(
      rank !== -1,
      "Unmapped GitHub Project priority. Check the configured options.",
    );

    return rank;
  }
  const values = labels(issue)
    .map((name) => /^(?:priority:\s*)?P([0-3])$/i.exec(name)?.[1])
    .filter(Boolean);

  return new Set(values).size > 1 ? null : Number(values[0] ?? 2);
}

function authorsAllowed(name) {
  return (
    typeof name === "string" && /^[a-z\d][a-z\d-]*(?:\[bot\])?$/i.test(name)
  );
}

function normalizedLink(link) {
  requireValue(
    typeof link === "string" && /^https:\/\/github\.com\//i.test(link),
    "Supply a github.com HTTPS repository or project link.",
  );
  const url = new URL(link);
  requireValue(
    !url.search &&
      !url.hash &&
      !url.port &&
      !url.username &&
      !url.password &&
      url.hostname === "github.com",
    "Invalid GitHub target URL.",
  );

  return url.pathname.replace(/\/$/, "").toLowerCase();
}

export function createGitHub({
  directory,
  repo,
  project: settings,
  run = command,
  runGitHub = run,
  epicMode = false,
  epicApp,
}) {
  requireValue(
    typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo),
    "Invalid target repository.",
  );
  const [owner, name] = repo.split("/");
  const project = cleanProject(settings);
  const defaultBranches = epicMode ? ["main", "dev"] : ["main"];
  const api = (args) =>
    runGitHub("gh", ["api", "--hostname", "github.com", ...args]);
  const rest = async (path, args = []) =>
    JSON.parse(await api([path, ...args]));

  const path = "repos/" + repo;
  const projectKey = async () =>
    GitHub.parseProjectKey(await runGitHub("gh", GitHub.projectKeyArgs(repo)));

  async function checkout() {
    const origin = await run("git", [
      "-C",
      directory,
      "remote",
      "get-url",
      "origin",
    ]);

    requireValue(
      repositoryFromRemote(origin).toLowerCase() === repo.toLowerCase(),
      "Ralph target differs from checkout origin.",
    );
  }

  async function graph(query, vars) {
    const args = ["graphql", "-f", "query=" + query];
    for (const [key, val] of Object.entries(vars)) {
      if (val !== undefined) {
        args.push(typeof val === "number" ? "-F" : "-f", key + "=" + val);
      }
    }
    const result = JSON.parse(await api(args));
    requireValue(
      result.data && !result.errors,
      "Incomplete or inaccessible GitHub GraphQL response.",
    );

    return result.data;
  }

  async function boardItems(expectedLink) {
    if (!project) {
      return null;
    }
    const entries = await pages(async (cursor) => {
      const result = await graph(boardQuery, {
        owner: project.owner,
        number: project.number,
        priority: project.priorityField,
        status: project.statusField,
        cursor,
      });

      const board = result.repositoryOwner?.projectV2;
      requireValue(
        board?.id &&
          board.closed === false &&
          board.priorityField?.__typename === "ProjectV2SingleSelectField" &&
          board.statusField?.__typename === "ProjectV2SingleSelectField",
        "GitHub Project, priority or status field missing or inaccessible.",
      );
      if (expectedLink) {
        requireValue(
          normalizedLink(board.url) === expectedLink,
          "Target differs from the configured GitHub Project.",
        );
      }

      return board.items;
    });

    return new Map(
      entries
        .filter((entry) => entry?.content?.id)
        .map((row) => [row.content.id, row]),
    );
  }

  async function permission(login, cache) {
    if (!authorsAllowed(login)) {
      return false;
    }
    if (!cache.has(login)) {
      const result = await rest(
        path + "/collaborators/" + encodeURIComponent(login) + "/permission",
      );

      cache.set(
        login,
        ["admin", "maintain", "write"].includes(result.permission),
      );
    }

    return cache.get(login);
  }

  // GraphQL reports the app slug, while REST identifies its account as
  // slug[bot]. The issue endpoint can return a null performed_via_github_app
  // even for an installation. Match both identities to the project profile.
  async function epicAuthor(issue, cache) {
    if (!epicMode || !epicApp || issue.author?.__typename !== "Bot") {
      return permission(issue.author?.login, cache);
    }
    if (`${issue.author.login?.toLowerCase()}[bot]` !== epicApp.appLogin) {
      return false;
    }

    const writer = await rest(
      `${path}/issues/${positiveNumber(issue.number, "Epic")}`,
    );
    return (
      writer.node_id === issue.id &&
      !writer.pull_request &&
      writer.user?.type === "Bot" &&
      writer.user.login?.toLowerCase() === epicApp.appLogin &&
      (writer.performed_via_github_app == null ||
        writer.performed_via_github_app.id === epicApp.appId)
    );
  }

  async function issueState(item, { beforeClaim = false } = {}) {
    const number = positiveNumber(item.number, "Issue number");
    const result = await graph(issueQuery, { owner, name, number });
    const sha = checkRepo(result.repository, repo, defaultBranches);
    const issue = result.repository.issue;
    requireValue(
      issue?.number === number &&
        issue.repository?.id === result.repository.id &&
        issue.id === item.id &&
        (issue.parent === null || issue.parent?.id) &&
        (beforeClaim || (type(issue) === item.kind && issue.parent === null)),
      "Active GitHub issue identity, parent or type changed.",
    );

    return { issue, viewer: result.viewer, sha };
  }

  function eligible(issue, repositoryId) {
    if (issue?.repository?.id !== repositoryId || issue.state !== "OPEN") {
      return false;
    }
    const kind = type(issue);
    if (epicMode && kind === "bug") return standaloneBug(issue);
    return (
      issue.parent === null &&
      ["epic", "bug"].includes(kind) &&
      !excludedFromEpicQueue(issue) &&
      issue.issueDependenciesSummary?.blockedBy === 0
    );
  }

  function ownsAssignment(row, viewer) {
    return (
      row.assignedActors?.totalCount === 1 &&
      connection(row.assignees, "assignees").length === 1 &&
      row.assignees.nodes[0].login === viewer
    );
  }

  async function available(issue, item, viewer, cache, ownBranch) {
    if (issue.closedByPullRequestsReferences?.totalCount !== 0) {
      return false;
    }
    if (
      issue.linkedBranches?.totalCount !== 0 &&
      !connection(issue.linkedBranches, "linked branches").every(
        (link) =>
          link.ref?.repository?.id === issue.repository.id &&
          (priorBugBranch(link.ref.name, issue.number, item.cycle) ||
            (epicMode &&
              ((ownBranch && link.ref.name === epicBranch(item)) ||
                priorFeatureBranch(link.ref.name, issue.number, item.cycle) ||
                (item.retryOf &&
                  item.previousBranches?.includes(link.ref.name))))),
      )
    ) {
      return false;
    }
    if (issue.assignedActors?.totalCount === 0) {
      return true;
    }
    if (epicMode || !item.cycle || !ownsAssignment(issue, viewer)) {
      return false;
    }
    const previous = await reservation(
      { ...item, cycle: item.cycle - 1 },
      cache,
    );

    return previous?.owner === viewer;
  }

  function priorFeatureBranch(branch, number, cycle) {
    const item = branchItem(branch);
    return item?.kind === "bug" && item.number === number && item.cycle < cycle;
  }

  function comments(item) {
    return listRest(
      path +
        "/issues/" +
        positiveNumber(item.number, "Issue number") +
        "/comments?per_page=100",
    );
  }

  async function listRest(url) {
    // gh 2.46 supports paginated compact JSON per response page.
    const raw = await api([url, "--paginate", "--jq", "tojson"]);

    return raw
      .trim()
      .split("\n")
      .flatMap((line) => {
        const rows = JSON.parse(line);
        requireValue(Array.isArray(rows), "Incomplete GitHub REST page.");

        return rows;
      });
  }

  async function reservations(item, cache) {
    const holders = new Map();
    for (const comment of await comments(item)) {
      const match = claimPattern.exec(comment.body);
      if (
        match &&
        !holders.has(Number(match[2])) &&
        (await permission(comment.user?.login, cache))
      ) {
        holders.set(Number(match[2]), {
          id: match[1],
          owner: comment.user.login,
          createdAt: comment.created_at,
        });
      }
    }

    return holders;
  }

  async function reservation(item, cache) {
    return (await reservations(item, cache)).get(item.cycle ?? 0) ?? null;
  }

  async function recordReservation(item, cache) {
    const marker =
      claimPrefix + item.claimId + " cycle=" + (item.cycle ?? 0) + " -->";

    requireValue(
      claimPattern.test(marker),
      "Missing persistent claim identifier.",
    );
    await rest(path + "/issues/" + item.number + "/comments", [
      "-f",
      "body=" + marker,
    ]);

    return reservation(item, cache);
  }

  return {
    async ensureLabels() {
      await checkout();
      const live = await rest(path);
      requireValue(
        live.full_name?.toLowerCase() === repo.toLowerCase() &&
          defaultBranches.includes(live.default_branch),
        "Cannot initialize labels outside the configured repository and an allowed default branch.",
      );
      const endpoint = path + "/labels";

      async function names() {
        const rows = await listRest(endpoint + "?per_page=100");

        return new Set(rows.map((row) => row.name.toLowerCase()));
      }

      const existing = await names();
      if (requiredLabels.every(([name]) => existing.has(name))) {
        return;
      }
      for (const [name, color] of requiredLabels) {
        if (existing.has(name)) {
          continue;
        }
        try {
          await rest(endpoint, ["-f", "name=" + name, "-f", "color=" + color]);
        } catch (error) {
          // GitHub may have accepted the request, or a concurrent start won the race.
          if (!(await names()).has(name)) {
            throw error;
          }
        }
      }
      const persisted = await names();
      requireValue(
        requiredLabels.every(([name]) => persisted.has(name)),
        "GitHub setup labels are incomplete.",
      );
    },
    async roadmapGoal() {
      await checkout();
      const board = await boardItems();
      const cache = new Map();
      const issues = await pages(async (cursor) => {
        const data = await graph(roadmapsQuery, { owner, name, cursor });
        checkRepo(data.repository, repo, defaultBranches);
        requireValue(
          data.repository.issues?.nodes?.every(
            (row) => row.repository?.id === data.repository.id,
          ),
          "Roadmap repository identity changed.",
        );

        return data.repository.issues;
      });

      const eligible = [];
      for (const issue of issues) {
        if (
          issue.state === "OPEN" &&
          issue.parent === null &&
          type(issue) === "roadmap" &&
          (!board ||
            (board.has(issue.id) && !board.get(issue.id).isArchived)) &&
          (await permission(issue.author?.login, cache))
        ) {
          eligible.push(issue);
        }
      }
      if (eligible.length !== 1) {
        return null;
      }
      const issue = eligible[0];
      const objective = roadmapObjective(issue.body);
      if (!objective) {
        return null;
      }
      const url =
        "https://github.com/" +
        repo +
        "/issues/" +
        positiveNumber(issue.number, "Roadmap number");

      return (
        "Produktziel aus " +
        url +
        (objective.length <= 2000 ? "\n\n" + objective : "")
      );
    },
    async hasBacklog() {
      await checkout();
      const board = await boardItems();
      const cache = new Map();
      for (const kind of ["epic", "bug"]) {
        const issues = await pages(async (cursor) => {
          const result = await graph(inventoryQuery, {
            owner,
            name,
            label: "type:" + kind,
            cursor,
          });

          checkRepo(result.repository, repo, defaultBranches);

          return result.repository.issues;
        });

        for (const issue of issues) {
          if (
            issue.parent === null &&
            (!board || board.has(issue.id)) &&
            (await permission(issue.author?.login, cache))
          ) {
            return true;
          }
        }
      }

      return false;
    },
    async resolveTarget(link) {
      await checkout();
      const target = normalizedLink(link);
      if (target !== "/" + repo.toLowerCase()) {
        const match =
          /^\/(?:orgs|users)\/([\w-]+)\/projects\/(\d+)(?:\/views\/\d+)?$/.exec(
            target,
          );

        requireValue(
          match &&
            project &&
            match[1] === project.owner.toLowerCase() &&
            Number(match[2]) === project.number,
          "Provide the checkout repository or its configured GitHub Project.",
        );
        await boardItems(target.replace(/\/views\/\d+$/, ""));
      }

      return repo;
    },
    async select({
      completed = [],
      closedPulls = [],
      epicOnly = false,
      only = null,
      setup = false,
    } = {}) {
      await checkout();
      const excluded = new Set(
        completed.map((item) =>
          typeof item === "number"
            ? item + "/0"
            : item.number + "/" + (item.cycle ?? 0),
        ),
      );

      const board = await boardItems();
      const cache = new Map();
      const candidates = [];
      for (const kind of epicOnly ? ["epic"] : ["epic", "bug"]) {
        let viewer, repositoryId;
        const issues = await pages(async (cursor) => {
          const data = await graph(issuesQuery, {
            owner,
            name,
            label: "type:" + kind,
            cursor,
          });

          checkRepo(data.repository, repo, defaultBranches);
          viewer = data.viewer.login;
          repositoryId = data.repository.id;

          return data.repository.issues;
        });

        for (const issue of issues) {
          if (
            (only !== null && issue.number !== only) ||
            type(issue) !== kind ||
            issue.repository?.nameWithOwner?.toLowerCase() !==
              repo.toLowerCase() ||
            !eligible(issue, repositoryId)
          ) {
            continue;
          }
          const cycle = bugCycle(issue);
          if (
            closedPulls.some(
              ({ action, item }) =>
                action === "cancel" &&
                item.id === issue.id &&
                item.cycle === cycle,
            ) ||
            excluded.has(issue.number + "/" + cycle) ||
            (cycle > 0 &&
              issue.assignedActors?.totalCount > 0 &&
              !excluded.has(issue.number + "/" + (cycle - 1))) ||
            !(await available(
              issue,
              { cycle, number: issue.number },
              viewer,
              cache,
            ))
          ) {
            continue;
          }
          const priority =
            only === issue.number ? -1 : priorityOf(issue, board, project);
          if (priority === null || !(await epicAuthor(issue, cache))) {
            continue;
          }
          const revision = setup ? setupRevision(issue) : null;
          if (setup && !revision) continue;
          candidates.push({
            ...(setup ? { setupRevision: revision } : {}),
            ...(only === issue.number ? { epicFollowup: true } : {}),
            id: issue.id,
            number: issue.number,
            title: issue.title,
            kind,
            cycle,
            url: issue.url,
            priority,
            createdAt: issue.createdAt,
          });
        }
      }
      candidates.sort(
        (a, b) =>
          a.priority - b.priority ||
          Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
          a.number - b.number,
      );
      for (const item of candidates) {
        // Ralph keeps one active ticket under its local run lock.
        // Do not write or look for GitHub claim comments for that path.
        if (epicMode) return item;
        if (!(await reservation(item, cache))) {
          return { ...item, claimId: randomUUID() };
        }
      }

      return null;
    },
    async notPlanned(item) {
      requireValue(epicMode, "Epic-Modus erwartet.");
      await checkout();
      const { issue } = await issueState(item);
      return (
        issue.state === "CLOSED" &&
        issue.stateReason === "NOT_PLANNED" &&
        bugCycle(issue) === (item.cycle ?? 0)
      );
    },
    async verifyEpic(item, ownBranch = false) {
      requireValue(
        epicMode && ["epic", "bug"].includes(item.kind),
        "Epic-Modus erwartet.",
      );
      await checkout();

      const { issue, viewer } = await issueState(item);
      const cache = new Map();
      return (
        eligible(issue, issue.repository.id) &&
        ((item.kind === "epic" && item.cycle == null) ||
          item.cycle === bugCycle(issue)) &&
        (item.setupRevision === undefined ||
          (item.setupRevision !== null &&
            setupRevision(issue) === item.setupRevision)) &&
        (await epicAuthor(issue, cache)) &&
        (await available(issue, item, viewer?.login, cache, ownBranch)) &&
        (item.epicFollowup ||
          priorityOf(issue, await boardItems(), project) !== null)
      );
    },
    async claim(item) {
      await checkout();
      // Only a classic selection can be discarded after a change of type
      // or parent. All reads after a write require the original assignment.
      const { issue, viewer } = await issueState(item, {
        beforeClaim: !epicMode,
      });
      const cache = new Map();
      // Reconcile an earlier write before discarding a stale selection. An
      // interrupted request may already have reserved the ticket on GitHub.
      let lock = await reservation(item, cache);
      const owner = () =>
        lock?.id === item.claimId && lock.owner === viewer.login;
      if (lock && !owner()) return false;
      if (
        type(issue) !== item.kind ||
        !eligible(issue, issue.repository.id) ||
        bugCycle(issue) !== (item.cycle ?? 0) ||
        !(await permission(issue.author?.login, cache))
      ) {
        requireValue(
          !owner(),
          "An existing Ralph reservation conflicts with the current issue state.",
        );
        return false;
      }
      if (owner() && ownsAssignment(issue, viewer.login)) {
        return true;
      }
      if (
        !(await available(issue, item, viewer.login, cache)) ||
        (!item.epicFollowup &&
          priorityOf(issue, await boardItems(), project) === null)
      ) {
        requireValue(
          !owner(),
          "An existing Ralph reservation conflicts with project or assignee state.",
        );

        return false;
      }
      if (!lock) {
        lock = await recordReservation(item, cache);
        if (!owner()) {
          return false;
        }
      }
      const fresh = (await issueState(item)).issue;
      requireValue(
        eligible(fresh, issue.repository.id) &&
          bugCycle(fresh) === (item.cycle ?? 0) &&
          (await available(fresh, item, viewer.login, cache)) &&
          priorityOf(fresh, await boardItems(), project) !== null,
        "Issue changed after recording the reservation.",
      );
      if (!ownsAssignment(fresh, viewer.login)) {
        await rest(path + "/issues/" + item.number + "/assignees", [
          "-f",
          "assignees[]=" + viewer.login,
        ]);
      }
      requireValue(
        ownsAssignment((await issueState(item)).issue, viewer.login),
        "GitHub assignment differs from the reserved issue.",
      );

      return true;
    },
    async repairItem(item) {
      await checkout();
      requireValue(
        item.kind === "bug",
        "Only standalone bugs have repair cycles.",
      );
      const { issue, viewer } = await issueState(item);
      const cycle = bugCycle(issue);
      const previous = item.cycle ?? 0;
      if (cycle === previous) {
        return null;
      }
      const cache = new Map();
      const holders = await reservations(item, cache);
      const lock = holders.get(previous);
      requireValue(
        cycle > previous &&
          lock?.id === item.claimId &&
          lock?.owner === viewer.login &&
          ownsAssignment(issue, viewer.login),
        "Bug repair requires the original reservation and its sole assignee.",
      );
      // A disconnected worker can miss several reopenings. A competing claim
      // between those generations requires a handover before it can resume.
      for (const [generation, holder] of holders) {
        if (generation > previous && generation < cycle) {
          requireValue(
            holder.id === item.claimId && holder.owner === viewer.login,
            "Another worker reserved an intervening bug cycle.",
          );
        }
      }
      requireValue(
        issue.issueDependenciesSummary?.blockedBy === 0,
        "An open dependency blocks this bug repair.",
      );
      const next = { ...item, cycle };
      const same = (holder) =>
        holder?.id === item.claimId && holder?.owner === viewer.login;

      let holder = holders.get(cycle);
      requireValue(
        !holder || same(holder),
        "Another worker reserved the new bug cycle.",
      );
      // The original chat can finish a correction while its worker is down.
      // Preserve that PR, but never adopt a competing manual implementation.
      const links = await pages(
        async (cursor) =>
          (await graph(pullsQuery, { id: issue.id, cursor })).node
            ?.closedByPullRequestsReferences,
      );

      const current = links.filter(
        (pr) => !priorBugPR(pr, issue, issue.repository.id, cycle),
      );

      requireValue(
        current.length <= 1 &&
          current.every(
            (pr) =>
              pr.author?.login === viewer.login &&
              pr.baseRepository?.id === issue.repository.id &&
              pr.headRepository?.id === issue.repository.id &&
              pr.baseRefName === "main" &&
              ["OPEN", "MERGED"].includes(pr.state) &&
              !priorBugBranch(pr.headRefName, issue.number, cycle) &&
              priorBugBranch(pr.headRefName, issue.number, cycle + 1),
          ),
        "A competing PR is linked to the reopened bug.",
      );
      requireValue(
        connection(issue.linkedBranches, "repair branches").every(
          (link) =>
            link.ref?.repository?.id === issue.repository.id &&
            priorBugBranch(link.ref.name, issue.number, cycle + 1),
        ),
        "A competing branch is linked to the reopened bug.",
      );
      if (!holder) {
        holder = await recordReservation(next, cache);
      }
      const fresh = await issueState(next);
      requireValue(
        same(holder) &&
          fresh.viewer.login === viewer.login &&
          bugCycle(fresh.issue) === cycle &&
          ownsAssignment(fresh.issue, viewer.login),
        "Bug repair reservation changed during reconciliation.",
      );

      return next;
    },
    async owns(item) {
      await checkout();
      const { issue, viewer } = await issueState(item);
      const lock = await reservation(item, new Map());

      return (
        lock?.id === item.claimId &&
        lock?.owner === viewer.login &&
        ownsAssignment(issue, viewer.login) &&
        bugCycle(issue) === (item.cycle ?? 0)
      );
    },
    async completion(item) {
      await checkout();
      const { issue, sha } = await issueState(item);
      if (
        issue.state !== "CLOSED" ||
        issue.stateReason !== "COMPLETED" ||
        bugCycle(issue) !== (item.cycle ?? 0)
      ) {
        return null;
      }
      const stories =
        item.kind === "bug"
          ? [issue]
          : await pages(
              async (cursor) =>
                (await graph(storiesQuery, { id: issue.id, cursor })).node
                  ?.subIssues,
            );

      if (stories.length === 0) {
        return null;
      }
      const key = await projectKey();
      const pulls = [];
      for (const story of stories) {
        if (
          story.repository?.id !== issue.repository.id ||
          story.state !== "CLOSED" ||
          story.stateReason !== "COMPLETED"
        ) {
          return null;
        }
        if (
          item.kind === "epic" &&
          (type(story) !== "story" ||
            story.parent?.id !== issue.id ||
            !issue.milestone?.id ||
            story.milestone?.id !== issue.milestone.id)
        ) {
          return null;
        }
        const allLinks = await pages(
          async (cursor) =>
            (await graph(pullsQuery, { id: story.id, cursor })).node
              ?.closedByPullRequestsReferences,
        );

        const links = allLinks.filter(
          (pr) =>
            !item.cycle ||
            !priorBugPR(pr, story, issue.repository.id, item.cycle),
        );

        const pr = links[0];
        if (
          links.length !== 1 ||
          pr.state !== "MERGED" ||
          pr.baseRefName !== "main" ||
          pr.baseRepository?.id !== issue.repository.id ||
          pr.headRepository?.id !== issue.repository.id ||
          pr.headRefName !== issueBranch(key, story.number, item.cycle)
        ) {
          return null;
        }
        const closes = connection(
          pr.closingIssuesReferences,
          "merged PR closing issues",
        );

        if (closes.length !== 1 || closes[0].id !== story.id) {
          return null;
        }
        validateReferences(
          pr.body,
          story.number,
          item.kind === "bug" ? null : item.number,
        );
        const merged = oid(pr.mergeCommit?.oid);
        const compared = await rest(
          path + "/compare/" + merged + "..." + sha + "?per_page=1",
        );

        if (
          !["ahead", "identical"].includes(compared.status) ||
          compared.merge_base_commit?.sha !== merged
        ) {
          return null;
        }
        const proof = {
          number: positiveNumber(pr.number, "Pull request"),
          sha: merged,
          head: oid(pr.headRefOid),
          mergedAt: pr.mergedAt,
          issue: story.number,
        };

        pulls.push(proof);
      }

      const latest = await issueState(item);
      if (
        latest.sha !== sha ||
        latest.issue.state !== "CLOSED" ||
        latest.issue.stateReason !== "COMPLETED" ||
        latest.issue.updatedAt !== issue.updatedAt ||
        bugCycle(latest.issue) !== (item.cycle ?? 0) ||
        (await projectKey()) !== key
      ) {
        return null;
      }

      return { sha, pulls };
    },
    async feedback(item, reference, afterCommentId) {
      await checkout();
      await issueState(item);
      requireValue(
        typeof reference === "string" && /^[\w.-]{1,150}$/.test(reference),
        "Invalid question reference.",
      );
      const cache = new Map();
      const marker = "Ralph-Reply: " + reference;
      for (const comment of await comments(item)) {
        if (afterCommentId && BigInt(comment.id) <= BigInt(afterCommentId)) {
          continue;
        }
        const lines = comment.body.split(/\r?\n/);
        if (
          lines[0] === marker &&
          !lines.slice(1).includes(marker) &&
          (await permission(comment.user?.login, cache))
        ) {
          const body = lines.slice(1).join("\n").trim();
          if (body) {
            return { id: String(comment.id), body, author: comment.user.login };
          }
        }
      }

      return null;
    },
  };
}
