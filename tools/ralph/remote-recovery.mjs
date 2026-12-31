import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { policyId } from "./epic-policy.mjs";
import { branchItem, epicBranch, sameTicket } from "./epic-branch.mjs";

const pullRecord = (pr) => ({
  number: pr.number,
  url: pr.html_url,
  head: pr.head.sha,
});

function branchFile(directory, item) {
  const key = `${item.number}-${item.cycle ?? 0}${item.retryOf ? `-retry-${item.retryOf}` : ""}`;
  if (
    !directory ||
    !/^[1-9]\d*-\d+(?:-retry-[1-9]\d*)?$/.test(key) ||
    !item.id
  ) {
    throw new Error("Epic-Zuordnung für den Wiederanlauf fehlt.");
  }
  return join(directory, `branch-${key}.json`);
}

// A branch can exist before its PR and profile marker are available.
// Keep a private receipt alongside the journal for that interval.
export function branchPolicy(directory, item, policy, create = false) {
  const path = branchFile(directory, item);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  const proof = JSON.stringify([
    item.id,
    policyId(policy),
    ...(item.kind === "bug" ? ["bug", item.cycle] : []),
    ...(item.retryOf ? ["retry", item.retryOf] : []),
  ]);
  if (!stat && create) {
    writeFileSync(path, proof, { flag: "wx", mode: 0o600 });

    return;
  }
  if (
    !stat?.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077 ||
    stat.size !== Buffer.byteLength(proof) ||
    readFileSync(path, "utf8") !== proof
  ) {
    throw new Error("Ursprüngliches Profil des Epic-Branches im Setup prüfen.");
  }
}

// A PR marker is editable. Check every surviving local receipt, including
// those of superseded attempts, without creating any during validation.
export function checkReceipts(directory, item, policy, required = false) {
  if (!directory && !required) return;
  if (item.retryOf && !item.previousBranches?.length)
    throw new Error("Vorgänger des neuen Versuchs im Setup prüfen.");
  for (const branch of item.previousBranches ?? []) {
    const previous = branchItem(branch);
    if (!sameTicket(previous, item))
      throw new Error("Vorgänger und Auftrag stimmen nicht überein.");
    const attempt = { ...item, retryOf: previous.retryOf };
    if (lstatSync(branchFile(directory, attempt), { throwIfNoEntry: false }))
      branchPolicy(directory, attempt, policy);
  }
  if (
    required ||
    lstatSync(branchFile(directory, item), { throwIfNoEntry: false })
  )
    branchPolicy(directory, item, policy);
}

export async function recoverRemote(deps, branch, directory) {
  const { active, merged } = await deps.epic.github.recoveryEvidence(branch);
  const policy = deps.epic.config.policy;
  if (!Array.isArray(active) || active.length + Number(Boolean(merged)) > 1) {
    throw new Error(
      "Mehrere mögliche Aufträge. Branches, PRs und bisherigen Teststand im Setup zuordnen.",
    );
  }
  if (
    merged &&
    (merged.pull?.merged !== true ||
      !Number.isFinite(Date.parse(merged.pull.merged_at)) ||
      merged.proof?.policy !== policyId(policy) ||
      merged.proof.branch !== epicBranch(merged.item) ||
      merged.proof.number !== merged.pull.number ||
      merged.proof.head !== merged.pull.head.sha ||
      merged.proof.sha !== merged.pull.merge_commit_sha)
  ) {
    throw new Error(
      "Ursprüngliche Testfreigabe und Ziele für diesen Merge fehlen. Profil und Journal im Setup prüfen.",
    );
  }
  if (!merged) {
    const [candidate] = active;
    if (!candidate || !(await deps.github.verifyEpic(candidate.item))) {
      return null;
    }
    if (candidate.branch !== epicBranch(candidate.item)) {
      throw new Error("Branch und Auftrag stimmen nicht überein.");
    }
    const pr = candidate.pull;
    checkReceipts(directory, candidate.item, policy, !pr);

    const assignment = {
      item: candidate.item,
      operation: randomUUID(),
      recoveringCheckout: true,
      ...(candidate.correction ? { correction: candidate.correction } : {}),
      ...(pr ? { pr: pullRecord(pr) } : {}),
      handledReviewIds: [],
    };
    if (pr?.state === "closed" && pr.merged === false) {
      return { ...assignment, phase: "closed-pr" };
    }

    return {
      ...assignment,
      phase: "dispatch",
      recoveryReason: pr
        ? "Der bisherige PR #" +
          pr.number +
          " ist offen. Prüfe seine Review-Threads und den aktuellen Head, bevor du Arbeit wiederholst."
        : "Der Feature-Branch hat noch keinen PR. Prüfe seine Commits und lokale Änderungen und vervollständige nur offene Arbeit.",
    };
  }
  checkReceipts(directory, merged.item, policy);
  if (policy.feedback === "continue" && !merged.correction) {
    const sha = merged.pull.merge_commit_sha;
    const fix = await deps.epic.github.findFix(merged.item.number, sha);
    if (fix) {
      throw new Error("Merge und zugehöriges Fix-Epic im Setup zuordnen.");
    }
  }

  const record = pullRecord(merged.pull);

  return {
    item: merged.item,
    operation: randomUUID(),
    // Merge evidence establishes integration, not the independent head review.
    phase: "working",
    pr: record,
    handledReviewIds: [],
    ...(merged.correction ? { correction: merged.correction } : {}),
    recoveredDeployment: true,
    recoveredProof: merged.proof,
    completion: {
      sha: merged.pull.merge_commit_sha,
      mergedAt: Date.parse(merged.pull.merged_at),
      pulls: [record],
    },
  };
}
