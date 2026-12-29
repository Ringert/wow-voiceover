import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  designRound,
  maxImageBytes,
  maxScreenshots,
  screenshotSelection,
} from "../runtime/screenshots.mjs";
import { maxPixels, requireSharp } from "./assets.mjs";

const root = resolve(import.meta.dirname, "../..");
const boardId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
const positive = (value) => Number.isSafeInteger(value) && value > 0;

function screenshotDirectory() {
  let directory = root;
  for (const part of [".local", "screenshots"]) {
    directory = join(directory, part);
    if (!lstatSync(directory, { throwIfNoEntry: false })) {
      mkdirSync(directory, { mode: 0o700 });
    }
    if (!lstatSync(directory).isDirectory()) {
      throw new Error(
        "Für die Vorschau werden eigene Ordner unter .local/screenshots/ benötigt.",
      );
    }
  }

  return directory;
}

function stage({ prefix, screenshots, blockerKey }, images) {
  screenshotSelection(screenshots, { blockerKey });
  const directory = screenshotDirectory();
  // App names can themselves contain "-r1-". Match the entire part before
  // the option, even if an earlier export left only its last image.
  if (
    readdirSync(directory).some(
      (name) => name.slice(0, name.lastIndexOf("-") + 1) === prefix,
    )
  ) {
    throw new Error(
      "Bilder dieser Runde liegen bereits vor. Bestehende Frage prüfen und für neue Bilder die nächste Runde verwenden.",
    );
  }
  const created = [];
  try {
    for (const [index, name] of screenshots.entries()) {
      const path = join(directory, name);
      execFileSync("git", ["check-ignore", "-q", "--", path], {
        cwd: root,
        stdio: "ignore",
      });
      writeFileSync(path, images[index], { flag: "wx", mode: 0o600 });
      created.push(path);
    }
  } catch (error) {
    for (const path of created) {
      unlinkSync(path);
    }
    throw new Error(
      "Vorschauen nur unter ignorierten, freien Dateinamen ablegen. Git- und Schreibzugriff prüfen.",
      { cause: error },
    );
  }
}

async function preview(bytes) {
  const sharp = requireSharp();
  const image = sharp(bytes, {
    limitInputPixels: maxPixels,
    failOn: "warning",
  });
  const { format, pages } = await image.metadata();
  if (format !== "png" || (pages ?? 1) !== 1) {
    throw new Error("Für jeden Vorschlag ein einzelnes PNG exportieren.");
  }

  return image.png().toBuffer();
}

export async function prepareRound(
  { round, boards },
  { app, inspect, render, verify },
) {
  if (!positive(round)) {
    throw new Error("Runde als positive ganze Zahl angeben.");
  }
  if (
    !Array.isArray(boards) ||
    !boards.length ||
    boards.length > maxScreenshots ||
    new Set(boards).size !== boards.length ||
    !boards.every((id) => typeof id === "string" && boardId.test(id))
  ) {
    throw new Error(
      `Ein bis ${maxScreenshots} verschiedene Vorschlagsboards per UUID angeben.`,
    );
  }

  const selection = designRound(app, round, boards.length);
  const proposals = await inspect(boards);
  const choices = boards.map((id, index) => {
    const board = proposals.find((entry) => entry.id === id);
    const title = /^vorschlag\s*\/\s*(.+)$/u.exec(board?.name)?.[1].trim();
    if (!title) {
      throw new Error(`Oberstes Board „vorschlag / Kurzname“ erwartet: ${id}`);
    }
    if (
      !positive(board.width) ||
      !positive(board.height) ||
      board.width * board.height > maxPixels
    ) {
      throw new Error(`Für ${title} ganze Pixelmaße bis 24 Megapixel wählen.`);
    }

    return { option: selection.options[index], id, title };
  });

  const images = [];
  let remaining = maxImageBytes;
  for (const id of boards) {
    const image = await preview(await render(id));
    remaining -= image.length;
    if (remaining < 0) {
      throw new Error(
        "Für OpenCode kleinere Vorschauen erstellen. Zusammen sind bis 12 MiB möglich.",
      );
    }
    images.push(image);
  }

  await verify();
  stage(selection, images);

  return {
    blockerKey: selection.blockerKey,
    choices,
    screenshots: selection.screenshots,
    sha256: images.map((image) =>
      createHash("sha256").update(image).digest("hex"),
    ),
  };
}
