// Project entry point for opencode-mobile-notifications@0.1.2. iOS checks
// this ID at the default location and pairs there. The same plugin storage
// is available at the project and its worktrees. No agent-facing phone tool.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createNotificationSender, MobileNotifications } from "./encryption.ts";
import { followRenewals, mobileChannel } from "./channel.js";

const execute = promisify(execFile);

async function preferences(signal) {
  // The 2.6.7 plugin context only exposes send, clear and hook. Read the
  // effective bells from the shared service, just before a callback.
  const { stdout } = await execute(
    "/usr/local/bin/opencode",
    ["api", "get", "/api/experimental/push"],
    { timeout: 5000, signal, maxBuffer: 1024 * 1024 },
  );
  return JSON.parse(stdout).data;
}

export default {
  id: "opencode-notify-callback",
  async setup(ctx) {
    const controller = new AbortController();
    const sender = createNotificationSender({
      storage: ctx.storage,
      signal: controller.signal,
    });
    await ctx.rpc.register(MobileNotifications, {
      pair: async (input, call) => {
        try {
          const paired = await sender.pair(input);
          await followRenewals(ctx.storage, sender, input.callbackURL).catch(
            () => {},
          );
          return paired;
        } catch {
          return call.error(
            "pairing_failed",
            "Kopplung für Push fehlgeschlagen.",
            {},
          );
        }
      },
    });
    await mobileChannel(ctx, sender, preferences, controller.signal);
    return () => controller.abort();
  },
};
