import { isUtf8 } from "node:buffer";

// Keep review text off the SSH command line. The caller cannot supply a
// GitHub endpoint, approval, status, thread resolution or any other field.
export async function readReply(input = process.stdin) {
  const timer = setTimeout(
    () => input.destroy(new Error("Zeit abgelaufen.")),
    15000,
  );

  try {
    let data = Buffer.alloc(0);
    for await (const chunk of input) {
      if (data.length + chunk.length > 4096) {
        throw new Error("Zu lange Review-Antwort.");
      }
      data = Buffer.concat([data, chunk]);
    }
    if (!isUtf8(data)) {
      throw new Error("Review-Antwort als UTF-8 senden.");
    }
    const reply = JSON.parse(data.toString());
    if (
      typeof reply?.body !== "string" ||
      Object.keys(reply).length !== 1 ||
      !reply.body.trim() ||
      reply.body.length > 600 ||
      /\p{Cc}/u.test(reply.body)
    ) {
      throw new Error(
        "Kurze Review-Antwort in einer Zeile als JSON mit body senden.",
      );
    }

    return reply.body.trim();
  } finally {
    clearTimeout(timer);
  }
}

export async function replyToReview(gh, root, pr, comment, body, readPull) {
  const pull = `${root}/pulls/${pr.number}`;
  const list = () => gh(`${pull}/comments?per_page=100`, [], { pages: true });
  const comments = await list();
  const question = comments.find((entry) => entry.id === comment);
  const thread = question?.in_reply_to_id ?? comment;
  const parent = comments.find((entry) => entry.id === thread);
  const fromReviewer = (entry) =>
    Number.isSafeInteger(entry?.user?.id) &&
    entry.user.id > 0 &&
    entry.user.id !== pr.user.id &&
    Number.isSafeInteger(entry.pull_request_review_id) &&
    entry.pull_request_review_id > 0;

  if (
    !fromReviewer(question) ||
    !fromReviewer(parent) ||
    parent.in_reply_to_id != null ||
    !Number.isSafeInteger(thread) ||
    thread < 1 ||
    thread > comment
  ) {
    throw new Error("Review-Kommentar oder Stammkommentar dieses PRs fehlt.");
  }
  // GitHub always attaches replies to the root. Several questions can be
  // outstanding, so identify the one answered in the comment itself.
  const marker = `\n\n<!-- ralph-review-reply:${comment} -->`;
  const answer = body + marker;
  const text = (entry) => entry.body?.replaceAll("\r\n", "\n");
  const matches = (entry) =>
    entry.in_reply_to_id === thread &&
    entry.user?.id === pr.user.id &&
    entry.user.type === "Bot" &&
    Number.isSafeInteger(entry.id) &&
    entry.id > comment;

  const replies = comments.filter(matches);
  const previous = replies.filter((entry) => text(entry)?.endsWith(marker));
  if (previous.length) {
    if (previous.length !== 1 || text(previous[0]) !== answer) {
      throw new Error(
        "Der Controller hat auf diese Frage bereits geantwortet. Folgefrage mit ihrer eigenen Kommentar-ID angeben.",
      );
    }

    return previous[0].id;
  }
  if (
    replies.some(
      (entry) => !/\n\n<!-- ralph-review-reply:[1-9]\d* -->$/.test(text(entry)),
    )
  ) {
    throw new Error(
      "Antwort der Projekt-App ohne eindeutigen Bezug. Thread vor einer weiteren Antwort prüfen.",
    );
  }
  const fresh = await readPull();
  if (
    fresh.number !== pr.number ||
    fresh.head.sha !== pr.head.sha ||
    fresh.merged !== false ||
    fresh.state !== "open" ||
    fresh.draft !== false
  ) {
    throw new Error("Review-Antwort für einen veralteten PR-Stand.");
  }
  const posted = await gh(`${pull}/comments/${thread}/replies`, [
    "-X",
    "POST",
    "-f",
    `body=${answer}`,
  ]);

  if (!matches(posted) || text(posted) !== answer) {
    throw new Error("Review-Antwort im GitHub-Thread prüfen.");
  }

  return posted.id;
}
