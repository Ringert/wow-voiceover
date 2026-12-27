import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readlink } from "node:fs/promises";
import path from "node:path";
import { BridgeError, requireValue } from "./contracts.mjs";

export const maxScreenshots = 4;

export const maxImageBytes = 12 * 1024 * 1024;

export const imageSendTimeoutMs = 60000;

const jpeg = Buffer.from([0xff, 0xd8, 0xff]);
const signatures = new Map([
  [".png", Buffer.from("89504e470d0a1a0a", "hex")],
  [".jpg", jpeg],
  [".jpeg", jpeg],
  [".webp", Buffer.from("RIFF")],
]);

const designImage = /^grunddesign-([a-z][a-z0-9-]*)-r([1-9]\d*)-\d+[A-D]\.png$/;

// Penpot and the bridge share one ordering. A missing or transposed preview
// would associate the user's answer with the wrong design.
export function designRound(app, round, count) {
  const prefix = `grunddesign-${app}-r${round}-`;
  const options = Array.from(
    { length: count },
    (_, index) => `${round}${"ABCD"[index]}`,
  );

  return {
    prefix,
    options,
    blockerKey: `grunddesign:${app}:${round}:${count}`,
    screenshots: options.map((option) => `${prefix}${option}.png`),
  };
}

// The same key polls the original delivery even if the source files are gone.
export function screenshotSelection(
  names,
  { message, blockerKey, blocker, decision, suggestion },
) {
  requireValue(
    Array.isArray(names) &&
      names.length > 0 &&
      names.length <= maxScreenshots &&
      new Set(names).size === names.length &&
      names.every(
        (name) =>
          typeof name === "string" &&
          name.length <= 180 &&
          /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(name) &&
          signatures.has(path.extname(name).toLowerCase()),
      ),
    "invalid_screenshot_names",
  );
  // A typo in the key must not turn a round into an ordinary question
  // that the setup chat cannot find on restart.
  if (
    typeof blockerKey === "string" &&
    (blockerKey.startsWith("grunddesign:") ||
      names.some((name) => designImage.test(name)))
  ) {
    const first = designImage.exec(names[0]);
    requireValue(first, "invalid_design_screenshots");
    const [, app, round] = first;
    const expected = designRound(app, round, names.length);
    requireValue(
      blockerKey === expected.blockerKey &&
        expected.screenshots.every((file, i) => file === names[i]),
      "invalid_design_screenshots",
    );
  }

  return {
    key: createHash("sha256")
      .update(JSON.stringify([names, message, blocker, decision, suggestion]))
      .digest("hex"),
    count: names.length,
  };
}

async function readScreenshot(cwd, name, remaining) {
  const file = path.join(cwd, ".local", "screenshots", name);
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );

  try {
    // Check the opened inode, including its parents, before reading any bytes.
    const stat = await handle.stat();
    requireValue(
      stat.isFile() &&
        stat.nlink === 1 &&
        stat.size > 0 &&
        (await readlink(`/proc/self/fd/${handle.fd}`)) === file,
      "unsafe_screenshot",
    );
    requireValue(stat.size <= remaining, "screenshots_too_large");
    const bytes = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(bytes);
    requireValue(bytesRead === stat.size, "screenshot_unavailable");
    const extension = path.extname(name).toLowerCase();
    const signature = signatures.get(extension);
    requireValue(
      bytes.subarray(0, signature.length).equals(signature) &&
        (extension !== ".webp" || bytes.toString("latin1", 8, 12) === "WEBP"),
      "invalid_screenshot",
    );

    return bytes;
  } finally {
    await handle.close();
  }
}

export async function loadScreenshots(cwd, names) {
  // Only the installed bridge reads images. Ralph also imports the service in bare worktrees.
  const { default: sharp } = await import("sharp");
  const images = [];
  let inputBytes = 0;
  let outputBytes = 0;
  for (const name of names) {
    const input = await readScreenshot(
      cwd,
      name,
      maxImageBytes - inputBytes,
    ).catch((error) => {
      if (error instanceof BridgeError) {
        throw error;
      }
      throw new BridgeError("screenshot_unavailable");
    });

    inputBytes += input.length;
    let png;
    try {
      const image = sharp(input, {
        limitInputPixels: 24000000,
        failOn: "warning",
      });

      const { format, pages } = await image.metadata();
      requireValue(
        ["png", "jpeg", "webp"].includes(format) && (pages ?? 1) === 1,
        "invalid_screenshot",
      );
      // Re-encode just the visible image, without filenames, EXIF or other metadata.
      png = await image.autoOrient().png().toBuffer();
    } catch {
      throw new BridgeError("invalid_screenshot");
    }
    outputBytes += png.length;
    requireValue(outputBytes <= maxImageBytes, "screenshots_too_large");
    images.push(png);
  }

  return images;
}
