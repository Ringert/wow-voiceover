// A bug's native reopen count and a new implementation of the same ticket
// are independent. The closed PR gives each replacement a stable, unique ref.
const positive = (n) => Number.isSafeInteger(n) && n > 0;

export function epicBranch({ kind, number, cycle = 0, retryOf }) {
  if (
    !["epic", "bug"].includes(kind) ||
    !positive(number) ||
    !(cycle === 0 || (kind === "bug" && positive(cycle))) ||
    !(retryOf === undefined || positive(retryOf))
  )
    throw new Error("Ralph-Arbeitsordner: kein gültiger Epic-Branch.");
  const round = cycle ? `-r${cycle}` : "";
  const suffix = retryOf ? `-retry-${retryOf}` : "";
  return `feature/${kind}-${number}${round}${suffix}`;
}

export function branchItem(branch) {
  const match =
    /^feature\/(epic|bug)-([1-9]\d*)(?:-r([1-9]\d*))?(?:-retry-([1-9]\d*))?$/.exec(
      branch ?? "",
    );
  if (!match || (match[1] === "epic" && match[3])) return null;
  const number = Number(match[2]);
  const cycle = Number(match[3] ?? 0);
  const retryOf = Number(match[4]);
  if (
    !positive(number) ||
    !Number.isSafeInteger(cycle) ||
    (match[4] && !positive(retryOf))
  )
    return null;
  return { kind: match[1], number, cycle, ...(retryOf && { retryOf }) };
}

export function sameTicket(left, right) {
  return (
    left?.kind === right.kind &&
    left.number === right.number &&
    left.cycle === (right.cycle ?? 0)
  );
}
