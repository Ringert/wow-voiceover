import test from "node:test";
import assert from "node:assert/strict";
import plugin from "../delegation/index.mjs";

function child(id, idle, busy = 10, parentID = "parent") {
  return { id, parentID, agent: "developer_assistant", time: { busy, idle } };
}

async function setup(list = async () => ({ data: [], cursor: {} })) {
  const handlers = {};
  const register = {
    hook(name, fn) {
      handlers[name] = fn;
    },
  };

  await plugin.setup({
    session: { list },
    permission: register,
    tool: register,
  });
  let counter = 0;

  async function start(
    agent,
    input = { agent: "developer_assistant" },
    sessionID = "parent",
  ) {
    const source = {
      type: "tool",
      id: String(++counter),
      messageID: "message",
    };

    const call = { ...source, sessionID, input, agent, tool: "subagent" };
    const event = {
      sessionID,
      source,
      agent,
      resources: [input.agent],
      action: "subagent",
      effect: "allow",
    };

    handlers["execute.before"](call);
    await handlers.evaluate(event);

    return {
      effect: event.effect,
      finish(id) {
        handlers["execute.after"]({
          ...call,
          status: id ? "completed" : "error",
          result: { metadata: { sessionID: id } },
        });
      },
    };
  }

  return { start, handlers };
}

for (const [agent, target, limit] of [
  ["orchestrator", "product_owner", 5],
  ["software_developer", "developer_assistant", 3],
]) {
  test(
    agent +
      " reserves slots across concurrent launches and frees a failed start",
    async () => {
      const { start } = await setup();
      const launch = () => start(agent, { agent: target });
      const batch = await Promise.all(
        Array.from({ length: limit + 2 }, launch),
      );

      assert.equal(
        batch.filter((call) => call.effect === "allow").length,
        limit,
      );
      assert.equal(batch.filter((call) => call.effect === "deny").length, 2);
      const independent = await start(
        agent,
        { agent: target },
        "another-parent",
      );

      assert.equal(independent.effect, "allow");
      batch[0].finish();
      assert.equal((await launch()).effect, "allow");
    },
  );
}

test("a background job consumes capacity after the launching tool returns", async () => {
  const children = [child("a"), child("b")];
  const { start } = await setup(async () => ({ data: children, cursor: {} }));
  const launch = () => start("software_developer");
  const third = await launch();

  assert.equal(third.effect, "allow");
  children.push(child("c"));
  third.finish("c");
  assert.equal((await launch()).effect, "deny");
  children[0].time.idle = 20;
  assert.equal((await launch()).effect, "allow");
});

test("rebuild counts from all pages, exclude unrelated sessions and preserve the role", async () => {
  const pages = [];
  const { start } = await setup(async (query) => {
    pages.push(query);

    return query.cursor
      ? { data: [child("b"), child("c", 1, 5)], cursor: {} }
      : {
          data: [
            child("a"),
            child("idle", 8, 3),
            child("other", undefined, 0, "foreign"),
          ],
          cursor: { next: "page2" },
        };
  });

  const result = await start("software_developer");

  assert.equal(result.effect, "deny");
  assert.deepEqual(pages, [{ parentID: "parent" }, { cursor: "page2" }]);
  assert.equal(
    (
      await start("software_developer", {
        agent: "developer_assistant",
        sessionID: "other",
      })
    ).effect,
    "deny",
  );
  assert.equal(
    (await start("orchestrator", { agent: "code_reviewer", sessionID: "a" }))
      .effect,
    "deny",
  );
  assert.equal(
    (
      await start("software_developer", {
        agent: "developer_assistant",
        sessionID: "a",
      })
    ).effect,
    "allow",
  );
});

test("resuming a previously idle session reserves capacity until it finishes again", async () => {
  const resumed = child("c", 12);
  const { start } = await setup(async () => ({
    data: [child("a"), child("b"), resumed],
    cursor: {},
  }));

  const call = await start("software_developer", {
    agent: "developer_assistant",
    sessionID: "c",
  });

  assert.equal(call.effect, "allow");
  call.finish("c");
  assert.equal((await start("software_developer")).effect, "deny");
  resumed.time.idle = 24;
  assert.equal((await start("software_developer")).effect, "allow");
});

test("missing state, model overrides or unbound calls cannot authorize a launch", async () => {
  const { start, handlers } = await setup(async () => {
    throw new Error("offline");
  });

  const unbound = {
    agent: "orchestrator",
    action: "subagent",
    effect: "allow",
    sessionID: "p",
    resources: ["software_developer"],
  };

  const ordinary = { agent: "orchestrator", action: "read", effect: "ask" };

  assert.equal(
    (await start("orchestrator", { agent: "software_developer" })).effect,
    "deny",
  );
  const clean = await setup();
  assert.equal(
    (
      await clean.start("orchestrator", {
        agent: "software_developer",
        model: "openai/other",
      })
    ).effect,
    "deny",
  );
  await handlers.evaluate(unbound);
  assert.equal(unbound.effect, "deny");
  await handlers.evaluate(ordinary);
  assert.equal(ordinary.effect, "ask");
});

test("two simultaneous requests to resume one idle child cannot bypass a full parent", async () => {
  const { start } = await setup(async () => ({
    data: [child("a"), child("b"), child("c"), child("idle", 20)],
    cursor: {},
  }));

  const resume = () =>
    start("software_developer", {
      agent: "developer_assistant",
      sessionID: "idle",
    });

  const calls = await Promise.all([resume(), resume()]);

  assert.deepEqual(
    calls.map((call) => call.effect),
    ["deny", "deny"],
  );
});
