/**
 * Pure policy for the production dependency audit gate.
 * See docs/DEPENDENCY-SECURITY.md for the documented severity policy.
 */

export const blockingSeverities = ["critical", "high"] as const;
export const maximumExceptionDays = 90;

export type Severity = "info" | "low" | "moderate" | "high" | "critical";

export type Advisory = {
  id: string;
  packageName: string;
  severity: Severity;
  title: string;
  url: string;
  range: string;
};

export type AuditException = {
  id: string;
  package: string;
  reason: string;
  expires: string;
};

export type PolicyResult = {
  blocking: Advisory[];
  excepted: { advisory: Advisory; exception: AuditException }[];
  reported: Advisory[];
  problems: string[];
  unusedExceptions: AuditException[];
};

type AuditVia = {
  source?: number;
  name?: string;
  title?: string;
  url?: string;
  severity?: string;
  range?: string;
};

const severities: readonly string[] = [
  "info",
  "low",
  "moderate",
  "high",
  "critical"
];

function advisoryId(via: AuditVia) {
  const fromUrl = via.url?.match(/GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}/)?.[0];
  return fromUrl ?? (via.source === undefined ? "" : `npm:${via.source}`);
}

/** Extracts unique advisories from `npm audit --json` (lockfile v2/v3 report format). */
export function advisoriesFromReport(report: unknown): Advisory[] {
  if (!report || typeof report !== "object")
    throw new Error("npm audit did not return a JSON object.");
  const { error, vulnerabilities } = report as {
    error?: unknown;
    vulnerabilities?: unknown;
  };
  if (error) throw new Error("npm audit reported an error.");
  if (!vulnerabilities || typeof vulnerabilities !== "object")
    throw new Error("npm audit report has no vulnerabilities section.");

  const found = new Map<string, Advisory>();
  for (const [name, entry] of Object.entries(vulnerabilities)) {
    const via = (entry as { via?: unknown }).via;
    if (!Array.isArray(via))
      throw new Error(`npm audit entry for ${name} has no advisory list.`);
    for (const item of via) {
      if (typeof item === "string") continue; // Propagated from another package's entry.
      const advisory = item as AuditVia;
      const id = advisoryId(advisory);
      const severity = advisory.severity ?? "";
      if (!id || !severities.includes(severity))
        throw new Error(`npm audit entry for ${name} is not recognised.`);
      const packageName = advisory.name ?? name;
      found.set(`${packageName}\u0000${id}`, {
        id,
        packageName,
        severity: severity as Severity,
        title: advisory.title ?? "",
        url: advisory.url ?? "",
        range: advisory.range ?? ""
      });
    }
  }
  return [...found.values()].sort((a, b) =>
    `${a.packageName} ${a.id}`.localeCompare(`${b.packageName} ${b.id}`)
  );
}

function isoDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
    ? undefined
    : date;
}

/** Validates the reviewed exception list. Returns human-readable problems. */
export function exceptionProblems(exceptions: unknown, today: Date): string[] {
  if (!Array.isArray(exceptions))
    return ["The exception file must contain a JSON array."];
  const problems: string[] = [];
  const startOfToday = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate()
  );
  const latest = startOfToday + maximumExceptionDays * 86_400_000;
  exceptions.forEach((value, index) => {
    const label = `Exception ${index + 1}`;
    if (!value || typeof value !== "object") {
      problems.push(`${label} must be an object.`);
      return;
    }
    const entry = value as Partial<Record<keyof AuditException, unknown>>;
    for (const key of ["id", "package", "reason", "expires"] as const)
      if (typeof entry[key] !== "string" || !(entry[key] as string).trim())
        problems.push(`${label} needs a non-empty "${key}".`);
    if (typeof entry.expires !== "string") return;
    const expires = isoDay(entry.expires);
    if (!expires)
      problems.push(`${label} "expires" must be a YYYY-MM-DD date.`);
    else if (expires.getTime() < startOfToday)
      problems.push(
        `${label} (${String(entry.id)}) expired on ${entry.expires}.`
      );
    else if (expires.getTime() > latest)
      problems.push(
        `${label} (${String(entry.id)}) expires more than ${maximumExceptionDays} days ahead.`
      );
  });
  return problems;
}

/** Applies the severity policy: critical and high block unless a valid, unexpired exception matches. */
export function evaluateProductionAudit(
  advisories: Advisory[],
  exceptions: unknown,
  today: Date
): PolicyResult {
  const problems = exceptionProblems(exceptions, today);
  const valid = problems.length ? [] : (exceptions as AuditException[]);
  const used = new Set<AuditException>();
  const result: PolicyResult = {
    blocking: [],
    excepted: [],
    reported: [],
    problems,
    unusedExceptions: []
  };
  for (const advisory of advisories) {
    if (
      !(blockingSeverities as readonly string[]).includes(advisory.severity)
    ) {
      result.reported.push(advisory);
      continue;
    }
    const exception = valid.find(
      (entry) =>
        entry.id === advisory.id && entry.package === advisory.packageName
    );
    if (exception) {
      used.add(exception);
      result.excepted.push({ advisory, exception });
    } else result.blocking.push(advisory);
  }
  result.unusedExceptions = valid.filter((entry) => !used.has(entry));
  return result;
}

export function passes(result: PolicyResult) {
  return result.blocking.length === 0 && result.problems.length === 0;
}
