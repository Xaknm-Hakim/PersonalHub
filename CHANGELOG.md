# Changelog

All notable changes to PersonalHub are recorded here. Versions follow the product release number; `package.json` carries the same value.

## [Unreleased]

### Fixed

- Remote MCP consent form now includes `response_type` and `code_challenge_method` as hidden fields. The POST re-validates both, so every real approval was rejected with `reason=response_type`. Tests now submit exactly the fields the rendered form contains.
- Remote MCP consent could never be approved: the consent page sent `Referrer-Policy: no-referrer`, which makes browsers send `Origin: null` on its own form POST, so the same-origin check refused it. The header is removed, and every consent rejection now logs a reason (`remote_mcp_consent_rejected`) with no secrets.

### Added

- Remote MCP, Phase 3: optional write access for connectors, behind a second flag `PERSONALHUB_REMOTE_MCP_WRITE` (default off; Ansible `personalhub_remote_mcp_write_enabled`). The consent page offers read-only or read and write. Write connectors get `search`, `get`, `create_item`, `update_item`, `complete_item` and `delete_item` for tasks, assignments, projects, notes and tags, all through the existing services. Settings gains an instant kill switch (pause all access, pause writes, revoke every connector) and an Agent activity list with Undo. See `docs/REMOTE-MCP.md`.
- Remote MCP, Phase 2: real read-only tools `get_today` and `get_upcoming` (title, date, status, priority and overdue only; no ids, notes, descriptions or tags), with an allow-list, 100-item caps, an untrusted-data notice and item counts in the audit log. Existing connectors keep only `ping` until reconnected; the consent page lists exactly what is shared.
- Remote MCP access, Phase 1, behind `PERSONALHUB_REMOTE_MCP` (default off; Ansible variable `personalhub_remote_mcp_enabled`). An OAuth 2.1 server (dynamic client registration limited to Claude's callback URL, PKCE S256, rotating refresh tokens) and a stateless `/mcp` endpoint with one synthetic `ping` tool and no PersonalHub data. Settings lists and revokes grants. See `docs/REMOTE-MCP.md`.

### Database

- Migration `20261215180000_remote_mcp_writes` adds `RemoteMcpControl` (kill switch) and `AgentWrite` (journal). Additive only.
- Migration `20261215120000_remote_mcp_oauth` adds four tables (`OAuthClient`, `OAuthGrant`, `OAuthAuthCode`, `OAuthToken`). Additive only; nothing existing changes.

## [5.0.1] - 2026-12-15

Motion fix for the Workbench. Motion only, with no layout or feature changes.

### Changed

- Lists (Today, Tasks, Plan and Backlog) glide rows to new positions, fade in new rows, and leave a short ghost for removed or completed rows.
- Segmented controls (Planned/Backlog, calendar Week/Month) use a sliding selection.
- The Plan Move disclosure opens and closes with a height transition.
- The undo toast enters and exits with motion.
- Reduced motion keeps short opacity fades (90 ms or less) and removes the travel, instead of turning motion off.

## [5.0.0] - 2026-12-15

The Workbench release. The Workbench is behind the `PERSONALHUB_WORKBENCH` flag, which is off by default. With the flag off, v4.0 behaviour is unchanged.

### Added

- Workbench shell, Today, Inbox, Planning Desk, Timeline, command palette and global capture, behind the flag.
- Production compose sets `PERSONALHUB_WORKBENCH` from the Ansible variable `personalhub_workbench_enabled`, which defaults to `false`.

### Changed

- The Settings / About version label reads from `lib/version.ts`.

No migrations in v5.0.0.

## [4.0.0] - 2026-12-06 (release candidate)

Release candidate. It remains identified as a release candidate until production deployment succeeds.

PersonalHub v4.0 is the Forest and Stone redesign of the application shell and all nine modules. It keeps every route, filter, validation rule, mutation and integration. Phases were delivered as stacked draft pull requests: A (design foundation, #15), B (application shell, #16), C (list-first Dashboard and Tasks, #17), D (command palette and optional shortcuts, #18), E (calendar week and month views, #19), F1 (Timeline and Notes, #20), F2 (Assignments, Projects, Tags and Settings, #21), and G (release preparation, this entry).

### Added

- Forest and Stone colour tokens, self-hosted Newsreader (headings and reading) and IBM Plex Sans (lists, controls and navigation), with WCAG contrast tests.
- Application shell: active destinations, a mobile bottom bar with a central capture action, a More sheet, a sticky desktop rail, skip link and safe-area spacing.
- Command palette (Cmd+K on macOS, Ctrl+K elsewhere) listing module destinations, Capture a task and a shortcut toggle. Task search goes through the Tasks page's existing `?q=` filter.
- Optional single-key navigation (`c` capture, `t` tasks, `d` dashboard). Off by default; it never fires in editable fields, during IME composition, with modifiers, or while a dialog or the task editor is open.
- Calendar week and month views, a mobile agenda grouped by day, and date-specific task capture from any day.
- Task deletion inside the contextual editor, with two-step confirmation.

### Changed

- Dashboard, Tasks, Assignments, Projects, Notes and Tags put the list first. On wide screens the editor sits on the right; on narrow screens it follows the content.
- Timeline lists planning items chronologically, grouped by day.
- Notes uses the reading serif for titles and excerpts.
- Settings and the About line show 4.0.0. Settings controls are unchanged.

### Fixed

- Saved task filters keep a calendar capture's due date and capture hash.
- The favicon request no longer returns 404.

### Database

- No migrations in v4.0.0.

### Deferred

- A global capture sheet available from any page. Capture currently works from the Tasks page, the mobile bar, the calendar day links and the palette.
- Undo-complete. It needs a safe reopen path and a comfortable undo duration, and it was not designed in this release.
- Further Settings styling and nonessential visual refinements.

### Known limitations

- Touch targets: controls are 44px tall below the `sm` breakpoint, but a few small controls remain at 390px (Tasks 6, Calendar 4, Projects 2, Notes 2, Settings 2 per page).
- Forced colours: the forced-colours reset is in place and was checked in Phase A and B, but it was not re-captured in the final walkthrough.
- Safe-area insets cannot be simulated in Chromium and were not verified on a notched device.
- Real IME composition is not exercised. The guard is covered by unit tests.
- Google Calendar was not connected during the final walkthrough. Its controls are covered by the existing browser smoke.

## [3.3.0] - 2026-12-06

Automatic Google Calendar synchronization. Built on PR #12. Released on 6 December 2026 after its successful production deployment.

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
