/**
 * CI gate: audits production dependencies from package-lock.json and applies
 * the severity policy in docs/DEPENDENCY-SECURITY.md. Fails closed when the
 * audit cannot run or its output cannot be read.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  advisoriesFromReport,
  evaluateProductionAudit,
  passes,
  type Advisory
} from "./production-audit-policy";

const exceptionFile = resolve(
  process.cwd(),
  "security/production-audit-exceptions.json"
);

function line(advisory: Advisory) {
  return `  ${advisory.severity.padEnd(8)} ${advisory.packageName} ${advisory.range} ${advisory.id} ${advisory.title}`;
}

function main() {
  const audit = spawnSync(
    "npm",
    ["audit", "--omit=dev", "--json", "--audit-level=none"],
    { cwd: process.cwd(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  if (audit.error) throw audit.error;
  let report: unknown;
  try {
    report = JSON.parse(audit.stdout);
  } catch {
    throw new Error(
      `npm audit output was not JSON (exit ${audit.status}). ${audit.stderr.trim()}`
    );
  }
  const advisories = advisoriesFromReport(report);
  const exceptions = JSON.parse(readFileSync(exceptionFile, "utf8")) as unknown;
  const result = evaluateProductionAudit(advisories, exceptions, new Date());

  console.log(
    `Production dependency audit: ${advisories.length} advisories (blocking: critical, high).`
  );
  if (result.blocking.length) {
    console.log("Blocking advisories:");
    result.blocking.forEach((advisory) => console.log(line(advisory)));
  }
  if (result.excepted.length) {
    console.log("Accepted by a reviewed exception:");
    result.excepted.forEach(({ advisory, exception }) =>
      console.log(`${line(advisory)} (until ${exception.expires})`)
    );
  }
  if (result.reported.length) {
    console.log("Reported, not blocking:");
    result.reported.forEach((advisory) => console.log(line(advisory)));
  }
  result.unusedExceptions.forEach((entry) =>
    console.log(
      `Warning: exception ${entry.id} for ${entry.package} no longer matches an advisory; remove it.`
    )
  );
  result.problems.forEach((problem) =>
    console.log(`Exception file: ${problem}`)
  );

  if (!passes(result)) {
    console.error("Production dependency audit failed.");
    process.exit(1);
  }
  console.log("Production dependency audit passed.");
}

try {
  main();
} catch (error) {
  console.error(
    `Production dependency audit could not complete: ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
