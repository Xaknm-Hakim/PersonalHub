# Continuous integration and verified production release

## Phase boundary

Phase 2C.1 added application CI and a controlled, build-only GitHub Actions publication path. The build role still cannot deploy images, invoke Systems Manager, read production secrets, run production migrations, or restart production.

Phase 2C.2 added a separate manual `workflow_dispatch` deployment through a constrained SSM document and a host-owned transactional helper. Phase 2C.3 composed those workflows into an automatic release chain after successful CI on a `main` push. In December 2026 the owner restored automatic production release. A `main` push that passes CI and the MCP adapter gate is published, verified, and deployed automatically with `current-main` promotion. Manual dispatch of the deployment workflow remains for recovery and rollback.

## Repository and action integrity

The workflows are scoped to the public GitHub repository `Xaknm-Hakim/PersonalHub`, whose default branch is `main`.

Every referenced GitHub Action is pinned to an immutable upstream commit SHA. The adjacent version comment records the upstream major release for maintainers, while the SHA prevents a mutable tag from silently changing executed code. Workflow updates must verify the upstream repository and reviewed commit before changing a pin.

## Application CI

`.github/workflows/ci.yml` runs for:

- every pull request;
- every push to `main`.

It has only `contents: read` permission and does not request an OIDC token or access AWS. It has two jobs, and both must pass for the CI run to succeed. Automatic production release requires a successful CI run, so a failure in either job blocks release.

The `Application gates` job uses Node.js 22 and the locked npm dependency graph. Its gates are:

1. `npm ci`;
2. unit tests;
3. disposable PostgreSQL integration tests;
4. ESLint;
5. TypeScript checking;
6. Prettier check;
7. Prisma schema validation and client generation with a non-secret build-only URL;
8. production build;
9. reviewed Chromium installation;
10. disposable production browser tests;
11. `git diff --check`.

