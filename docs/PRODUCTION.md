# PersonalHub production runtime

Phase 2B runs PostgreSQL and PersonalHub privately and uses a remotely managed Cloudflare Tunnel as the only Internet-facing connector. The production owner is initialized, real product data is present, and Phase 2B.5 provides daily off-host PostgreSQL backups. Phase 2C provides automatic exact-SHA promotion after successful `main` CI plus a retained manual, SSM-mediated deployment path. No service publishes a host port, and the AWS security group retains zero ingress rules.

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

Before pulling, the helper checks free space on the Docker image filesystems and, after a successful release, removes obsolete application images while keeping the current and previous releases. See [Disk capacity and image retention](#disk-capacity-and-image-retention).

After a failed post-switch health gate, the helper restores the previous release file atomically, recreates only the previous app image, and reports application rollback health. It never automatically restores PostgreSQL. Database rollback is a separate destructive recovery operation requiring explicit review; the newly created S3 dump is its recovery anchor. A schema migration can make application-image rollback incompatible, in which case rollback health is reported as failed and production requires operator intervention.

GitHub reaches this helper only through the Terraform-managed `personalhub-production-deploy` SSM document. The document validates `DeploySha` and has a fixed command; the GitHub deploy role cannot open a session or submit arbitrary shell commands. Automatic releases first require exact-SHA CI, publication, provenance/SBOM verification, a completed zero-Critical scan, and a current-main check. The same manual deployment workflow remains available for reviewed immutable redeployment or application rollback.

## Disk capacity and image retention

The October 2026 automatic release of `019d00f` failed while pulling the candidate image because the root volume was out of space (about 1.2 GB free in December 2026); production stayed on `6a221da`. Nothing in the deployment path removed superseded application images, so every pulled release stayed on the host. The helper now handles both sides of this.

**Preflight.** After verifying the candidate in ECR and before pulling it, the helper sums the compressed `linux/arm64` layer sizes from the ECR manifest and requires `max(3 × compressed size + 1 GiB, 2 GiB)` free on every image-storage filesystem it finds (`/var/lib/docker`, `/var/lib/containerd`, and Docker's reported root). The estimate ignores layers shared with images already on the host, so it is deliberately pessimistic. After the pull it requires at least 1 GiB to remain for the pre-migration PostgreSQL dump, the one-off migration container, and logs. Either failure stops the deployment before the backup, migration, or release switch, so the previous release keeps serving.

**Failure fields.** On failure the helper prints only these fixed fields to stderr; raw Docker, AWS, and migration output is never printed:

| Field                                                                            | Meaning                                                                                                                                       |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `failed-stage`                                                                   | Exact helper stage, for example `disk-capacity`, `candidate-pull`, `backup`, `migration`, `post-switch-health`                                |
| `failure-detail`                                                                 | Optional fixed category: `no-space`, `timeout`, `rate-limited`, `registry-auth`, `not-found`, `docker-daemon`, `network`, `launch`, `unknown` |
| `disk-free-bytes`, `disk-required-bytes`                                         | Last measured free space and the preflight requirement, when the check ran                                                                    |
| `release-switch`                                                                 | `NOT_ATTEMPTED` (previous release untouched) or `ATTEMPTED` (rollback ran)                                                                    |
| `app-health`                                                                     | `NOT_SWITCHED` when the candidate was never selected, `FAIL` after a failed switch                                                            |
| `backup-object`, `migration-result`, `application-rollback`, `deployment-result` | Unchanged from earlier releases                                                                                                               |

Before this change, a pull failure was reported as `app-health=FAIL stage=candidate-pull`, which read as an application outage even though the previous release was still serving.

**Retention.** After a successful, healthy release, the helper writes the previous release reference to `/etc/personalhub/previous-release.env` and then removes obsolete images. Exactly these rules apply:

- only images in the fixed PersonalHub ECR repository whose every tag is a full 40-character SHA and every digest reference is in that repository are eligible;
- the current release and the previous release (the rollback target) are always kept;
- any image used by a container, running or stopped, is kept;
- removal is `docker image rm <image-id>` without `--force`; Docker refuses anything still referenced;
- PostgreSQL and cloudflared images, containers, volumes, networks, and build cache are never touched, and `docker system prune` / `docker image prune` are never run;
- cleanup never fails or rolls back a release. It reports `image-cleanup=PASS|PARTIAL|FAIL|SKIPPED_*` plus counts and reclaimed bytes. A failed deployment never cleans anything.

**Manual cleanup.** The first deployment after this helper is installed may fail its preflight because existing images already fill the disk. An operator with an approved SSM session can preview and then apply the same retention rules. The SSM deployment document can never reach this mode because it only passes a validated SHA.

```text
sudo /usr/local/sbin/personalhub-deploy --prune-obsolete-images          # dry run
sudo /usr/local/sbin/personalhub-deploy --prune-obsolete-images --apply
df -h / /var/lib/docker
```

Without a recorded previous release, the newest other full-SHA application image (by image creation time) is kept as the rollback target and reported as `retained-previous-source=NEWEST_OTHER`. Check `retained-previous-sha` before applying. If the dry run reclaims too little, investigate before freeing more space by other means: check `docker system df`, container logs under `/var/lib/docker/containers`, the journal, and the backup workspace. Growing the volume through `root_volume_size_gib` in Terraform is the durable fix and needs a separate reviewed apply.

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
