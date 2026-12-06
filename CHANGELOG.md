# Changelog

All notable changes to PersonalHub are recorded here. Versions follow the product release number; `package.json` carries the same value.

## [3.3.0] - Unreleased

Automatic Google Calendar synchronization. Built on PR #12; not released until the owner approves the release.

### Added

- Automatic synchronization of Google Calendar after task and assignment changes. Changes are recorded in the same transaction as the source write (PostgreSQL triggers into `CalendarSyncChange`), and an in-process poller started from `instrumentation.ts` projects only the changed items under the existing integration lease. No new infrastructure, queue or OAuth scope.
- Settings shows automatic-sync state, last success, safe error codes and a reconnect prompt when reauthorization is required.

### Changed

- Automatic synchronization is **off by default** for new and existing connections. Owners turn it on in Settings. Changes are still recorded while it is off.
- Sync Now remains available as the manual full reconciliation.

### Database

- Migration `20261204090000_calendar_automatic_sync` is additive only: three defaulted or nullable `Integration` columns, the `CalendarSyncChange` table, triggers, and one seed row that requests a full reconcile on the first run. It makes no change that an earlier release cannot ignore.

## [3.2.1] - Unreleased

Release candidate assembled from PRs #1–#10. Nothing here is released until the checklist in [docs/RELEASE-3.2.1.md](docs/RELEASE-3.2.1.md) is complete. No PR in this set adds a database migration.

### Security

- Login throttle: key on the right-most `X-Forwarded-For` value (or a configured `PERSONALHUB_CLIENT_IP_HEADER`, e.g. `cf-connecting-ip`), group IPv6 by /64, make the throttle upsert atomic, and log a `login_client_ip` diagnostic event. Closes a spoofing and parallel-burst bypass. (#1)
- Update Next.js 16.3.5 to 16.4.6 and add a CI gate that blocks critical and high production dependency advisories (`npm run audit:production`). The accepted `zod` advisory exception expires 2027-01-31. (#7)
- Refresh vulnerable development dependencies within existing ranges: cross-spawn, brace-expansion, minimatch. (#8)
- Upgrade Vitest 2.1.9 to 5.1.2 (adds `vite ^8.4.1` as a devDependency) to clear the Vitest, Vite, Tinypool and esbuild advisories. (#9)

### Added

- Read-only API: `/api/v1/projects`, `/api/v1/projects/:id` (with progress), `/api/v1/activity` (derived from timestamps, not an audit log), and opt-in task pagination with canonical cursors. (#2)
- Read-only MCP adapter in `integrations/mcp` over the v1 REST API. Default tools `get_today` and `get_upcoming`; others opt in via `PERSONALHUB_MCP_TOOLS`. Has its own CI workflow. (#3)
- Structured server error logging, bounded health check, bounded auth-row cleanup, and `docs/OPERATIONS.md`. (#4)

### Changed

- Task filters persist across edits, mutations and navigation. (#5)
- Production deploys are hardened against a full disk: pre-pull space checks and pruning of superseded app images, with the Ansible-installed deploy helper and backup unit. (#6)
- Merges to `main` now only publish and verify the image. Promotion to production is a manual `deploy-production` `workflow_dispatch` with a `promotion` input (`current-main` or `rollback`). (#10)

### Operational notes

- Prerequisites are listed in [docs/RELEASE-3.2.1.md](docs/RELEASE-3.2.1.md). The Ansible changes from #6 must be applied to the host before the app changes are promoted.
