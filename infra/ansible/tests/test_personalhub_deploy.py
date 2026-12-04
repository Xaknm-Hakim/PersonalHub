from __future__ import annotations

import importlib.util
from importlib.machinery import SourceFileLoader
from pathlib import Path
import unittest


TEMPLATE = (
    Path(__file__).parents[1]
    / "roles/personalhub_runtime/templates/personalhub-deploy.py.j2"
)


def load_deploy_module():
    loader = SourceFileLoader("personalhub_deploy", str(TEMPLATE))
    spec = importlib.util.spec_from_loader("personalhub_deploy", loader)
    if spec is None or spec.loader is None:
        raise RuntimeError("could not load deployment helper")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeOperations:
    def __init__(
        self,
        module,
        *,
        fail_health: bool = False,
        fail_migration: bool = False,
        fail_disk: bool = False,
        fail_pull: str | None = None,
        fail_record: bool = False,
        fail_cleanup: bool = False,
        fail_previous_local: bool = False,
        fail_switch_budget: bool = False,
    ):
        self.module = module
        self.fail_health = fail_health
        self.fail_migration = fail_migration
        self.fail_disk = fail_disk
        self.fail_pull = fail_pull
        self.fail_record = fail_record
        self.fail_cleanup = fail_cleanup
        self.fail_previous_local = fail_previous_local
        self.fail_switch_budget = fail_switch_budget
        self.events: list[str] = []
        self.previous = module.Release(
            sha="a" * 40,
            digest="sha256:" + "1" * 64,
        )
        self.candidate = module.Release(
            sha="b" * 40,
            digest="sha256:" + "2" * 64,
        )

    def preflight(self):
        self.events.append("preflight")
        return self.previous

    def verify_previous_image(self, previous):
        self.events.append(f"previous-local:{previous.sha}")
        if self.fail_previous_local:
            raise self.module.DeploymentError("previous-image-local")

    def verify_candidate(self, sha):
        self.events.append(f"verify:{sha}")
        return self.candidate

    def ensure_disk_capacity(self, candidate):
        self.events.append("disk")
        if self.fail_disk:
            raise self.module.DeploymentError("disk-capacity", detail="no-space")

    def pull_candidate(self, candidate):
        self.events.append("pull")
        if self.fail_pull is not None:
            raise self.module.DeploymentError("candidate-pull", detail=self.fail_pull)

    def create_backup(self):
        self.events.append("backup")
        return "s3://personalhub-production-210855481769-pg-backups/postgresql/scheduled/test.dump"

    def migrate(self, candidate):
        self.events.append("migrate")
        if self.fail_migration:
            raise self.module.DeploymentError("migration")

    def ensure_switch_budget(self):
        self.events.append("switch-budget")
        if self.fail_switch_budget:
            raise self.module.DeploymentError("switch-budget", detail="budget")

    def write_release(self, release):
        self.events.append(f"write:{release.sha}")

    def recreate_app(self):
        self.events.append("recreate")

    def verify_post_switch(self):
        self.events.append("health")
        if self.fail_health:
            raise self.module.DeploymentError("post-switch-health")

    def verify_rollback_health(self):
        self.events.append("rollback-health")

    def remove_migration_container(self):
        pass  # Best effort after the release; not part of the recorded sequence.

    def record_retained_releases(self, current, previous):
        self.events.append(f"record:{current.sha}:{previous.sha}")
        if self.fail_record:
            raise self.module.DeploymentError("retention-record")

    def cleanup_obsolete_images(self, current, previous):
        self.events.append(f"cleanup:{current.sha}:{previous.sha}")
        if self.fail_cleanup:
            raise self.module.DeploymentError("image-cleanup")
        return self.module.CleanupReport("PASS", removed=1, retained=2)


class DeploymentHelperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.deploy = load_deploy_module()

    def test_sha_validation_requires_exact_lowercase_full_sha(self):
        valid = "7be7652a107dcf5c83db1914313caae2abb1075f"
        self.assertEqual(self.deploy.validate_sha(valid), valid)
        for invalid in ("7be7652", "A" * 40, "g" * 40, valid + ";id", "latest"):
            with self.subTest(invalid=invalid):
                with self.assertRaises(self.deploy.DeploymentError):
                    self.deploy.validate_sha(invalid)

    def test_release_parser_accepts_only_fixed_repository_sha_and_digest(self):
        sha = "a" * 40
        digest = "sha256:" + "1" * 64
        expected = f"{self.deploy.IMAGE_REPOSITORY}:{sha}@{digest}"
        self.assertEqual(self.deploy.parse_release_reference(expected), self.deploy.Release(sha, digest))
        rejected = (
            f"other.invalid/repository:{sha}@{digest}",
            f"{self.deploy.IMAGE_REPOSITORY}:latest@{digest}",
            f"{self.deploy.IMAGE_REPOSITORY}:{sha}",
            f"{self.deploy.IMAGE_REPOSITORY}:{sha}@sha256:short",
        )
        for value in rejected:
            with self.subTest(value=value):
                with self.assertRaises(self.deploy.DeploymentError):
                    self.deploy.parse_release_reference(value)

    def test_migration_failure_stops_before_release_switch(self):
        operations = FakeOperations(self.deploy, fail_migration=True)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(caught.exception.stage, "migration")
        self.assertEqual(caught.exception.rollback, "NOT_REQUIRED")
        self.assertEqual(
            operations.events,
            ["preflight", "previous-local:" + "a" * 40, "verify:" + "b" * 40, "disk", "pull", "backup", "migrate"],
        )

    def test_failed_post_switch_health_restores_previous_release_and_app(self):
        operations = FakeOperations(self.deploy, fail_health=True)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(caught.exception.stage, "post-switch-health")
        self.assertEqual(caught.exception.rollback, "PASS")
        self.assertEqual(
            operations.events,
            [
                "preflight",
                "previous-local:" + "a" * 40,
                "verify:" + "b" * 40,
                "disk",
                "pull",
                "backup",
                "migrate",
                "switch-budget",
                "write:" + "b" * 40,
                "recreate",
                "health",
                "write:" + "a" * 40,
                "recreate",
                "rollback-health",
            ],
        )

    def test_successful_transaction_orders_backup_migration_and_switch(self):
        operations = FakeOperations(self.deploy)
        result = self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(result.previous, operations.previous)
        self.assertEqual(result.current, operations.candidate)
        self.assertEqual(result.migration, "PASS")
        self.assertEqual(result.rollback, "NOT_REQUIRED")
        self.assertLess(operations.events.index("backup"), operations.events.index("migrate"))
        self.assertLess(operations.events.index("migrate"), operations.events.index("write:" + "b" * 40))
        self.assertLess(operations.events.index("disk"), operations.events.index("pull"))
        self.assertEqual(
            operations.events[-2:],
            ["record:" + "b" * 40 + ":" + "a" * 40, "cleanup:" + "b" * 40 + ":" + "a" * 40],
        )
        self.assertEqual(result.image_cleanup, "PASS")

    def test_runtime_switch_force_recreates_only_the_application(self):
        class RecordingRunner:
            def __init__(self):
                self.calls = []

            def run(self, argv, stage, *, timeout, **kwargs):
                kwargs["timeout"] = timeout
                self.calls.append((argv, stage, kwargs))

        operations = self.deploy.ProductionOperations()
        operations.runner = RecordingRunner()
        operations.recreate_app()
        self.assertEqual(
            operations.runner.calls,
            [
                (
                    [
                        self.deploy.COMPOSE,
                        "up",
                        "--detach",
                        "--no-deps",
                        "--force-recreate",
                        "--pull",
                        "never",
                        "app",
                    ],
                    "app-recreate",
                    {"timeout": self.deploy.RECREATE_TIMEOUT_SECONDS},
                )
            ],
        )


if __name__ == "__main__":
    unittest.main()
