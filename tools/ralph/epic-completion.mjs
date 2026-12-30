import { isOid } from "../story-link/contracts.mjs";
import { excludedFromEpicQueue } from "./epic-state.mjs";

const positive = (number) => Number.isSafeInteger(number) && number > 0;
const completed = (ticket) =>
  ticket.state === "closed" && ticket.state_reason === "completed";

const type = (ticket, label) =>
  ticket.labels?.filter((entry) => entry.name?.startsWith("type:")).length ===
    1 && ticket.labels.some((entry) => entry.name === "type:" + label);

function requireTicket(ok, message) {
  if (!ok) {
    const error = new Error(message);
    error.code = "RALPH_TICKETS";
    throw error;
  }
}

export function fixMarker(number, sha) {
  return `<!-- ralph-fix:${number}:${sha} -->`;
}

// A correction belongs to one failed merge. Find the existing issue even if
// the chat or the response to its creation was lost. Never create it here.
export async function findCorrection(gh, root, number, sha) {
  const marker = fixMarker(number, sha);
  const issues = await gh(
    `${root}/issues?state=all&labels=type%3Aepic&per_page=100`,
    [],
    { pages: true },
  );

  const matches = issues.filter(
    (entry) =>
      !entry.pull_request && entry.body?.split(/\r?\n/).includes(marker),
  );

  if (!matches.length) {
    return null;
  }
  const [fix] = matches;

  requireTicket(
    matches.length === 1 &&
      positive(fix.number) &&
      fix.number !== number &&
      fix.state === "open" &&
      type(fix, "epic") &&
      !excludedFromEpicQueue(fix),
    `Verknüpftes Fix-Epic für #${number} ist nicht eindeutig oder nicht offen.`,
  );

  return fix.number;
}

export function correctionSource(ticket) {
  const markers = (ticket.body ?? "")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("<!-- ralph-fix:"));

  if (!markers.length) {
    return null;
  }
  const source = /^<!-- ralph-fix:([1-9]\d*):([a-f0-9]+) -->$/.exec(markers[0]);

  requireTicket(
    markers.length === 1 &&
      source &&
      isOid(source[2]) &&
      positive(Number(source[1])) &&
      Number(source[1]) !== ticket.number,
    "Bezug des Fix-Epics zur ursprünglichen Revision prüfen.",
  );

  return { number: Number(source[1]), sha: source[2] };
}

// Only publish non-sensitive identifiers. The full adapter output and test
// instructions (which can include private paths) stay in the local journal.
export function acceptanceText(
  repo,
  { sha, build, pull, correction, evidence, stories },
) {
  const base = `https://github.com/${repo}`;
  const lines = [
    `Automatische Abnahme für [${sha}](${base}/commit/${sha}) · Build ${build} bestanden.`,
  ];

  if (positive(pull)) {
    lines.push(`Geprüfter PR: #${pull}.`);
  }
  if (correction) {
    lines.push(
      `Korrektur für #${correction.number} vom Stand ${correction.sha}.`,
    );
  }
  if (stories?.length) {
    lines.push(
      "Geprüfte Storys: " + stories.map((n) => `#${n}`).join(", ") + ".",
    );
  }
  for (const entry of evidence ?? []) {
    const proof = /^run-([1-9]\d*)-attempt-([1-9]\d*)$/.exec(entry.receipt);
    const link = proof
      ? ` [Lauf ${proof[1]}, Versuch ${proof[2]}](${base}/actions/runs/${proof[1]}/attempts/${proof[2]})`
      : "";

    lines.push(`- ${entry.target}: verfügbar.${link}`);
  }

  return lines.join("\n");
}

// The issue can change during delivery or while we record the acceptance.
// Check it again at the final write, including for manual test approval.
export function checkEpicForClosure(item, issue) {
  requireTicket(
    item.id &&
      issue.node_id === item.id &&
      issue.number === item.number &&
      !issue.pull_request &&
      type(issue, item.kind === "bug" ? "bug" : "epic") &&
      (item.kind !== "bug" ||
        (issue.sub_issues_summary?.total === 0 &&
          !issue.parent_issue_url &&
          issue.issue_dependencies_summary?.blocked_by === 0 &&
          !issue.locked)) &&
      !excludedFromEpicQueue(issue) &&
      (completed(issue) ||
        (issue.state === "open" &&
          !issue.locked &&
          issue.issue_dependencies_summary?.blocked_by === 0)),
    `Identität, Zustand und offene Abhängigkeiten von #${item.number} vor dem Abschluss prüfen.`,
  );
}

// Validate the full set before closing the first ticket. A changed parent,
// new child, manual hold or missing test coverage must keep the Epic open.
export async function closeAcceptedStories(gh, root, item, stories, current) {
  const path = `${root}/issues/${item.number}`;
  const url = `https://api.github.com/${root}`.toLowerCase();
  const read = async () => {
    const parent = await gh(path);
    const total = parent.sub_issues_summary?.total;

    checkEpicForClosure(item, parent);
    requireTicket(
      Number.isSafeInteger(total) && total >= 0,
      `Unteraufgaben von Epic #${item.number} prüfen.`,
    );
    const children = total
      ? await gh(`${path}/sub_issues?per_page=100`, [], { pages: true })
      : [];

    requireTicket(
      children.length === total &&
        new Set(children.map((child) => child.node_id)).size === total,
      `Unteraufgaben von #${item.number} unvollständig.`,
    );
    const open = children.filter((child) => child.state === "open");

    for (const child of open) {
      requireTicket(
        !completed(parent) &&
          positive(child.number) &&
          child.node_id &&
          child.repository_url?.toLowerCase() === url &&
          !child.pull_request &&
          type(child, "story") &&
          !excludedFromEpicQueue(child) &&
          !child.locked &&
          child.sub_issues_summary?.total === 0 &&
          stories.includes(child.number),
        `Offene Aufgabe #${child.number} ist nicht als erledigte Story von #${item.number} belegt.`,
      );
    }

    return open;
  };

  const open = await read();
  // Resolve internal blockers in order. Never remove a dependency ourselves.
  const remaining = new Set(open.map((issue) => issue.node_id));
  let candidates = open;
  while (candidates.length) {
    const story = candidates.find(
      (candidate) =>
        candidate.issue_dependencies_summary?.blocked_by === 0 &&
        remaining.has(candidate.node_id),
    );

    requireTicket(
      story,
      `Offene Abhängigkeit oder geänderte Storys bei #${item.number} prüfen.`,
    );
    if (!current()) {
      throw new Error("Lauf vor dem Story-Abschluss angehalten.");
    }
    const result = await gh(`${root}/issues/${story.number}`, [
      "-X",
      "PATCH",
      "-f",
      "state=closed",
      "-f",
      "state_reason=completed",
    ]);

    requireTicket(
      result.node_id === story.node_id && completed(result),
      `Abschluss von Story #${story.number} in GitHub prüfen.`,
    );
    remaining.delete(story.node_id);
    candidates = await read();
  }
}
