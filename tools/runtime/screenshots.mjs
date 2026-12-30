import { requireValue } from "./contracts.mjs";

export const maxScreenshots = 4;

export const maxImageBytes = 12 * 1024 * 1024;

const designImage = /^grunddesign-([a-z][a-z0-9-]*)-r([1-9]\d*)-\d+[A-D]\.png$/;

// A transposed preview would associate the answer with the wrong design.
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

export function screenshotSelection(names, { blockerKey }) {
  requireValue(
    Array.isArray(names) &&
      names.length > 0 &&
      names.length <= maxScreenshots &&
      names.every((name) => typeof name === "string" && name.length <= 180),
    "invalid_screenshot_names",
  );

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
