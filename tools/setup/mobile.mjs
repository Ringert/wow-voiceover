import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installMobile, mobilePath } from "../communication/iphone/install.mjs";
import {
  testKey,
  testPermissions,
  title,
} from "../communication/iphone/probe.js";
import { phoneStatus } from "../communication/mobile.mjs";
import { git, locate } from "../ralph/project-profile.mjs";
import { savedRun } from "./inventory.mjs";
import { readNotes } from "./notes.mjs";

const pluginID = "opencode-notify-callback";
const upstream =
  /opencode-mobile-notifications|opencode-ios#main::path:packages\/notify-plugin/;
const conflict =
  "Vorhandenes iPhone-Plugin im Setup abgleichen. Keine zweite Installation.";
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function plugins(client, directory) {
  const location = { directory };
  await client.agent.list({ location });
  const { data } = await client.plugin.list({ location });
  return data.filter(
    ({ id, source }) =>
      id === pluginID || upstream.test(source.target ?? source.path),
  );
}

export async function provision(client, directories, install = installMobile) {
  const inspect = async () =>
    Promise.all(directories.map((dir) => plugins(client, dir)));
  // A package can still be resolving on a cold server and absent from the
  // plugin list. Check the effective config first, including its legacy ID.
  for (const directory of directories) {
    const config = await client.config.get({ location: { directory } });
    for (const entry of config) {
      check(
        !entry.info?.plugins?.some((item) =>
          upstream.test(typeof item === "string" ? item : item.package),
        ),
        conflict,
      );
    }
  }
  const before = await inspect();
  check(
    before.every(
      (list) =>
        list.length <= 1 &&
        list.every(
          ({ source }) =>
            source.type === "local" && source.path === mobilePath(),
        ),
    ),
    conflict,
  );
  const result = await install();
  for (let attempt = 0; attempt < 30; attempt++) {
    if (attempt) await delay(400);
    const active = await inspect();
    if (
      active.every(
        (list) =>
          list.length === 1 &&
          list[0].id === pluginID &&
          list[0].state.status === "active" &&
          list[0].source.path === mobilePath(),
      )
    )
      return result;
  }
  throw new Error(
    "OpenCode: Plugin-Dateien vorhanden. Aktivierung im Dienst prüfen.",
  );
}

async function probeSession(client, location, projectID, prepare) {
  const key = testKey(projectID, location.directory);
  const sessionID = "ses_" + key;
  let session;
  try {
    session = await client.session.get({ sessionID });
  } catch (error) {
    if (error._tag !== "SessionNotFoundError" || error.sessionID !== sessionID)
      throw error;
    if (!prepare) return null;
    session = await client.session.create({
      id: sessionID,
      location,
      title,
      agent: "project_setup",
      metadata: { mobileTest: key },
      permissions: testPermissions,
    });
  }
  check(
    session.id === sessionID &&
      session.metadata?.mobileTest === key &&
      !session.metadata.ralph &&
      session.agent === "project_setup" &&
      session.projectID === projectID &&
      session.location.directory === location.directory &&
      !session.parentID &&
      !session.fork &&
      !session.revert &&
      session.time.archived == null,
    "Zuordnung des Mobiltests prüfen.",
  );
  return sessionID;
}

function checkContainer(root) {
  const config = JSON.parse(
    readFileSync(join(root, ".devcontainer/devcontainer.json"), "utf8"),
  );
  check(
    /^\/workspaces\/[A-Za-z0-9._-]+$/.test(root) &&
      realpathSync(root) === root &&
      config.workspaceFolder === root &&
      config.remoteUser === "vscode" &&
      process.platform === "linux" &&
      process.getuid() !== 0 &&
      homedir() === "/home/vscode" &&
      lstatSync(homedir()).uid === process.getuid() &&
      mobilePath() ===
        join(homedir(), ".config/opencode/plugins/project-mobile"),
    "Mobil-Erweiterung nur im eigenen Projekt-Dev-Container installieren.",
  );
}

export async function mobileSetup(root, action, { client, api }, archive) {
  const location = { directory: root };
  const projectID = await api.getProjectId(root);
  const home = (await client.location.get({})).directory;
  const info = git(root, "remote").split("\n").includes("origin")
    ? locate(root)
    : null;
  const run = info && savedRun(info);
  const ralph = run?.channel === "opencode" && run.sessionID ? run : null;
  if (ralph)
    check(
      ralph.worktree === (ralph.epicLifecycle ? root : info.worktree),
      "Zuordnung des Ralph-Arbeitsordners prüfen.",
    );
  const directories = [
    ...new Set([home, root, ...(ralph ? [ralph.worktree] : [])]),
  ];
  const result = {};
  if (action === "install") {
    checkContainer(root);
    result.install = await provision(client, directories, () =>
      installMobile({
        load: archive
          ? () => {
              const stat = lstatSync(archive);
              check(stat.isFile() && stat.size <= 100000, "Mobilpaket prüfen.");
              return readFileSync(archive);
            }
          : undefined,
      }),
    );
  }
  const push = await client.experimental.push.get();
  const status = (directory, sessionID) =>
    phoneStatus(client, directory, sessionID, push);
  for (const dir of directories) {
    const list = await plugins(client, dir);
    if (
      list.length > 1 ||
      list.some(
        (plugin) =>
          plugin.state.status !== "active" ||
          plugin.source.type !== "local" ||
          plugin.source.path !== mobilePath(),
      )
    )
      result.conflict = true;
  }
  result.pushDevices = push.devices.length;
  result.nativeIOS = push.devices.filter(
    (device) => device.platform === "ios",
  ).length;
  result.pushPaused = push.settings.paused;
  result.iphonePlugin = await status(home);
  result.project = await status(root);
  const setup = readNotes(root)?.sessionID;
  result.setup = setup ? await status(root, setup) : "none";
  result.ralph = ralph ? await status(ralph.worktree, ralph.sessionID) : "none";
  const send = action === "test" || action === "repeat";
  if (action === "prepare" || send)
    check(
      !result.conflict &&
        !result.pushPaused &&
        result.iphonePlugin === "ready" &&
        result.project === "ready",
      "Mobil-Erweiterung und Push-Pause prüfen.",
    );
  const sessionID = await probeSession(
    client,
    location,
    projectID,
    action === "prepare",
  );
  if (send)
    check(sessionID, "Mit mobile prepare zuerst den Mobiltest-Chat anlegen.");
  if (sessionID) {
    result.testChat = title;
    result.testRoute = await status(root, sessionID);
    if (send) {
      check(
        ["native", "callback"].includes(result.testRoute),
        "Auf dem iPhone „Always Notify“ für den Mobiltest einschalten.",
      );
      check(
        !(await client.session.active())[sessionID] &&
          !(await client.session.inbox.list({ sessionID })).length,
        "Der Mobiltest-Chat ist noch beschäftigt.",
      );
    }
    if (result.project === "ready" && !result.conflict) {
      const { output } = await client.rpc.call({
        location,
        rpcID: "project.mobile",
        method: "probe",
        input: { sessionID, action: send ? action : "status" },
      });
      result.testCard = output.testCard;
      result.testAlert = output.testAlert;
      result.testImage = output.testImage;
      result.round = output.round;
    }
  }
  return result;
}
