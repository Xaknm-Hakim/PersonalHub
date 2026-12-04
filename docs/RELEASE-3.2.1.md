# Release 3.2.1 checklist

Status: prepared, **not released**. Nothing in this checklist is performed by the release-prep PR. Merging, tagging, publishing and deploying each need separate owner authorisation.

Previous release (rollback target): `ed8788a` and its image digest. Record the digest here before the first merge: `sha256:________`.

Note on the state of production: the last successful release was believed to be `6a221da`; the 2026-10-12 release of `019d00f` failed. Confirm the actual host state before step 1.

## PR set and approved heads

| PR  | Content                                                  | Approved head                                   |
| --- | -------------------------------------------------------- | ----------------------------------------------- |
| #1  | Login throttle fix                                       | current head                                    |
| #2  | Read-only projects/activity API, pagination              | current head                                    |
| #3  | Read-only MCP adapter                                    | current head                                    |
| #4  | Reliability and ops logging                              | current head                                    |
| #5  | Task filter persistence                                  | `17ae3a0` or later                              |
| #6  | Deploy disk-full hardening                               | `9b2bdd42793f40f97e8af048885de91468445404` (GO) |
| #7  | Next.js 16.4.6, audit gate (zod exception to 2027-01-31) | current head                                    |
| #8  | Dev dependency refresh                                   | current head                                    |
| #9  | Vitest 5                                                 | current head                                    |
| #10 | Publication-only releases                                | `37fa4b6` (GO)                                  |

Re-check each head against the approved value before merging. A changed head needs fresh review.

A combined merge of #1–#10 into `main` (`019d00f`) completes without conflicts (checked 2026-12-04). Overlapping files (`docs/CI-CD.md`, `deploy-production.yml`, `ci.yml`, `package-lock.json`) auto-merge.

## Prerequisites (before any merge)

1. [ ] **Ansible, check mode first.** Run the scoped install of the deploy helper and the backup unit with `--check`, review the diff, then apply only when authorised.
2. [ ] **Verified backup no older than 8 days.** Confirm by restore verification, not only file existence.
3. [ ] **Previous release recorded:** `ed8788a` and its digest (above).
4. [ ] **PR #1 proxy check.** Verify the `login_client_ip` log event shows the real client address (right-most `X-Forwarded-For` or `PERSONALHUB_CLIENT_IP_HEADER`). Keep a signed-in fallback session open during the check. If the address is wrong, every client shares one throttle bucket and can lock out the owner.
5. [ ] Automatic production release stays disabled until #10 is merged.

## Merge order

Merge one at a time. Wait for CI and, where noted, publication and smoke checks before the next.

1. #6, the deploy hardening. It is the safety net for the rest.
2. #10, publication-only releases. After this, merges to `main` no longer deploy.
3. #7, #8, #9, the dependency and audit changes.
4. #1, #4, #2, #3, #5, the application changes (the order verified earlier).
5. The release-prep PR (version 3.2.1 and CHANGELOG), last.

Checks after each merge: CI green on the `main` push, image published for the exact SHA.

## Promotion

1. [ ] After the last merge, run `deploy-production` by manual `workflow_dispatch` with `promotion=current-main`, once, for the final `main` head.
2. [ ] Smoke test: sign in, health endpoint, task create and edit, filters persist, `/api/v1/today`.
3. [ ] Confirm the `login_client_ip` event once more on the live build.

Rollback: dispatch `deploy-production` with `promotion=rollback` and the recorded `ed8788a` SHA, then revert the offending PR. No PR in this set includes a migration, so no data rollback is involved.

## After promotion (only when authorised)

- [ ] Tag `v3.2.1` on the final `main` SHA.
- [ ] Update the previous-release record.