The `Infrastructure helper tests` job runs the offline unit tests in `infra/ansible/tests` (deployment helper transaction, disk-capacity preflight, sanitized failure reporting, image retention, the deployment workflow's safe-field allowlist, and production Compose network isolation). It installs Jinja2 and PyYAML into a throwaway virtual environment from the hash-pinned `infra/ansible/tests/requirements.txt` (wheels only) and never contacts AWS, Docker, or the host. Neither job has a path filter, so both checks report on every pull request and can be marked as required checks under branch protection.

The integration and browser harnesses create isolated PostgreSQL 16 containers with generated test-only credentials and remove their containers and volumes afterward. They never retrieve production configuration.

## MCP adapter CI

`.github/workflows/mcp-adapter.yml` (workflow name "MCP adapter") runs `npm ci`, tests, typecheck, build, and a runtime `npm audit` inside `integrations/mcp`. It has `contents: read` only, no `id-token`, no secrets, no environment, and checks out without persisted credentials. Because the automatic release listens only to the workflow named `CI`, this workflow can never start a production release.

The workflow runs on every pull request and `main` push, with no workflow-level path filter, so its checks always report and a required check never waits on a workflow that did not start. Its jobs:

| Job                                       | Behaviour                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Detect MCP adapter changes`              | Diffs the pull request's base commit (or the push's previous commit) against the checked-out commit, using plain `git` and no third-party action. Changes under `integrations/mcp/` or to the workflow itself mark the adapter as changed. A missing, all-zero, or unavailable base also counts as changed. |
| `Adapter install, test, typecheck, build` | Runs only when the adapter changed, and is shown as skipped otherwise.                                                                                                                                                                                                                                      |
| `MCP adapter result`                      | Always runs. Passes when the adapter job passed, or was skipped because nothing changed. Fails when change detection failed, or the adapter job failed, was cancelled, or was skipped despite changes.                                                                                                      |

If branch protection is enabled, require `MCP adapter result`, not the adapter job itself: a skipped job satisfies a required check, but only the result job also turns red when change detection fails.

## GitHub OIDC trust

Terraform manages the account-level GitHub Actions OIDC provider for:

- issuer: `https://token.actions.githubusercontent.com`;
- audience: `sts.amazonaws.com`.

The dedicated role is:

`arn:aws:iam::210855481769:role/personalhub-production-github-build`

Its trust policy requires both the expected audience and this exact subject:

`repo:Xaknm-Hakim@210323710/PersonalHub@1375982542:ref:refs/heads/main`

GitHub currently emits this identity-qualified default subject for the repository. `210323710` is the immutable GitHub owner ID for `Xaknm-Hakim`, and `1375982542` is the immutable repository ID for `PersonalHub`; both are non-secret identity metadata verified through the GitHub API. The role accepts only that owner/repository identity on `refs/heads/main` and does not retain the older name-only subject as a fallback.

Therefore another repository, fork, organization repository, branch, tag, or pull-request context cannot assume the role. GitHub exchanges its short-lived OIDC identity for temporary AWS role credentials. No IAM user, access key, GitHub AWS access-key secret, or long-lived AWS credential is created.

The publication and deployment workflows verify that they run on `refs/heads/main`; that check does not configure GitHub branch protection. Protect `main` in the repository settings before treating it as a release-authority boundary.

## Build and deploy role separation

The build role can call global `ecr:GetAuthorizationToken`, which AWS does not support with repository resource scoping. These actions are restricted to the single `personalhub-production` ECR repository:

- layer existence and upload operations;
- `PutImage`;
- image and repository description;
- image-scan result reads;
- image/config download reads used for verification.

The role has no ECR delete permission and no permission for EC2, SSM, Parameter Store, backup S3, Terraform-state S3, IAM mutation, or Cloudflare. It cannot pull or restart production through an AWS management channel.

The independent deployment role is:

`arn:aws:iam::210855481769:role/personalhub-production-github-deploy`

It uses the same exact audience and identity-qualified `main` subject, but has a different capability: read-only inspection of only the PersonalHub ECR repository and `ssm:SendCommand` against both the exact production instance and the custom `personalhub-production-deploy` document. The document accepts only a lowercase 40-character `DeploySha` and invokes only `/usr/local/sbin/personalhub-deploy "$SSM_DeploySha"`. Command-status reads require AWS's unscoped status APIs. The deploy role has no Parameter Store, Secrets Manager, backup S3, EC2 mutation, IAM mutation, ECR authentication/push/delete, Session Manager, Cloudflare, Terraform-state, or direct database permission.

These roles intentionally split capabilities:

- build role: GitHub to one ECR repository for candidate publication;
- deploy role: GitHub to one fixed SSM deployment command on one production instance;
- EC2 role: ECR pull, the two required production parameters, and PostgreSQL backup storage.

GitHub tells the host only which reviewed SHA to deploy. The host role performs image pull, secret use, and pre-deployment backup without returning those credentials or secret values to GitHub.

## Controlled image publication

`.github/workflows/publish-image.yml` supports both `workflow_call` and `workflow_dispatch`. The automatic release passes the exact SHA reported by the successful CI run. A manual dispatch may provide a full lowercase main-branch SHA and otherwise publishes its own workflow revision. The workflow checks out that exact commit and proves it belongs to `main`; the IAM subject restriction independently enforces the workflow's `main` execution context.

The workflow repeats the application validation gates before publication, then:

1. obtains temporary AWS credentials through GitHub OIDC;
2. verifies the assumed role identity;
3. refuses to continue if the full Git SHA tag already exists;
4. authenticates Docker to private ECR;
5. configures reviewed QEMU and Buildx actions;
6. builds the production Dockerfile for `linux/arm64` on the GitHub runner;
7. publishes only `<repository>:<full-git-sha>` with OCI provenance, SBOM, source, and revision metadata;
8. verifies ECR tag immutability, index digest, ARM64 child manifest, source/revision labels, SLSA provenance, and the SPDX SBOM attestation;
9. waits for ECR scanning and fails verification on any Critical finding;
10. reports High, Medium, and Low counts without silently suppressing them.

The workflow never publishes or treats `latest` as a deployment identity. ECR tag immutability and a pre-upload tag check prevent replacement of an existing SHA artifact.

ECR can scan only after an image has been uploaded. A failed scan therefore leaves an immutable but rejected candidate in the repository. The separate Phase 2C.2 deployment workflow independently requires a completed scan with zero Critical findings before selecting any digest.

A successful publication creates a verified candidate artifact. Automatic releases deploy it through the release workflow; a manual `publish-image.yml` run creates an artifact and deploys nothing.

## Production deployment

`.github/workflows/deploy-production.yml` has two entry points and no push, pull request or `workflow_run` trigger: `workflow_dispatch` on `main` (manual promotion or rollback), and `workflow_call` from `release-production.yml` (automatic `current-main` only; `rollback` is refused on that path). It requires an exact lowercase 40-character Git SHA and a `promotion` input. Before sending an SSM command it proves that the commit exists and is reachable from `main`, the immutable ECR tag exists, exactly one `linux/arm64` image manifest exists, source and revision labels match, scanning is complete, and Critical findings are zero.

`promotion` is one of:

- `current-main` (default): the SHA must be the current `main` head, both at checkout and when `main` is re-read immediately before `ssm:SendCommand`;
- `rollback`: required for any older SHA on `main` history, and refused for the current head.

If `main` changes between dispatch and the pre-command re-read so the rule no longer holds, the workflow reports `REFUSED`, does not invoke production, and fails so the operator re-dispatches deliberately. The job summary records the SHA, the promotion type, and who dispatched it.

The workflow assumes only the deploy role and invokes the fixed custom SSM document. It cannot send arbitrary shell content. It polls the command with a bounded timeout and exposes only safe release, digest, disk-capacity, backup, migration, health, rollback, and image-cleanup status fields. On failure it surfaces only allowlisted `key=value` lines with a restricted character set and writes the host-reported `failed-stage` to the job summary, because the GitHub step that fails is always "Wait for bounded deployment completion" whatever stage failed on the host.

The host helper serializes deployments with a non-blocking lock and then:

1. validates the exact SHA and fixed ECR repository;
2. verifies the current app, PostgreSQL, cloudflared, internal health, and public health;
3. proves the exact previous release image is usable locally, so rollback needs no registry;
4. resolves the candidate index digest and ARM64 manifest;
5. checks free bytes and inodes on the actual image-store and backup filesystems and fails with `failed-stage=disk-capacity` before pulling if they are insufficient;
6. pulls by immutable digest with a bounded timeout, checks source/revision labels, and re-checks capacity for the backup and migration;
7. requires a new successful `personalhub-postgres-backup.service` run and records its S3 object;
8. runs only `prisma migrate deploy` in the candidate image (`--pull never`);
9. refuses to switch without time for the switch plus a full rollback, then atomically writes the exact candidate reference to `/etc/personalhub/release.env`;
10. force-recreates only the app service with `--pull never`;
11. verifies bounded internal/public health and confirms PostgreSQL and cloudflared container identities did not change;
12. after success only, records the previous release in `/etc/personalhub/previous-release.env` and removes obsolete PersonalHub application images (best effort, fail closed; see `docs/PRODUCTION.md`).

The helper's 2,900-second run budget, SSM's 120-second delivery and 3,600-second execution timeouts, the workflow's 3,200-second polling budget, the one-hour deploy credentials, and the 70-minute job timeout are aligned and pinned by tests. A polling timeout is reported as `deployment-outcome=UNKNOWN` with the SSM command ID and must be reconciled before any retry. A backup or migration whose outcome the helper could not observe is reported as `operation-outcome=UNKNOWN`, and the helper refuses every later deployment until it is reconciled, by `personalhub-deploy --reconcile --clear` on a confirmed terminal state or otherwise by an operator (see `docs/PRODUCTION.md`).

If post-switch application health fails, the helper atomically restores the prior immutable release, recreates only the app, and reports whether application rollback recovered health. It never automatically restores PostgreSQL. A migration may not be backward compatible with the previous application; if rollback health fails, the database remains untouched, the pre-deployment S3 backup remains the recovery anchor, and an operator must perform a separately reviewed recovery.

## Automatic production release

`.github/workflows/release-production.yml` (named "Automatic production release") listens only for completion of the workflow named `CI` on `main`. It accepts only a successful push run and binds every later stage to that run's exact `head_sha`:

```text
main push SHA
  -> CI for that SHA succeeded                      (gate, job 1)
  -> MCP adapter run for that SHA completed success (gate, job 1; waits up to 30 min)
  -> publish-image(image_sha = CI head SHA)         (job 2)
       provenance, SBOM, platform, label, and scan verification
  -> deploy-production(image_sha, promotion = current-main) via workflow_call (job 3)
       commit-on-main and promotion-rule checks
       immutable candidate and scan verification
       current-main re-read: if main moved, SUPERSEDED, no production command
       constrained SSM deployment
       host backup, migration, app switch, and health checks
  -> summary: publication result, digests, production outcome
```

Superseded candidates are skipped, not deployed. If `main` advances after a CI run, that older commit either stops at the pre-invocation re-read (`SUPERSEDED`) or, if its MCP adapter run was cancelled by the newer push, fails the gate. In both cases the newer commit's own CI, publication and deployment continue. Every production step is a reviewed workflow step; the helper's disk, backup, migration, health and rollback-retention gates are unchanged.

Failure handling:

- A failed or unknown deployment is never retried automatically. A polling timeout or an unexpected SSM status is `deployment-outcome=UNKNOWN`, and the host refuses later deployments until reconciled (see below).
- The release summary states the production outcome, including `FAILED or UNKNOWN outcome` with the reconcile reminder.
- Rollback is never automatic. The automatic path refuses `rollback`, and the deployment workflow's `rollback` input is reachable only by manual dispatch.

Concurrency: the publish job holds `personalhub-production-release` and the deploy job holds `personalhub-production-deploy`; both use `cancel-in-progress: false`, so an active deployment is never cancelled. The group is on the publish job, not the workflow, so a failed or cancelled CI run never enters it and cannot displace a pending valid release.

Overlap with an unresolved outcome: the host helper takes a non-blocking lock (`/run/lock/personalhub-deploy.lock`) for every run, so a later automatic deployment is refused while an earlier helper run is still active. A backup or migration left `UNKNOWN` writes the unreconciled marker, and all later deployments are refused until reconciled. GitHub keeps no record of a poll-timeout `UNKNOWN`; the host lock and terminal helper state are the authority. Adding a GitHub-side block would need a new read permission, which is not part of this change. A newer pending release replaces an older pending one, which is the intended supersession. No GitHub Environment approval is configured.

Permissions: the release gate job adds `actions: read` (read-only, to read the MCP adapter run). Publication uses `contents: read` and `id-token: write` with the build role; deployment uses `contents: read` and `id-token: write` with the deploy role. The AWS OIDC trust (`ref:refs/heads/main`), IAM boundaries, and the constrained SSM document are unchanged.

Known limitation: the MCP adapter workflow cancels an earlier `main` run when a newer push arrives (its `cancel-in-progress` is `true`). A release whose MCP run was cancelled therefore fails the gate and is not released, rather than being skipped. A follow-up may make the MCP run non-cancelling on `main`.

## Operator commands

Observe CI and publication runs with authenticated GitHub tooling:

```text
gh run list --workflow ci.yml
gh run list --workflow release-production.yml
gh workflow run publish-image.yml --ref main -f image_sha=<full-git-sha>
gh run list --workflow publish-image.yml
gh run watch <run-id> --exit-status
gh workflow run deploy-production.yml --ref main -f image_sha=<main-head-sha> -f promotion=current-main
gh workflow run deploy-production.yml --ref main -f image_sha=<older-main-sha> -f promotion=rollback
gh run list --workflow deploy-production.yml
```

A `main` push that passes CI deploys automatically; no operator action is needed. Watch the `Automatic production release` run and its summary. Use manual dispatch only for recovery: `promotion=current-main` for the main head after an automatic failure was reconciled, or `promotion=rollback` for a reviewed return to an earlier main-history image.
