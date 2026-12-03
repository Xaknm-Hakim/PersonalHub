# Operations: health, logs, backups, and alerting

This page describes what PersonalHub reports about itself in production and what is still missing. Production topology and deployment are in [PRODUCTION.md](PRODUCTION.md); the security model is in [SECURITY.md](SECURITY.md).

## Health check

`GET /api/health` is public and unversioned. It runs `SELECT 1` against PostgreSQL with a 3-second limit and returns:

- `200 {"status":"ok"}` when the query succeeds;
- `503 {"status":"unavailable"}` when it fails or exceeds the limit, and logs `health_check_failed` with the error type only.

The production Compose `app` healthcheck calls it every 10 seconds with a 5-second timeout, and the deploy helper uses it after recreating the container. The 3-second application limit makes a hung database show up as a clean `503` rather than a healthcheck timeout. The health route deliberately does not report the release SHA, migrations, or Google integration state.

## Logs

The application writes one JSON object per line to stdout/stderr (`lib/logging.ts`), collected by Docker's `json-file` driver (10 MB × 3 files per container). Each entry has `timestamp`, `level`, `event`, and event-specific fields. Passwords, tokens, cookies, request bodies, database URLs, and raw error messages are never logged.

| Event                                                                                       | Level       | Meaning                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server_request_error`                                                                      | error       | Unhandled error in a page, Server Action, or route handler. Fields: `errorType`, `digest` (matches the digest on the browser error page), `method`, `routePath` (route pattern, not the URL), `routeType`. Emitted by `instrumentation.ts`. Expected guard rejections (`AuthError`, `OriginError`) are logged as `server_request_rejected` at `warn` instead. |
| `api_internal_error`                                                                        | error       | Unexpected failure inside a `/api/v1` handler (returned as `500 INTERNAL_ERROR`).                                                                                                                                                                                                                                                                             |
| `health_check_failed`                                                                       | error       | Database readiness failed or timed out.                                                                                                                                                                                                                                                                                                                       |
| `login_failed`, `login_rate_limited`                                                        | warn        | Wrong password, or attempt refused by the throttle.                                                                                                                                                                                                                                                                                                           |
| `api_authentication_failed`                                                                 | warn        | Missing, invalid, or under-scoped API token (`reason`).                                                                                                                                                                                                                                                                                                       |
| `google_calendar_sync_failed`                                                               | warn        | Google Calendar push failed (`errorCode`, counts).                                                                                                                                                                                                                                                                                                            |
| `auth_state_pruned`, `auth_state_prune_failed`                                              | info / warn | Cleanup of expired sessions and stale throttle rows (runs after each successful owner login and on about 1 in 20 failed or throttled attempts).                                                                                                                                                                                                               |
| `login_succeeded`, `logout_succeeded`, `api_token_created`, `api_token_revoked`, `google_*` | info        | Normal audit-style events.                                                                                                                                                                                                                                                                                                                                    |

To read them on the host:

```bash
sudo /usr/local/sbin/personalhub-compose logs --since 24h app | grep '"level":"error"'
```

## Backups

- **Production:** a daily systemd timer (`personalhub-postgres-backup.timer`) runs a verified `pg_dump` to S3 with checksums and a no-overwrite precondition, and every deployment runs a backup before `prisma migrate deploy`. See "Scheduled PostgreSQL backups" in [PRODUCTION.md](PRODUCTION.md) and the rehearsal in [PRODUCTION-RESTORE-REHEARSAL-2026-09-26.md](PRODUCTION-RESTORE-REHEARSAL-2026-09-26.md).
- **Local/overhaul stack:** `scripts/backup-pg.sh` and `scripts/restore-pg.sh`, described in [BACKUP-RESTORE.md](BACKUP-RESTORE.md).

A backup that is never restored is unverified. Repeat a restore rehearsal into a disposable database after any PostgreSQL major-version change and at least quarterly.

## Alerting (gap)

There is currently **no alerting**. A failed backup timer, an unhealthy container, or a run of `server_request_error` entries is only visible to someone who looks. Options that add no paid service, in rough order of value:

1. **Backup failure → notification.** Add `OnFailure=` to `personalhub-postgres-backup.service` pointing at a small unit that sends a notification through a channel the owner already uses (for example an email via an existing provider, or a push service already in use). This is an Ansible change and must be reviewed and applied deliberately.
2. **External uptime check of `/api/health`.** A free uptime monitor or a Cloudflare health check can alert when the public endpoint stops returning `200`. `/api/health` returns no personal data. Weigh adding any third-party service against the project's data-ownership goals.
3. **Backup freshness check.** A periodic job that lists the newest object under the S3 backup prefix and alerts if it is older than ~26 hours catches a silently disabled timer.
4. **Error-rate check.** A host-side timer that counts `"level":"error"` lines in the last hour of app logs and notifies above a threshold.

None of these are implemented, because each needs a notification channel and an infrastructure change that the owner should choose.

## Known operational debt

- Expired sessions and throttle rows are pruned after each successful owner login and occasionally on failed attempts. There is still no scheduled maintenance, so expired sessions can remain until the next login attempt (harmless, only storage).
- After the health check's 3-second limit the underlying `SELECT 1` is not cancelled; during a database outage pending probes are bounded by Prisma's pool timeout. Adding `connect_timeout` and `pool_timeout` to the production database URL would bound this further.
- Docker log retention is 30 MB per container and logs are not shipped off the host; an instance loss loses recent logs.
- The `ROADMAP.md`, `OVERHAUL-REPORT.md`, and dated inspection documents describe earlier phases and are partly stale; treat `PRODUCTION.md`, `SECURITY.md`, `API.md`, and this page as current.
