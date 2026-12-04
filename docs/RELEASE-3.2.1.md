# Release 3.2.1 checklist

Status: prepared, **not released**. This document performs nothing. Merging, tagging, publishing and deploying each need separate owner authorisation.

## Recorded production identities

| Role                                                                           | SHA                                        | Index digest                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------- |
| **Current production.** This is the immediate rollback target until promotion. | `6a221dab6509eb13a93def9ed754cb25d207ba07` | `sha256:612d2f695ca47173e4d01692c66b18a0d9f22156096cf53a9ed13faa3a8c4f3a` |
| Previous retained release, historical only.                                    | `ed8788a3a0d185a1a82f78797756f674cdf00a4c` | `sha256:c75d4dc28177784e52b7861c346f1d853929f1e1f6dc0bd3b6b938a5a15994b7` |

Re-verify both against the host and registry before promotion. If production is no longer `6a221da`, update this table first, because the rollback target changes with it.

## Approved PR heads

Merge only if the PR head equals the pinned SHA. Any other head needs a fresh review and an edit to this table.

| PR  | Content                                     | Approved head (full SHA)                                             |
| --- | ------------------------------------------- | -------------------------------------------------------------------- |
| #10 | Publication-only releases, manual promotion | `37fa4b648da2afd5c6aa8ff9bdaa396a0256514c`                           |
| #6  | Deploy disk-full hardening                  | `9b2bdd42793f40f97e8af048885de91468445404`                           |
| #7  | Next.js 16.4.6 and production audit gate    | `3c357e5716aec440327377e7d787e533e6e68e79`                           |
| #8  | Dev dependency refresh                      | `62edd9aa772b88e75ffc53e91d053a9bad7c379d`                           |
| #9  | Vitest 5                                    | `ccdeec019fdd20fd618ff9030cf358d82df1f5d5`                           |
| #1  | Login throttle fix                          | `fa59f3116c32aa746c568e3d64a04d25bddd91bb`                           |
| #4  | Reliability and ops logging                 | `d2c8ad214d8ada751e2fac0d800938dc28d1b5aa`                           |
| #2  | Read-only projects and activity API         | `bc469ee5a90cd386e518746259b56e76dd1c5cfd`                           |
| #3  | Read-only MCP adapter                       | `2e8631e09aef2ed14e66412951bbaa206a8854ac`                           |
| #5  | Task filter persistence                     | `17ae3a0787c58bc2b14a660a32e4a1ea907ff247`                           |
| #11 | Release metadata and this document          | the head recorded in the PR at merge time; it must be the last merge |

PR #3's difference from the earlier reviewed implementation is limited to MCP CI and documentation; both workflows pass.

PR #12 is v3.3.0 work. It is not part of this release, and its database migration must not be merged or promoted with it. No PR in this set contains a migration.

## Merge order

#10, #6, #7, #8, #9, #1, #4, #2, #3, #5, #11.

A combined merge of #1–#10 onto main `019d00f` completes without conflicts (checked 2026-12-04). Overlapping files (`docs/CI-CD.md`, `deploy-production.yml`, `ci.yml`, `package-lock.json`) auto-merge.

## A. Pre-merge checks (integration)

1. [ ] **Branch protection on `main` is enabled** before the first merge: required status checks, no force-push, no deletion. As of 2026-12-04 `main` is not protected.
2. [ ] **Automatic production release is disabled throughout integration.** Keep the owner's manual GitHub disablement in place until #10 is merged and its publication-only behaviour is confirmed. Do not re-enable it.
3. [ ] Every PR head equals the pinned SHA above, CI is green on that head, and no unresolved review thread remains.
4. [ ] Merge one PR at a time, in order. After each, confirm CI is green on the `main` push before the next merge.
5. [ ] After #10, merges to `main` publish an image but never deploy. Intermediate publications are not required, not verified individually and not promoted.
6. [ ] After #11 is merged, confirm `main` contains all eleven pinned heads and build the final reviewed `main` SHA.
7. [ ] The accepted `zod` audit exception (below) is the only exception in `security/production-audit-exceptions.json`, and the audit gate is green.

### Accepted audit exception

`GHSA-mrhx-c7xc-m3w5` (`zod`) is accepted until **2027-01-31**. The fix exists only in zod 4, which is a breaking migration. Mitigations: API JSON bodies are capped at 64 KiB (`lib/http.ts`), Server Actions at 64 KB (`next.config.ts`), and `/api/v1` requires a bearer token. The audit gate fails after the expiry date, so the zod 4 migration must be done or the exception re-approved before then.

## B. Pre-promotion operational prerequisites

Nothing here is done by merging. All of it must be complete before the promotion dispatch.

1. [ ] **Ansible, scoped and in `--check` mode first.** Review the diff of the deploy helper and backup unit changes from #6, then apply only with authorisation.
2. [ ] **A fresh, verified backup is taken immediately before promotion.** A backup that merely exists, or is up to 8 days old, is not enough for this step. Verify it by restore check.
3. [ ] **Rollback target confirmed:** current production `6a221da` (see the table). `ed8788a` is a historical fallback only.
4. [ ] **PR #1 Cloudflare proxy verification.** The login throttle uses the right-most `X-Forwarded-For` value, or the header named by `PERSONALHUB_CLIENT_IP_HEADER` (for example `cf-connecting-ip`). Confirm the `login_client_ip` log event shows the real client address through Cloudflare. Keep a signed-in fallback session open. If the address is wrong, every client shares one throttle bucket and the owner can be locked out.
5. [ ] The final reviewed `main` SHA is published and verified as an image (publication workflow is green for that exact SHA).

## C. Promotion

1. [ ] Manual `workflow_dispatch` of `deploy-production` with `promotion=current-main`, once, for the final reviewed `main` SHA. The SHA must still equal the `main` head, otherwise the workflow refuses.
2. [ ] Smoke test: sign in, health endpoint, task create and edit, filters persist, `/api/v1/today`.
3. [ ] Confirm the `login_client_ip` event on the live build.

## Rollback

Application rollback is **not database restoration**. A rollback dispatches the previous application image only: `deploy-production` with `promotion=rollback` and the recorded current-production SHA (`6a221da`), followed by a revert PR for the offending change. No PR in this set includes a migration, so no schema change needs reversing. Restoring the database from backup is a separate, deliberate recovery action that discards data written since the backup; do not use it for an application rollback.

## After promotion (only when authorised)

- [ ] Tag `v3.2.1` on the promoted `main` SHA.
- [ ] Record the promoted SHA and digest as the new current production, and move `6a221da` to the previous-release row.
