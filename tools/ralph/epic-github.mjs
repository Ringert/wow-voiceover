import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import { excludedFromEpicQueue } from "./epic-state.mjs";
import { policyId } from "./epic-policy.mjs";
import { checkIntegratedPull, mergeEpic } from "./epic-merge.mjs";
import { checkGitAccess } from "./git-access.mjs";
import { workspaceApp } from "./workspace-app.mjs";
import {
  acceptanceText,
  checkEpicForClosure,
  closeAcceptedStories,
  correctionSource,
  findCorrection,
} from "./epic-completion.mjs";

const exec = promisify(execFile);
const oid = (x) => typeof x === "string" && /^[a-f0-9]{40}$/.test(x);
const positive = (n) => Number.isSafeInteger(n) && n > 0;

class AppAccessError extends Error {}

// Never propagate gh's process error, command arguments or response body.
function appFailure(error, endpoint) {
  if (error instanceof AppAccessError) {
    return error;
  }
  const http = error.stderr?.match(/\(HTTP (\d{3})\)/);

  return new Error(
    "GitHub-App-Abfrage fehlgeschlagen" +
      (endpoint ? ": " + endpoint.split("?")[0] : "") +
      (http ? " (HTTP " + http[1] + ")" : "."),
  );
}

export const epicBranch = (item) =>
  "feature/" +
  item.kind +
  "-" +
  item.number +
  (item.cycle ? "-r" + item.cycle : "");

function bySubmission(a, b) {
  return Date.parse(a.submitted_at) - Date.parse(b.submitted_at) || a.id - b.id;
}

function feedbackBatch(review, comments) {
  return {
    body: review.body ?? "",
    comments: comments.map(
      ({ id, path, line, html_url, body, in_reply_to_id }) => ({
        id,
        ...(in_reply_to_id != null ? { in_reply_to_id } : {}),
        path,
        line,
        url: html_url,
        body,
      }),
    ),
  };
}

