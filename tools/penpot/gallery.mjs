import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { checkPixels, maxPixels } from "./assets.mjs";
import { projectRoot } from "./root.mjs";

const { strFromU8, unzipSync } = createRequire(
  "/opt/codex-runtime/package.json",
)("fflate");

const root = resolve(projectRoot, "mockups");
const maxFileSize = 32 * 1024 * 1024;
const maxLayerBytes = 128 * 1024 * 1024;
const topic = /^(system|setup|epic-[1-9]\d*|bug-[1-9]\d*|direct)$/;
// Keep paths portable to Windows checkouts.
const slug = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)$)[a-z][a-z0-9-]{0,79}$/;
const filename = "design.penpot";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function directory(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) {
    throw new Error(`Kein eigenständiger Ordner: ${path}`);
  }

  return Boolean(stat);
}

function read(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > maxFileSize) {
    throw new Error(`Eigenständige Datei bis 32 MiB erwartet: ${path}`);
  }

  return readFileSync(path);
}

// Inspect the archive in memory. Never extract paths from a design file.
function layers(source) {
  let remaining = maxLayerBytes;

  return unzipSync(source, {
    filter({ name, originalSize }) {
      const relevant =
        name === "manifest.json" ||
        /^files\/[\da-f-]+\/pages\/[\da-f-]+\/[\da-f-]+\.json$/.test(name);

      if (relevant && (remaining -= originalSize) < 0) {
        throw new Error("Die Ebenen der Penpot-Datei überschreiten 128 MiB.");
      }

      return relevant;
    },
  });
}

// Use the saved file's top-level boards across all pages, independent of
// the editor's current page and selection.
function boards(source) {
  const files = layers(source);
  const manifest =
    files["manifest.json"] && JSON.parse(strFromU8(files["manifest.json"]));

  if (
    manifest?.type !== "penpot/export-files" ||
    manifest.files?.length !== 1
  ) {
    throw new Error("Ein Penpot-v3-Export pro App erforderlich.");
  }

  const screens = new Map();
  for (const [path, bytes] of Object.entries(files)) {
    if (!path.startsWith(`files/${manifest.files[0].id}/pages/`)) {
      continue;
    }

    const shape = JSON.parse(strFromU8(bytes));
    if (shape.type !== "frame") {
      continue;
    }

    const [group, name, extra] = shape.name
      .split("/")
      .map((part) => part.trim());

    // The .penpot archive also contains boards omitted from the PNG gallery.
    if (group.toLowerCase() === "vorschlag" && name !== undefined) {
      throw new Error(
        "Vor dem Speichern die gewählte Variante übernehmen und alle Vorschlagsboards aus der App-Datei entfernen.",
      );
    }
    if (
      shape.parentId !== "00000000-0000-0000-0000-000000000000" ||
      !topic.test(group)
    ) {
      continue;
    }

    const file = `${group}/${name}.png`;
    if (
      !name ||
      !slug.test(name) ||
      extra !== undefined ||
      screens.has(file) ||
      !/^[\da-f-]{36}$/.test(shape.id)
    ) {
      throw new Error(
        `Board eindeutig nach dem Schema <gruppe> / <bildschirmkürzel> benennen: ${shape.name}`,
      );
    }
    if (
      ![shape.width, shape.height].every(
        (value) => Number.isInteger(value) && value > 0,
      )
    ) {
      throw new Error(`${file}: Ganzzahlige positive Boardgröße erforderlich.`);
    }

    // Reject oversized boards before Chromium allocates a canvas for them.
    if (shape.width * shape.height > maxPixels) {
      throw new Error(`${file}: Boardgröße auf 24 Megapixel begrenzen.`);
    }

    screens.set(file, shape);
  }
  if (!screens.size) {
    throw new Error(
      "Kein oberstes Board mit dem Namen <gruppe> / <bildschirmkürzel> gefunden.",
    );
  }

  return screens;
}

