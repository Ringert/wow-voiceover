// Optional part of native-opencode.mjs. Only in its temporary, offline
// server. Use the unmodified npm package and a synthetic phone and relay.
import assert from "node:assert/strict";
import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomUUID,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installMobile } from "../communication/iphone/install.mjs";
import { labels } from "../communication/iphone/protocol.js";
import { mobileSetup, provision } from "../setup/mobile.mjs";

const callbackURL =
  "https://opencode-notify-relay.anomalyco.workers.dev/v2/notify/test-mobile";

// OpenCode loads this extra plugin only in the throwaway test home.
function fakeRelay(url, path) {
  const original = globalThis.fetch;
  globalThis.fetch = async (target, options) => {
    if (![url, url + "-renewed", url + "-generic"].includes(target))
      return original(target, options);
    const { appendFileSync, existsSync, readFileSync } =
      await import("node:fs");
    const { body, method, redirect } = options;
    const status = existsSync(path + ".mode")
      ? Number(readFileSync(path + ".mode"))
      : 204;
    const log =
      target === url + "-generic"
        ? ".generic"
        : status === 204
          ? ""
          : ".failures";
    appendFileSync(
      path + log,
      JSON.stringify({
        body,
        method,
        redirect,
        renewed: target === url + "-renewed",
      }) + "\n",
    );
    if (!status) throw new Error("Verbindung nach der Übergabe verloren");
    return new Response(null, { status });
  };
}