export function createEpicGitHub({
  repo,
  directory,
  config,
  execute = exec,
  workspace = workspaceApp,
}) {
  const checkout = realpathSync(directory);
  if (!config.policy) {
    throw new Error("Epic-Profil im Setup vervollständigen.");
  }
  const automatic = config.policy.merge === "ralph";
  const root = "repos/" + repo;
  const policyMarker = `<!-- ralph-policy:${policyId(config.policy)} -->`;

  let integration;
  let credential;
  let issuedAt = 0;
  let validateRepo = false;

  async function token() {
    const binding = workspace();
    if (binding.repo !== repo || binding.checkout !== checkout) {
      throw new AppAccessError("Projekt-App und Übergabe erneut prüfen.");
    }

    return binding.token();
  }

  async function app() {
    if (!credential || Date.now() - issuedAt > 240_000) {
      credential = await token().catch(() => {
        throw new AppAccessError("GitHub-App-Zugang ist nicht verfügbar.");
      });
      issuedAt = Date.now();
    }

    return credential;
  }

  async function appCommand(name, args, options = {}) {
    if (name !== "gh" || args[0] !== "api") {
      throw new Error(
        "Der Projekt-App-Zugang ist nur für die GitHub-API vorgesehen.",
      );
    }
    const binary =
      process.env.GH_CONFIG_DIR === "/etc/ralph-gh" ? "/usr/bin/gh" : name;

    return execute(binary, args, {
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 24 * 1024 * 1024,
      ...options,
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        GH_CONFIG_DIR: "/etc/ralph-gh",
        GH_PROMPT_DISABLED: "1",
        GH_TOKEN: await app(),
      },
    });
  }

  async function gh(endpoint, args = [], { pages = false } = {}) {
    try {
      const { stdout } = await appCommand(
        "gh",
        [
          "api",
          "--hostname",
          "github.com",
          endpoint,
          ...args,
          // Debian's gh supports --paginate and --jq, but not --slurp.
          ...(pages ? ["--paginate", "--jq", "@base64"] : []),
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      );

      if (!pages) {
        return JSON.parse(stdout);
      }
      const output = stdout.trim();
      if (!output) {
        throw new Error("Incomplete pages");
      }
      const data = output.split(/\r?\n/).map((line) => {
        const chunk = Buffer.from(line, "base64");
        if (chunk.toString("base64") !== line) {
          throw new Error("Invalid page framing");
        }
        const page = JSON.parse(chunk.toString("utf8"));
        if (!Array.isArray(page)) {
          throw new Error("Invalid GitHub page");
        }

        return page;
      });

      return data.flat();
    } catch (error) {
      throw appFailure(error, endpoint);
    }
  }

  const lookup = (number) => gh(root + "/pulls/" + number);

  function validate(pr, item) {
    const lines = pr.body?.split(/\r?\n/) ?? [];
    const epics = lines.filter((line) => line.startsWith("<!-- ralph-epic:"));
    const markers = lines.filter((line) =>
      line.startsWith("<!-- ralph-policy:"),
    );

    if (markers.length !== 1 || markers[0] !== policyMarker) {
      throw new Error("Ursprüngliches Profil des Epic-PRs prüfen.");
    }
    if (
      !positive(pr?.number) ||
      pr.base?.ref !== config.branch ||
      pr.head?.ref !== epicBranch(item) ||
      pr.base?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
      pr.head?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
      !oid(pr.head?.sha) ||
      epics.length !== 1 ||
      epics[0] !== "<!-- ralph-epic:" + item.number + " -->"
    ) {
      throw new Error(
        "PR muss den erwarteten Epic-Branch im Projekt nach dev integrieren.",
      );
    }

    return pr;
  }

  function marker(receipt) {
    const { issue, sha, build, automatic = false } = receipt;
    if (
      !positive(issue) ||
      !oid(sha) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,99}$/.test(String(build ?? ""))
    ) {
      throw new Error("Ungültiger Beta-Freigabebeleg.");
    }
    const prefix = automatic
      ? acceptanceText(repo, receipt) + "\n\n<!-- ralph-acceptance:v1:"
      : "Ralph-Beta freigegeben.\n\n<!-- ralph-beta-approved:v1:";

    return (
      prefix +
      repo.toLowerCase() +
      ":" +
      issue +
      ":" +
      sha +
      ":" +
      build +
      " -->"
    );
  }

  const exactApproval = (comment, body) =>
    comment.body === body &&
    comment.user?.type === "Bot" &&
    comment.user.login?.toLowerCase() === config.appLogin &&
    comment.performed_via_github_app?.id === config.appId;

  return {
    async runGitHub(name, args) {
      try {
        return (await appCommand(name, args)).stdout;
      } catch (error) {
        throw appFailure(error);
      }
    },
    async recoveryEvidence(localBranch) {
      if (!validateRepo) {
        await this.preflight();
      }
      const branchItem = (branch) => {
        const match = /^feature\/epic-([1-9]\d*)(?:-r([1-9]\d*))?$/.exec(
          branch ?? "",
        );

        if (!match) {
          return null;
        }
        const number = Number(match[1]);
        const cycle = Number(match[2] ?? 0);

        return positive(number) && Number.isSafeInteger(cycle)
          ? { kind: "epic", number, cycle }
          : null;
      };

      const [refs, pulls] = await Promise.all([
        gh(root + "/git/matching-refs/heads/feature/epic-"),
        gh(
          root + "/pulls?per_page=100",
          ["-X", "GET", "-f", "state=all", "-f", "base=" + config.branch],
          { pages: true },
        ),
      ]);

      if (!Array.isArray(refs)) {
        throw new Error("Unvollständige GitHub-Branchliste.");
      }
      const namespace = "refs/heads/";
      const branches = new Set(
        refs
          .filter((r) => r.ref?.startsWith(namespace) && oid(r.object?.sha))
          .map((r) => r.ref.slice(namespace.length)),
      );

      const candidates = new Map();
      for (const branch of [...branches, localBranch]) {
        const item = branchItem(branch);
        if (item) {
          candidates.set(branch, { item, branch });
        }
      }
      const merged = [];
      for (const summary of pulls) {
        const item = branchItem(summary.head?.ref);
        if (
          !item ||
          (summary.head.repo &&
            summary.head.repo.full_name?.toLowerCase() !== repo.toLowerCase())
        ) {
          continue;
        }
        const branch = epicBranch(item);
        // Rank all integrated Epic branches before looking at editable text.
        // A missing marker on the latest merge must never select an older one.
        const previous = candidates.get(branch)?.pull;
        if (
          previous &&
          (previous.state === "open" || summary.state === "open")
        ) {
          throw new Error("Mehrere PRs für denselben offenen Epic-Branch.");
        }
        if (summary.merged_at != null || summary.merged === true) {
          if (!Number.isFinite(Date.parse(summary.merged_at))) {
            throw new Error("Zeitpunkt des Epic-Merges fehlt.");
          }
          merged.push({ item, branch, pull: summary });
        }
        // Even a closed PR prevents treating its branch as unpublished.
        candidates.set(branch, { item, branch, pull: summary });
      }
      const load = async (entry) => {
        const issue = await gh(root + "/issues/" + entry.item.number);
        if (
          issue.number !== entry.item.number ||
          issue.pull_request ||
          !issue.node_id ||
          !issue.labels?.some((l) => l.name === "type:epic")
        ) {
          return null;
        }
        if (
          entry.pull?.merged !== true &&
          (issue.state !== "open" || excludedFromEpicQueue(issue))
        ) {
          return null;
        }

        return {
          ...entry,
          ...(config.policy.feedback === "continue"
            ? { correction: correctionSource(issue) }
            : {}),
          item: {
            ...entry.item,
            id: issue.node_id,
            title: issue.title,
            url: issue.html_url,
          },
        };
      };

      const active = [];
      for (const entry of candidates.values()) {
        if (entry.pull) {
          if (entry.pull.state !== "open") {
            continue;
          }
          const pr = validate(await lookup(entry.pull.number), entry.item);
          if (
            pr.number !== entry.pull.number ||
            pr.state !== "open" ||
            pr.merged !== false
          ) {
            throw new Error("Epic-PR während des Wiederanlaufs geändert.");
          }
          entry.pull = pr;
        }
        const loaded = await load(entry);
        if (loaded) {
          active.push(loaded);
        }
      }
      merged.sort(
        (a, b) => Date.parse(b.pull.merged_at) - Date.parse(a.pull.merged_at),
      );
      if (merged.length) {
        const latest = merged[0];
        const pr = validate(await lookup(latest.pull.number), latest.item);
        if (
          pr.number !== latest.pull.number ||
          pr.merged !== true ||
          pr.merged_at !== latest.pull.merged_at ||
          Date.parse(pr.merged_at) === Date.parse(merged[1]?.pull.merged_at)
        ) {
          throw new Error(
            "Letzter Epic-Merge beim Wiederanlauf nicht eindeutig.",
          );
        }
        latest.pull = pr;
        merged[0].proof = await checkIntegratedPull(
          gh,
          root,
          merged[0].pull,
          config,
        );
      }
      const last = merged[0] ? await load(merged[0]) : null;
      if (merged.length && !last) {
        throw new Error(
          "Epic des letzten Merge-Commits beim Wiederanlauf prüfen.",
        );
      }

      return { active, merged: last };
    },
    async preflight({ access = false } = {}) {
      if (config.branch !== "dev" || config.policy.repo !== repo) {
        throw new Error("Projekt-App und dev-Profil im Setup prüfen.");
      }
      const repository = await gh(root);
      if (
        !["main", "dev"].includes(repository.default_branch) ||
        repository.private !== true
      ) {
        throw new Error(
          "Epic-Modus erwartet ein privates Repo mit main oder dev als Standardbranch.",
        );
      }
      const dev = await gh(root + "/branches/dev");
      if (!oid(dev.commit?.sha)) {
        throw new Error("Der Integrationszweig dev fehlt.");
      }
      if (access) {
        checkGitAccess({ checkout, repo, dev: dev.commit.sha });
      }
      if (automatic) {
        const method = repository.allow_squash_merge
          ? "squash"
          : repository.allow_rebase_merge
            ? "rebase"
            : repository.allow_merge_commit
              ? "merge"
              : null;

        if (!method) {
          throw new Error(
            "GitHub meldet keine verfügbare Merge-Methode für das Projekt.",
          );
        }
        integration = {
          policy: config.policy,
          method,
        };
      }
      validateRepo = true;

      return true;
    },
    async snapshot(item, { create = false, prNumber = null } = {}) {
      if (!validateRepo) {
        await this.preflight();
      }
      const flags = [
        "-X",
        "GET",
        "-f",
        "state=all",
        "-f",
        "head=" + repo.split("/")[0] + ":" + epicBranch(item),
      ];

      const list = await gh(root + "/pulls?per_page=100", flags, {
        pages: true,
      });

      if (list.length > 1 || (prNumber && list[0]?.number !== prNumber)) {
        throw new Error("Epic-PR fehlt oder ist nicht eindeutig.");
      }
      let pr = list[0];
      if (!pr && create) {
        // Check the branch explicitly. An unpushed workspace is not an error.
        const branches = await gh(
          root + "/git/matching-refs/heads/" + epicBranch(item),
        );

        if (
          !branches.some((ref) => ref.ref === "refs/heads/" + epicBranch(item))
        ) {
          return null;
        }
        pr = await gh(root + "/pulls", [
          "-X",
          "POST",
          "-f",
          "head=" + epicBranch(item),
          "-f",
          "base=" + config.branch,
          "-f",
          "title=#" + item.number + " " + item.title,
          "-f",
          "body=Refs #" +
            item.number +
            "\n\n<!-- ralph-epic:" +
            item.number +
            ` -->\n${policyMarker}`,
        ]);
      }

      return pr ? validate(await lookup(pr.number), item) : null;
    },
    async review(item, pr, state = {}) {
      validate(pr, item);
      const pull = root + "/pulls/" + pr.number;
      const list = (path) =>
        gh(pull + path + "?per_page=100", [], { pages: true });

      // Route outstanding feedback to the agent. Only GitHub decides whether
      // a formal approval is needed after a reply or a new push.
      const reviews = (await list("/reviews")).sort(bySubmission);
      const decisions = new Map();
      for (const review of reviews) {
        if (
          ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)
        ) {
          decisions.set(review.user?.id, review);
        }
      }
      const handled = new Set((state.handled ?? []).map(String));
      for (const review of reviews) {
        const reviewId = String(review.id);
        if (!positive(review.id) || handled.has(reviewId)) {
          continue;
        }
        const decision = decisions.get(review.user?.id);
        const objection =
          review.state === "CHANGES_REQUESTED" && decision === review;
        const note =
          review.state === "COMMENTED" &&
          review.user?.login?.toLowerCase() !== config.appLogin &&
          (!decision || bySubmission(review, decision) > 0);
        if (!objection && !note) {
          continue;
        }
        const stale = review.commit_id !== pr.head.sha;
        if (
          stale &&
          !(
            Number.isFinite(state.waitingSince) &&
            Date.parse(review.submitted_at) >=
              Math.floor(state.waitingSince / 1000) * 1000
          )
        ) {
          continue;
        }
        const comments = await list(`/reviews/${reviewId}/comments`);
        if (note && !review.body?.trim() && !comments.length) {
          continue;
        }

        return {
          state: stale ? "review-recheck" : "changes-requested",
          ...(stale ? { reviewHead: review.commit_id } : {}),
          reviewId,
          batch: feedbackBatch(review, comments),
        };
      }
      const owner = decisions.get(config.ownerId);
      if (owner?.state === "APPROVED" && owner.commit_id === pr.head.sha) {
        return {
          state: "ready",
          reason: "owner-approved-head",
          reviewId: String(owner.id),
          submittedAt: owner.submitted_at,
        };
      }
      return { state: "ready" };
    },
    async merge(item, pr, state, stillCurrent) {
      if (
        !automatic ||
        config.branch !== "dev" ||
        config.policy.repo !== repo ||
        !validateRepo ||
        !integration ||
        !pr ||
        state.reviewedHead !== pr.head.sha
      ) {
        throw new Error("Für diesen PR liegt keine Ralph-Mergefreigabe vor.");
      }
      validate(pr, item);
      return mergeEpic({
        gh,
        root,
        pr,
        ...integration,
        readPull: async () => validate(await lookup(pr.number), item),
        readReview: () => this.review(item, pr, state),
        stillCurrent,
      });
    },
    async verifyMerge(item, pr) {
      validate(pr, item);
      await checkIntegratedPull(gh, root, pr, config);
    },
    async finish(item, sha, current = () => true) {
      if (!oid(sha)) {
        throw new Error("Merge-Commit fehlt.");
      }
      const issue = await gh(root + "/issues/" + item.number);
      checkEpicForClosure(item, issue);
      if (issue.state === "closed") {
        return;
      }
      if (!current()) {
        throw new Error("Lauf vor dem Epic-Abschluss angehalten.");
      }
      const updated = await gh(root + "/issues/" + item.number, [
        "-X",
        "PATCH",
        "-f",
        "state=closed",
        "-f",
        "state_reason=completed",
      ]);

      if (
        updated.node_id !== issue.node_id ||
        updated.state !== "closed" ||
        updated.state_reason !== "completed"
      ) {
        throw new Error(`Abschluss von Epic #${item.number} in GitHub prüfen.`);
      }
    },
    async findFix(number, sha) {
      if (
        config.policy.feedback !== "continue" ||
        !positive(number) ||
        !oid(sha)
      ) {
        throw new Error("Ungültiger Bezug für ein Fix-Epic.");
      }

      return findCorrection(gh, root, number, sha);
    },
    async completeAutomatic(active, result, current) {
      const { item, completion, correction } = active;
      const { sha, build, evidence, acceptance } = result;
      const pull = completion.pulls[0];
      if (
        config.policy.feedback !== "continue" ||
        !oid(sha) ||
        completion.sha !== sha ||
        acceptance?.sha !== sha ||
        !positive(pull?.number) ||
        !current()
      ) {
        throw new Error(
          "Automatische Abnahme ohne gültigen Merge- und Testbeleg.",
        );
      }
      const integrated = await this.snapshot(item, { prNumber: pull.number });
      if (
        integrated?.merge_commit_sha !== sha ||
        integrated.head.sha !== pull.head
      ) {
        throw new Error("Geänderter Stand bei der automatischen Abnahme.");
      }
      await this.verifyMerge(item, integrated);
      const ticket = await gh(`${root}/issues/${item.number}`);
      const link = correctionSource(ticket);
      if (
        link?.sha !== correction?.sha ||
        link?.number !== correction?.number
      ) {
        throw new Error("Zuordnung der Korrektur hat sich geändert.");
      }
      const items = [item];
      if (link) {
        const source = await gh(`${root}/issues/${link.number}`);
        const original = {
          kind: "epic",
          number: link.number,
          id: source.node_id,
        };

        const previous = await this.snapshot(original);
        const comparison = await gh(`${root}/compare/${link.sha}...${sha}`);

        if (
          correctionSource(source) ||
          previous?.merge_commit_sha !== link.sha ||
          comparison.status !== "ahead" ||
          comparison.merge_base_commit?.sha !== link.sha
        ) {
          throw new Error(
            "Die Korrektur enthält den ursprünglichen Merge nicht eindeutig.",
          );
        }
        await this.verifyMerge(original, previous);
        items.push(original);
      }
      const stories = acceptance.stories ?? [];
      for (const target of items) {
        await closeAcceptedStories(gh, root, target, stories, current);
      }
      for (const target of items) {
        await this.recordBetaApproval(
          {
            issue: target.number,
            sha,
            build,
            automatic: true,
            pull: pull.number,
            stories,
            evidence,
            correction,
          },
          current,
        );
        await this.finish(target, sha, current);
      }
    },
    async betaApproved(receipt) {
      const body = marker(receipt);
      const comments = await gh(
        root + "/issues/" + receipt.issue + "/comments?per_page=100",
        [],
        { pages: true },
      );

      return comments.some((comment) => exactApproval(comment, body));
    },
    async recordBetaApproval(receipt, current = () => true) {
      const body = marker(receipt);
      if (await this.betaApproved(receipt)) {
        return;
      }
      if (!current()) {
        throw new Error("Lauf vor der Abnahme angehalten.");
      }
      const posted = await gh(root + "/issues/" + receipt.issue + "/comments", [
        "-X",
        "POST",
        "-f",
        "body=" + body,
      ]);

      if (!exactApproval(posted, body) && !(await this.betaApproved(receipt))) {
        throw new Error("Der Abnahmebeleg fehlt in GitHub.");
      }
    },
    async followup(parent, number, marker) {
      if (!positive(number) || parent === number) {
        return false;
      }
      const issue = await gh(root + "/issues/" + number);

      return (
        issue.state === "open" &&
        !issue.pull_request &&
        issue.labels?.some((l) => l.name === "type:epic") &&
        !excludedFromEpicQueue(issue) &&
        issue.body?.split(/\r?\n/).includes(marker)
      );
    },
  };
}
