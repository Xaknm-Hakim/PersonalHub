# Changelog

All notable changes to PersonalHub are recorded here. Versions follow the product release number; `package.json` carries the same value.

## [3.2.1] - Unreleased

Release candidate assembled from PRs #1–#10. Nothing here is released until the checklist in [docs/RELEASE-3.2.1.md](docs/RELEASE-3.2.1.md) is complete. No PR in this set adds a database migration.

### Security

- Login throttle: key on the right-most `X-Forwarded-For` value (or a configured `PERSONALHUB_CLIENT_IP_HEADER`, e.g. `cf-connecting-ip`), group IPv6 by /64, make the throttle upsert atomic, and log a `login_client_ip` diagnostic event. Closes a spoofing and parallel-burst bypass. (#1)
- Update Next.js 16.3.5 to 16.4.6 and add a CI gate that blocks critical and high production dependency advisories (`npm run audit:production`). A time-boxed exception for the `zod` advisory runs to 2027-01-31. (#7)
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
