import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { isDeepStrictEqual, promisify } from "node:util";
import { evaluateReviewGate } from "./review-gate.mjs";
import { epicProfile, excludedFromEpicQueue } from "./epic-state.mjs";
import { checkBranchPolicy, policyId } from "./epic-policy.mjs";
import {
  checkIntegratedPull,
  mergeEpic,
  reviewDescription,
} from "./epic-merge.mjs";
import { controllerProfile, controllerRequest } from "./controller-link.mjs";
import { checkGitAccess } from "./git-access.mjs";
import { workspaceApp } from "./workspace-app.mjs";
import { replyToReview } from "./review-reply.mjs";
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

// On the automatic path a second, isolated review identity must have approved
// this PR on GitHub. A local chat receipt alone cannot authorize an App write.
function independentReview(reviews, head, config) {
  const decisions = new Map();
  for (const review of reviews) {
    if (
      !["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)
    ) {
      continue;
    }
    if (
      !positive(review.user?.id) ||
      !positive(review.id) ||
      !Number.isFinite(Date.parse(review.submitted_at))
    ) {
      return { state: "blocked", reason: "invalid-review" };
    }
    const previous = decisions.get(review.user.id);
    if (!previous || bySubmission(review, previous) > 0) {
      decisions.set(review.user.id, review);
    }
  }
  for (const review of decisions.values()) {
    if (
      review.state === "CHANGES_REQUESTED" &&
      review.user.id !== config.ownerId
    ) {
      return {
        state: "changes-requested",
        requested: true,
        reason: "review-objection",
        reviewId: String(review.id),
        reviewHead: review.commit_id,
        review,
      };
    }
  }
  const approval = decisions.get(config.reviewer.id);
  if (
    approval?.state !== "APPROVED" ||
    approval.commit_id !== head ||
    approval.user.type !== "Bot" ||
    approval.user.login?.toLowerCase() !== config.reviewer.login
  ) {
    return { state: "independent-review", requested: false };
  }

  return null;
}

export function createEpicGitHub({
  repo,
  directory,
  config,
  execute = exec,
  trustedProvider,
  request = controllerRequest,
  workspace = workspaceApp,
}) {
  const checkout = realpathSync(directory);
  const automatic = config.policy?.merge === "ralph";
  if (
    automatic !== (config.isolated === true) ||
    (trustedProvider && !automatic)
  ) {
    throw new Error(
      "Ralph-Merge nur mit gesondertem Controller-Profil. App-Einrichtung prüfen.",
    );
  }
  const remote = automatic && !trustedProvider;
  const root = "repos/" + repo;
  const context = "ralph/epic-review";
  const policyMarker =
    config.policy && `<!-- ralph-policy:${policyId(config.policy)} -->`;

  let integration;
  let appUser;
  let credential;
  let issuedAt = 0;
  let validateRepo = false;

  const control = (action, pr, current) =>
    request(repo, action, { number: pr.number, head: pr.head.sha }, current);

  async function token() {
    if (trustedProvider) {
      return trustedProvider();
    }
    // Even the first API call must use the same binding as Git and gh.
    // A previous appTokenCommand is profile data, never a command to run.
    const binding = workspace();
    if (
      binding.repo !== repo ||
      binding.checkout !== checkout ||
      !isDeepStrictEqual(binding.profile, epicProfile(config)) ||
      !isDeepStrictEqual(binding.policy, config.policy ?? null)
    ) {
      throw new AppAccessError("Projekt-App und Übergabe erneut prüfen.");
    }

    return binding.token();
  }

  async function app() {
    if (!credential || Date.now() - issuedAt > 240_000) {
      const stdout = await token().catch(() => {
        throw new AppAccessError("GitHub-App-Zugang ist nicht verfügbar.");
      });

      // Remove only the transport newline; never infer the token format.
      const value = stdout.replace(/\r?\n$/, "");
      if (!value || /[^\x21-\x7e]/.test(value)) {
        throw new AppAccessError("Ungültiger GitHub-App-Zugang.");
      }
      credential = value;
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

  async function gh(
    endpoint,
    args = [],
    { pages = false, checkRuns = false } = {},
  ) {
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
          ...(pages
            ? [
                "--paginate",
                "--jq",
                checkRuns ? ".check_runs | @base64" : "@base64",
              ]
            : []),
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
      if (error instanceof AppAccessError) {
        throw error;
      }
      const http = error.stderr?.match(/\(HTTP (\d{3})\)/);
      throw new Error(
        "GitHub-App-Abfrage fehlgeschlagen: " +
          endpoint.split("?")[0] +
          (http ? " (HTTP " + http[1] + ")" : ""),
      );
    }
  }

  const lookup = (number) => gh(root + "/pulls/" + number);

  function validate(pr, item) {
    const lines = pr.body?.split(/\r?\n/) ?? [];
    const epics = lines.filter((line) => line.startsWith("<!-- ralph-epic:"));
    const markers = lines.filter((line) =>
      line.startsWith("<!-- ralph-policy:"),
    );

    if (
      (markers.length > 0 &&
        (markers.length !== 1 || markers[0] !== policyMarker)) ||
      (pr.merged !== true && policyMarker && !markers.length)
    ) {
      throw new Error("Ursprüngliches Profil des Epic-PRs prüfen.");
    }
    if (
      !positive(pr?.number) ||
      pr.base?.ref !== config.branch ||
      pr.head?.ref !== epicBranch(item) ||
      pr.base?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
      pr.head?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
      pr.user?.login?.toLowerCase() !== config.appLogin ||
      (automatic &&
        (!positive(appUser) ||
          pr.user.id !== appUser ||
          pr.user.type !== "Bot")) ||
      !oid(pr.head?.sha) ||
      epics.length !== 1 ||
      epics[0] !== "<!-- ralph-epic:" + item.number + " -->"
    ) {
      throw new Error(
        "PR muss vom Projekt-App-Konto stammen und den erwarteten Epic-Branch nach dev integrieren.",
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
    async controllerItem({ number, head, issue, cycle }) {
      if (!trustedProvider || !validateRepo) {
        throw new Error("Geschützter Controller fehlt.");
      }
      if (number) {
        const pr = await lookup(number);
        const branch = /^feature\/epic-([1-9]\d*)(?:-r([1-9]\d*))?$/.exec(
          pr.head?.ref,
        );

        if (
          !branch ||
          pr.number !== number ||
          pr.head.sha !== head ||
          pr.state !== "open" ||
          pr.draft !== false ||
          pr.merged !== false
        ) {
          throw new Error("Der angeforderte PR-Stand ist nicht mehr offen.");
        }
        issue = Number(branch[1]);
        cycle = Number(branch[2] ?? 0);
      }
      if (!positive(issue) || !Number.isSafeInteger(cycle) || cycle < 0) {
        throw new Error("Ungültiges Epic.");
      }
      const ticket = await gh(`${root}/issues/${issue}`);
      if (
        ticket.number !== issue ||
        ticket.pull_request ||
        !ticket.node_id ||
        !ticket.title
      ) {
        throw new Error("Epic-ID oder Titel fehlt.");
      }

      return {
        kind: "epic",
        number: issue,
        cycle,
        title: ticket.title,
        id: ticket.node_id,
      };
    },
    async checkControllerFiles(pr) {
      if (
        !trustedProvider ||
        !positive(pr?.number) ||
        !positive(pr.changed_files)
      ) {
        throw new Error("PR-Dateiliste fehlt.");
      }
      const files = await gh(
        `${root}/pulls/${pr.number}/files?per_page=100`,
        [],
        { pages: true },
      );

      const protectedPath =
        /^(?:\.github|\.devcontainer|\.opencode|\.secrets|\.local|tools\/(?:ralph|story-link|setup|signal-bridge)|opencode\.jsonc?|AGENTS\.md)(?:\/|$)/i;

      if (
        files.length !== pr.changed_files ||
        files.some(
          (file) =>
            !file.filename ||
            protectedPath.test(file.filename) ||
            protectedPath.test(file.previous_filename ?? ""),
        )
      ) {
        throw new Error(
          "Geschützte Projektdateien oder unvollständige Änderungsliste. Pflege separat prüfen.",
        );
      }
    },
    async reply(item, pr, comment, body) {
      if (!trustedProvider || !validateRepo || !positive(comment)) {
        throw new Error("Review-Antwort nur über den getrennten Controller.");
      }
      validate(pr, item);

      return replyToReview(gh, root, pr, comment, body, async () =>
        validate(await lookup(pr.number), item),
      );
    },
    async runGitHub(name, args) {
      try {
        return (await appCommand(name, args)).stdout;
      } catch (error) {
        if (error instanceof AppAccessError) {
          throw error;
        }
        const http = error.stderr?.match(/\(HTTP (\d{3})\)/);
        throw new Error(
          "GitHub-App-Abfrage fehlgeschlagen" +
            (http ? " (HTTP " + http[1] + ")" : "."),
        );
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
          ...(config.policy?.feedback === "continue"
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
    async seed() {
      if (remote) {
        return request(repo, "seed");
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
      const installations = await gh("installation/repositories?per_page=100");
      if (
        installations.total_count !== 1 ||
        installations.repositories?.[0]?.full_name?.toLowerCase() !==
          repo.toLowerCase() ||
        !oid(dev.commit?.sha)
      ) {
        throw new Error(
          "Der App-Zugang muss ausschließlich dieses Repository erlauben.",
        );
      }
      await this.status({ head: { sha: dev.commit.sha } }, "pending");

      return { context, branch: "dev", status: "pending" };
    },
    async preflight({ access = false } = {}) {
      if (remote && access) {
        await controllerProfile(checkout, repo, config);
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
      const identity = await gh("users/" + config.owner);
      if (
        identity.id !== config.ownerId ||
        (config.policy && repository.owner?.id !== config.ownerId)
      ) {
        throw new Error(
          "Die GitHub-Identität für das Inhaberreview stimmt nicht.",
        );
      }
      const dev = await gh(root + "/branches/dev");
      if (!oid(dev.commit?.sha)) {
        throw new Error("Der Integrationszweig dev fehlt.");
      }
      const installations = await gh("installation/repositories?per_page=100");
      if (
        installations.total_count !== 1 ||
        installations.repositories?.[0]?.full_name?.toLowerCase() !==
          repo.toLowerCase()
      ) {
        throw new Error(
          "Der GitHub-App-Token muss ausschließlich dieses Repository erlauben.",
        );
      }
      const protectedBranch = await gh(
        root + "/branches/dev/protection",
        [],
        {},
      );

      const required = protectedBranch.required_status_checks;
      const epicChecks =
        required?.checks?.filter((check) => check.context === context) ?? [];

      if (
        epicChecks.some((check) => check.app_id !== config.appId) ||
        (epicChecks.length === 0 && required?.contexts?.includes(context))
      ) {
        throw new Error(
          "Wenn GitHub ralph/epic-review verlangt, muss die eingerichtete GitHub-App als Quelle festgelegt sein.",
        );
      }
      const review = protectedBranch.required_pull_request_reviews;
      const bypass = review?.bypass_pull_request_allowances;
      if (
        !dev.protected ||
        protectedBranch.enforce_admins?.enabled !== true ||
        protectedBranch.allow_force_pushes?.enabled !== false ||
        !review ||
        bypass?.users?.length ||
        bypass?.teams?.length ||
        bypass?.apps?.length
      ) {
        throw new Error(
          "dev braucht PR-Schutz ohne Bypass, ohne Admin-Ausnahmen und ohne Force-Pushes.",
        );
      }
      if (config.policy) {
        const { checks, protection } = await checkBranchPolicy(
          gh,
          root,
          config,
          protectedBranch,
        );

        if (access) {
          checkGitAccess({ checkout, repo, config, dev: dev.commit.sha });
        }
        if (automatic) {
          const bot = await gh(`users/${encodeURIComponent(config.appLogin)}`);
          const reviewer = await gh(
            `users/${encodeURIComponent(config.reviewer.login)}`,
          );

          const method = repository.allow_squash_merge
            ? "squash"
            : repository.allow_merge_commit &&
                !protectedBranch.required_linear_history?.enabled
              ? "merge"
              : null;

          if (
            !method ||
            bot.type !== "Bot" ||
            !positive(bot.id) ||
            bot.login?.toLowerCase() !== config.appLogin ||
            reviewer.type !== "Bot" ||
            reviewer.id === bot.id ||
            reviewer.id !== config.reviewer.id ||
            reviewer.login?.toLowerCase() !== config.reviewer.login
          ) {
            throw new Error(
              "Regulären Squash-/Merge-Weg und getrennte Identitäten für Controller und Review prüfen.",
            );
          }
          appUser = bot.id;
          integration = {
            dev: dev.commit.sha,
            checks,
            protection,
            policy: config.policy,
            method,
          };
        }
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
        if (remote) {
          const number = await request(repo, "open", {
            issue: item.number,
            cycle: item.cycle ?? 0,
          });

          if (!positive(number)) {
            throw new Error("Controller konnte den Epic-PR nicht zuordnen.");
          }

          return validate(await lookup(number), item);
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
            " -->" +
            (policyMarker ? `\n${policyMarker}` : ""),
        ]);
      }

      return pr ? validate(await lookup(pr.number), item) : null;
    },
    async review(item, pr, state) {
      validate(pr, item);
      const pull = root + "/pulls/" + pr.number;
      const list = (path) =>
        gh(pull + path + "?per_page=100", [], { pages: true });

      const all = await list("/reviews");
      const reviews = all.filter(
        (review) =>
          review.user?.id === config.ownerId &&
          review.user.login?.toLowerCase() === config.owner.toLowerCase(),
      );

      const gate = evaluateReviewGate({
        mode: "required",
        owner: config.owner,
        headSha: pr.head.sha,
        reviews,
        handledReviewIds: state.handled ?? [],
      });

      if (gate.state === "blocked") {
        return { ...gate, requested: true };
      }

      const decision = reviews.find(
        (review) => String(review.id) === gate.reviewId,
      );

      // A template update can advance the branch while the supervisor is off.
      // Reconcile recent feedback, never carry approval across revisions.
      const recheck =
        gate.reason === "review-stale" &&
        decision?.state === "CHANGES_REQUESTED" &&
        Number.isSafeInteger(state.waitingSince) &&
        Date.parse(decision.submitted_at) >=
          Math.floor(state.waitingSince / 1000) * 1000 &&
        !(state.handled ?? []).map(String).includes(gate.reviewId);

      if (gate.state === "changes-requested" || recheck) {
        if (!positive(decision?.id)) {
          throw new Error("Ungültige GitHub-Review-ID.");
        }
        const comments = await list("/reviews/" + gate.reviewId + "/comments");

        return {
          ...gate,
          ...(recheck
            ? { state: "review-recheck", reviewHead: decision.commit_id }
            : {}),
          requested: true,
          submittedAt: decision.submitted_at,
          batch: feedbackBatch(decision, comments),
        };
      }

      // COMMENTED is feedback only. A later formal decision supersedes it.
      // Look up inline threads once for the PR, never once per empty review.
      const handled = new Set((state.handled ?? []).map(String));
      const botReviews = automatic
        ? all.filter(
            (review) =>
              review.user?.id === config.reviewer.id &&
              review.user?.login?.toLowerCase() === config.reviewer.login &&
              review.user?.type === "Bot",
          )
        : [];

      const botDecision = botReviews
        .filter((review) =>
          ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state),
        )
        .sort(bySubmission)
        .at(-1);

      const notes = [...reviews, ...botReviews]
        .filter(
          (review) =>
            review.state === "COMMENTED" &&
            review.commit_id === pr.head.sha &&
            positive(review.id) &&
            typeof review.submitted_at === "string" &&
            Number.isFinite(Date.parse(review.submitted_at)) &&
            (review.user.id === config.ownerId
              ? !decision || bySubmission(review, decision) > 0
              : !botDecision || bySubmission(review, botDecision) > 0),
        )
        .sort(bySubmission);

      let inline;
      let lastHandled;
      for (const note of notes) {
        const reviewId = String(note.id);
        if (handled.has(reviewId)) {
          lastHandled = note;
          continue;
        }
        inline ??= await list("/comments");
        const comments = inline.filter(
          (comment) =>
            comment.pull_request_review_id === note.id && comment.body?.trim(),
        );

        if (!note.body?.trim() && !comments.length) {
          continue;
        }

        return {
          state: "changes-requested",
          reason: "owner-commented-head",
          headSha: pr.head.sha,
          requested: true,
          reviewId,
          submittedAt: note.submitted_at,
          batch: feedbackBatch(note, comments),
        };
      }
      if (lastHandled || gate.reason === "review-changes-handled") {
        const review = lastHandled ?? decision;

        return {
          state: "awaiting-review",
          reason: "review-changes-handled",
          headSha: pr.head.sha,
          requested: true,
          reviewId: String(review.id),
          submittedAt: review.submitted_at,
        };
      }
      // GitHub decides if formal approval is required. Only an explicit,
      // current approval is evidence that can settle a pending owner question.
      if (automatic) {
        const independent = independentReview(all, pr.head.sha, config);
        if (independent?.state === "changes-requested") {
          if (state.handled?.includes(independent.reviewId)) {
            return {
              ...independent,
              state: "awaiting-review",
              reason: "review-changes-handled",
            };
          }
          const comments = await list(
            `/reviews/${independent.reviewId}/comments`,
          );

          return {
            ...independent,
            batch: feedbackBatch(independent.review, comments),
          };
        }
        if (independent) {
          return independent;
        }
      }
      if (gate.reason === "owner-approved-head") {
        return {
          ...gate,
          requested: false,
          submittedAt: decision.submitted_at,
        };
      }
      if (
        automatic &&
        (decision?.state === "CHANGES_REQUESTED" ||
          gate.reason === "review-dismissed")
      ) {
        return { ...gate, requested: true };
      }

      return { state: "ready", requested: false };
    },
    async recheckMerge(pr) {
      const expected = integration;
      if (!trustedProvider || !expected) {
        throw new Error("Geprüfte Controller-Konfiguration fehlt.");
      }
      await this.preflight();
      if (
        expected.dev !== integration.dev ||
        expected.method !== integration.method ||
        !isDeepStrictEqual(expected.protection, integration.protection)
      ) {
        return false;
      }
      await this.checkControllerFiles(pr);

      return true;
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
      if (remote) {
        if (!(await stillCurrent())) {
          return "waiting";
        }

        return control("merge", pr, stillCurrent);
      }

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
    async status(pr, state) {
      if (!oid(pr?.head?.sha) || !["pending", "success"].includes(state)) {
        throw new Error("Ungültiger Review-Status.");
      }
      const prior = await gh(
        root + "/commits/" + pr.head.sha + "/statuses?per_page=100",
        [],
        { pages: true },
      );

      const current = prior.find(
        (s) =>
          s.context === context &&
          s.creator?.login?.toLowerCase() === config.appLogin,
      );

      const description =
        state === "pending"
          ? "Ralph wartet auf Review und Prüfungen"
          : reviewDescription(pr.number, config.policy);

      if (
        current?.state === state &&
        (!config.policy || current.description === description)
      ) {
        return;
      }
      if (remote) {
        if ((await control(state, pr)) !== true) {
          throw new Error("Geschützter Review-Status fehlt.");
        }

        return;
      }
      await gh(root + "/statuses/" + pr.head.sha, [
        "-X",
        "POST",
        "-f",
        "state=" + state,
        "-f",
        "context=" + context,
        "-f",
        "description=" + description,
      ]);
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
        config.policy?.feedback !== "continue" ||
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
        config.policy?.feedback !== "continue" ||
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
