import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { addAbortSignal } from "node:stream";

export const setupBranch = "setup/projekt";

export const maxPack = 128 * 1024 * 1024;

async function receive(input) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of addAbortSignal(AbortSignal.timeout(60000), input)) {
    bytes += chunk.length;
    if (bytes > maxPack) {
      throw new Error("Git-Paket zu groß.");
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

// The workspace sends only Git objects. Never run its hooks, configuration
// or code. A bare repository and a single non-forced refspec keep the App's
// Contents:write token, which also allows merges, on the controller.
export async function publishBranch({
  repo,
  branch,
  head,
  setupBase,
  input = process.stdin,
  verify,
  token,
}) {
  const setup = branch === setupBranch;
  if (
    !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_-][a-z0-9_.-]*$/.test(repo) ||
    !/^[0-9a-f]{40}$/.test(head) ||
    (setup
      ? typeof setupBase !== "string" || !/^[0-9a-f]{40}$/.test(setupBase)
      : setupBase !== undefined ||
        !/^feature\/epic-[1-9]\d*(?:-r[1-9]\d*)?$/.test(branch) ||
        !verify)
  ) {
    throw new Error("Ungültiges App-Pushziel.");
  }
  const directory = await mkdtemp(join(tmpdir(), "ralph-push-"));
  const url = `https://github.com/${repo}.git`;
  const ref = `refs/heads/${branch}`;
  const env = {
    HOME: directory,
    PATH: "/usr/bin:/bin",
    GIT_ALLOW_PROTOCOL: "https",
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };

  const git = (args, options = {}) =>
    execFileSync(
      "/usr/bin/git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "http.followRedirects=false",
        ...args,
      ],
      {
        cwd: directory,
        env,
        encoding: "utf8",
        timeout: 90000,
        stdio: ["pipe", "pipe", "ignore"],
        ...options,
      },
    ).trim();

  try {
    const pack = await receive(input);
    const basic = Buffer.from("x-access-token:" + (await token())).toString(
      "base64",
    );

    const network = {
      env: {
        ...env,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
        GIT_CONFIG_VALUE_0: "Authorization: Basic " + basic,
      },
    };

    git(["init", "--bare", "--template=", "--object-format=sha1"]);
    git(
      ["fetch", "--no-tags", "--no-recurse-submodules", url, "refs/heads/dev"],
      network,
    );
    const dev = git(["rev-parse", "FETCH_HEAD"]);
    if ((setup && setupBase !== dev) || dev === head) {
      throw new Error();
    }
    git(["index-pack", "--stdin", "--strict", `--max-input-size=${maxPack}`], {
      input: pack,
    });
    git(["merge-base", "--is-ancestor", dev, head]);
    if (
      git(["cat-file", "-t", head]) !== "commit" ||
      (!setup && !(await verify()))
    ) {
      throw new Error();
    }
    if (
      git(["ls-remote", "--exit-code", url, "refs/heads/dev"], network) !==
      `${dev}\trefs/heads/dev`
    ) {
      throw new Error();
    }
    git(
      [
        "push",
        "--no-follow-tags",
        "--no-recurse-submodules",
        url,
        `${head}:${ref}`,
      ],
      network,
    );
    if (
      git(["ls-remote", "--exit-code", url, ref], network) !== `${head}\t${ref}`
    ) {
      throw new Error();
    }

    return head;
  } catch {
    throw new Error(
      "App-Push fehlgeschlagen. Branch und dev-Stand auf GitHub abgleichen.",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
