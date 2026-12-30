import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Journal } from "../../ralph/state.mjs";
import { setHold } from "../../ralph/settings.mjs";

if (import.meta.main && process.argv.length > 2) {
  const operation = process.argv[2];
  assert.ok(["lookup", "ensure"].includes(operation));
  assert.equal(process.cwd(), process.env.HOME);
  assert.equal(process.env.GIT_ALLOW_PROTOCOL, "file");
  const request = JSON.parse(readFileSync(0, "utf8"));
  assert.equal(request.repo, "example/app");
  assert.equal(request.issue, 12);
  assert.deepEqual(request.targets, ["builds/ios"]);
  appendFileSync("calls", `${operation} ${request.key}\n`);

  if (operation === "lookup" && existsSync("withdraw")) {
    const journal = new Journal(
      join(process.env.RALPH_STATE_DIR, request.repo),
    );
    try {
      journal.edit((run) => setHold(run, "delivery", true));
    } finally {
      journal.close();
    }
    unlinkSync("withdraw");
  }
  if (operation === "ensure") {
    writeFileSync("receipt", request.key, { flag: "wx" });
  }
  if (
    !existsSync("receipt") ||
    readFileSync("receipt", "utf8") !== request.key
  ) {
    console.log(JSON.stringify({ ...request, status: "missing" }));
  } else {
    const proof = {
      status: "available",
      sha: request.sha,
      receipt: "receipt-1",
    };
    console.log(
      JSON.stringify({
        ...request,
        ...proof,
        build: "build-1",
        testUrl: "https://preview.invalid/app",
        evidence: [{ ...proof, target: "builds/ios" }],
      }),
    );
  }
}
