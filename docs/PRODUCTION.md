# PersonalHub production runtime

Phase 2B runs PostgreSQL and PersonalHub privately and uses a remotely managed Cloudflare Tunnel as the only Internet-facing connector. The production owner is initialized, real product data is present, and Phase 2B.5 provides daily off-host PostgreSQL backups. Production releases are automatic again: a `main` push that passes CI and the MCP adapter gate is published and deployed with `current-main` promotion through the SSM-mediated deploy document. Rollback and recovery promotion remain manual `workflow_dispatch` only (see `docs/CI-CD.md`, "Automatic production release"). No service publishes a host port, and the AWS security group retains zero ingress rules.

## Private Compose architecture

The static Compose definition is managed by Ansible at `/opt/personalhub/compose/compose.production.yml`. It creates:

- `postgres`: the pinned official PostgreSQL 16 ARM64 image, backed by the named volume `personalhub-production-postgres-data`;
- `app`: an immutable PersonalHub ECR image selected by deployment-owned release metadata;
- `cloudflared`: the pinned official ARM64 connector image for the remotely managed `personalhub-prod` tunnel;
- `personalhub-production-backend`: an internal Docker network shared by PostgreSQL, PersonalHub, and cloudflared;
- `personalhub-production-app-egress`: an outbound-capable Docker network attached only to PersonalHub for provider HTTPS APIs;
- `personalhub-production-edge`: an egress-capable Docker network attached only to cloudflared.

PostgreSQL listens only inside the backend network as `postgres:5432` and remains backend-only. PersonalHub listens as `app:3000` on the internal backend and also joins the dedicated app-egress network for outbound HTTPS to provider APIs. The app does not join the edge network, and app-egress publishes no inbound port. Cloudflared remains the sole ingress connector: it receives requests over outbound tunnel connections on the edge network and forwards them to `http://app:3000` over the internal backend. There are no host mappings for 3000, 3001, 3002, or 5432, and no AWS inbound application rule.

All three services use `restart: unless-stopped`. Docker therefore restarts them after Docker daemon or host recovery unless an operator deliberately stopped them. Deployment and verification use Systems Manager; SSH remains disabled.

## Secrets and release identity

`/usr/local/sbin/personalhub-materialize-runtime-env` retrieves exactly the PostgreSQL password, Google OAuth client ID, Google OAuth client secret, and integration encryption key parameters through the EC2 instance role. It validates each expected format, constructs the PostgreSQL URL in process memory, and atomically writes `/etc/personalhub/runtime.env` as `root:root` mode `0600`. It prints only a pass/fail status, never parameter values.

`/usr/local/sbin/personalhub-materialize-cloudflared-token` independently retrieves only `/personalhub/production/cloudflare/tunnel-token` and atomically writes `/etc/personalhub/cloudflared-token` as `root:root` mode `0600`. Compose mounts that dedicated file read-only only into cloudflared and invokes the official `--token-file` interface, so the token is not placed in general Compose environment metadata or exposed to the application or PostgreSQL. The official image normally runs as an unprivileged UID; this service runs as container root solely because the required host file is root-owned mode `0600`, while retaining a read-only filesystem, all capabilities dropped, and `no-new-privileges`.

The non-secret `/etc/personalhub/release.env` contains the exact immutable ECR image reference. Ansible intentionally does not manage this file so future CI/CD can own release selection without changing static host configuration. `/usr/local/sbin/personalhub-compose` combines the release and runtime files for root-only Compose operations.

Compose injects the PostgreSQL password, application database URL, Google OAuth client configuration, and integration encryption key into the app container environment. Docker stores configured environment values in container metadata, so root and members of the root-equivalent `docker` group can inspect them. Mode `0600`, SSM-only administration, a locked runtime account, and tightly limited operator access are the current boundary; this is not equivalent to a dedicated runtime secrets service.

## Migration and startup lifecycle

On an empty first production database:

1. authenticate to ECR with `/usr/local/sbin/personalhub-ecr-login`;
2. materialize the PostgreSQL runtime environment;
3. write the reviewed immutable app image to `/etc/personalhub/release.env`;
4. pull the PostgreSQL and PersonalHub images;
5. start only PostgreSQL and verify it is healthy and empty;
6. run `npx prisma migrate deploy` as a one-off app container;
7. start PersonalHub and verify private health;
8. materialize the Cloudflare Tunnel token independently;
9. pull the pinned cloudflared image;
10. validate the connector credential with a one-shot, no-restart container;
11. start cloudflared only after validation succeeds.

