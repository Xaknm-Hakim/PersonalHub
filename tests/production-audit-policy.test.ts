import { describe, expect, it } from "vitest";

import {
  advisoriesFromReport,
  evaluateProductionAudit,
  exceptionProblems,
  passes
} from "@/scripts/production-audit-policy";

const today = new Date("2026-12-04T12:00:00Z");

function report(
  entries: Record<string, { severity: string; via: unknown[] }>
): unknown {
  return { auditReportVersion: 2, vulnerabilities: entries };
}

function via(name: string, ghsa: string, severity: string) {
  return {
    source: 1,
    name,
    title: `${name} advisory`,
    url: `https://github.com/advisories/${ghsa}`,
    severity,
    range: "<2.0.0"
  };
}

const critical = via("next", "GHSA-vcvr-r3jv-pc5j", "critical");
const high = via("zod", "GHSA-mrhx-c7xc-m3w5", "high");
const moderate = via("postcss", "GHSA-rj75-hqrm-r3gf", "moderate");

describe("production audit policy", () => {
  it("passes a clean report", () => {
    const result = evaluateProductionAudit(
      advisoriesFromReport(report({})),
      [],
      today
    );
    expect(passes(result)).toBe(true);
  });

  it("blocks critical and high advisories and only reports moderate ones", () => {
    const advisories = advisoriesFromReport(
      report({
        next: { severity: "critical", via: [critical] },
        zod: { severity: "high", via: [high] },
        postcss: { severity: "moderate", via: [moderate] },
        parent: { severity: "critical", via: ["next"] }
      })
    );
    expect(advisories).toHaveLength(3);
    const result = evaluateProductionAudit(advisories, [], today);
    expect(result.blocking.map((advisory) => advisory.packageName)).toEqual([
      "next",
      "zod"
    ]);
    expect(result.reported.map((advisory) => advisory.packageName)).toEqual([
      "postcss"
    ]);
    expect(passes(result)).toBe(false);
  });

  it("accepts a matching unexpired exception for the same package and advisory", () => {
    const advisories = advisoriesFromReport(
      report({ zod: { severity: "high", via: [high] } })
    );
    const exception = {
      id: "GHSA-mrhx-c7xc-m3w5",
      package: "zod",
      reason: "Reviewed.",
      expires: "2026-12-04"
    };
    const result = evaluateProductionAudit(advisories, [exception], today);
    expect(result.excepted).toHaveLength(1);
    expect(passes(result)).toBe(true);
    expect(
      passes(
        evaluateProductionAudit(
          advisories,
          [{ ...exception, package: "other" }],
          today
        )
      )
    ).toBe(false);
  });

  it("rejects expired, far-future, malformed and incomplete exceptions", () => {
    const base = { id: "GHSA-x", package: "zod", reason: "r" };
    expect(
      exceptionProblems([{ ...base, expires: "2026-12-03" }], today)
    ).toHaveLength(1);
    expect(
      exceptionProblems([{ ...base, expires: "2027-03-05" }], today)
    ).toHaveLength(1);
    expect(
      exceptionProblems([{ ...base, expires: "2027-03-04" }], today)
    ).toEqual([]);
    expect(
      exceptionProblems([{ ...base, expires: "2027-02-30" }], today)
    ).toHaveLength(1);
    expect(
      exceptionProblems(
        [{ ...base, reason: " ", expires: "2027-01-01" }],
        today
      )
    ).toHaveLength(1);
    expect(exceptionProblems({}, today)).toHaveLength(1);
  });

  it("fails closed when any exception is invalid", () => {
    const advisories = advisoriesFromReport(
      report({ zod: { severity: "high", via: [high] } })
    );
    const result = evaluateProductionAudit(
      advisories,
      [
        {
          id: "GHSA-mrhx-c7xc-m3w5",
          package: "zod",
          reason: "r",
          expires: "2027-01-01"
        },
        { id: "GHSA-y", package: "a", reason: "r", expires: "2020-01-01" }
      ],
      today
    );
    expect(result.excepted).toEqual([]);
    expect(passes(result)).toBe(false);
  });

  it("reports exceptions that no longer match an advisory", () => {
    const exception = {
      id: "GHSA-mrhx-c7xc-m3w5",
      package: "zod",
      reason: "r",
      expires: "2027-01-01"
    };
    const result = evaluateProductionAudit([], [exception], today);
    expect(result.unusedExceptions).toEqual([exception]);
    expect(passes(result)).toBe(true);
  });

  it("rejects audit errors and unrecognised output", () => {
    expect(() =>
      advisoriesFromReport({ error: { code: "ENOTFOUND" } })
    ).toThrow();
    expect(() => advisoriesFromReport("oops")).toThrow();
    expect(() => advisoriesFromReport({})).toThrow();
    expect(() =>
      advisoriesFromReport(
        report({
          x: { severity: "high", via: [{ name: "x", severity: "bad" }] }
        })
      )
    ).toThrow();
  });
});
