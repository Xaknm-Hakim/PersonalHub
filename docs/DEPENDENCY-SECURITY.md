# Dependency security policy

## Production dependency gate

CI runs `npm run audit:production` (`scripts/audit-production.ts`) immediately after `npm ci` in the **Application gates** job. It runs `npm audit --omit=dev` against `package-lock.json`, so it covers exactly the packages installed in the runtime image (`dependencies` and their transitive and optional dependencies, including Sharp's platform binaries).

Severity policy for production dependencies:

| Severity | Effect                                                                        |
| -------- | ----------------------------------------------------------------------------- |
| Critical | Blocks CI unless a reviewed, unexpired exception matches the advisory.        |
| High     | Blocks CI unless a reviewed, unexpired exception matches the advisory.        |
| Moderate | Printed in the CI log; does not block. Review during routine dependency work. |
| Low/info | Printed in the CI log; does not block.                                        |

The gate fails closed: if `npm audit` cannot reach the registry, returns an error, or produces output the script does not recognise, the job fails. Because every release is gated on a green `main` CI run, a blocking advisory also stops automatic production releases until it is fixed or an exception is reviewed.

Development dependencies (`devDependencies`, the test and lint toolchain) are not part of this gate; they never ship in the runtime image. Review them with a full `npm audit` when changing the toolchain, and keep those migrations in separate changes from production security patches. The MCP adapter under `integrations/mcp` has its own lockfile and is not covered by this gate.

## Exceptions

Exceptions live in `security/production-audit-exceptions.json`. Each entry needs:

- `id`: the GitHub advisory id (`GHSA-…`) as reported by `npm audit`;
- `package`: the affected package name;
- `reason`: why the advisory is not exploitable here or why the fix must wait, and where the fix is tracked;
- `expires`: a `YYYY-MM-DD` date no more than 90 days ahead.

An exception matches only the same advisory in the same package. An expired, malformed or over-long exception fails the gate, so exceptions must be renewed deliberately. An exception that no longer matches any advisory produces a warning; remove it.

Adding or renewing an exception is a security decision and needs the owner's review in the pull request that adds it.

## Current exceptions

- `GHSA-mrhx-c7xc-m3w5` in `zod` 3.x (high, memory exhaustion while validating oversized constrained collections). The only fixed release is zod 4, a breaking migration that is tracked separately. Exposure is limited because request bodies are capped before validation (64 KiB for `/api/v1` JSON in `lib/http.ts`, 64 KB for Server Actions in `next.config.ts`) and the API requires a bearer token. Expires 2027-01-31.