The application image entrypoint also runs `prisma migrate deploy` before `npm start`. This repeat is deliberately idempotent and prevents a normal restart from serving against an older schema. Never run `migrate dev`, seeds, or owner bootstrap as part of deployment. Production now contains the manually bootstrapped owner and the selectively migrated PersonalHub product dataset recorded in `docs/PRODUCTION-DATA-MIGRATION-2026-09-26.md`.

## Transactional deployment

Ansible installs `/usr/local/sbin/personalhub-deploy` as a root-owned mode-0750 helper but never invokes it or selects a release during convergence. The helper accepts exactly one lowercase 40-character Git SHA and fixes the registry/repository internally. It rejects partial SHAs, `latest`, arbitrary image references, extra arguments, and concurrent deployments.

For each automatic or manually authorized deployment it verifies the existing runtime, resolves and pulls the candidate by its immutable ECR digest, runs and verifies `personalhub-postgres-backup.service`, executes only `prisma migrate deploy`, atomically changes `/etc/personalhub/release.env`, and force-recreates only `app`. PostgreSQL, cloudflared, their networks, and `personalhub-production-postgres-data` are not recreated. Internal and public health checks use a bounded timeout.

Before anything irreversible, the helper proves the previous release image is usable offline and checks free bytes and inodes on the image-store and backup filesystems. After a successful release it removes obsolete application images, keeping the verified current and previous releases. Every step is time-bounded. See [Disk capacity and image retention](#disk-capacity-and-image-retention).

After a failed post-switch health gate, the helper restores the previous release file atomically, recreates only the previous app image, and reports application rollback health. It never automatically restores PostgreSQL. Database rollback is a separate destructive recovery operation requiring explicit review; the newly created S3 dump is its recovery anchor. A schema migration can make application-image rollback incompatible, in which case rollback health is reported as failed and production requires operator intervention.

GitHub reaches this helper only through the Terraform-managed `personalhub-production-deploy` SSM document. The document validates `DeploySha` and has a fixed command; the GitHub deploy role cannot open a session or submit arbitrary shell commands. Every promotion, automatic or manual, requires published provenance/SBOM-verified artifacts and a completed zero-Critical scan. Automatic releases pass only the CI-verified `main` head with `promotion=current-main`; a newer main commit supersedes an older candidate, which is then skipped. Manual dispatch may also select the current head, or an explicitly declared older main-history SHA with `promotion=rollback`.

## Disk capacity and image retention

The October 2026 automatic release of `019d00f` failed while pulling the candidate image because the root volume was out of space (about 1.2 GB free). Production stayed on `6a221da`. Nothing in the deployment path removed superseded application images, so every pulled release stayed on the host. On 2026-12-04 an operator cleanup raised free space to about 16 GB while keeping `6a221da` (current) and `ed8788a` (previous) locally and in ECR. The helper now guards against the same failure as follows.

### Disk preflight

After verifying the candidate in ECR and before pulling it, the helper checks the real storage filesystems. Any invalid or unresolved path stops the deployment (`failed-stage=disk-storage-paths`):

| Role               | Source                                                                                                                               | Requirement                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| active image store | `DockerRootDir` from `docker info`, or containerd's `root` from `containerd config dump` when Docker uses the containerd snapshotter | `max(3 × compressed linux/arm64 layer bytes + 1 GiB, 2 GiB)` and 200,000 inodes |
| other image store  | whichever of the two is not active                                                                                                   | 256 MiB and 5,000 inodes                                                        |
| backup workspace   | `/opt/personalhub/backups/scheduled-work`                                                                                            | `max(2 × last verified dump size + 256 MiB, 512 MiB)` and 1,000 inodes          |

Each path must be absolute, contain no `..`, exist, and resolve to a directory. Requirements for paths on the same filesystem (same `st_dev`) are added together. Free space is the unprivileged figure (`f_bavail`, `f_favail`), which excludes root-reserved blocks. A filesystem without an inode limit skips the inode check.

The last verified dump size comes from the backup service journal over the last eight days, grouped by systemd invocation. Only a run that logged `backup-result=PASS`, exactly one valid `backup-object`, and exactly one positive `backup-size-bytes` counts. Without one, the deployment stops with `failed-stage=backup-capacity-metadata`. Run the backup service once before deploying to a host that has no recent successful backup.

After the pull, the same check runs again with a 512 MiB / 10,000-inode reserve on the image store for the migration container and the recreated app, plus the full backup requirement. Every disk failure stops before the backup, migration, or release switch, so the previous release keeps serving.

### Offline rollback

Before anything irreversible, the helper checks that the exact previous release can be used without a registry (`failed-stage=previous-image-local`):

- `docker image inspect` of the previous `repository:sha@digest` succeeds locally;
- its repo digests include the release digest, its revision and source labels match, and it is `linux/arm64`;
- the running `app` container uses exactly that image ID.

The app is recreated with `docker compose up --pull never` for both the switch and the rollback, and the migration container runs with `docker run --pull never`. Rollback therefore never contacts ECR.

### Failure fields

On failure the helper prints only these fixed fields to stderr; raw Docker, AWS, and migration output is never printed:

| Field                                                                                                    | Meaning                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `failed-stage`                                                                                           | Exact helper stage, for example `disk-capacity`, `candidate-pull`, `previous-image-local`, `backup`, `migration`, `switch-budget`, `post-switch-health`              |
| `failure-detail`                                                                                         | Optional fixed category: `no-space`, `no-inodes`, `timeout`, `budget`, `rate-limited`, `registry-auth`, `not-found`, `docker-daemon`, `network`, `launch`, `unknown` |
| `disk-constrained`, `disk-free-bytes`, `disk-required-bytes`, `disk-free-inodes`, `disk-required-inodes` | The most constrained filesystem (roles joined by `:`) from the last disk check                                                                                       |
| `release-switch`                                                                                         | `NOT_ATTEMPTED` (previous release untouched) or `ATTEMPTED` (rollback ran)                                                                                           |
| `app-health`                                                                                             | `NOT_SWITCHED` when the candidate was never selected, `FAIL` after a failed switch                                                                                   |
| `backup-object`, `migration-result`, `application-rollback`, `deployment-result`                         | Unchanged from earlier releases                                                                                                                                      |

Before this change, a pull failure was reported as `app-health=FAIL stage=candidate-pull`, which read as an application outage even though the previous release was still serving.

### Time budgets

Every command the helper runs has a timeout, and the whole run is bounded:

| Budget                      | Value                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Helper run                  | 2,900 s                                                                                                    |
| Image pull                  | up to 600 s                                                                                                |
| Backup lifecycle            | 815 s: preflight 60 + submit 30 + `TimeoutStartSec=10min` + `TimeoutStopSec=30s` + observe 65 + journal 30 |
| Migration lifecycle         | 540 s: launch 30 + container wait 480 + terminal-state inspect 30                                          |
| App recreate / health wait  | 180 s / 180 s each, for the switch and again for a rollback                                                |
| Switch-and-rollback reserve | 930 s, kept back before every pre-switch step                                                              |
| Image cleanup command       | 60 s each, only from time left in the helper budget                                                        |
| SSM delivery (workflow)     | 120 s                                                                                                      |
| SSM execution (Terraform)   | 3,600 s                                                                                                    |
| GitHub polling              | 3,200 s (delivery + helper budget + 180 s), credentials 3,600 s, job 70 min                                |

The backup and the migration are started only when the time left covers their whole lifecycle, the migration lifecycle (for the backup) and the switch-and-rollback reserve. Otherwise they are not started at all (`failure-detail=budget`). Each lifecycle then runs against one absolute deadline fixed before its first command; every command inside it, including the preflight reads, submission, observation and the journal read, is bounded by that deadline, so nothing restarts its own clock after submission and the reserve is never consumed. A backup needs 815 + 540 + 930 = 2,285 s left, which a run that starts promptly has. Removing the finished migration container happens only after a healthy release, outside the reserved path. Other pre-switch commands that would eat into the reserve are also refused, and the switch itself is refused without the reserve (`failed-stage=switch-budget`). The workflow treats SSM `Cancelling` as still running, prints the SSM command ID at submission, and writes it to the job summary.

### Backup and migration lifecycle

Before it starts the backup or the migration, the helper writes `/var/lib/personalhub-deploy/unreconciled-operation` (operation, target SHA, reference, start time). Two rules govern that marker:

- **Unknown is not absent.** Every observation is classified as terminal, active, absent or observation-failed. A command that fails, times out or returns something unrecognised (Docker or systemd unreachable, a timed-out client, unparseable output) is an observation failure, and an observation failure is never taken to mean "finished" or "absent".
- **The marker is cleared only on correlated evidence** that this operation's own run reached a terminal state. Anything less keeps the marker and reports UNKNOWN.

For each operation:

- **Backup.** The helper reads the unit's effective `TimeoutStartUSec`, `TimeoutStopUSec` and `NeedDaemonReload` with `systemctl show` and refuses to start (`failed-stage=backup-unit-config`) unless they are exactly `10min`, `30s` and `no`. It refuses if a backup is already running or queued (`failed-stage=backup-concurrent`). It records the unit's current `InvocationID` in the marker, starts the unit with `systemctl start --no-block` and polls `ActiveState`, `Result`, `InvocationID` and the systemd job queue. The `systemctl` client's own result is never the outcome. Terminal means a **new** `InvocationID` with the unit `inactive` or `failed` and no queued job (systemd never runs the unit twice at once, so a later invocation also proves this one ended). An unchanged `InvocationID` is unconfirmed and stays UNKNOWN.
- **Migration.** `prisma migrate deploy` runs in a detached container named `personalhub-migration-<sha12>-<time>` and labelled `com.personalhub.role=migration` (never `--rm`). The helper waits with `docker container wait` and then inspects that container. Terminal means the labelled container is `exited` with an integer exit code. The container is confirmed absent only by Docker's own `No such container: <name>` answer, but absence never clears the marker: once the `docker run` client has started, any non-zero exit or timeout (for example a transport EOF after the request was sent) is treated as ambiguous, because the daemon may still have received it. Only a `docker` client that definitively never started clears the marker without a terminal container: the executable is checked (absolute path, regular file, executable) before any process is created. Any failure once process creation begins (a fork or exec error, or an error while collecting output, polling or waiting, such as `ENOMEM`) may come after the client already submitted the request, so it is reported as `failure-detail=ambiguous` and treated like a timeout. On a timeout or such a failure the helper kills its own client process and reaps it. Each command has one absolute deadline covering process creation, communication and that cleanup: up to 5 seconds (half of a very short timeout) is kept back inside the command's timeout for the kill and reap, so a command never runs past its timeout and lifecycle budgets are unaffected. It never touches the container. An accepted launch whose container has disappeared, or a container that is created but never started, running, or otherwise not exited, is also UNKNOWN. The helper never stops or kills a migration container.

On UNKNOWN the run fails with `operation-outcome=UNKNOWN` and `unreconciled-operation=backup|migration`, and the marker stays. Nothing after it runs: no migration after an unknown backup, no switch after an unknown migration, and the database is never restored or changed automatically.

While the marker exists (or cannot be checked), or while any container labelled `com.personalhub.role=migration` is running, or while Docker cannot be asked, every new deployment, `--prune-obsolete-images` and `--record-previous-release` is refused with `failed-stage=unreconciled-operation`. The marker lives on disk, so this survives helper exits and reboots, and the check runs under the deployment lock, so releasing the lock cannot let a second run overlap an operation that is still going.

To reconcile, on the host:

```text
sudo /usr/local/sbin/personalhub-deploy --reconcile
```

It prints the recorded operation, what it observed (`backup-state=` or `migration-state=`: `terminal`, `exited`, `active`, `unconfirmed`, `absent` or `observation-failed`) and `operation-terminal=YES|NO`. For a migration it also prints the exit code and `database-review=REQUIRED`: before clearing, check `_prisma_migrations` (read-only) to confirm which migrations were applied, and decide by hand whether anything needs to be done. Once the operation is confirmed terminal and reviewed:

```text
sudo /usr/local/sbin/personalhub-deploy --reconcile --clear
```

`--clear` applies the same rules as the deployment: it removes the marker only on a confirmed terminal state of the recorded run, and refuses (`operator-reconciliation=REQUIRED`, exit 1) when the evidence is inconclusive: Docker or systemd unreachable, a container that is absent or was never started, an unchanged `InvocationID`, or an unreadable marker. In those cases the operator decides, after checking `_prisma_migrations`, the backup bucket and the journal, and removes `/var/lib/personalhub-deploy/unreconciled-operation` by hand once satisfied. After clearing a migration, remove its exited container with `docker container rm <reference>` if it is still present.

### Unknown deployment outcome

If the workflow's polling budget runs out, or SSM reports an unexpected status, the job fails with `deployment-outcome=UNKNOWN`. That does not mean the deployment failed. Do not retry until you reconcile:

1. find the command by the SSM command ID in the job summary and wait until it is `Success`, `Failed`, `Cancelled`, or `TimedOut`;
2. compare `/etc/personalhub/release.env` and the running app's image with the intended SHA (`sudo /usr/local/sbin/personalhub-compose ps`, `docker container inspect personalhub-app-1`);
3. check public health, and run `personalhub-deploy --reconcile` to see whether a backup or migration is still unreconciled;
4. only then redeploy or roll back.

A concurrent retry is refused by the helper lock (`failed-stage=concurrent-deployment`), and a retry after an unknown backup or migration is refused until it is reconciled (`failed-stage=unreconciled-operation`).

### Retention and cleanup

After a successful, healthy release, the helper writes the previous release to `/etc/personalhub/previous-release.env` (`PERSONALHUB_PREVIOUS_IMAGE=<repository>:<sha>@<digest>`), then removes obsolete images. Cleanup fails closed. It removes nothing (`image-cleanup=SKIPPED_UNVERIFIED`) unless both the current and the previous release are distinct, present locally, and pass the same digest, label, and platform checks as the offline-rollback check. It never guesses a previous release from image creation time. Once both are verified:

- an image is eligible only if it has at least one tag and at least one digest, every tag is a full 40-character SHA tag, and every digest is a sha256 digest, all in the fixed PersonalHub ECR repository;
- the current and previous release images, and any image used by any container (running or stopped), are kept;
- removal is `docker image rm --no-prune <image-id>`, never `--force`;
- PostgreSQL and cloudflared images, containers, volumes, networks, and build cache are never touched, and no `prune` command is run;
- cleanup never fails or rolls back a release and runs under the deployment lock. It reports `image-cleanup=PASS|PARTIAL|PARTIAL_BUDGET|FAIL|SKIPPED_*` with counts and reclaimed bytes. A failed deployment never cleans anything.

### Installing or updating the helper

Install only the helper and the backup unit with their dedicated tag; there is no need to converge the whole host:

```text
cd infra/ansible
ansible-playbook playbooks/configure-host.yml --tags personalhub_deploy_helper --check --diff
ansible-playbook playbooks/configure-host.yml --tags personalhub_deploy_helper
```

The tag covers exactly five tasks: the helper template, `personalhub-postgres-backup.service`, `systemctl daemon-reload` when that unit changed, and reading and asserting the unit's effective `TimeoutStartUSec=10min`, `TimeoutStopUSec=30s` and `NeedDaemonReload=no`. The helper template is validated with the target's `/usr/bin/python3` (`compile`, no bytecode written) before it replaces the installed copy. No other role, timer, script or container is touched, the timer is not restarted, and no task is tagged `always`. Install the helper and unit together: the new helper refuses to back up while the unit still has the old timeouts.

### Initialising previous-release metadata

Hosts that existed before this helper have no `/etc/personalhub/previous-release.env`. Deployments work without it: the first successful deployment writes it. Manual cleanup, though, refuses to run until it exists. Record an operator-verified previous release once:

1. Take the full SHA from Git: `git rev-parse ed8788a` gives `ed8788a3a0d185a1a82f78797756f674cdf00a4c`.
2. From an authorised controller, read the immutable OCI index digest from ECR: `aws ecr describe-images --repository-name personalhub-production --image-ids imageTag=<full-sha> --query 'imageDetails[0].imageDigest'`.
3. On the host, confirm `docker image inspect <registry>/personalhub-production:<full-sha>@<digest>` succeeds and its `RepoDigests` contains that digest.
4. Record it. The helper re-verifies the image locally, refuses the current release, and writes the file atomically:

```text
sudo /usr/local/sbin/personalhub-deploy --record-previous-release <full-sha> <sha256:digest>
```

### Manual cleanup

An operator with an approved SSM session can preview and then apply the same retention rules. The command refuses to run unless `release.env` and `previous-release.env` are valid, the running app is the current release, and both images verify locally. The SSM deployment document can never reach this mode because it only forwards a validated SHA.

```text
sudo /usr/local/sbin/personalhub-deploy --prune-obsolete-images          # dry run
sudo /usr/local/sbin/personalhub-deploy --prune-obsolete-images --apply
df -h / && df -i /
```

Growing the volume through `root_volume_size_gib` in Terraform is the durable capacity fix and needs a separate reviewed apply.

## Private verification

Health checks run inside containers or the Docker network; they do not require a temporary host port:

```text
sudo /usr/local/sbin/personalhub-compose ps
sudo /usr/local/sbin/personalhub-compose exec -T app \
  node -e "fetch('http://localhost:3000/api/health').then(async r=>{console.log(r.status);process.exit(r.ok?0:1)}).catch(()=>process.exit(1))"
```

Verify that `ss -H -lntup` has no listeners on 3000, 3001, 3002, or 5432 and that the EC2 security group still has zero ingress. The production login page should recognize that the owner is initialized; owner changes remain a separate manual security operation.

## Tunnel and public verification

The tunnel is remotely managed in Cloudflare. The live public hostname is `personalhub.studexhub.com`, and its origin service is `http://app:3000`. Cloudflare dashboard configuration owns that hostname-to-origin route; the tunnel token is a connector credential, not a management API credential.

Cloudflared's local readiness check confirms registered tunnel connections. Internal health remains the application container's request to `http://localhost:3000/api/health`; public health is independently checked at `https://personalhub.studexhub.com/api/health`. Stopping cloudflared should interrupt only public ingress while the private application and PostgreSQL remain healthy; `restart: unless-stopped` restores the connector after an explicit start or host recovery. Docker health status is observational: `unless-stopped` restarts a process that exits, but it does not restart a still-running unhealthy process. Operator verification must therefore treat an unhealthy connector as an incident rather than assuming Docker will recycle it.

The named PostgreSQL volume must never be deleted during routine deployment. Schema persistence is verified by restarting PostgreSQL and confirming the migration table and application health remain intact. Require a current, verified off-host backup before every destructive database operation.

## Scheduled PostgreSQL backups

Ansible installs a root-owned backup helper at `/usr/local/sbin/personalhub-postgres-backup` and manages these systemd units:

- `personalhub-postgres-backup.service`: hardened one-shot backup execution;
- `personalhub-postgres-backup.timer`: daily scheduling with `Persistent=true`.

The timer runs at `19:30 UTC`, which is `03:30 Asia/Kuala_Lumpur` on the following local calendar day. The host remains on UTC. A missed run caused by host downtime is started after the timer becomes active again.

Each run executes `pg_dump -Fc` inside the production PostgreSQL container over its local Unix socket. It does not stop PostgreSQL or expose a password or database URL. The helper validates the custom archive with `pg_restore --list`, computes SHA-256, and uploads a uniquely timestamped object to:

`s3://personalhub-production-210855481769-pg-backups/postgresql/scheduled/`

The SHA-256 value is retained as S3 object metadata and as the native S3 SHA-256 checksum. The helper verifies object size, encryption, metadata, and checksum before reporting success. Its protected workspace is `/opt/personalhub/backups/scheduled-work` (`root:root`, mode `0700`); temporary archives are removed on success and failure. A non-blocking lock rejects overlapping executions. Uploads use S3's `If-None-Match: *` precondition, so even a timestamp collision cannot replace a prior backup.

Run and inspect backups without exposing database credentials:

```text
sudo systemctl start personalhub-postgres-backup.service
sudo systemctl status personalhub-postgres-backup.service
systemctl list-timers personalhub-postgres-backup.timer
sudo journalctl -u personalhub-postgres-backup.service
```

Ansible convergence installs and enables the static mechanism but never invokes a backup. The EC2 instance role supplies S3 access; no static AWS credentials exist on the host. It can list, upload, and read `postgresql/*` objects and abort multipart uploads, but it cannot delete completed backups. Retention remains controlled by the Terraform-managed S3 lifecycle: current objects expire after approximately 90 days, noncurrent versions after approximately 30 days, and incomplete multipart uploads after seven days.

## Disaster recovery

There is no automatic production restore. A reviewed disaster-recovery operation should:

1. select a verified custom-format object from `postgresql/scheduled/`;
2. verify its recorded SHA-256 metadata and archive table of contents;
3. restore it first into an isolated PostgreSQL 16 container and disposable volume;
4. compare all application-table counts, deterministic row fingerprints, migrations, owner state, and foreign-key integrity;
5. stop the production app before any separately authorized production restore;
6. restore using `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges` through an approved operational procedure;
7. restart and verify database, application, tunnel, login, and public health.

Never reuse or delete `personalhub-production-postgres-data` during a rehearsal. Never connect a disposable recovery app to production PostgreSQL. The first successful full restore rehearsal is recorded in `docs/PRODUCTION-RESTORE-REHEARSAL-2026-09-26.md`.
