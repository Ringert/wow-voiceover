import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { policyId } from "./epic-policy.mjs";

const pullRecord = (pr) => ({
  number: pr.number,
  url: pr.html_url,
  head: pr.head.sha,
});

// A branch can exist before a PR, hence before any App status is available.
// Keep a private receipt alongside the journal for that interval.
export function branchPolicy(directory, item, policy, create = false) {
  if (!policy && !directory) {
    return;
  }
  const key = `${item.number}-${item.cycle ?? 0}`;
  if (!directory || !/^[1-9]\d*-\d+$/.test(key) || !item.id) {
    throw new Error("Epic-Zuordnung für den Wiederanlauf fehlt.");
  }
  const path = join(directory, `branch-${key}.json`);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!policy) {
    if (stat) {
      throw new Error("Ursprüngliches Profil des Epic-Branches fehlt.");
    }

    return;
  }
  const proof = JSON.stringify([item.id, policyId(policy)]);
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

export async function recoverRemote(deps, branch, directory) {
  const { active, merged } = await deps.epic.github.recoveryEvidence(branch);
  const policy = deps.epic.config?.policy;
  if (
    merged &&
    (merged.proof?.policy !== (policy ? policyId(policy) : null) ||
      merged.proof.number !== merged.pull.number ||
      merged.proof.head !== merged.pull.head.sha ||
      merged.proof.sha !== merged.pull.merge_commit_sha)
  ) {
    throw new Error(
      "Ursprüngliche Testfreigabe und Ziele für diesen Merge fehlen. Profil und Journal im Setup prüfen.",
    );
  }
  if (merged && !policy) {
    branchPolicy(directory, merged.item, policy);
  }
  // A local branch is strongest evidence; otherwise prioritize an existing
  // review over an unpublished branch, then the most recent review activity.
  active.sort(
    (a, b) =>
      Number(b.branch === branch) - Number(a.branch === branch) ||
      Number(Boolean(b.pull)) - Number(Boolean(a.pull)) ||
      (Date.parse(b.pull?.updated_at) || 0) -
        (Date.parse(a.pull?.updated_at) || 0) ||
      a.item.number - b.item.number ||
      b.item.cycle - a.item.cycle,
  );
  let nextRecovered = null;
  for (const candidate of active) {
    if (!(await deps.github.verifyEpic(candidate.item))) {
      continue;
    }
    const pr = candidate.pull;
    if (!pr || !policy) {
      branchPolicy(directory, candidate.item, policy);
    }
    nextRecovered = {
      item: candidate.item,
      operation: randomUUID(),
      phase: "dispatch",
      recoveringCheckout: true,
      ...(candidate.correction ? { correction: candidate.correction } : {}),
      ...(pr ? { pr: pullRecord(pr) } : {}),
      recoveryReason: pr
        ? "Der bisherige PR #" +
          pr.number +
          " ist offen. Prüfe seine Review-Threads und den aktuellen Head, bevor du Arbeit wiederholst."
        : "Der Epic-Branch hat noch keinen PR. Prüfe seine Commits und lokale Änderungen und vervollständige nur offene Arbeit.",
      handledReviewIds: [],
      ownerReviewRequested: false,
    };
    break;
  }
  if (!merged) {
    return nextRecovered;
  }
  if (policy?.feedback === "continue" && !merged.correction) {
    const sha = merged.pull.merge_commit_sha;
    const fix = await deps.epic.github.findFix(merged.item.number, sha);
    if (fix) {
      if (
        nextRecovered?.item.number === fix &&
        nextRecovered.correction?.sha === sha &&
        nextRecovered.correction.number === merged.item.number
      ) {
        return nextRecovered;
      }
      const item = await deps.github.select({ only: fix, epicOnly: true });

      if (item?.number !== fix) {
        throw new Error("Verknüpftes Fix-Epic beim Wiederanlauf prüfen.");
      }

      return {
        item,
        operation: randomUUID(),
        phase: "dispatch",
        handledReviewIds: [],
        correction: { number: merged.item.number, sha },
        recoveryReason:
          "Setze das verknüpfte Fix-Epic nach dem fehlgeschlagenen Test fort.",
      };
    }
  }

  return {
    item: merged.item,
    operation: randomUUID(),
    phase: "deploy",
    ...(merged.correction ? { correction: merged.correction } : {}),
    recoveredDeployment: true,
    recoveredProof: merged.proof,
    ...(nextRecovered ? { nextRecovered } : {}),
    completion: {
      sha: merged.pull.merge_commit_sha,
      pulls: [pullRecord(merged.pull)],
    },
  };
}
