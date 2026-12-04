# Operations: health, logs, backups, and alerting

This page describes what PersonalHub reports about itself in production and what is still missing. Production topology and deployment are in [PRODUCTION.md](PRODUCTION.md); the security model is in [SECURITY.md](SECURITY.md).

## Health check

`GET /api/health` is public and unversioned. It runs `SELECT 1` against PostgreSQL through a bounded probe (`lib/health.ts`) and returns:

- `200 {"status":"ok"}` when the query succeeds;
- `503 {"status":"unavailable"}` when the probe fails or the 3-second response deadline passes, and logs `health_check_failed` with the error type only.

The production Compose `app` healthcheck calls it every 10 seconds with a 5-second timeout, and the deploy helper uses it after recreating the container. The health route deliberately does not report the release SHA, migrations, or Google integration state.

The probe cannot exhaust database connections or leave queries running:

| Bound                         | Value    | Effect                                                                                                                |
| ----------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| Single flight                 | 1 probe  | Concurrent and repeated health requests share one in-flight probe, so health checks hold at most one pool connection. |
| Pool wait (`maxWait`)         | 1 s      | Gives up instead of queueing behind application queries when the pool is busy.                                        |
| `SET LOCAL statement_timeout` | 1.5 s    | PostgreSQL cancels the query server-side, freeing the backend. Scoped to the probe's transaction only.                |
| Transaction `timeout`         | 2.5 s    | Prisma rolls back and releases the connection if the server does not answer at all.                                   |
| Response deadline             | 3 s      | The HTTP answer is always prompt, inside the 5-second container healthcheck timeout.                                  |
| Stale probe                   | 10 s     | A probe that never settles is abandoned so later checks can recover.                                                  |
| Unsettled probe cap           | 2 probes | If the stale probe and its successor are both still stuck, further checks return 503 at once without using the pool.  |

`tests/health.integration.test.ts` proves the server-side cancellation against PostgreSQL (`pg_sleep` is cancelled at about 1.5 s and no longer appears in `pg_stat_activity`).

### Limits under driver or network stalls

The statement timeout and the transaction timeout only work while something answers: PostgreSQL enforces the first, and the Prisma query engine enforces the second by sending a rollback. If the driver or the network stalls instead, for example a half-open TCP connection after a host or network failure, neither can release the connection, and the application cannot cancel the stuck probe either. What holds in that case:

- The HTTP response still arrives within 3 seconds as `503`.
- A stuck probe keeps one pool connection until the operating system or the query engine abandons the socket. With default Linux TCP settings that can take many minutes.
- After 10 seconds a second probe may start, so health checks pin **at most two** pool connections. While both are stuck, every check fails fast with `HealthProbeStuckError` in the log and uses no connection. Checks recover as soon as either probe settles.
- Application queries share the same pool and socket behaviour, so in this state the app is degraded whether or not health checks run.

Not done here, because it changes production configuration: Prisma's PostgreSQL connection URL accepts `socket_timeout` (seconds to wait for a single query, no default) alongside `connect_timeout` (default 5) and `pool_timeout` (default 10), per the [Prisma PostgreSQL connector reference](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql). Adding a conservative `socket_timeout` to `DATABASE_URL`, longer than the slowest legitimate query, would bound a stalled socket for health probes and application queries alike. Validate it on a disposable database before considering it for production.

## Logs

The application writes one JSON object per line to stdout/stderr (`lib/logging.ts`), collected by Docker's `json-file` driver (10 MB × 3 files per container). Each entry has `timestamp`, `level`, `event`, and event-specific fields. Passwords, tokens, cookies, request bodies, database URLs, and raw error messages are never logged.

| Event                                                                                       | Level       | Meaning                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server_request_error`                                                                      | error       | Unhandled error in a page, Server Action, or route handler. Fields: `errorType`, `digest` (matches the digest on the browser error page), `method`, `routePath` (route pattern, not the URL), `routeType`. Emitted by `instrumentation.ts`. Expected guard rejections (`AuthError`, `OriginError`) are logged as `server_request_rejected` at `warn` instead. |
| `api_internal_error`                                                                        | error       | Unexpected failure inside a `/api/v1` handler (returned as `500 INTERNAL_ERROR`).                                                                                                                                                                                                                                                                             |
| `health_check_failed`                                                                       | error       | Database readiness failed or timed out.                                                                                                                                                                                                                                                                                                                       |
| `login_client_ip`                                                                           | info / warn | Non-identifying proxy-header facts on each login attempt (`forwardedEntries`, `rightmostMatchesCfConnectingIp`, `resolved`); used to verify the trusted-proxy assumptions in `SECURITY.md`. `warn` when no client address could be resolved. Added by the login-throttle change.                                                                              |
| `login_failed`, `login_rate_limited`                                                        | warn        | Wrong password, or attempt refused by the throttle.                                                                                                                                                                                                                                                                                                           |
| `api_authentication_failed`                                                                 | warn        | Missing, invalid, or under-scoped API token (`reason`).                                                                                                                                                                                                                                                                                                       |
| `google_calendar_sync_failed`                                                               | warn        | Google Calendar push failed (`errorCode`, counts).                                                                                                                                                                                                                                                                                                            |
| `auth_state_pruned`, `auth_state_prune_deferred`, `auth_state_prune_failed`                 | info / warn | Cleanup of expired sessions and stale throttle rows (runs after each successful owner login and on about 1 in 20 failed or throttled attempts).                                                                                                                                                                                                               |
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
- Docker log retention is 30 MB per container and logs are not shipped off the host; an instance loss loses recent logs.
- The `ROADMAP.md`, `OVERHAUL-REPORT.md`, and dated inspection documents describe earlier phases and are partly stale; treat `PRODUCTION.md`, `SECURITY.md`, `API.md`, and this page as current.