function sectionTitle(group) {
  if (group === "system") {
    return "Designsystem";
  }
  if (group === "setup") {
    return "Grunddesign";
  }
  if (group === "direct") {
    return "Direktauftrag";
  }

  return group[0].toUpperCase() + group.slice(1).replace("-", " ");
}

function screenTitle(file) {
  const [, name] = file.slice(0, -4).split("/");

  return (name[0].toUpperCase() + name.slice(1).replaceAll("-", " "))
    .replace(/ desktop$/, " · Desktop")
    .replace(/ mobil$/, " · Mobil");
}

function imageHash(file, board, image) {
  if (
    image.length < 45 ||
    image.toString("hex", 0, 8) !== "89504e470d0a1a0a" ||
    image.toString("hex", image.length - 12) !== "0000000049454e44ae426082" ||
    image.readUInt32BE(16) !== board.width ||
    image.readUInt32BE(20) !== board.height
  ) {
    throw new Error(`${file}: Ungültiges PNG oder abweichende Boardgröße.`);
  }

  return hash(image);
}

function gallery(app, source, screens, getImage) {
  const images = new Map();
  const { compare } = new Intl.Collator("en", { numeric: true });
  const view = (path) => path.replace(/(?:-(?:desktop|mobil))?\.png$/, "");
  const paths = [...screens.keys()].sort(
    (a, b) => compare(view(a), view(b)) || compare(a, b),
  );

  const groups = [...new Set(paths.map((file) => file.split("/")[0]))];
  const links = groups.map((group) => {
    const title = sectionTitle(group);

    return `[${title}](#${title.toLowerCase().replace(" ", "-")})`;
  });

  const lines = [
    `# ${app} · Entwürfe`,
    "",
    "[Penpot-Datei](design.penpot) · [Bearbeiten und prüfen](../../wiki/standards/penpot.md)",
    "",
    links.join(" · "),
    "",
    `<!-- SHA-256 ${hash(source)} -->`,
    "",
  ];

  let section;
  for (const file of paths) {
    const [group] = file.split("/");
    if (group !== section) {
      section = group;
      lines.push(`## ${sectionTitle(group)}`, "");
    }

    const label = screenTitle(file);
    const board = screens.get(file);
    const digest = imageHash(file, board, getImage(file));
    images.set(file, digest);
    lines.push(
      `### ${label} · ${board.width} × ${board.height}`,
      "",
      `![${label}](${file})`,
      "",
      `<!-- SHA-256 ${digest} -->`,
      "",
    );
  }

  return { content: lines.join("\n"), images };
}

// A hard kill between renames can leave the only copy of an earlier
// gallery under previous/. Never mistake it for a brand new app.
export function checkStaging() {
  if (!directory(root)) {
    throw new Error("Ordner mockups/ fehlt im Checkout.");
  }
  const pending = readdirSync(root).find((name) => name.startsWith(".penpot-"));
  if (pending) {
    throw new Error(
      `Unvollständiger Export unter mockups/${pending}. Vor erneutem Öffnen previous/ und next/ prüfen.`,
    );
  }
}

export function snapshot(app) {
  if (typeof app !== "string" || !slug.test(app) || !directory(root)) {
    throw new Error("Gültiges App-Kürzel unter mockups/ angeben.");
  }

  const dir = resolve(root, app);
  if (!directory(dir)) {
    return { dir, base: "empty", screens: [], images: new Map() };
  }

  const source = read(resolve(dir, filename));
  const screens = boards(source);
  const expected = new Set([filename, "README.md", ...screens.keys()]);
  for (const entry of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    const parent = entry.parentPath;
    if (entry.isDirectory() && parent === dir && topic.test(entry.name)) {
      continue;
    }
    const name = resolve(parent, entry.name).slice(dir.length + 1);
    if (!entry.isFile() || !expected.has(name)) {
      throw new Error(`Unerwarteter Eintrag unter mockups/${app}: ${name}`);
    }
  }

  const { content, images } = gallery(app, source, screens, (file) =>
    read(resolve(dir, file)),
  );

  if (read(resolve(dir, "README.md")).toString() !== content) {
    throw new Error(
      `Die Galerie von ${app} passt nicht zu Quelle und Bildern. Git-Stand prüfen.`,
    );
  }

  return {
    dir,
    source,
    base: hash(content),
    images,
    screens: [...images.keys()],
  };
}

