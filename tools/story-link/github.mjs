import { execFileSync } from "node:child_process";
import {
  LinkError,
  bugCycle,
  issueBranch,
  requireValue,
  textField,
} from "./contracts.mjs";

const PR_FIELDS = `
  id number title body state url headRefName baseRefName headRefOid
  headRepository { id nameWithOwner }
  baseRepository { id nameWithOwner }
  closingIssuesReferences(first: 100) {
    pageInfo { hasNextPage }
    nodes { id number repository { id nameWithOwner } }
  }
`;

const SNAPSHOT = `query($owner: String!, $name: String!, $number: Int!, $branch: String!, $qualified: String!) {
  repository(owner: $owner, name: $name) {
    id nameWithOwner
    defaultBranchRef { name target { oid } }
    branch: ref(qualifiedName: $qualified) { target { oid } }
    issue(number: $number) {
      id number state milestone { id title }
      reopenings:timelineItems(itemTypes:[REOPENED_EVENT],last:1){totalCount}
      labels(first: 100) { pageInfo { hasNextPage } nodes { name } }
      parent {
        number parent { number } milestone { id }
        labels(first: 100) { pageInfo { hasNextPage } nodes { name } }
      }
      linkedBranches(first: 100) {
        pageInfo { hasNextPage }
        nodes { ref { name target { oid } repository { id nameWithOwner } } }
      }
      closedByPullRequestsReferences(first: 100, includeClosedPrs: true) {
        pageInfo { hasNextPage }
        nodes { ${PR_FIELDS} }
      }
    }
    pullRequests(first: 100, headRefName: $branch) {
      pageInfo { hasNextPage }
      nodes { ${PR_FIELDS} }
    }
  }
}`;

export function runCommand(executable, args, input) {
  try {
    return execFileSync(executable, args, {
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch {
    // Third-party stderr may echo credentials or private response contents.
    throw new LinkError(
      `${executable} command failed or timed out. Check installation, authentication, permissions and network; rerun to reconcile any partial operation.`,
    );
  }
}

function json(value, label) {
  try {
    return JSON.parse(value);
  } catch {
    throw new LinkError(`Invalid JSON from ${label}.`);
  }
}

export function repositoryFromRemote(remote) {
  const match =
    /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
      remote.trim(),
    );

  requireValue(
    match,
    "origin must identify one github.com repository over SSH or HTTPS without credentials.",
  );

  return match[1];
}

export class GitHub {
  constructor(repo, run = runCommand) {
    this.repo = repo;
    this.run = run;
  }

  graphql(query, variables) {
    const result = json(
      this.run(
        "gh",
        ["api", "graphql", "--hostname", "github.com", "--input", "-"],
        JSON.stringify({ query, variables }),
      ),
      "GitHub GraphQL",
    );

    requireValue(
      !result?.errors && result?.data && typeof result.data === "object",
      "GitHub GraphQL returned errors or incomplete data; reconcile before retrying.",
    );

    return result.data;
  }

  projectKey() {
    return GitHub.parseProjectKey(
      this.run("gh", GitHub.projectKeyArgs(this.repo)),
    );
  }

  static projectKeyArgs(repo) {
    // Listing distinguishes absence from denied access; a 404 is never guessed to mean unset.
    return [
      "api",
      "--hostname",
      "github.com",
      `repos/${repo}/actions/variables?per_page=100`,
      "--paginate",
      "--jq",
      "tojson",
    ];
  }

  static parseProjectKey(raw) {
    const pages = raw
      .trim()
      .split("\n")
      .map((page) => json(page, "repository variables"));

    requireValue(
      Array.isArray(pages) && pages.length > 0,
      "Missing repository variables response.",
    );
    const variables = [];
    for (const page of pages) {
      requireValue(
        Number.isSafeInteger(page?.total_count) &&
          Array.isArray(page.variables),
        "Incomplete repository variables response.",
      );
      requireValue(
        page.total_count === pages[0].total_count &&
          page.variables.every(
            (variable) =>
              variable &&
              typeof variable.name === "string" &&
              variable.name.length > 0 &&
              typeof variable.value === "string",
          ),
        "Malformed or concurrently changed repository variables.",
      );
      variables.push(...page.variables);
    }
    requireValue(
      variables.length === pages[0].total_count,
      "Incomplete or concurrently changed repository variables listing.",
    );
    const matches = variables.filter(
      (variable) => variable.name === "PROJECT_KEY",
    );

    requireValue(matches.length <= 1, "Duplicate PROJECT_KEY variables.");
    const key = matches.length === 0 ? "PROJECT" : matches[0].value;
    requireValue(
      typeof key === "string" && /^[A-Z][A-Z0-9]*$/.test(key),
      "Repository PROJECT_KEY must start with an uppercase letter and contain only uppercase letters and digits.",
    );

    return key;
  }

  snapshot(context) {
    const key = this.projectKey();
    requireValue(
      context.branch === issueBranch(key, context.story, context.cycle),
      "Repository PROJECT_KEY changed; rerun to reconcile branch identity.",
    );
    const [owner, name] = this.repo.split("/");

    return this.graphql(SNAPSHOT, {
      owner,
      name,
      number: context.story,
      branch: context.branch,
      qualified: `refs/heads/${context.branch}`,
    }).repository;
  }

  issueContext(story, key) {
    const [owner, name] = this.repo.split("/");
    const data = this.graphql(
      `query($owner:String!, $name:String!, $story:Int!) {
      repository(owner:$owner,name:$name) { issue(number:$story) {
        labels(first:100){ nodes{name} pageInfo {hasNextPage} }
        reopenings:timelineItems(itemTypes:[REOPENED_EVENT],last:1){totalCount}
      }}
    }`,
      { owner, name, story },
    );

    requireValue(
      data.repository?.issue,
      "Missing issue in the target repository.",
    );
    const cycle = bugCycle(data.repository.issue);

    return {
      repo: this.repo,
      story,
      cycle,
      branch: issueBranch(key, story, cycle),
    };
  }

  createBranch(state, context, base) {
    return this.graphql(
      `mutation($input: CreateLinkedBranchInput!) { createLinkedBranch(input: $input) { linkedBranch { ref { name target { oid } } } } }`,
      {
        input: {
          issueId: state.issue.id,
          repositoryId: state.id,
          name: context.branch,
          oid: base,
        },
      },
    );
  }

  createPR(state, context, title, body) {
    return this.graphql(
      `mutation($input: CreatePullRequestInput!) { createPullRequest(input: $input) { pullRequest { number } } }`,
      {
        input: {
          repositoryId: state.id,
          headRepositoryId: state.id,
          headRefName: context.branch,
          baseRefName: "main",
          title,
          body,
        },
      },
    );
  }

  updatePR(pr, body, title) {
    const input = { pullRequestId: pr.id };
    if (body !== undefined) {
      input.body = body;
    }
    if (title !== undefined) {
      input.title = textField(title, "PR title");
    }

    return this.graphql(
      `mutation($input: UpdatePullRequestInput!) { updatePullRequest(input: $input) { pullRequest { number } } }`,
      { input },
    );
  }
}
