import { constants } from "node:fs";
import { open, readlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { projectRoot } from "./root.mjs";

const require = createRequire("/opt/codex-runtime/package.json");
const directory = resolve(projectRoot, ".local/penpot-assets");

export const maxPixels = 24_000_000;

const limits = { limitInputPixels: maxPixels, failOn: "warning" };
// Leave space for base64 and the call envelope in the MCP server's 10 MiB body.
const maxBytes = 6 * 1024 * 1024;

// Older template images can list the MCP tools but cannot validate images.
// Check on first use, before starting Docker or accepting design changes.
export function requireSharp() {
  try {
    return require("sharp");
  } catch {
    throw new Error(
      "Bildprüfung mit sharp fehlt. Aktuelle Vorlage mit „Dev Containers: Rebuild Container“ neu bauen.",
    );
  }
}

// Decode all rows before publishing. A truncated image may still have the
// right signature and dimensions. Keep the original bytes for Git.
export async function checkPixels(file, bytes) {
  const sharp = requireSharp();
  try {
    await sharp(bytes, limits).resize(1, 1, { fit: "fill" }).toBuffer();
  } catch {
    throw new Error(`${file}: PNG beschädigt oder größer als 24 Megapixel.`);
  }
}

async function selectedImage(file) {
  if (
    typeof file !== "string" ||
    !/^[\p{L}\d][\p{L}\d_. -]{0,155}\.(png|jpe?g|webp)$/iu.test(file)
  ) {
    throw new Error("Nur einen Bildnamen aus .local/penpot-assets/ angeben.");
  }

  const path = resolve(directory, file);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );

  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > maxBytes ||
      (await readlink(`/proc/self/fd/${handle.fd}`)) !== path
    ) {
      throw new Error(
        "Eigenständiges Bild bis 6 MiB in .local/penpot-assets/ erwartet.",
      );
    }

    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

// Pass only the selected pixels to the plugin, without EXIF, the source
// filename, or a project mount in the MCP container.
export async function importCode(file) {
  const input = await selectedImage(file);
  const sharp = requireSharp();
  const image = sharp(input, limits);
  const { format, pages } = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(format) || (pages ?? 1) !== 1) {
    throw new Error("Ein einzelnes PNG-, JPEG- oder WebP-Bild verwenden.");
  }

  const png = await image.autoOrient().png().toBuffer();
  if (png.length > maxBytes) {
    throw new Error(
      "Bild vor dem Einbetten verkleinern. Als PNG sind bis 6 MiB möglich.",
    );
  }

  return `const image = await penpotUtils.importImage("${png.toString("base64")}", "image/png", "Bild.png");
return { shapeId: image.id, width: image.width, height: image.height };`;
}
