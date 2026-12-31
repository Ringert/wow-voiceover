import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import { bugCycle, isOid as oid } from "../story-link/contracts.mjs";
import { bugFields, standaloneBug } from "./github.mjs";
import { branchItem, epicBranch, sameTicket } from "./epic-branch.mjs";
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
const positive = (n) => Number.isSafeInteger(n) && n > 0;

class AppAccessError extends Error {}

// Never propagate gh's process error, command arguments or response body.
function appFailure(error, endpoint) {
  if (error instanceof AppAccessError) return error;
  const http = error.stderr?.match(/\(HTTP (\d{3})\)/);
  return new Error(
    "GitHub-App-Abfrage fehlgeschlagen" +
      (endpoint ? ": " + endpoint.split("?")[0] : "") +
      (http ? " (HTTP " + http[1] + ")" : "."),
  );
}

export { epicBranch };

function ticketMarker(item) {
  if (
    item.kind === "bug" &&
    positive(item.number) &&
    Number.isSafeInteger(item.cycle) &&
    item.cycle >= 0
  ) {
    return `<!-- ralph-bug:${item.number}:${item.cycle} -->`;
  }
  if (item.kind === "epic" && positive(item.number)) {
    return `<!-- ralph-epic:${item.number} -->`;
  }
  throw new Error("Ungültige Ticketzuordnung für den PR.");
}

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
  deliveryTargets,
  execute = exec,
  workspace = workspaceApp,
}) {
  const checkout = realpathSync(directory);
  if (!config.policy) throw new Error("Epic-Profil im Setup vervollständigen.");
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
      if (!pages) return JSON.parse(stdout);
      const output = stdout.trim();
      if (!output) throw new Error("Incomplete pages");
      const data = output.split(/\r?\n/).map((line) => {
        const chunk = Buffer.from(line, "base64");
        if (chunk.toString("base64") !== line) {
          throw new Error("Invalid page framing");
        }
        const page = JSON.parse(chunk.toString("utf8"));
        if (!Array.isArray(page)) throw new Error("Invalid GitHub page");
        return page;
      });
      return data.flat();
    } catch (error) {
      throw appFailure(error, endpoint);
    }
  }

  const lookup = (number) => gh(root + "/pulls/" + number);

  // REST does not expose the native reopen count. Read the issue by node ID
  // and bind that count to the same repository and issue before any closure.
  async function currentBug(item, { recovery = false, closed = false } = {}) {
    const result = await gh("graphql", [
      "-f",
      `query=query BugState($id:ID!){node(id:$id){... on Issue {${bugFields}}}}`,
      "-f",
      `id=${item.id}`,
    ]);
    const issue = result.data?.node;
    if (
      result.errors ||
      !item.id ||
      issue?.id !== item.id ||
      issue.number !== item.number ||
      issue.repository?.nameWithOwner?.toLowerCase() !== repo.toLowerCase()
    ) {
      throw new Error("GitHub-Zuordnung des Bugs prüfen.");
    }
    const cycle = bugCycle(issue);
    if (recovery && cycle > item.cycle) return false;
    if (
      (item.cycle !== undefined && cycle !== item.cycle) ||
      !standaloneBug(issue) ||
      !(issue.state === "OPEN" || (closed && issue.state === "CLOSED"))
    ) {
      throw new Error(
        `Zyklus oder Voraussetzungen von Bug #${item.number} prüfen.`,
      );
    }
    return cycle;
  }

  function validate(pr, item) {
    const lines = pr.body?.split(/\r?\n/) ?? [];
    const tickets = lines.filter((line) =>
      /^<!-- ralph-(?:epic|bug):/.test(line),
    );
    const markers = lines.filter((line) =>
      line.startsWith("<!-- ralph-policy:"),
    );

    if (markers.length !== 1 || markers[0] !== policyMarker) {
      throw new Error("Ursprüngliches Profil des Epic-PRs prüfen.");
    }
    if (
      !positive(pr?.number) ||
      (item.retryOf && pr.number <= item.retryOf) ||
      pr.base?.ref !== config.branch ||
      pr.head?.ref !== epicBranch(item) ||
      pr.base?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
      pr.head?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
      !oid(pr.head?.sha) ||
      tickets.length !== 1 ||
      tickets[0] !== ticketMarker(item)
    ) {
      throw new Error(
        "PR muss den erwarteten Feature-Branch im Projekt nach dev integrieren.",
      );
    }
    return pr;
  }

  // Follow the immutable branch names back through closed PRs. The ticket,
  // native bug cycle, project, target and policy must agree at every link.
  async function predecessors(item, closedPulls = []) {
    const history = [];
    let number = item.retryOf;
    while (number !== undefined) {
      const pr = await lookup(number);
      const previous = branchItem(pr.head?.ref);
      const local = closedPulls.find((row) => row.pr.number === number);
      if (
        !previous ||
        !sameTicket(previous, item) ||
        pr.number !== number ||
        pr.state !== "closed" ||
        pr.merged !== false ||
        pr.merged_at != null ||
        (local &&
          (local.action !== "retry" ||
            local.item.id !== item.id ||
            !sameTicket(local.item, item) ||
            local.branch !== pr.head.ref ||
            local.pr.head !== pr.head.sha)) ||
        (number === item.retryOf &&
          item.retryHead &&
          item.retryHead !== pr.head.sha)
      )
        throw new Error(
          "Vorgänger des neuen PRs ist nicht mehr eindeutig ohne Merge geschlossen.",
        );
      validate(pr, { ...item, retryOf: previous.retryOf });
      history.push(pr);
      number = previous.retryOf;
    }
    // Rebuilding from GitHub discovers this list. A live assignment must
    // still name exactly those branches when it checks their private receipts.
    if (
      (item.retryHead || item.previousBranches) &&
      (item.previousBranches?.length !== history.length ||
        history.some(
          (pr, i) => pr.head.ref !== item.previousBranches.at(-1 - i),
        ))
    )
      throw new Error("Vorgänger stimmen nicht mit dem Journal überein.");
    return history;
  }

  function bindHistory(item, history) {
    if (history.length) {
      item.retryOf = history[0].number;
      item.retryHead = history[0].head.sha;
      item.previousBranches = history.map((pr) => pr.head.ref).reverse();
    } else {
      delete item.retryOf;
      delete item.retryHead;
      delete item.previousBranches;
    }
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

  async function closeTicket(item, current) {
    const issue = await gh(root + "/issues/" + item.number);
    checkEpicForClosure(item, issue);
    if (item.kind === "bug") {
      await currentBug(item, { closed: issue.state === "closed" });
    }
    if (issue.state === "closed") return;
    if (!current()) {
      throw new Error("Lauf vor dem Ticketabschluss angehalten.");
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
      throw new Error(`Abschluss von #${item.number} in GitHub prüfen.`);
    }
  }

  return {
    async runGitHub(name, args) {
      try {
        return (await appCommand(name, args)).stdout;
      } catch (error) {
        throw appFailure(error);
      }
    },
    // Reconstruct the closed attempt from the checked PR chain. A run
    // recovered from GitHub may have no local entry for the earlier PR.
    async previousAttempt(item, closedPulls) {
      if (!validateRepo) await this.preflight();
      const [pull, ...earlier] = await predecessors(item, closedPulls);
      const prior = { ...item };
      bindHistory(prior, earlier);
      return {
        item: prior,
        pr: { number: pull.number, url: pull.html_url, head: pull.head.sha },
      };
    },
    async recoveryEvidence(localBranch) {
      if (!validateRepo) await this.preflight();
      const [refs, pulls] = await Promise.all([
        gh(root + "/git/matching-refs/heads/feature/"),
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
        if (item) candidates.set(branch, { item, branch });
      }
      const merged = [];
      for (const summary of pulls) {
        const item = branchItem(summary.head?.ref);
        if (
          !item ||
          (summary.head.repo &&
            summary.head.repo.full_name?.toLowerCase() !== repo.toLowerCase())
        )
          continue;
        const branch = epicBranch(item);
        // Rank all integrated branches before looking at editable text.
        // A missing marker on the latest merge must never select an older one.
        const previous = candidates.get(branch)?.pull;
        if (previous) {
          throw new Error("Mehrere PRs für denselben Epic-Branch.");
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
      // Collapse only a unique chain of replacements. An unrelated branch,
      // a reopened PR or a second successor remains a recovery conflict.
      const byNumber = new Map(
        [...candidates.values()]
          .filter((row) => row.pull)
          .map((row) => [row.pull.number, row]),
      );
      const replaced = new Set();
      for (const { item, pull } of candidates.values()) {
        if (!item.retryOf) continue;
        const previous = byNumber.get(item.retryOf);
        if (
          !previous ||
          !sameTicket(previous.item, item) ||
          previous.pull.state !== "closed" ||
          previous.pull.merged_at != null ||
          previous.pull.merged === true ||
          (pull && item.retryOf >= pull.number) ||
          replaced.has(previous.branch)
        )
          throw new Error("Mehrdeutige Folge von Epic-PRs im Wiederanlauf.");
        replaced.add(previous.branch);
      }
      const load = async (entry) => {
        const issue = await gh(root + "/issues/" + entry.item.number);
        if (
          issue.number !== entry.item.number ||
          issue.pull_request ||
          !issue.node_id ||
          !issue.labels?.some((l) => l.name === "type:" + entry.item.kind)
        ) {
          return null;
        }
        if (
          entry.pull?.merged !== true &&
          (issue.state !== "open" || excludedFromEpicQueue(issue))
        ) {
          return null;
        }

        if (entry.item.kind === "bug") {
          const cycle = await currentBug(
            { ...entry.item, id: issue.node_id },
            {
              recovery: true,
              closed: entry.pull?.merged === true,
            },
          );
          // A superseded cycle cannot resume work or release an older merge.
          if (cycle === false) return false;
        }

        if (entry.item.retryOf)
          bindHistory(entry.item, await predecessors(entry.item));
        const correction = correctionSource(issue);
        if (correction) {
          const original = merged.find(
            (row) =>
              row.item.number === correction.number &&
              row.pull.merge_commit_sha === correction.sha,
          );
          if (original?.item.retryOf)
            correction.retryOf = original.item.retryOf;
        }
        return {
          ...entry,
          correction,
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
        if (replaced.has(entry.branch)) continue;
        const summary = entry.pull;
        if (summary?.merged_at != null || summary?.merged === true) continue;
        const loaded = await load(entry);
        if (!loaded) continue;
        if (summary) {
          // A closed, unmerged PR on a current ticket is still an assignment.
          // Bind only the single head and state seen in both GitHub reads.
          const pr = validate(await lookup(summary.number), entry.item);
          if (
            pr.number !== summary.number ||
            pr.head.sha !== summary.head.sha ||
            !["open", "closed"].includes(pr.state) ||
            pr.state !== summary.state ||
            pr.merged !== false ||
            pr.merged_at != null
          ) {
            throw new Error("Epic-PR während des Wiederanlaufs geändert.");
          }
          loaded.pull = pr;
        }
        active.push(loaded);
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
      if (merged.length && last === null) {
        throw new Error(
          "Epic des letzten Merge-Commits beim Wiederanlauf prüfen.",
        );
      }

      return { active, merged: last || null };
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
      if (!oid(dev.commit?.sha))
        throw new Error("Der Integrationszweig dev fehlt.");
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
    async snapshot(
      item,
      { create = false, prNumber = null, closedPulls } = {},
    ) {
      if (!validateRepo) await this.preflight();
      const marker = ticketMarker(item);
      if (item.retryOf) await predecessors(item, closedPulls);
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
        )
          return null;
        if (item.kind === "bug") await currentBug(item);
        const replaced = item.retryOf
          ? `\n\nNeuanfang nach PR #${item.retryOf}.`
          : "";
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
            `${replaced}\n\n${marker}\n${policyMarker}`,
        ]);
      }
      if (!pr) return null;
      const fresh = validate(await lookup(pr.number), item);
      if (fresh.number !== pr.number) throw new Error("PR-Zuordnung geändert.");
      if (
        item.kind === "bug" &&
        list.length &&
        (fresh.state !== "closed" || fresh.merged)
      ) {
        await currentBug(item, { closed: fresh.merged === true });
      }
      return fresh;
    },
    async ownerNotesRevision(item, number) {
      if (
        !positive(item.number) ||
        !positive(number) ||
        !positive(config.ownerId)
      )
        throw new Error("Zuordnung der Inhaberhinweise prüfen.");
      const sources = [
        `issues/${item.number}/comments`,
        `issues/${number}/comments`,
        `pulls/${number}/reviews`,
        `pulls/${number}/comments`,
      ];
      // Remember only whether the owner's text changed. Never turn GitHub
      // content into a command or copy it to the private journal.
      const groups = await Promise.all(
        sources.map(async (path) => {
          const rows = await gh(`${root}/${path}?per_page=100`, [], {
            pages: true,
          });
          return rows
            .filter(
              (row) => row.user?.id === config.ownerId && row.body?.trim(),
            )
            .map(({ id, body }) => [id, body]);
        }),
      );
      return groups.some((group) => group.length)
        ? createHash("sha256").update(JSON.stringify(groups)).digest("hex")
        : "";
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
        if (!positive(review.id) || handled.has(reviewId)) continue;
        const decision = decisions.get(review.user?.id);
        const objection =
          review.state === "CHANGES_REQUESTED" && decision === review;
        const note =
          review.state === "COMMENTED" &&
          review.user?.login?.toLowerCase() !== config.appLogin &&
          (!decision || bySubmission(review, decision) > 0);
        if (!objection && !note) continue;
        const stale = review.commit_id !== pr.head.sha;
        if (
          stale &&
          !(
            Number.isFinite(state.waitingSince) &&
            Date.parse(review.submitted_at) >=
              Math.floor(state.waitingSince / 1000) * 1000
          )
        )
          continue;
        const comments = await list(`/reviews/${reviewId}/comments`);
        if (note && !review.body?.trim() && !comments.length) continue;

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
      if (item.kind === "bug") await currentBug(item);
      return mergeEpic({
        gh,
        root,
        pr,
        ...integration,
        readPull: async () => {
          if (item.retryOf) await predecessors(item);
          return validate(await lookup(pr.number), item);
        },
        readReview: () => this.review(item, pr, state),
        stillCurrent,
      });
    },
    async verifyMerge(item, pr) {
      validate(pr, item);
      if (item.kind === "bug") await currentBug(item, { closed: true });
      await checkIntegratedPull(gh, root, pr, config);
    },
    async finish(item, sha, current, completion, result, correction) {
      if (config.policy.feedback !== "required" || result?.sha !== sha) {
        throw new Error("PR- und Testbeleg für die manuelle Testrunde fehlt.");
      }
      return complete.call(
        this,
        { item, completion, correction },
        result,
        current,
        false,
      );
    },
    async findFix(number, sha) {
      if (!positive(number) || !oid(sha)) {
        throw new Error("Ungültiger Bezug für ein Fix-Epic.");
      }

      return findCorrection(gh, root, number, sha);
    },
    async completeAutomatic(active, result, current) {
      if (config.policy.feedback !== "continue")
        throw new Error("Manuelle Testfreigabe erforderlich.");
      return complete.call(this, active, result, current, true);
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
      if (await this.betaApproved(receipt)) return;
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
      if (!positive(number) || parent === number) return false;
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

  // Both profiles need the same integration, ticket and test evidence. Only
  // the automatic profile may record an approval before human feedback.
  async function complete(active, result, current, autoApprove) {
    const { item, completion, correction } = active;
    const { sha, build, evidence, acceptance } = result;
    const pull = completion?.pulls?.[0];
    if (
      !oid(sha) ||
      completion?.sha !== sha ||
      completion.pulls?.length !== 1 ||
      !oid(pull?.head) ||
      acceptance?.sha !== sha ||
      result.status !== "available" ||
      !Number.isFinite(Date.parse(acceptance?.verifiedAt)) ||
      (deliveryTargets ?? config.policy.targets).some(
        (target) =>
          !evidence?.some(
            (entry) =>
              entry.target === target &&
              entry.sha === sha &&
              entry.status === "available" &&
              entry.receipt,
          ),
      ) ||
      !positive(pull?.number) ||
      !current()
    ) {
      throw new Error("Abnahme ohne gültigen Merge- und Testbeleg.");
    }
    const integrated = await this.snapshot(item, { prNumber: pull.number });
    if (
      integrated?.merge_commit_sha !== sha ||
      integrated.head.sha !== pull.head
    ) {
      throw new Error("Geänderter Stand bei der Abnahme.");
    }
    await this.verifyMerge(item, integrated);
    const ticket = await gh(`${root}/issues/${item.number}`);
    const link = correctionSource(ticket);
    if (link?.sha !== correction?.sha || link?.number !== correction?.number) {
      throw new Error("Zuordnung der Korrektur hat sich geändert.");
    }
    const items = [item];
    if (link) {
      const source = await gh(`${root}/issues/${link.number}`);
      const original = {
        kind: source.labels?.some((label) => label.name === "type:bug")
          ? "bug"
          : "epic",
        number: link.number,
        id: source.node_id,
        retryOf: correction.retryOf,
      };
      if (original.kind === "bug") {
        original.cycle = await currentBug(original, { closed: true });
      }
      if (
        (correction.kind && correction.kind !== original.kind) ||
        (correction.cycle != null && correction.cycle !== (original.cycle ?? 0))
      ) {
        throw new Error(
          "Ursprüngliches Ticket oder Zyklus der Korrektur geändert.",
        );
      }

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
      if (autoApprove)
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
      await closeTicket(target, current);
    }
  }
}