export function checkGroup(screens, group) {
  if (
    typeof group !== "string" ||
    !topic.test(group) ||
    !screens.some((path) => path.startsWith(`${group}/`))
  ) {
    throw new Error(
      `Kein Board für ${group} im Export. Namen und Speicherstand prüfen.`,
    );
  }
}

function checkBase(app, base) {
  const current = snapshot(app);
  if (current.base !== base) {
    throw new Error(
      "Mockups wurden zwischenzeitlich geändert. Vor dem Export abgleichen.",
    );
  }

  return current;
}

function replace(current, next, previous) {
  if (current.source) {
    renameSync(current.dir, previous);
  }
  try {
    renameSync(next, current.dir);
  } catch (error) {
    if (current.source) {
      renameSync(previous, current.dir);
    }
    throw error;
  }
  rmSync(previous, { recursive: true, force: true });
}

export async function publish({
  app,
  base,
  source,
  group,
  remove = [],
  render,
  verify,
}) {
  if (source.length > maxFileSize) {
    throw new Error(
      "Die Penpot-Datei überschreitet 32 MiB. Eingebettete Medien verkleinern.",
    );
  }

  const original = checkBase(app, base);
  const screens = boards(source);
  checkGroup([...screens.keys()], group);
  const removed = original.screens.filter((file) => !screens.has(file));
  if (
    !Array.isArray(remove) ||
    removed.length !== remove.length ||
    removed.some((file) => !remove.includes(file))
  ) {
    throw new Error(
      `Wegfallende Vorschauen prüfen. Nur bei gewollter Änderung save mit remove: ${JSON.stringify(removed)} aufrufen.`,
    );
  }

  const staging = mkdtempSync(resolve(root, `.penpot-${app}-`));
  const next = resolve(staging, "next");
  const previous = resolve(staging, "previous");

  try {
    mkdirSync(next);
    writeFileSync(resolve(next, filename), source);
    for (const [file, { id }] of screens) {
      const image = await render(id);
      if (image.length > maxFileSize) {
        throw new Error(`${file}: PNG überschreitet 32 MiB.`);
      }
      await checkPixels(file, image);
      mkdirSync(dirname(resolve(next, file)), { recursive: true });
      writeFileSync(resolve(next, file), image);
    }
    const { content, images } = gallery(app, source, screens, (file) =>
      read(resolve(next, file)),
    );

    writeFileSync(resolve(next, "README.md"), content);

    // Rendering an app takes time. Recheck both the editor and the checkout
    // immediately before moving the complete, verified folder into place.
    await verify();
    replace(checkBase(app, base), next, previous);
    const paths = [...images.keys()];
    const changed = paths.filter(
      (file) => images.get(file) !== original.images.get(file),
    );

    return { base: hash(content), screens: paths, changed, removed };
  } finally {
    if (!directory(previous)) {
      rmSync(staging, { recursive: true, force: true });
    }
  }
}

export async function checkGallery(app) {
  const { dir, source, screens } = snapshot(app);
  if (!source) {
    throw new Error(`Keine Galerie unter mockups/${app}.`);
  }
  checkGroup(screens, "system");
  for (const file of screens) {
    await checkPixels(file, read(resolve(dir, file)));
  }

  return { screens, digest: hash(source) };
}

if (import.meta.main) {
  checkStaging();
  const apps = process.argv.slice(2);
  if (!apps.length) {
    apps.push(...readdirSync(root).filter((entry) => entry !== "README.md"));
  }

  for (const app of apps) {
    const { screens, digest } = await checkGallery(app);
    console.log(`mockups/${app}: ${screens.length} PNGs, Quelle ${digest}`);
  }
}
