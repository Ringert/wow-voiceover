import { setTimeout as sleep } from "node:timers/promises";
import {
  completeBody,
  oid,
  requireValue,
  textField,
  validateSnapshot,
  verifiedPR,
} from "./contracts.mjs";

function metadata(state) {
  return JSON.stringify({
    id: state.id,
    issue: {
      id: state.issue.id,
      parent: state.issue.parent,
      milestone: state.issue.milestone,
      labels: state.issue.labels,
    },
  });
}

function unchanged(before, after) {
  requireValue(
    JSON.stringify(before) === JSON.stringify(after),
    "GitHub state changed during preparation; rerun to reconcile before writing.",
  );
}

export class StoryLink {
  constructor(github, context, wait = sleep) {
    this.github = github;
    this.context = context;
    this.wait = wait;
  }

  read(options) {
    const state = this.github.snapshot(this.context);
    const validated = validateSnapshot(state, this.context, options);

    return { state, ...validated };
  }

  async confirm(test, initial, options) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (attempt > 0) {
        await this.wait(attempt * 1000);
      }
      const current = this.read(options);
      requireValue(
        metadata(current.state) === metadata(initial.state),
        "Story metadata changed during the operation; rerun to reconcile.",
      );
      if (test(current)) {
        return current;
      }
    }
    requireValue(
      false,
      "Native GitHub postcondition was not confirmed after 6 reads. Rerun to reconcile; do not create replacements manually.",
    );
  }

  summary(action, current) {
    return {
      action,
      repository: this.context.repo,
      ...(current.epic === null
        ? { bug: this.context.story }
        : { story: this.context.story, epic: current.epic }),
      milestone: current.state.issue.milestone?.title ?? null,
      branch: this.context.branch,
      base: "main",
      baseOid: current.base,
      ...(current.pr
        ? {
            pr: current.pr.number,
            url: current.pr.url,
            head: current.pr.headRefOid,
          }
        : { branchOid: current.state.branch.target.oid }),
    };
  }

  async branch() {
    let current = this.read();
    const base = current.base;

    if (current.state.branch) {
      if (current.pr) {
        current = await this.confirm((candidate) => {
          if (
            !candidate.nativePR ||
            candidate.pr.closingIssuesReferences.nodes.length !== 1
          ) {
            return false;
          }
          verifiedPR(candidate.state, this.context, candidate.pr.headRefOid);

          return true;
        }, current);
      }

      return this.summary("branch-already-linked", current);
    }

    const fresh = this.read();
    unchanged(current.state, fresh.state);
    const result = this.github.createBranch(fresh.state, this.context, base);
    requireValue(
      result.createLinkedBranch?.linkedBranch?.ref?.name ===
        this.context.branch &&
        result.createLinkedBranch.linkedBranch.ref.target?.oid === base,
      "Branch mutation response was incomplete or contradictory; rerun to reconcile.",
    );
    current = await this.confirm(
      (candidate) =>
        candidate.linkedBranch && candidate.state.branch?.target.oid === base,
      fresh,
      { allowUnlinkedBranch: true },
    );

    return { ...this.summary("branch-created", current), baseOid: base };
  }

  async pr({ title, body } = {}) {
    let current = this.read();
    requireValue(
      current.state.branch,
      "Run the branch command before creating a PR.",
    );

    if (!current.linkedBranch && !current.nativePR) {
      // A partially completed PR can be reconciled by reads, never by adopting an unlinked branch.
      current = await this.confirm((candidate) => candidate.nativePR, current);
    }
    const existing = current.pr;
    const desiredBody = completeBody(
      existing ? existing.body : (body ?? ""),
      this.context.story,
      current.epic,
    );

    if (existing && body !== undefined) {
      requireValue(
        completeBody(body, this.context.story, current.epic) === desiredBody,
        "--body-file differs from the existing PR. Preserve and edit the existing description explicitly; rerun without --body-file to add missing references.",
      );
    }

    const desiredTitle =
      title === undefined && existing
        ? existing.title
        : textField(title, "PR title (required for creation)");

    const expectedHead = oid(current.state.branch.target.oid);
    let number = existing?.number;
    const needsWrite =
      !existing ||
      existing.body !== desiredBody ||
      existing.title !== desiredTitle;

    if (needsWrite) {
      const fresh = this.read();
      unchanged(current.state, fresh.state);
      const result = existing
        ? this.github.updatePR(
            existing,
            existing.body === desiredBody ? undefined : desiredBody,
            existing.title === desiredTitle ? undefined : desiredTitle,
          )
        : this.github.createPR(
            fresh.state,
            this.context,
            desiredTitle,
            desiredBody,
          );

      number = existing
        ? result.updatePullRequest?.pullRequest?.number
        : result.createPullRequest?.pullRequest?.number;
      requireValue(
        Number.isSafeInteger(number) &&
          number > 0 &&
          (!existing || number === existing.number),
        "PR mutation response was incomplete or contradictory; rerun to reconcile.",
      );
    }

    current = await this.confirm((candidate) => {
      if (
        !candidate.nativePR ||
        !candidate.pr ||
        candidate.pr.closingIssuesReferences.nodes.length !== 1
      ) {
        return false;
      }
      verifiedPR(candidate.state, this.context, expectedHead, number);
      requireValue(
        candidate.pr.body === desiredBody &&
          candidate.pr.title === desiredTitle,
        "PR content changed during the operation; refusing to report success.",
      );

      return true;
    }, current);

    let action = "pr-already-linked";
    if (needsWrite) {
      action = existing ? "pr-updated" : "pr-created";
    }

    return this.summary(action, current);
  }

  check(head, number) {
    const first = this.read();
    verifiedPR(first.state, this.context, head, number);
    const second = this.read();
    verifiedPR(second.state, this.context, head, number);
    unchanged(first.state, second.state);

    return {
      ...this.summary("verified-read-only", second),
      checkedAt: new Date().toISOString(),
    };
  }
}