export async function testPhone(service, directory, archive) {
  assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
  const { client } = service;
  const home = (await client.location.get({})).directory;
  assert.match(home, /^\/tmp\/opencode-test-[a-zA-Z0-9]+\/HOME$/);
  assert.equal(home, process.env.HOME);
  const path = join(home, "relay.jsonl");
  const plugin = join(process.env.XDG_CONFIG_HOME, "opencode/plugins/fixture");
  mkdirSync(plugin, { recursive: true });
  writeFileSync(
    join(plugin, "index.js"),
    `import { appendFileSync, existsSync } from "node:fs";
     export default { id: "fixture-relay", async setup(ctx) {
      if (!globalThis.fixtureRelay) {
        globalThis.fixtureRelay = true;
        (${fakeRelay.toString()})(${JSON.stringify(callbackURL)}, ${JSON.stringify(path)});
      }
      const log = ${JSON.stringify(path + ".native")};
      await ctx.session.hook("compaction", (event) => {
        event.result = { summary: "## Objective\\n- Synthetische Zusammenfassung" };
      });
      // Register after the project hooks. Observe their final decision
      // and suppress transport to the dummy native device.
      let watched = false;
      await ctx.session.hook("prompt", async () => {
        if (watched || !existsSync(log)) return;
        watched = true;
        await ctx.experimental.push.hook("send", (event) => {
          if (event.skip || !["turn", "plugin"].includes(event.type)) return;
          const { type, sessionID, title, body, attention } = event;
          appendFileSync(log, JSON.stringify({ type, sessionID, title, body, attention }) + "\\n");
          event.skip = true;
        });
      });
    } };`,
  );
  const load = () => readFileSync(archive);
  const setup = () =>
    provision(client, [home, directory], () => installMobile({ load }));
  assert.equal(await setup(), "installed");
  assert.equal(await setup(), "unchanged");
  const phone = createECDH("prime256v1");
  const publicKey = phone.generateKeys().toString("base64");
  const ref = randomUUID();
  const pair = (location, url = callbackURL) =>
    client.rpc.call({
      rpcID: "mobile-notifications",
      method: "pair",
      input: { callbackURL: url, ref, publicKey },
      ...(location && { location }),
    });
  const { output } = await pair();
  assert.deepEqual((await pair({ directory })).output, output);
  await assert.rejects(
    pair(undefined, "https://example.invalid/v2/notify/test"),
    (error) => error.type === "pairing_failed",
  );
  const info = "OpenCode mobile notifications v2";
  const key = hkdfSync(
    "sha256",
    phone.computeSecret(Buffer.from(output.publicKey, "base64")),
    Buffer.from(ref),
    Buffer.from(info),
    32,
  );
  const recorded = () =>
    existsSync(path)
      ? readFileSync(path, "utf8")
          .trim()
          .split("\n")
          .map((line) => {
            const { method, redirect, body } = JSON.parse(line);
            assert.equal(method, "POST");
            assert.equal(redirect, "error");
            const input = JSON.parse(body);
            assert.deepEqual(Object.keys(input), ["box"]);
            const bytes = Buffer.from(input.box, "base64");
            const decipher = createDecipheriv(
              "aes-256-gcm",
              key,
              bytes.subarray(0, 12),
            );
            decipher.setAAD(Buffer.from(info + ":" + ref));
            decipher.setAuthTag(bytes.subarray(-16));
            return JSON.parse(
              Buffer.concat([
                decipher.update(bytes.subarray(12, -16)),
                decipher.final(),
              ]),
            );
          })
      : [];
  const expected = [];
  const expect = async (sessionID, body, title = "Ralph") => {
    if (sessionID)
      expected.push({ sessionID, body, title, status: "succeeded" });
    for (let i = 0; i < 80 && recorded().length < expected.length; i++)
      await delay(100);
    assert.deepEqual(recorded(), expected);
  };
  const subscribe = async (sessionID, enabled = true, url = callbackURL) => {
    const session = await client.session.get({ sessionID });
    const metadata = { ...session.metadata };
    if (enabled) metadata.notification = { always: true, callbackURL: url };
    else delete metadata.notification;
    await client.session.update({ sessionID, metadata });
    assert.deepEqual(
      (await client.session.get({ sessionID })).metadata,
      metadata,
    );
  };
  const command = (action) => mobileSetup(directory, action, service);
  const before = await command();
  assert.equal(before.iphonePlugin, "ready");
  assert.equal(before.project, "ready");
  assert.equal(before.pushDevices, 0);
  assert.equal(before.testChat, undefined);
  const test = await command("prepare");
  assert.equal(test.testRoute, "off");
  await assert.rejects(command("test"), /Always Notify/);
  const list = await client.session.list({ directory, limit: 10 });
  const fixture = list.data.find((entry) => entry.metadata?.mobileTest);
  await subscribe(fixture.id);
  const first = await Promise.all([command("test"), command("test")]);
  assert.deepEqual(first[0], first[1]);
  assert.equal(first[0].testAlert, "accepted");
  assert.equal((await command("test")).testCard, "pending");
  await expect(fixture.id, labels.decision, "OpenCode");
  const [form] = await client.session.form.list({ sessionID: fixture.id });
  await client.session.form.reply({
    sessionID: fixture.id,
    formID: form.id,
    answer: { received: "preview" },
  });
  const result = await command();
  assert.equal(result.testCard, "answered");
  let image = result.testImage;
  for (let i = 0; i < 50 && ["requested", "queued"].includes(image); i++) {
    await delay(100);
    image = (await command()).testImage;
  }
  assert.equal(image, "succeeded");
  assert.equal((await command("test")).testImage, "succeeded");
  const history = await client.message.list({
    sessionID: fixture.id,
    type: "user",
    limit: 5,
  });
  assert.equal(history.data.length, 1);
  assert.equal(history.data[0].metadata.mobileTest, form.id);
  assert.equal(history.data[0].files[0].name, "mobiltest.png");
  await expect();
  assert.equal((await command("repeat")).round, 2);
  await expect(fixture.id, labels.decision, "OpenCode");
  const [next] = await client.session.form.list({ sessionID: fixture.id });
  assert.notEqual(next.id, form.id);
  await client.session.form.cancel({ sessionID: fixture.id, formID: next.id });
  assert.equal((await command()).testCard, "cancelled");
  await subscribe(fixture.id, false);
  await client.session.prompt({
    sessionID: fixture.id,
    text: "Nur dieser Turn",
    metadata: { notification: { callbackURL } },
  });
  await client.session.wait(
    { sessionID: fixture.id },
    { signal: AbortSignal.timeout(15000) },
  );
  await expect(fixture.id, "Eine Antwort ist da.", "OpenCode");
  assert.equal((await command()).testRoute, "off");
  console.log(
    "OK: live plugin reload, global enrollment, encrypted mobile test and per-prompt reply",
  );
  const push = client.experimental.push;
  const sessionID = fixture.id;
  const close = async () => {
    const [card] = await client.session.form.list({ sessionID });
    await client.session.form.cancel({ sessionID, formID: card.id });
    assert.equal((await command()).testCard, "cancelled");
  };
  await subscribe(sessionID, true, callbackURL + "-generic");
  assert.equal((await command("repeat")).testAlert, "generic");
  assert.equal(JSON.parse(readFileSync(path + ".generic", "utf8")).body, "{}");
  await close();
  await subscribe(sessionID);
  await push.settings.set({ paused: true });
  assert.equal((await command()).testRoute, "muted");
  await assert.rejects(command("repeat"), /Pause/);
  await push.settings.set({ paused: false });
  await push.session.set({ sessionID, level: "none" });
  assert.equal((await command()).testRoute, "muted");
  await push.session.remove({ sessionID });
  const deviceID = randomUUID();
  await push.device.register({
    deviceID,
    callbackURL: "https://example.invalid/test",
    publicKey,
    platform: "ios",
    expiresAt: Date.now() + 300_000,
    name: "Fixture",
  });
  assert.equal((await command("repeat")).testAlert, "native");
  await push.device.update({ deviceID, paused: true });
  assert.equal((await command()).testRoute, "muted");
  await close();
  await push.device.remove({ deviceID });
  await expect();
  const respond = (status) => writeFileSync(path + ".mode", String(status));
  const watchNative = async () => {
    writeFileSync(path + ".native", "");
    await push.device.register({
      deviceID,
      callbackURL: "https://example.invalid/fixture",
      publicKey,
      platform: "android",
      expiresAt: Date.now() + 300_000,
      name: "Fixture",
    });
  };
  const nativeTurns = async (sessionID, types) => {
    const records = () =>
      readFileSync(path + ".native", "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    for (let i = 0; i < 80 && records().length < types.length; i++)
      await delay(100);
    assert.deepEqual(
      records(),
      types.map((type) => ({
        type,
        sessionID,
        title: "OpenCode",
        body: "Eine Antwort ist da.",
        attention: false,
      })),
    );
  };
  const intermediate = async (sessionID) => {
    const callbacks = () =>
      readFileSync(path + ".generic", "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).body);
    for (let i = 0; i < 80 && callbacks().length < 2; i++) await delay(100);
    assert.deepEqual(callbacks(), ["{}", "{}"]);
    await expect();
    await nativeTurns(sessionID, ["plugin"]);
  };
  respond(503);
  const failed = await command("repeat");
  assert.equal(failed.testAlert, "failed");
  respond(204);
  const retry = await command("test");
  assert.equal(retry.round, failed.round);
  assert.equal(retry.testAlert, "accepted");
  await expect(sessionID, labels.decision, "OpenCode");
  await close();
  respond(0);
  const lost = await command("repeat");
  assert.equal(lost.testAlert, "uncertain");
  respond(204);
  assert.equal((await command("test")).testAlert, "uncertain");
  await expect();
  await close();
  respond(410);
  assert.equal((await command("repeat")).testAlert, "expired");
  assert.equal((await command()).testRoute, "expired");
  await assert.rejects(command("test"), /Always Notify/);
  respond(204);
  assert.deepEqual(
    (await pair(undefined, callbackURL + "-renewed")).output,
    output,
  );
  assert.equal((await command("test")).testAlert, "accepted");
  await expect(sessionID, labels.decision, "OpenCode");
  const last = JSON.parse(readFileSync(path, "utf8").trim().split("\n").at(-1));
  assert.equal(last.renewed, true);
  assert.equal(
    readFileSync(path + ".failures", "utf8")
      .trim()
      .split("\n").length,
    3,
  );
  await close();
  await subscribe(sessionID, false);
  console.log(
    "OK: generic fallback, mute, iOS registration, relay retry, lost reply, expiry and renewal",
  );
  return {
    subscribe,
    expect,
    labels,
    respond,
    oneShot: { notification: { callbackURL } },
    otherPhone: { notification: { callbackURL: callbackURL + "-generic" } },
    watchNative,
    intermediate,
    finishNative: async (sessionID) => {
      await nativeTurns(sessionID, ["plugin", "turn"]);
      await push.device.remove({ deviceID });
    },
  };
}
