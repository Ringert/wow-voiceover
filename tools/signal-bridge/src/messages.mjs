// Shorten informational labels only. Questions and choices must remain complete.
export function shortLabel(value, limit = 180) {
  const line = value.replace(/\s+/gu, " ").trim();
  if (line.length <= limit) {
    return line;
  }
  const prefix = line.slice(0, limit - 1);
  const wordEnd = prefix.lastIndexOf(" ");

  return `${wordEnd > limit / 2 ? prefix.slice(0, wordEnd) : prefix}…`;
}

export function paragraphs(...parts) {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
}
