import assert from "node:assert/strict";
import test from "node:test";
import { identifier, ralphSessionId, text } from "../runtime/contracts.mjs";
import {
  queueAccepted,
  queueMessageId,
  sessionMethods,
} from "../runtime/opencode.mjs";

const directory = "/project";
const sessionID = ralphSessionId(directory, "demo");
const id = queueMessageId(sessionID, "one");
const message = "Weiter";

test("Ralph behält Sitzungs- und Nachrichten-IDs über einen Rebuild", () => {
  assert.equal(
    sessionID,
    "ses_2fd4f529addfedac50298f3633dc7d17d819b56114503473d0a49ec31a421219",
  );
  assert.equal(
    id,
    "msg_83296d14c030d326a0d8dc03386b7d0722e4bfc0f7b05ac2d52d17808f4750ec",
  );
  assert.throws(() => identifier("a/b"), { code: "invalid_arguments" });
  assert.throws(() => text("a\0b"), { code: "invalid_arguments" });
});

function fixture() {
  const inbox = [];
  const prompts = [];
  const current = { id: sessionID, location: { directory }, time: {} };
  const client = {
    rpc: { call: async () => ({ output: null }) },
    session: {
      get: async () => current,
      inbox: { list: async () => inbox },
      message: {
        async get(input) {
          throw Object.assign(new Error(), {
            _tag: "MessageNotFoundError",
            ...input,
          });
        },
      },
      async prompt(input) {
        prompts.push(input);
        const receipt = { sessionID, id, type: "user", payload: input };
        inbox.push(receipt);

        return receipt;
      },
    },
  };

  const api = sessionMethods(client, 1);
  const enqueue = () =>
    api.enqueue(sessionID, message, "one", undefined, directory);

  return { client, current, enqueue, prompts };
}

test("enqueue markiert interne Prompts und erkennt Wiederholungen", async () => {
  const { enqueue, prompts } = fixture();

  assert.deepEqual(await enqueue(), { queueId: id });
  assert.deepEqual(await enqueue(), { queueId: id });
  assert.deepEqual(prompts, [
    {
      sessionID,
      id,
      text: message,
      delivery: "queue",
      metadata: { ralphInternal: true },
    },
  ]);
});

test("Eine fremde Quittung erlaubt keine Wiederholung", async () => {
  const { client, enqueue, prompts } = fixture();
  client.session.message.get = async () => ({
    id,
    type: "user",
    text: "Fremd",
  });

  await assert.rejects(enqueue(), { code: "queue_receipt_mismatch" });
  assert.deepEqual(prompts, []);
  client.session.message.get = async () => ({
    id,
    type: "user",
    text: message,
  });
  assert.equal(await queueAccepted(client, sessionID, id, message), true);
});

test("Eine unterbrochene Sitzung bleibt angehalten", async () => {
  const { current, enqueue, prompts } = fixture();
  current.outcome = "interrupted";

  await assert.rejects(enqueue(), { code: "queue_suspended" });
  assert.deepEqual(prompts, []);
});
