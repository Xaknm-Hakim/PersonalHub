"""Regression tests for the production deployment hardening (PR #6).

Background: the October 2026 automatic release failed while pulling the
candidate image because the production root volume was out of space, and the
failure was reported as ``app-health=FAIL``. An independent review then asked
for fail-closed retention, offline rollback, filesystem-accurate disk checks,
aligned time budgets, and safer installation. Each class below pins one of
those findings.
"""

from __future__ import annotations

import ast
import copy
import errno
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import time
import types
import unittest
from unittest import mock

from jinja2 import Environment, StrictUndefined
import yaml

sys.path.insert(0, str(Path(__file__).parent))
from test_personalhub_deploy import FakeOperations, TEMPLATE, load_deploy_module  # noqa: E402

ANSIBLE_ROOT = Path(__file__).parents[1]
REPO_ROOT = Path(__file__).parents[3]
GROUP_VARS = ANSIBLE_ROOT / "group_vars/personalhub_hosts.yml"
RUNTIME_TASKS = ANSIBLE_ROOT / "roles/personalhub_runtime/tasks/main.yml"
BACKUP_UNIT = ANSIBLE_ROOT / "roles/personalhub_runtime/templates/personalhub-postgres-backup.service.j2"
DEPLOY_WORKFLOW = REPO_ROOT / ".github/workflows/deploy-production.yml"
SSM_DOCUMENT_TF = REPO_ROOT / "infra/terraform/production/github_deploy.tf"
GIB = 1024 * 1024 * 1024
MIB = 1024 * 1024

# A stderr sample mixing a real failure cause with material that must never be
# echoed (account-specific registry host, bearer-like token, request id).
SENSITIVE_STDERR = (
    b"failed to register layer: write /var/lib/docker/overlay2/abc/diff/app/node_modules/x: "
    b"no space left on device; registry=210855481769.dkr.ecr.ap-southeast-1.amazonaws.com "
    b"Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.SECRET request-id=0f3e"
)


def completed(argv=None, returncode=0, stdout=b"", stderr=b""):
    return subprocess.CompletedProcess(argv or [], returncode, stdout, stderr)


class ScriptedRunner:
    """Fake CommandRunner answering by argv prefix.

    ``timeout`` is a required keyword, exactly like the real runner, so any
    helper code path that forgets to bound a command fails these tests.
    """

    def __init__(self, module, responses):
        self.module = module
        self.responses = responses
        self.calls = []

    def run(self, argv, stage, *, timeout, input_bytes=None, check=True, classify=False):
        assert isinstance(timeout, (int, float)) and timeout > 0, (argv, timeout)
        self.calls.append(argv)
        for prefix, response in self.responses:
            if argv[: len(prefix)] == prefix:
                result = response(argv) if callable(response) else response
                if isinstance(result, Exception):
                    raise result
                if check and result.returncode != 0:
                    detail = self.module.classify_failure(result.stderr) if classify else None
                    raise self.module.DeploymentError(stage, detail=detail)
                return result
        raise AssertionError(f"unexpected command: {argv}")


class HardeningTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.deploy = load_deploy_module()
        cls.repository = cls.deploy.IMAGE_REPOSITORY

    def release(self, char: str, digit: str):
        return self.deploy.Release(char * 40, "sha256:" + digit * 64)

    def local_image(self, release, image_digit: str, **overrides):
        """An inspected local image that verify_local_image accepts for release."""
        image = {
            "Id": "sha256:" + image_digit * 64,
            "RepoTags": [f"{self.repository}:{release.sha}"],
            "RepoDigests": [f"{self.repository}@{release.digest}"],
            "Created": "2026-10-01T00:00:00Z",
            "Size": 400_000_000,
            "Os": "linux",
            "Architecture": "arm64",
            "Config": {
                "Labels": {
                    "org.opencontainers.image.revision": release.sha,
                    "org.opencontainers.image.source": self.deploy.EXPECTED_SOURCE,
                }
            },
        }
        image.update(overrides)
        return image

    def app_container(self, release, image_id: str, **overrides):
        container = {
            "Id": "c" * 64,
            "Image": image_id,
            "Config": {"Image": release.reference},
            "State": {"Status": "running", "Health": {"Status": "healthy"}},
        }
        container.update(overrides)
        return container


# ---------------------------------------------------------------------------
# Retention safety
# ---------------------------------------------------------------------------


class FakeDocker:
    """Answers the Docker commands cleanup and verification use."""

    def __init__(self, test, images, *, containers=None, running=None, rm_fails=()):
        self.test = test
        self.images = images
        self.containers = containers or {}
        self.running = running
        self.rm_fails = set(rm_fails)
        self.by_reference = {}
        for image in images:
            self.by_reference[image["Id"]] = image
            for tag in image.get("RepoTags") or []:
                for digest in image.get("RepoDigests") or []:
                    self.by_reference[f"{tag}@{digest.partition('@')[2]}"] = image

    def responses(self):
        deploy = self.test.deploy

        def inspect_image(argv):
            found = [self.by_reference.get(ref) for ref in argv[3:]]
            if any(item is None for item in found):
                return completed(argv, 1, stderr=b"Error: No such image")
            return completed(argv, stdout=json.dumps(found).encode())

        def list_images(argv):
            return completed(argv, stdout="\n".join(image["Id"] for image in self.images).encode())

        def list_containers(argv):
            return completed(argv, stdout="\n".join(self.containers).encode())

        def inspect_container(argv):
            if argv[3:] == ["personalhub-app-1"]:
                if self.running is None:
                    return completed(argv, 1, stderr=b"No such container")
                return completed(argv, stdout=json.dumps([self.running]).encode())
            return completed(argv, stdout=json.dumps([{"Image": self.containers[c]} for c in argv[3:]]).encode())

        def remove(argv):
            return completed(argv, 1 if argv[-1] in self.rm_fails else 0)

        return [
            ([deploy.DOCKER, "image", "inspect"], inspect_image),
            ([deploy.DOCKER, "image", "ls"], list_images),
            ([deploy.DOCKER, "container", "ls"], list_containers),
            ([deploy.DOCKER, "container", "inspect"], inspect_container),
            ([deploy.DOCKER, "image", "rm"], remove),
        ]


class RetentionSafetyTests(HardeningTestCase):
    def setUp(self):
        self.current = self.release("c", "a")
        self.previous = self.release("b", "b")
        self.older = self.release("a", "c")
        self.oldest = self.release("9", "d")
        self.images = [
            self.local_image(self.current, "1"),
            self.local_image(self.previous, "2"),
            self.local_image(self.older, "3"),
            self.local_image(self.oldest, "4"),
        ]

    def operations(self, images=None, **kwargs):
        operations = self.deploy.ProductionOperations()
        fake = FakeDocker(self, images if images is not None else self.images, **kwargs)
        operations.runner = ScriptedRunner(self.deploy, fake.responses())
        return operations

    def removals(self, operations):
        return [call for call in operations.runner.calls if call[1:3] == ["image", "rm"]]

    def test_removes_only_older_releases_with_no_prune_and_without_force(self):
        operations = self.operations()
        report = operations.cleanup_obsolete_images(self.current, self.previous)
        self.assertEqual((report.status, report.removed, report.retained), ("PASS", 2, 2))
        self.assertEqual(report.reclaimed_bytes, 800_000_000)
        self.assertEqual(
            self.removals(operations),
            [
                [self.deploy.DOCKER, "image", "rm", "--no-prune", self.images[2]["Id"]],
                [self.deploy.DOCKER, "image", "rm", "--no-prune", self.images[3]["Id"]],
            ],
        )
        for call in operations.runner.calls:
            for forbidden in ("--force", "-f", "prune", "volume", "system", "builder", "network"):
                self.assertNotIn(forbidden, call)
            self.assertNotIn("postgres", " ".join(call))

    def assert_fails_closed(self, operations, current, previous):
        report = operations.cleanup_obsolete_images(current, previous)
        self.assertEqual(report.status, "SKIPPED_UNVERIFIED")
        self.assertEqual(self.removals(operations), [])

    def test_missing_previous_metadata_fails_closed(self):
        self.assert_fails_closed(self.operations(), self.current, None)

    def test_previous_equal_to_current_fails_closed(self):
        self.assert_fails_closed(self.operations(), self.current, self.current)

    def test_previous_image_missing_locally_fails_closed(self):
        images = [image for image in self.images if image["Id"] != self.images[1]["Id"]]
        self.assert_fails_closed(self.operations(images), self.current, self.previous)

    def test_current_image_with_wrong_digest_fails_closed(self):
        images = list(self.images)
        images[0] = self.local_image(self.current, "1", RepoDigests=[f"{self.repository}@sha256:{'f' * 64}"])
        fake = FakeDocker(self, images)
        fake.by_reference[self.current.reference] = images[0]
        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(self.deploy, fake.responses())
        self.assert_fails_closed(operations, self.current, self.previous)

    def test_previous_image_with_wrong_revision_label_fails_closed(self):
        images = list(self.images)
        images[1] = self.local_image(
            self.previous,
            "2",
            Config={"Labels": {"org.opencontainers.image.revision": "e" * 40,
                               "org.opencontainers.image.source": self.deploy.EXPECTED_SOURCE}},
        )
        self.assert_fails_closed(self.operations(images), self.current, self.previous)

    def test_ambiguous_same_image_for_current_and_previous_fails_closed(self):
        images = list(self.images)
        images[1] = dict(self.local_image(self.previous, "1"))
        fake = FakeDocker(self, images)
        fake.by_reference[self.current.reference] = self.local_image(self.current, "1")
        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(self.deploy, fake.responses())
        self.assert_fails_closed(operations, self.current, self.previous)

    def test_images_without_digests_or_foreign_references_are_never_selected(self):
        no_digest = self.local_image(self.older, "5", RepoDigests=[])
        foreign = self.local_image(self.older, "6", RepoTags=[f"{self.repository}:{'a' * 40}", "postgres:16-alpine"])
        foreign_digest = self.local_image(self.older, "7", RepoDigests=["docker.io/library/postgres@sha256:" + "7" * 64])
        manual = self.local_image(self.older, "8", RepoTags=[f"{self.repository}:latest"])
        no_labels = self.local_image(self.older, "9", Config={"Labels": {}})
        foreign_source = self.local_image(
            self.older, "a",
            Config={"Labels": {"org.opencontainers.image.revision": self.older.sha,
                               "org.opencontainers.image.source": "https://github.com/other/repo"}},
        )
        tag_label_mismatch = self.local_image(self.older, "b", RepoTags=[f"{self.repository}:{'e' * 40}"])
        wrong_arch = self.local_image(self.older, "c", Architecture="amd64")
        digest_only_no_labels = self.local_image(self.older, "d", RepoTags=[], Config={})
        removable, skipped = self.deploy.select_obsolete_images(
            [no_digest, foreign, foreign_digest, manual, no_labels, foreign_source, tag_label_mismatch,
             wrong_arch, digest_only_no_labels, {"Id": "bad"}],
            set(), set(),
        )
        self.assertEqual(removable, [])
        self.assertEqual(skipped, 10)

    # Synthetic digest-only (empty RepoTags) shape; the production shape is
    # covered by ProductionContainerdInventoryTests below.
    def test_digest_only_image_is_selected_when_identity_is_proven(self):
        digest_only = self.local_image(self.older, "5", RepoTags=[])
        removable, skipped = self.deploy.select_obsolete_images([digest_only], set(), set())
        self.assertEqual((removable, skipped), ([digest_only], 0))

    # Synthetic variations of the production digest-style RepoTags shape.
    def test_digest_style_repo_tags_accepted_only_when_also_in_repo_digests(self):
        ref = f"{self.repository}@{self.older.digest}"
        ok = self.local_image(self.older, "5", RepoTags=[ref])
        mixed = self.local_image(self.older, "6", RepoTags=[f"{self.repository}:{self.older.sha}", ref])
        inconsistent = self.local_image(self.older, "7", RepoTags=[f"{self.repository}@sha256:{'e' * 64}"])
        foreign = self.local_image(self.older, "8", RepoTags=["docker.io/library/postgres@" + self.older.digest])
        malformed = self.local_image(self.older, "9", RepoTags=[f"{self.repository}@sha256:xyz"], RepoDigests=[ref])
        removable, skipped = self.deploy.select_obsolete_images([ok, mixed, inconsistent, foreign, malformed], set(), set())
        self.assertEqual(removable, [ok, mixed])
        self.assertEqual(skipped, 3)

    def test_digest_only_current_and_previous_are_protected_by_id_and_digest(self):
        current = self.local_image(self.current, "1", RepoTags=[])
        previous = self.local_image(self.previous, "2", RepoTags=[])
        removable, _ = self.deploy.select_obsolete_images([current, previous], {current["Id"]}, set())
        self.assertEqual(removable, [previous])
        removable, _ = self.deploy.select_obsolete_images(
            [current, previous], set(), set(), frozenset({self.current.digest, self.previous.digest})
        )
        self.assertEqual(removable, [])

    def test_digest_only_in_use_or_foreign_is_kept(self):
        used = self.local_image(self.older, "5", RepoTags=[])
        removable, _ = self.deploy.select_obsolete_images([used], set(), {used["Id"]})
        self.assertEqual(removable, [])
        foreign = self.local_image(self.older, "6", RepoTags=[], RepoDigests=["docker.io/library/postgres@sha256:" + "6" * 64])
        mixed = self.local_image(self.older, "7", RepoTags=[], RepoDigests=[
            f"{self.repository}@{self.older.digest}", "docker.io/library/postgres@sha256:" + "7" * 64])
        removable, skipped = self.deploy.select_obsolete_images([foreign, mixed], set(), set())
        self.assertEqual((removable, skipped), ([], 2))

    def test_images_used_by_any_container_are_kept(self):
        operations = self.operations(containers={"e" * 64: self.images[2]["Id"]})
        report = operations.cleanup_obsolete_images(self.current, self.previous)
        self.assertEqual(report.removed, 1)
        self.assertNotIn(self.images[2]["Id"], [call[-1] for call in self.removals(operations)])

    def test_refused_removal_is_partial(self):
        operations = self.operations(rm_fails={self.images[2]["Id"]})
        report = operations.cleanup_obsolete_images(self.current, self.previous)
        self.assertEqual((report.status, report.removed, report.skipped), ("PARTIAL", 1, 1))

    def test_dry_run_reports_without_removing(self):
        operations = self.operations()
        report = operations.cleanup_obsolete_images(self.current, self.previous, apply=False)
        self.assertEqual((report.status, report.removed), ("DRY_RUN", 2))
        self.assertEqual(self.removals(operations), [])

    def test_never_guesses_previous_from_creation_time(self):
        self.assertFalse(hasattr(self.deploy.ProductionOperations, "newest_other_release"))
        self.assertFalse(hasattr(self.deploy, "release_from_image"))
        self.assertNotIn("Created", TEMPLATE.read_text(encoding="utf-8"))

    def test_cleanup_failure_never_fails_a_healthy_release(self):
        operations = FakeOperations(self.deploy, fail_cleanup=True)
        result = self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(result.image_cleanup, "FAIL")
        self.assertNotIn("write:" + "a" * 40, operations.events)

    def test_record_failure_skips_cleanup(self):
        operations = FakeOperations(self.deploy, fail_record=True)
        result = self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(result.image_cleanup, "SKIPPED_RECORD_FAILED")
        self.assertFalse(any(event.startswith("cleanup:") for event in operations.events))

    def test_failed_deployment_never_records_or_cleans(self):
        for kwargs in (
            {"fail_health": True},
            {"fail_migration": True},
            {"fail_pull": "network"},
            {"fail_disk": True},
            {"fail_previous_local": True},
            {"fail_switch_budget": True},
        ):
            with self.subTest(kwargs=kwargs):
                operations = FakeOperations(self.deploy, **kwargs)
                with self.assertRaises(self.deploy.DeploymentError):
                    self.deploy.deploy_transaction("b" * 40, operations)
                self.assertFalse(any(event.startswith(("record:", "cleanup:")) for event in operations.events))


# ---------------------------------------------------------------------------
# Production regression: Docker 29.8.1, containerd image store
# ---------------------------------------------------------------------------

# Sanitized projected `docker image inspect` output collected by Hermes on
# 2026-12-05T11:16:10Z (only the AWS account ID was substituted). Every
# RepoTags entry is the repository@sha256 reference identical to RepoDigests.
PRODUCTION_REPOSITORY = "123456789012.dkr.ecr.ap-southeast-1.amazonaws.com/personalhub-production"
PRODUCTION_INVENTORY_JSON = """
[
  {"Id": "sha256:2a94e3a27cecbbdfeff8487d080e20302dd326535d733cdf49bffeb47dcbe980",
   "RepoTags": ["REPO@sha256:2a94e3a27cecbbdfeff8487d080e20302dd326535d733cdf49bffeb47dcbe980"],
   "RepoDigests": ["REPO@sha256:2a94e3a27cecbbdfeff8487d080e20302dd326535d733cdf49bffeb47dcbe980"],
   "Config": {"Labels": {"org.opencontainers.image.revision": "a1520a444b3060c2551deb0d6fed4e59f1101245",
                         "org.opencontainers.image.source": "https://github.com/Xaknm-Hakim/PersonalHub"}},
   "Os": "linux", "Architecture": "arm64", "Size": 2229044868},
  {"Id": "sha256:612d2f695ca47173e4d01692c66b18a0d9f22156096cf53a9ed13faa3a8c4f3a",
   "RepoTags": ["REPO@sha256:612d2f695ca47173e4d01692c66b18a0d9f22156096cf53a9ed13faa3a8c4f3a"],
   "RepoDigests": ["REPO@sha256:612d2f695ca47173e4d01692c66b18a0d9f22156096cf53a9ed13faa3a8c4f3a"],
   "Config": {"Labels": {"org.opencontainers.image.revision": "6a221dab6509eb13a93def9ed754cb25d207ba07",
                         "org.opencontainers.image.source": "https://github.com/Xaknm-Hakim/PersonalHub"}},
   "Os": "linux", "Architecture": "arm64", "Size": 2213878188},
  {"Id": "sha256:c75d4dc28177784e52b7861c346f1d853929f1e1f6dc0bd3b6b938a5a15994b7",
   "RepoTags": ["REPO@sha256:c75d4dc28177784e52b7861c346f1d853929f1e1f6dc0bd3b6b938a5a15994b7"],
   "RepoDigests": ["REPO@sha256:c75d4dc28177784e52b7861c346f1d853929f1e1f6dc0bd3b6b938a5a15994b7"],
   "Config": {"Labels": {"org.opencontainers.image.revision": "ed8788a3a0d185a1a82f78797756f674cdf00a4c",
                         "org.opencontainers.image.source": "https://github.com/Xaknm-Hakim/PersonalHub"}},
   "Os": "linux", "Architecture": "arm64", "Size": 2214054055}
]
"""


def load_deploy_module_for_production_repository():
    """Render the template's registry/repository so IMAGE_REPOSITORY is the sanitized one."""
    registry, _, repository = PRODUCTION_REPOSITORY.partition("/")
    source = TEMPLATE.read_text(encoding="utf-8")
    source = source.replace("{{ personalhub_ecr_registry }}", registry)
    source = source.replace("{{ personalhub_ecr_repository }}", repository)
    module = types.ModuleType("personalhub_deploy_production_repo")
    exec(compile(source, "personalhub-deploy.py.j2", "exec"), module.__dict__)
    return module


class ProductionContainerdInventoryTests(HardeningTestCase):
    @classmethod
    def setUpClass(cls):
        cls.deploy = load_deploy_module_for_production_repository()
        cls.repository = cls.deploy.IMAGE_REPOSITORY

    def setUp(self):
        self.assertEqual(self.repository, PRODUCTION_REPOSITORY)
        self.images = json.loads(PRODUCTION_INVENTORY_JSON.replace("REPO", PRODUCTION_REPOSITORY))
        self.current = self.deploy.Release(
            "a1520a444b3060c2551deb0d6fed4e59f1101245", self.images[0]["RepoDigests"][0].partition("@")[2]
        )
        self.previous = self.deploy.Release(
            "6a221dab6509eb13a93def9ed754cb25d207ba07", self.images[1]["RepoDigests"][0].partition("@")[2]
        )

    def operations(self, images=None, **kwargs):
        images = images if images is not None else self.images
        fake = FakeDocker(self, images, **kwargs)
        for release in (self.current, self.previous):
            for image in images:
                if f"{self.repository}@{release.digest}" in (image.get("RepoDigests") or []):
                    fake.by_reference[release.reference] = image
        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(self.deploy, fake.responses())
        return operations

    def removals(self, operations):
        return [call[-1] for call in operations.runner.calls if call[1:3] == ["image", "rm"]]

    def test_select_obsolete_images_full_inventory(self):
        keep = {self.images[0]["Id"], self.images[1]["Id"]}
        removable, skipped = self.deploy.select_obsolete_images(self.images, keep, set())
        self.assertEqual(([image["Id"] for image in removable], skipped), ([self.images[2]["Id"]], 0))

    def test_cleanup_removes_only_ed8788a_and_retains_two(self):
        operations = self.operations()
        report = operations.cleanup_obsolete_images(self.current, self.previous)
        self.assertEqual((report.status, report.removed, report.retained, report.skipped), ("PASS", 1, 2, 0))
        self.assertEqual(self.removals(operations), [self.images[2]["Id"]])

    def test_dry_run_changes_nothing(self):
        operations = self.operations()
        report = operations.cleanup_obsolete_images(self.current, self.previous, apply=False)
        self.assertEqual((report.status, report.removed, report.retained, report.skipped), ("DRY_RUN", 1, 2, 0))
        self.assertEqual(self.removals(operations), [])

    def test_current_and_previous_protected_by_digest_alone(self):
        removable, skipped = self.deploy.select_obsolete_images(
            self.images, set(), set(), frozenset({self.current.digest, self.previous.digest})
        )
        self.assertEqual(([image["Id"] for image in removable], skipped), ([self.images[2]["Id"]], 0))

    def test_container_referenced_obsolete_image_is_kept_running_or_stopped(self):
        operations = self.operations(containers={"e" * 64: self.images[2]["Id"]})
        report = operations.cleanup_obsolete_images(self.current, self.previous)
        self.assertEqual((report.removed, report.retained, report.skipped), (0, 3, 0))
        self.assertEqual(self.removals(operations), [])

    def test_mixed_sha_tag_and_digest_references(self):
        tagged = copy.deepcopy(self.images[2])
        tagged["RepoTags"] = [f"{self.repository}:{tagged['Config']['Labels']['org.opencontainers.image.revision']}"] + tagged["RepoTags"]
        removable, skipped = self.deploy.select_obsolete_images([tagged], set(), set())
        self.assertEqual((len(removable), skipped), (1, 0))
        wrong_sha = copy.deepcopy(tagged)
        wrong_sha["RepoTags"][0] = f"{self.repository}:{'0' * 40}"
        self.assertEqual(self.deploy.select_obsolete_images([wrong_sha], set(), set()), ([], 1))

    def test_empty_repo_tags_supported_when_identity_established(self):
        empty = copy.deepcopy(self.images[2])
        empty["RepoTags"] = []
        self.assertEqual(len(self.deploy.select_obsolete_images([empty], set(), set())[0]), 1)

    def test_inconsistent_foreign_malformed_and_ambiguous_are_skipped(self):
        def variant(**changes):
            image = copy.deepcopy(self.images[2])
            image.update(changes)
            return image

        other_digest = f"{self.repository}@sha256:{'f' * 64}"
        foreign_ref = "docker.io/library/postgres@" + self.images[2]["RepoDigests"][0].partition("@")[2]
        cases = {
            "tag digest not in RepoDigests": variant(RepoTags=[other_digest]),
            "foreign RepoTags": variant(RepoTags=[foreign_ref]),
            "foreign RepoDigests": variant(RepoTags=[], RepoDigests=[foreign_ref]),
            "malformed RepoTags": variant(RepoTags=[f"{self.repository}@sha256:abc"]),
            "uppercase sha tag": variant(RepoTags=[f"{self.repository}:{'A' * 40}"]),
            "latest tag": variant(RepoTags=[f"{self.repository}:latest"]),
            "mixed ownership": variant(RepoDigests=self.images[2]["RepoDigests"] + [foreign_ref]),
            "no digests": variant(RepoDigests=[]),
            "wrong source": variant(Config={"Labels": {
                "org.opencontainers.image.revision": "ed8788a3a0d185a1a82f78797756f674cdf00a4c",
                "org.opencontainers.image.source": "https://github.com/other/repo"}}),
            "short revision": variant(Config={"Labels": {
                "org.opencontainers.image.revision": "ed8788a",
                "org.opencontainers.image.source": "https://github.com/Xaknm-Hakim/PersonalHub"}}),
            "missing labels": variant(Config={}),
            "wrong os": variant(Os="windows"),
            "wrong architecture": variant(Architecture="amd64"),
        }
        for name, image in cases.items():
            with self.subTest(name):
                self.assertEqual(self.deploy.select_obsolete_images([image], set(), set()), ([], 1))

    def test_unverifiable_current_fails_closed_without_removal(self):
        images = [image for image in self.images if image["Id"] != self.images[0]["Id"]]
        operations = self.operations(images)
        report = operations.cleanup_obsolete_images(self.current, self.previous)
        self.assertEqual(report.status, "SKIPPED_UNVERIFIED")
        self.assertEqual(self.removals(operations), [])


class OperatorModeTests(HardeningTestCase):
    """prune and record modes against temporary config files."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.release_env = root / "release.env"
        self.previous_env = root / "previous-release.env"
        runtime_env = root / "runtime.env"
        compose_file = root / "compose.yml"
        runtime_env.write_text("X=1\n")
        compose_file.write_text("services: {}\n")
        self.current = self.release("c", "a")
        self.previous = self.release("b", "b")
        self.release_env.write_text(f"PERSONALHUB_IMAGE={self.current.reference}\n")
        self.patches = [
            mock.patch.object(self.deploy, "RELEASE_ENV", self.release_env),
            mock.patch.object(self.deploy, "PREVIOUS_RELEASE_ENV", self.previous_env),
            mock.patch.object(self.deploy, "RUNTIME_ENV", runtime_env),
            mock.patch.object(self.deploy, "COMPOSE_FILE", compose_file),
            mock.patch.object(self.deploy, "LOCK_FILE", root / "deploy.lock"),
        ]
        for patch in self.patches:
            patch.start()
        self.images = [
            self.local_image(self.current, "1"),
            self.local_image(self.previous, "2"),
            self.local_image(self.release("a", "c"), "3"),
        ]
        self.fake = FakeDocker(self, self.images, running=self.app_container(self.current, self.images[0]["Id"]))
        self.runner = ScriptedRunner(self.deploy, self.fake.responses())
        runner = self.runner

        class Operations(self.deploy.ProductionOperations):
            def __init__(inner):
                super().__init__()
                inner.runner = runner

        self.operations_patch = mock.patch.object(self.deploy, "ProductionOperations", Operations)
        self.operations_patch.start()

    def tearDown(self):
        self.operations_patch.stop()
        for patch in self.patches:
            patch.stop()
        self.directory.cleanup()

    def removals(self):
        return [call for call in self.runner.calls if call[1:3] == ["image", "rm"]]

    def quiet(self, function, *args):
        with mock.patch("sys.stdout"), mock.patch("sys.stderr"):
            return function(*args)

    def test_prune_requires_recorded_previous_release(self):
        self.assertEqual(self.quiet(self.deploy.prune_main, True), 1)
        self.assertEqual(self.removals(), [])

    def test_prune_rejects_invalid_or_ambiguous_previous_metadata(self):
        for content in (
            "",
            "PERSONALHUB_PREVIOUS_IMAGE=latest\n",
            f"PERSONALHUB_PREVIOUS_IMAGE={self.previous.reference}\nPERSONALHUB_PREVIOUS_IMAGE={self.previous.reference}\n",
            f"PERSONALHUB_IMAGE={self.previous.reference}\n",
            f"PERSONALHUB_PREVIOUS_IMAGE=other.invalid/repo:{'b' * 40}@{self.previous.digest}\n",
        ):
            with self.subTest(content=content):
                self.previous_env.write_text(content)
                self.assertEqual(self.quiet(self.deploy.prune_main, True), 1)
                self.assertEqual(self.removals(), [])

    def test_prune_with_verified_metadata_removes_only_obsolete_images(self):
        self.previous_env.write_text(f"PERSONALHUB_PREVIOUS_IMAGE={self.previous.reference}\n")
        self.assertEqual(self.quiet(self.deploy.prune_main, True), 0)
        self.assertEqual(self.removals(), [[self.deploy.DOCKER, "image", "rm", "--no-prune", self.images[2]["Id"]]])

    def test_prune_requires_the_running_app_to_be_the_current_release(self):
        self.previous_env.write_text(f"PERSONALHUB_PREVIOUS_IMAGE={self.previous.reference}\n")
        self.fake.running = self.app_container(self.previous, self.images[1]["Id"])
        self.assertEqual(self.quiet(self.deploy.prune_main, True), 1)
        self.assertEqual(self.removals(), [])

    def test_prune_respects_the_deployment_lock(self):
        self.previous_env.write_text(f"PERSONALHUB_PREVIOUS_IMAGE={self.previous.reference}\n")
        import fcntl

        with self.deploy.LOCK_FILE.open("a+b") as held:
            fcntl.flock(held.fileno(), fcntl.LOCK_EX)
            # flock locks are per open file description, so a second open blocks.
            self.assertEqual(self.quiet(self.deploy.prune_main, True), 1)
        self.assertEqual(self.removals(), [])

    def test_record_writes_only_an_operator_verified_previous_release(self):
        self.assertEqual(self.quiet(self.deploy.record_main, self.previous.sha, self.previous.digest), 0)
        self.assertEqual(
            self.previous_env.read_text(),
            f"PERSONALHUB_PREVIOUS_IMAGE={self.previous.reference}\n",
        )

    def test_record_rejects_current_unverified_or_malformed_input(self):
        cases = (
            (self.current.sha, self.current.digest),
            (self.previous.sha, "sha256:" + "f" * 64),
            ("b" * 39, self.previous.digest),
            (self.previous.sha, "sha256:short"),
        )
        for sha, digest in cases:
            with self.subTest(sha=sha, digest=digest):
                self.assertEqual(self.quiet(self.deploy.record_main, sha, digest), 1)
                self.assertFalse(self.previous_env.exists())


# ---------------------------------------------------------------------------
# Offline rollback
# ---------------------------------------------------------------------------


class OfflineRollbackTests(HardeningTestCase):
    def setUp(self):
        self.previous = self.release("a", "1")
        self.previous_image = self.local_image(self.previous, "5")

    def test_previous_image_is_verified_before_anything_irreversible(self):
        operations = FakeOperations(self.deploy, fail_previous_local=True)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(caught.exception.stage, "previous-image-local")
        self.assertFalse(caught.exception.switch_attempted)
        self.assertEqual(operations.events, ["preflight", "previous-local:" + "a" * 40])

    def run_previous_check(self, image, container):
        fake = FakeDocker(self, [image], running=container)
        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(self.deploy, fake.responses())
        operations.verify_previous_image(self.previous)
        return operations

    def test_previous_check_accepts_the_exact_running_local_image(self):
        operations = self.run_previous_check(
            self.previous_image, self.app_container(self.previous, self.previous_image["Id"])
        )
        for call in operations.runner.calls:
            self.assertNotIn(call[0], (self.deploy.AWS, self.deploy.ECR_LOGIN))
            self.assertNotEqual(call[1:2], ["pull"])

    def test_previous_check_rejects_mismatches(self):
        cases = {
            "running container uses another image ID": (
                self.previous_image,
                self.app_container(self.previous, "sha256:" + "9" * 64),
            ),
            "local image lacks the release digest": (
                self.local_image(self.previous, "5", RepoDigests=[]),
                self.app_container(self.previous, self.previous_image["Id"]),
            ),
            "local image is not arm64": (
                self.local_image(self.previous, "5", Architecture="amd64"),
                self.app_container(self.previous, self.previous_image["Id"]),
            ),
        }
        for name, (image, container) in cases.items():
            with self.subTest(name):
                fake = FakeDocker(self, [image], running=container)
                fake.by_reference[self.previous.reference] = image
                operations = self.deploy.ProductionOperations()
                operations.runner = ScriptedRunner(self.deploy, fake.responses())
                with self.assertRaises(self.deploy.DeploymentError) as caught:
                    operations.verify_previous_image(self.previous)
                self.assertEqual(caught.exception.stage, "previous-image-local")

    def test_rollback_recreates_previous_release_with_registry_unreachable(self):
        deploy = self.deploy
        registry_down = completed(returncode=1, stderr=b"dial tcp: lookup registry: no such host")
        healthy = {"State": {"Status": "running", "Health": {"Status": "healthy"}}}

        def inspect(argv):
            service = argv[-1].removeprefix("personalhub-").removesuffix("-1")
            container = dict(healthy, Id=("d" if service == "app" else service[0]) * 64)
            if service == "app":
                container["Config"] = {"Image": self.previous.reference}
                container["Id"] = "e" * 64
            if service == "postgres":
                container["Id"] = "0" * 64
            if service == "cloudflared":
                container["Id"] = "1" * 64
            return completed(argv, stdout=json.dumps([container]).encode())

        runner = ScriptedRunner(
            deploy,
            [
                ([deploy.AWS], registry_down),
                ([deploy.ECR_LOGIN], registry_down),
                ([deploy.DOCKER, "pull"], registry_down),
                ([deploy.COMPOSE, "up"], completed()),
                ([deploy.DOCKER, "container", "inspect"], inspect),
                ([deploy.DOCKER, "exec"], completed()),
                ([deploy.CURL], completed()),
            ],
        )
        with tempfile.TemporaryDirectory() as directory:
            release_env = Path(directory) / "release.env"
            with mock.patch.object(deploy, "RELEASE_ENV", release_env):
                operations = deploy.ProductionOperations()
                operations.runner = runner
                operations.persistent_container_ids = {"postgres": "0" * 64, "cloudflared": "1" * 64}
                operations.write_release(self.previous)
                operations.recreate_app()
                operations.verify_rollback_health()
                self.assertEqual(release_env.read_text(), f"PERSONALHUB_IMAGE={self.previous.reference}\n")
        recreate = [call for call in runner.calls if call[0] == deploy.COMPOSE]
        self.assertEqual(recreate, [[deploy.COMPOSE, "up", "--detach", "--no-deps", "--force-recreate", "--pull", "never", "app"]])
        for call in runner.calls:
            self.assertNotIn(call[0], (deploy.AWS, deploy.ECR_LOGIN))
            self.assertNotEqual(call[:2], [deploy.DOCKER, "pull"])

    def test_migration_never_pulls(self):
        with isolated_state(self.deploy):
            runner = ScriptedRunner(self.deploy, migration_responses(self.deploy))
            operations = self.deploy.ProductionOperations()
            operations.runner = runner
            operations.migrate(self.release("b", "2"))
        argv = runner.calls[0]
        self.assertEqual(argv[argv.index("--pull") + 1], "never")


# ---------------------------------------------------------------------------
# Disk preflight
# ---------------------------------------------------------------------------


class StoragePathTests(HardeningTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.docker_root = root / "docker"
        self.containerd_root = root / "containerd"
        self.backup_root = root / "backup"
        for path in (self.docker_root, self.containerd_root, self.backup_root):
            path.mkdir()
        self.backup_patch = mock.patch.object(self.deploy, "BACKUP_WORK_ROOT", str(self.backup_root))
        self.backup_patch.start()

    def tearDown(self):
        self.backup_patch.stop()
        self.directory.cleanup()

    def operations(self, docker_root, containerd_config, driver_status=None):
        info = {"DockerRootDir": docker_root, "DriverStatus": driver_status or [["Backing Filesystem", "extfs"]]}
        runner = ScriptedRunner(
            self.deploy,
            [
                ([self.deploy.DOCKER, "info"], completed(stdout=json.dumps(info).encode())),
                ([self.deploy.CONTAINERD, "config", "dump"], completed(stdout=containerd_config.encode())),
            ],
        )
        operations = self.deploy.ProductionOperations()
        operations.runner = runner
        return operations

    def config(self, root):
        return f'version = 2\nroot = "{root}"\nstate = "/run/containerd"\n\n[plugins]\n  [plugins.x]\n    root = "/elsewhere"\n'

    def test_resolves_actual_storage_directories(self):
        link = Path(self.directory.name) / "docker-link"
        link.symlink_to(self.docker_root)
        operations = self.operations(str(link), self.config(self.containerd_root))
        paths, snapshotter = operations._storage_paths()
        self.assertEqual(paths["docker-root"], self.docker_root.resolve())
        self.assertEqual(paths["containerd-root"], self.containerd_root.resolve())
        self.assertEqual(paths["backup-work"], self.backup_root.resolve())
        self.assertFalse(snapshotter)

    def test_detects_containerd_image_store(self):
        operations = self.operations(
            str(self.docker_root),
            self.config(self.containerd_root),
            [["driver-type", "io.containerd.snapshotter.v1"]],
        )
        self.assertTrue(operations._storage_paths()[1])

    def test_rejects_invalid_or_unresolved_paths(self):
        cases = {
            "relative docker root": ("var/lib/docker", self.config(self.containerd_root)),
            "missing docker root": (str(self.docker_root / "missing"), self.config(self.containerd_root)),
            "dot-dot docker root": (str(self.docker_root / ".." / "docker"), self.config(self.containerd_root)),
            "docker root is a file": (__file__, self.config(self.containerd_root)),
            "no containerd root": (str(self.docker_root), "version = 2\n"),
            "two containerd roots": (str(self.docker_root), 'root = "/a"\nroot = "/b"\n'),
            "missing containerd root": (str(self.docker_root), self.config(self.containerd_root / "missing")),
        }
        for name, (docker_root, config) in cases.items():
            with self.subTest(name):
                with self.assertRaises(self.deploy.DeploymentError) as caught:
                    self.operations(docker_root, config)._storage_paths()
                self.assertEqual(caught.exception.stage, "disk-storage-paths")

    def test_rejects_missing_backup_workspace(self):
        with mock.patch.object(self.deploy, "BACKUP_WORK_ROOT", str(self.backup_root / "missing")):
            with self.assertRaises(self.deploy.DeploymentError):
                self.operations(str(self.docker_root), self.config(self.containerd_root))._storage_paths()

    def test_containerd_root_is_read_from_top_level_only(self):
        self.assertEqual(self.deploy.parse_containerd_root(self.config("/var/lib/containerd")), "/var/lib/containerd")
        self.assertIsNone(self.deploy.parse_containerd_root('[plugins]\nroot = "/x"\n'))

    def test_accepts_single_and_double_quoted_roots(self):
        parse = self.deploy.parse_containerd_root
        self.assertEqual(parse("root = '/var/lib/containerd'\n"), "/var/lib/containerd")
        self.assertEqual(parse('root = "/var/lib/containerd"\n'), "/var/lib/containerd")
        self.assertEqual(parse(b"root = '/var/lib/containerd'\n"), "/var/lib/containerd")

    def test_rejects_ambiguous_or_nested_roots_in_any_quote_style(self):
        parse = self.deploy.parse_containerd_root
        cases = {
            "duplicate single": "root = '/a'\nroot = '/b'\n",
            "duplicate double": 'root = "/a"\nroot = "/b"\n',
            "duplicate mixed": "root = \"/a\"\nroot = '/b'\n",
            "duplicate mixed reversed": "root = '/a'\nroot = \"/b\"\n",
            "missing": "version = 4\nstate = '/run/containerd'\n",
            "nested single": "[plugins]\nroot = '/x'\n",
            "nested only after top-level table": "version = 4\n[plugins.x]\n  root = '/x'\n",
            "mismatched quotes": "root = '/a\"\n",
        }
        for name, config in cases.items():
            with self.subTest(name):
                self.assertIsNone(parse(config))

    def test_production_containerd_2_3_5_config_discovers_storage(self):
        # Exact `containerd config dump` output observed on production (containerd 2.3.5).
        production = "version = 4\nroot = '/var/lib/containerd'\nstate = '/run/containerd'\n"
        self.assertEqual(self.deploy.parse_containerd_root(production), "/var/lib/containerd")
        # The same format must still resolve through storage discovery (root redirected to a temp dir).
        redirected = production.replace("/var/lib/containerd", str(self.containerd_root))
        paths, snapshotter = self.operations(str(self.docker_root), redirected)._storage_paths()
        self.assertEqual(paths["containerd-root"], self.containerd_root.resolve())
        self.assertFalse(snapshotter)

    def test_single_quoted_missing_root_still_fails_closed(self):
        config = f"version = 4\nroot = '{self.containerd_root / 'missing'}'\n"
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.operations(str(self.docker_root), config)._storage_paths()
        self.assertEqual(caught.exception.stage, "disk-storage-paths")


class BackupMetadataTests(HardeningTestCase):
    def entry(self, invocation, message):
        return json.dumps({"_SYSTEMD_INVOCATION_ID": invocation, "MESSAGE": message})

    def run_lines(self, invocation, size, result="backup-result=PASS", obj=True):
        lines = [self.entry(invocation, "backup-timestamp=20261201T193000000000Z")]
        if obj:
            lines.append(self.entry(
                invocation,
                "backup-object=s3://personalhub-production-210855481769-pg-backups/postgresql/scheduled/"
                "personalhub-20261201T193000000000Z.dump",
            ))
        if size is not None:
            lines.append(self.entry(invocation, f"backup-size-bytes={size}"))
        lines.append(self.entry(invocation, result))
        return lines

    def parse(self, lines):
        rendered = load_rendered_module()
        return rendered.parse_backup_size("\n".join(lines))

    def test_uses_the_most_recent_verified_run(self):
        lines = self.run_lines("1" * 32, 1000) + self.run_lines("2" * 32, 2000) + self.run_lines(
            "3" * 32, 3000, result="backup-result=FAIL stage=upload"
        )
        self.assertEqual(self.parse(lines), 2000)

    def test_rejects_unverifiable_runs(self):
        cases = {
            "no runs": [],
            "missing size": self.run_lines("1" * 32, None),
            "zero size": self.run_lines("1" * 32, 0),
            "missing object": self.run_lines("1" * 32, 10, obj=False),
            "two sizes": self.run_lines("1" * 32, 10) + [self.entry("1" * 32, "backup-size-bytes=20")],
            "bad invocation id": self.run_lines("nothex", 10),
            "garbage": ["not json", "[]"],
        }
        for name, lines in cases.items():
            with self.subTest(name):
                self.assertIsNone(self.parse(lines))

    def test_backup_requirement(self):
        self.assertEqual(self.deploy.required_backup_bytes(1), 512 * MIB)
        self.assertEqual(self.deploy.required_backup_bytes(1 * GIB), 2 * GIB + 256 * MIB)
        with self.assertRaises(self.deploy.DeploymentError):
            self.deploy.required_backup_bytes(0)

    def test_missing_backup_metadata_fails_closed(self):
        runner = ScriptedRunner(self.deploy, [([self.deploy.JOURNALCTL], completed(stdout=b""))])
        operations = self.deploy.ProductionOperations()
        operations.runner = runner
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations._last_backup_bytes()
        self.assertEqual(caught.exception.stage, "backup-capacity-metadata")


def load_rendered_module():
    """Render the template with production vars and import it (backup URI uses vars)."""
    variables = yaml.safe_load(GROUP_VARS.read_text(encoding="utf-8"))
    rendered = Environment(undefined=StrictUndefined).from_string(
        TEMPLATE.read_text(encoding="utf-8")
    ).render(**variables)
    namespace: dict[str, object] = {"__name__": "personalhub_deploy_rendered"}
    exec(compile(rendered, "personalhub-deploy", "exec"), namespace)

    class Module:
        pass

    module = Module()
    module.__dict__.update(namespace)
    return module


class DiskCapacityTests(HardeningTestCase):
    def check(self, *, devices, stats, snapshotter=False, image_bytes=2 * GIB, backup_size=100 * MIB):
        operations = self.deploy.ProductionOperations()
        paths = {role: Path("/" + role) for role in ("docker-root", "containerd-root", "backup-work")}
        with mock.patch.object(operations, "_storage_paths", return_value=(paths, snapshotter)), \
                mock.patch.object(operations, "_last_backup_bytes", return_value=backup_size), \
                mock.patch.object(
                    operations,
                    "_filesystem_usage",
                    side_effect=lambda path, stage: (devices[path.name], *stats[devices[path.name]]),
                ):
            try:
                operations._check_filesystems("disk-capacity", image_bytes, 200_000)
            except self.deploy.DeploymentError as error:
                return operations, error
        return operations, None

    def test_requirements_on_one_filesystem_are_added(self):
        same = {"docker-root": 1, "containerd-root": 1, "backup-work": 1}
        required = 2 * GIB + 256 * MIB + 512 * MIB
        operations, error = self.check(devices=same, stats={1: (required - 1, None)})
        self.assertEqual(error.stage, "disk-capacity")
        self.assertEqual(error.detail, "no-space")
        self.assertEqual(operations.disk_check.required_bytes, required)
        self.assertEqual(operations.disk_check.roles, "backup-work:containerd-root:docker-root")
        _, error = self.check(devices=same, stats={1: (required, None)})
        self.assertIsNone(error)

    def test_backup_filesystem_is_checked_separately(self):
        devices = {"docker-root": 1, "containerd-root": 1, "backup-work": 2}
        operations, error = self.check(devices=devices, stats={1: (100 * GIB, None), 2: (100 * MIB, None)})
        self.assertEqual(error.detail, "no-space")
        self.assertEqual(operations.disk_check.roles, "backup-work")
        self.assertEqual(operations.disk_check.required_bytes, 512 * MIB)

    def test_inode_exhaustion_is_rejected(self):
        same = {"docker-root": 1, "containerd-root": 1, "backup-work": 1}
        operations, error = self.check(devices=same, stats={1: (100 * GIB, 1_000)})
        self.assertEqual(error.detail, "no-inodes")
        self.assertEqual(operations.disk_check.required_inodes, 200_000 + 5_000 + 1_000)

    def test_image_requirement_goes_to_the_active_store(self):
        devices = {"docker-root": 1, "containerd-root": 2, "backup-work": 3}
        stats = {1: (300 * MIB, None), 2: (100 * GIB, None), 3: (100 * GIB, None)}
        _, error = self.check(devices=devices, stats=stats, snapshotter=True)
        self.assertIsNone(error)
        _, error = self.check(devices=devices, stats=stats, snapshotter=False)
        self.assertEqual(error.detail, "no-space")

    def test_observed_production_free_space_is_rejected(self):
        same = {"docker-root": 1, "containerd-root": 1, "backup-work": 1}
        _, error = self.check(devices=same, stats={1: (int(1.2 * 1000**3), None)})
        self.assertEqual(error.detail, "no-space")

    def test_post_cleanup_free_space_is_accepted(self):
        same = {"docker-root": 1, "containerd-root": 1, "backup-work": 1}
        _, error = self.check(devices=same, stats={1: (int(15.97 * 1000**3), 1_000_000)})
        self.assertIsNone(error)

    def test_usage_uses_unprivileged_counts_and_no_inode_limit_means_none(self):
        class Stats:
            f_bavail, f_frsize, f_favail = 10, 4096, 7

            def __init__(self, files):
                self.f_files = files

        with mock.patch.object(self.deploy.os, "statvfs", return_value=Stats(100)):
            device, free, inodes = self.deploy.ProductionOperations._filesystem_usage(Path("/"), "s")
        self.assertEqual((free, inodes), (40960, 7))
        with mock.patch.object(self.deploy.os, "statvfs", return_value=Stats(0)):
            self.assertIsNone(self.deploy.ProductionOperations._filesystem_usage(Path("/"), "s")[2])

    def test_disk_failure_stops_before_pull(self):
        operations = FakeOperations(self.deploy, fail_disk=True)
        with self.assertRaises(self.deploy.DeploymentError):
            self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(operations.events[-1], "disk")

    def test_image_estimate(self):
        self.assertEqual(self.deploy.required_image_bytes(1), 2 * GIB)
        self.assertEqual(self.deploy.required_image_bytes(500_000_000), 500_000_000 * 3 + GIB)
        with self.assertRaises(self.deploy.DeploymentError):
            self.deploy.required_image_bytes(0)

    def test_candidate_size_is_summed_from_arm64_manifest_layers(self):
        arm_digest = "sha256:" + "3" * 64
        index = {
            "images": [
                {
                    "imageId": {"imageDigest": "sha256:" + "2" * 64},
                    "imageManifest": json.dumps(
                        {
                            "manifests": [
                                {"digest": "sha256:" + "4" * 64, "platform": {"os": "unknown", "architecture": "unknown"}},
                                {"digest": arm_digest, "platform": {"os": "linux", "architecture": "arm64"}},
                            ]
                        }
                    ),
                }
            ]
        }
        platform = {"images": [{"imageManifest": json.dumps({"layers": [{"size": 100}, {"size": 250}]})}]}

        def answer(argv):
            image_id = argv[argv.index("--image-ids") + 1]
            body = platform if image_id == f"imageDigest={arm_digest}" else index
            return completed(argv, stdout=json.dumps(body).encode())

        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(self.deploy, [([self.deploy.AWS], answer)])
        self.assertEqual(operations._candidate_compressed_bytes(self.release("b", "2")), 350)


# ---------------------------------------------------------------------------
# Deployment timeouts
# ---------------------------------------------------------------------------


def workflow_env() -> dict[str, object]:
    return yaml.safe_load(DEPLOY_WORKFLOW.read_text(encoding="utf-8"))["env"]


def workflow_step(step_id: str) -> str:
    workflow = yaml.safe_load(DEPLOY_WORKFLOW.read_text(encoding="utf-8"))
    for step in workflow["jobs"]["deploy"]["steps"]:
        if step.get("id") == step_id:
            return step["run"]
    raise AssertionError(step_id)


class TimeBudgetTests(HardeningTestCase):
    def test_every_helper_command_is_bounded(self):
        tree = ast.parse(TEMPLATE.read_text(encoding="utf-8"))
        calls = [
            node
            for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "run"
            and isinstance(node.func.value, ast.Attribute)
            and node.func.value.attr == "runner"
        ]
        self.assertGreater(len(calls), 15)
        for call in calls:
            with self.subTest(line=call.lineno):
                self.assertIn("timeout", [keyword.arg for keyword in call.keywords])
        signature = ast.unparse(
            next(node for node in ast.walk(tree) if isinstance(node, ast.FunctionDef) and node.name == "run").args
        )
        self.assertNotIn("timeout: float | None", signature)

    def test_helper_budget_fits_ssm_and_github_budgets(self):
        deploy = self.deploy
        env = workflow_env()
        delivery = int(env["SSM_DELIVERY_TIMEOUT_SECONDS"])
        wait = int(env["SSM_WAIT_BUDGET_SECONDS"])
        ssm_execution = int(re.search(r'timeoutSeconds\s*=\s*"(\d+)"', SSM_DOCUMENT_TF.read_text()).group(1))
        workflow = yaml.safe_load(DEPLOY_WORKFLOW.read_text(encoding="utf-8"))
        job_minutes = workflow["jobs"]["deploy"]["timeout-minutes"]
        credential_step = next(
            step for step in workflow["jobs"]["deploy"]["steps"]
            if "configure-aws-credentials" in step.get("uses", "")
        )
        credentials = int(credential_step["with"]["role-duration-seconds"])

        # The helper finishes well inside the SSM execution timeout.
        self.assertLessEqual(deploy.HELPER_BUDGET_SECONDS + deploy.HEALTH_ITERATION_MAX_SECONDS, ssm_execution - 300)
        # GitHub waits for delivery + the whole helper budget + a margin.
        self.assertGreaterEqual(wait, delivery + deploy.HELPER_BUDGET_SECONDS + 180)
        # The job and the AWS credentials outlive the wait, with time for verification before it.
        self.assertGreaterEqual(job_minutes * 60, wait + 600)
        self.assertGreaterEqual(credentials, wait + 240)

    def test_checked_in_backup_unit_matches_the_helper_requirements(self):
        unit = BACKUP_UNIT.read_text(encoding="utf-8")
        start = re.search(r"^TimeoutStartSec=(\S+)$", unit, re.M).group(1)
        stop = re.search(r"^TimeoutStopSec=(\S+)$", unit, re.M).group(1)
        self.assertEqual(self.deploy.parse_systemd_timespan(start), self.deploy.BACKUP_UNIT_START_TIMEOUT_SECONDS)
        self.assertEqual(self.deploy.parse_systemd_timespan(stop), self.deploy.BACKUP_UNIT_STOP_TIMEOUT_SECONDS)

    def test_a_full_deployment_fits_when_backup_starts_promptly(self):
        deploy = self.deploy
        needed = (
            deploy.BACKUP_LIFECYCLE_SECONDS + deploy.MIGRATION_LIFECYCLE_SECONDS + deploy.SWITCH_ROLLBACK_RESERVE_SECONDS
        )
        # Preflight and a typical pull take a few minutes; at least ten must remain.
        self.assertLessEqual(needed, deploy.HELPER_BUDGET_SECONDS - 600)

    def test_rollback_reserve_covers_switch_and_rollback(self):
        deploy = self.deploy
        phase = deploy.RECREATE_TIMEOUT_SECONDS + deploy.HEALTH_TIMEOUT_SECONDS + deploy.HEALTH_ITERATION_MAX_SECONDS
        self.assertGreaterEqual(deploy.SWITCH_ROLLBACK_RESERVE_SECONDS, 2 * phase)

    def test_pre_switch_commands_keep_the_rollback_reserve(self):
        operations = self.deploy.ProductionOperations()
        operations.budget.deadline = time.monotonic() + self.deploy.SWITCH_ROLLBACK_RESERVE_SECONDS + 10
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.migrate(self.release("b", "2"))
        self.assertEqual((caught.exception.stage, caught.exception.detail), ("migration", "budget"))
        self.assertEqual(operations.migration, "NOT_RUN")

        operations.budget.deadline = time.monotonic() + self.deploy.SWITCH_ROLLBACK_RESERVE_SECONDS + 200
        self.assertLessEqual(operations._pre_switch(600, "migration"), 200)

    def test_switch_is_refused_without_reserve(self):
        operations = self.deploy.ProductionOperations()
        operations.budget.deadline = time.monotonic() + self.deploy.SWITCH_ROLLBACK_RESERVE_SECONDS - 1
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.ensure_switch_budget()
        self.assertEqual(caught.exception.detail, "budget")
        fake = FakeOperations(self.deploy, fail_switch_budget=True)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, fake)
        self.assertFalse(caught.exception.switch_attempted)
        self.assertNotIn("write:" + "b" * 40, fake.events)

    def test_cleanup_stops_when_budget_is_exhausted(self):
        current, previous = self.release("c", "a"), self.release("b", "b")
        images = [
            self.local_image(current, "1"),
            self.local_image(previous, "2"),
            self.local_image(self.release("a", "c"), "3"),
        ]
        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(self.deploy, FakeDocker(self, images).responses())
        operations.budget.deadline = time.monotonic() + 5
        report = operations.cleanup_obsolete_images(current, previous)
        self.assertEqual(report.status, "SKIPPED_BUDGET")


class SsmPollingTests(HardeningTestCase):
    """Executes the workflow's polling step against a fake aws CLI."""

    def run_poll(self, statuses, budget=2):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        bin_dir = root / "bin"
        bin_dir.mkdir()
        (root / "statuses").write_text("\n".join(statuses) + "\n")
        (bin_dir / "aws").write_text(
            "#!/bin/bash\n"
            'state="$FAKE_ROOT/statuses"\n'
            'if [[ " $* " == *" --query Status "* ]]; then\n'
            '  status=$(head -n 1 "$state")\n'
            '  if [ "$(wc -l < "$state")" -gt 1 ]; then sed -i 1d "$state"; fi\n'
            '  printf "%s\\n" "$status"\n'
            'elif [[ " $* " == *" StandardOutputContent "* ]]; then\n'
            '  printf "deployment-result=PASS\\nfinal-deployed-sha=%s\\n" "$DEPLOY_SHA"\n'
            "else\n"
            '  printf "deployment-result=FAIL stage=x\\n"\n'
            "fi\n"
        )
        (bin_dir / "sleep").write_text("#!/bin/bash\nexit 0\n")
        for tool in ("aws", "sleep"):
            os.chmod(bin_dir / tool, 0o755)
        script = workflow_step("deployment").replace("/tmp/personalhub-deploy", str(root / "pd"))
        env = dict(
            os.environ,
            PATH=f"{bin_dir}:{os.environ['PATH']}",
            FAKE_ROOT=str(root),
            COMMAND_ID="0" * 8 + "-0000-0000-0000-" + "0" * 12,
            DEPLOY_SHA="b" * 40,
            AWS_REGION="x",
            INSTANCE_ID="i-0",
            SSM_WAIT_BUDGET_SECONDS=str(budget),
            GITHUB_STEP_SUMMARY=str(root / "summary"),
        )
        result = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, timeout=60)
        summary = (root / "summary").read_text() if (root / "summary").exists() else ""
        return result, summary

    def test_cancelling_is_not_terminal(self):
        result, _ = self.run_poll(["InProgress", "Cancelling", "Cancelling", "Success"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("deployment-status=Success", result.stdout)

    def test_polling_timeout_is_an_unknown_outcome(self):
        result, summary = self.run_poll(["Cancelling"], budget=1)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("deployment-outcome=UNKNOWN", result.stderr)
        self.assertIn("outcome UNKNOWN", summary)
        self.assertIn("Do not retry", summary)
        self.assertIn("0" * 8 + "-0000", summary)

    def test_terminal_failure_is_reported_as_failed_not_unknown(self):
        result, summary = self.run_poll(["Failed"])
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("UNKNOWN", result.stderr)
        self.assertIn("Production deployment failed", summary)

    def test_command_id_is_reported_at_submission(self):
        script = workflow_step("command")
        submit = script.index("aws ssm send-command")
        self.assertIn("ssm-command-id=", script[submit:])
        self.assertIn("SSM command ID", script[submit:])
        self.assertIn('--timeout-seconds "$SSM_DELIVERY_TIMEOUT_SECONDS"', script)


# ---------------------------------------------------------------------------
# Installation safety
# ---------------------------------------------------------------------------


class InstallationSafetyTests(HardeningTestCase):
    def tasks(self):
        return yaml.safe_load(RUNTIME_TASKS.read_text(encoding="utf-8"))

    def helper_task(self):
        return next(task for task in self.tasks() if task.get("ansible.builtin.template", {}).get("dest") == "/usr/local/sbin/personalhub-deploy")

    def rendered_template(self):
        variables = yaml.safe_load(GROUP_VARS.read_text(encoding="utf-8"))
        return Environment(undefined=StrictUndefined).from_string(TEMPLATE.read_text(encoding="utf-8")).render(**variables)

    def test_template_renders_with_production_vars_and_compiles(self):
        rendered = self.rendered_template()
        compile(rendered, "personalhub-deploy", "exec")
        self.assertNotIn("{{", rendered)
        self.assertIn('BACKUP_WORK_ROOT = "/opt/personalhub/backups/scheduled-work"', rendered)

    def test_helper_task_has_a_dedicated_tag(self):
        self.assertEqual(self.helper_task()["tags"], ["personalhub_deploy_helper"])
        tagged = []
        for path in list((ANSIBLE_ROOT / "roles").glob("*/tasks/*.yml")) + list((ANSIBLE_ROOT / "playbooks").glob("*.yml")):
            text = path.read_text(encoding="utf-8")
            self.assertNotRegex(text, r"(?m)^\s*-\s*always\s*$", path)
            self.assertNotIn("tags: always", text)
            data = yaml.safe_load(text) or []
            for item in data:
                if isinstance(item, dict) and "personalhub_deploy_helper" in (item.get("tags") or []):
                    tagged.append(item["name"])
        self.assertEqual(
            tagged,
            [
                "Install the transactional production deployment helper",
                "Install the production PostgreSQL backup service",
                "Reload systemd for PostgreSQL backup unit changes",
                "Read the effective PostgreSQL backup unit timeouts",
                "Verify the effective PostgreSQL backup unit timeouts",
            ],
        )

    def validate(self, path):
        argv = shlex.split(self.helper_task()["ansible.builtin.template"]["validate"].replace("%s", str(path)))
        self.assertEqual(argv[0], "/usr/bin/python3")
        argv[0] = sys.executable
        return subprocess.run(argv, capture_output=True, timeout=30)

    def test_validate_command_accepts_the_rendered_helper_and_rejects_broken_ones(self):
        task = self.helper_task()["ansible.builtin.template"]
        self.assertIn("%s", task["validate"])
        with tempfile.TemporaryDirectory() as directory:
            good = Path(directory) / "good"
            good.write_text(self.rendered_template())
            self.assertEqual(self.validate(good).returncode, 0)
            bad = Path(directory) / "bad"
            bad.write_text(self.rendered_template().replace("def main() -> int:", "def main( -> int:"))
            self.assertNotEqual(self.validate(bad).returncode, 0)
            self.assertEqual(sorted(os.listdir(directory)), ["bad", "good"])  # no bytecode written


# ---------------------------------------------------------------------------
# Sanitized errors and stage reporting (original PR #6 scope)
# ---------------------------------------------------------------------------


class SanitizedErrorTests(HardeningTestCase):
    def test_failure_categories(self):
        cases = {
            SENSITIVE_STDERR: "no-space",
            b"net/http: TLS handshake timeout": "timeout",
            b"toomanyrequests: Rate exceeded": "rate-limited",
            b"no basic auth credentials": "registry-auth",
            b"Error response from daemon: manifest unknown": "not-found",
            b"Cannot connect to the Docker daemon at unix:///var/run/docker.sock": "docker-daemon",
            b"dial tcp: lookup example: no such host": "network",
            b"something entirely different": "unknown",
            b"": "unknown",
        }
        for output, expected in cases.items():
            with self.subTest(output=output):
                self.assertEqual(self.deploy.classify_failure(output), expected)

    def test_error_detail_is_restricted_to_known_categories(self):
        self.assertIsNone(self.deploy.DeploymentError("candidate-pull", detail="Bearer SECRET").detail)

    def test_real_command_failure_exposes_only_stage_and_category(self):
        runner = self.deploy.CommandRunner()
        script = "printf '%s' \"$1\" >&2; exit 1"
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            runner.run(["/bin/sh", "-c", script, "sh", SENSITIVE_STDERR.decode()], "candidate-pull", timeout=10, classify=True)
        self.assertEqual((caught.exception.stage, caught.exception.detail), ("candidate-pull", "no-space"))
        self.assertEqual(str(caught.exception), "candidate-pull")

    def test_stalled_command_is_killed_and_classified_as_timeout(self):
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.CommandRunner().run(["/bin/sleep", "5"], "candidate-pull", timeout=0.2)
        self.assertEqual(caught.exception.detail, "timeout")


class StageReportingTests(HardeningTestCase):
    def failure_output(self, **kwargs):
        operations = FakeOperations(self.deploy, **kwargs)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        return self.deploy.failure_lines("b" * 40, caught.exception, self.deploy.ProductionOperations())

    def test_pull_failure_is_not_reported_as_application_health_failure(self):
        lines = self.failure_output(fail_pull="no-space")
        for expected in (
            "failed-stage=candidate-pull",
            "failure-detail=no-space",
            "release-switch=NOT_ATTEMPTED",
            "app-health=NOT_SWITCHED",
            "backup-object=NOT_CREATED",
            "migration-result=NOT_RUN",
        ):
            self.assertIn(expected, lines)

    def test_post_switch_failure_reports_attempted_switch_and_rollback(self):
        lines = self.failure_output(fail_health=True)
        for expected in ("failed-stage=post-switch-health", "release-switch=ATTEMPTED", "app-health=FAIL", "application-rollback=PASS"):
            self.assertIn(expected, lines)

    def sample_operations(self):
        operations = self.deploy.ProductionOperations()
        operations.disk_check = self.deploy.FilesystemCheck("backup-work:docker-root", 1_200_000_000, 3 * GIB, 900, 206_000)
        operations.backup_object = (
            "s3://personalhub-production-210855481769-pg-backups/postgresql/scheduled/personalhub-20261012T000000000000Z.dump"
        )
        return operations

    def test_disk_failure_reports_filesystem_bytes_and_inodes(self):
        error = self.deploy.DeploymentError("disk-capacity", detail="no-space")
        lines = self.deploy.failure_lines("b" * 40, error, self.sample_operations())
        for expected in (
            "disk-constrained=backup-work:docker-root",
            "disk-free-bytes=1200000000",
            f"disk-required-bytes={3 * GIB}",
            "disk-free-inodes=900",
            "disk-required-inodes=206000",
        ):
            self.assertIn(expected, lines)

    def allowlist(self, variable):
        fragments = re.findall(variable + r"\+?='([^']*)'", DEPLOY_WORKFLOW.read_text(encoding="utf-8"))
        return re.compile("".join(fragments))

    def test_every_failure_field_passes_the_workflow_allowlist(self):
        pattern = self.allowlist("safe_failure_fields")
        operations = self.sample_operations()
        for switch_attempted in (False, True):
            error = self.deploy.DeploymentError("candidate-pull", "PASS", "no-space", switch_attempted=switch_attempted)
            for line in self.deploy.failure_lines("b" * 40, error, operations):
                with self.subTest(line=line):
                    self.assertRegex(line, pattern)
        self.assertNotRegex("failure-detail=" + SENSITIVE_STDERR.decode(), pattern)
        self.assertNotRegex("failure-detail=`x` $(id)", pattern)

    def test_every_success_field_passes_the_workflow_allowlist(self):
        pattern = self.allowlist("safe_success_fields")
        report = self.deploy.CleanupReport("PASS", 1, 2, 0, 3)
        lines = (
            self.deploy.cleanup_lines(report, report.status)
            + self.deploy.disk_lines(self.sample_operations().disk_check)
            + ["retained-previous-sha=" + "a" * 40]
        )
        for line in lines:
            with self.subTest(line=line):
                self.assertRegex(line, pattern)


class CommandLineTests(HardeningTestCase):
    def test_ssm_shaped_arguments_cannot_reach_operator_modes(self):
        for flag in (self.deploy.PRUNE_FLAG, self.deploy.RECORD_FLAG, self.deploy.APPLY_FLAG):
            self.assertFalse(re.fullmatch(r"[0-9a-f]{40}", flag))
        argv_cases = (
            [self.deploy.PRUNE_FLAG, "--unexpected"],
            [self.deploy.RECORD_FLAG, "a" * 40],
            [self.deploy.APPLY_FLAG],
        )
        for argv in argv_cases:
            with self.subTest(argv=argv):
                with mock.patch.object(self.deploy.os, "geteuid", return_value=0), \
                        mock.patch.object(self.deploy, "prune_main") as prune, \
                        mock.patch.object(self.deploy, "record_main") as record, \
                        mock.patch.object(sys, "argv", ["personalhub-deploy", *argv]), \
                        mock.patch("sys.stderr"):
                    self.assertEqual(self.deploy.main(), 1)
                prune.assert_not_called()
                record.assert_not_called()


# ---------------------------------------------------------------------------
# Backup and migration lifecycle invariants
#
# Invariant 1, unknown is not absent: an observation failure is never taken as
# termination or absence, in the deployment or in manual reconciliation, and a
# marker is cleared only on positive, correlated evidence of a terminal state.
# Invariant 2, the release reserve is kept: each lifecycle runs against one
# absolute deadline that already includes preflight, launch, execution,
# observation, termination, verification and result retrieval.
# ---------------------------------------------------------------------------


class isolated_state:
    """Point the unreconciled marker and lock at a temporary directory."""

    def __init__(self, deploy):
        self.deploy = deploy

    def __enter__(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.patches = [
            mock.patch.object(self.deploy, "STATE_DIR", root / "state"),
            mock.patch.object(self.deploy, "UNRECONCILED_MARKER", root / "state" / "unreconciled-operation"),
            mock.patch.object(self.deploy, "LOCK_FILE", root / "deploy.lock"),
        ]
        for patch in self.patches:
            patch.start()
        return root

    def __exit__(self, *exc):
        for patch in reversed(self.patches):
            patch.stop()
        self.directory.cleanup()
        return False


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class ClockedRunner(ScriptedRunner):
    """ScriptedRunner on a fake clock. ``spend(argv, timeout)`` is how long each command takes.

    The default worst case makes every command use its whole timeout, so the
    tests charge the full overhead of every lifecycle command.
    """

    def __init__(self, module, responses, clock, spend=lambda argv, timeout: timeout):
        super().__init__(module, responses)
        self.clock = clock
        self.spend = spend
        self.timeouts = []

    def run(self, argv, stage, *, timeout, input_bytes=None, check=True, classify=False):
        self.timeouts.append(timeout)
        self.clock.now += min(self.spend(argv, timeout), timeout)
        return super().run(argv, stage, timeout=timeout, input_bytes=input_bytes, check=check, classify=classify)


def timed_out(deploy, stage="migration"):
    return lambda argv: deploy.DeploymentError(stage, detail="timeout")


def unit_state(active="inactive", result="success", invocation="a" * 32, start="10min", stop="30s", reload="no"):
    return (
        f"ActiveState={active}\nSubState=dead\nResult={result}\nInvocationID={invocation}\n"
        f"TimeoutStartUSec={start}\nTimeoutStopUSec={stop}\nNeedDaemonReload={reload}\n"
    ).encode()


BACKUP_JOURNAL = (
    b"backup-object=s3://personalhub-production-210855481769-pg-backups/postgresql/scheduled/"
    b"personalhub-20261204T000000000000Z.dump\nbackup-result=PASS\n"
)
OLD = "1" * 32
NEW = "2" * 32


def systemd_responses(deploy, states, *, start_error=None, queued=lambda: False, show_error=None):
    """states: `systemctl show` outputs, consumed in order (the last one repeats)."""
    remaining = list(states)

    def show(argv):
        if show_error is not None:
            return show_error
        value = remaining.pop(0) if len(remaining) > 1 else remaining[0]
        return completed(argv, stdout=value)

    def jobs(argv):
        return completed(argv, stdout=b"12 personalhub-postgres-backup.service start running\n" if queued() else b"")

    return [
        ([deploy.SYSTEMCTL, "show"], show),
        ([deploy.SYSTEMCTL, "list-jobs"], jobs),
        ([deploy.SYSTEMCTL, "start"], (lambda argv: start_error) if start_error is not None else completed()),
        ([deploy.JOURNALCTL], completed(stdout=BACKUP_JOURNAL)),
    ]


DAEMON_DOWN = completed(
    returncode=1,
    stderr=b"Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n",
)


def no_such_container(name):
    return completed(returncode=1, stderr=f"Error: No such container: {name}\n".encode())


def migration_responses(
    deploy, *, status="exited", exit_code=0, run=None, wait=None, inspect=None, label="migration"
):
    def inspect_response(argv):
        if inspect is not None:
            return inspect(argv) if callable(inspect) else inspect
        document = [
            {
                "Config": {"Labels": {"com.personalhub.role": label}},
                "State": {"Status": status, "ExitCode": exit_code},
            }
        ]
        return completed(argv, stdout=json.dumps(document).encode())

    return [
        ([deploy.DOCKER, "run"], run if run is not None else completed(stdout=b"0123abcd\n")),
        ([deploy.DOCKER, "container", "wait"], wait if wait is not None else completed(stdout=f"{exit_code}\n".encode())),
        ([deploy.DOCKER, "container", "inspect"], inspect_response),
        ([deploy.DOCKER, "container", "rm"], completed()),
        ([deploy.DOCKER, "container", "ls"], completed(stdout=b"")),
    ]


class LifecycleTestCase(HardeningTestCase):
    def setUp(self):
        # The backup URI pattern is rendered from Ansible variables.
        patch = mock.patch.object(self.deploy, "BACKUP_URI_PATTERN", load_rendered_module().BACKUP_URI_PATTERN)
        patch.start()
        self.addCleanup(patch.stop)
        state = isolated_state(self.deploy)
        state.__enter__()
        self.addCleanup(state.__exit__, None, None, None)

    def operations(self, responses, *, remaining=None, spend=lambda argv, timeout: 0):
        clock = FakeClock()
        operations = self.deploy.ProductionOperations(clock=clock, sleep=clock.sleep)
        operations.runner = ClockedRunner(self.deploy, responses, clock, spend)
        operations.target_sha = "b" * 40
        if remaining is not None:
            operations.budget.deadline = clock.now + remaining
        return operations, clock

    def marker(self):
        return self.deploy.UNRECONCILED_MARKER.read_text() if self.deploy.UNRECONCILED_MARKER.exists() else None

    def verbs(self, operations):
        return [call[1:3] for call in operations.runner.calls]

    @property
    def backup_need(self):
        d = self.deploy
        return d.BACKUP_LIFECYCLE_SECONDS + d.MIGRATION_LIFECYCLE_SECONDS + d.SWITCH_ROLLBACK_RESERVE_SECONDS

    @property
    def migration_need(self):
        return self.deploy.MIGRATION_LIFECYCLE_SECONDS + self.deploy.SWITCH_ROLLBACK_RESERVE_SECONDS


class LifecycleBudgetTests(LifecycleTestCase):
    def test_lifecycle_budgets_include_every_phase(self):
        d = self.deploy
        command = d.LIFECYCLE_COMMAND_TIMEOUT_SECONDS
        self.assertEqual(
            d.BACKUP_LIFECYCLE_SECONDS,
            2 * command  # preflight
            + command  # submission
            + d.BACKUP_UNIT_START_TIMEOUT_SECONDS  # execution
            + d.BACKUP_UNIT_STOP_TIMEOUT_SECONDS  # termination
            + d.BACKUP_POLL_SECONDS + 2 * command  # one full observation
            + command,  # journal result retrieval
        )
        self.assertEqual(d.MIGRATION_LIFECYCLE_SECONDS, command + d.MIGRATION_TIMEOUT_SECONDS + command)
        # A full deployment still fits when the backup starts after ten minutes of earlier steps.
        self.assertLessEqual(self.backup_need, d.HELPER_BUDGET_SECONDS - 600)

    def test_insufficient_budget_before_backup_runs_nothing(self):
        operations, _ = self.operations(systemd_responses(self.deploy, [unit_state()]), remaining=self.backup_need - 1)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual((caught.exception.stage, caught.exception.detail), ("backup", "budget"))
        self.assertEqual(operations.runner.calls, [])
        self.assertIsNone(self.marker())

    def test_reproduced_270_second_shortened_wait_is_refused_before_starting(self):
        # Review reproduction: 1,200 s left with 930 s reserved used to leave a 270 s backup wait.
        self.assertEqual(self.deploy.SWITCH_ROLLBACK_RESERVE_SECONDS, 930)
        operations, _ = self.operations(systemd_responses(self.deploy, [unit_state()]), remaining=1200)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual(caught.exception.detail, "budget")
        self.assertEqual(operations.runner.calls, [])

    def test_insufficient_budget_before_migration_runs_nothing(self):
        operations, _ = self.operations(migration_responses(self.deploy), remaining=self.migration_need - 1)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.migrate(self.release("b", "2"))
        self.assertEqual(caught.exception.detail, "budget")
        self.assertEqual(operations.runner.calls, [])
        self.assertIsNone(self.marker())

    def test_backup_with_worst_case_command_overhead_keeps_the_reserve(self):
        # Review scenario 5: preflight, submission and final journal retrieval all take
        # their full timeout, and the unit runs right up to its start timeout.
        d = self.deploy
        activating = 9  # polls of 65 s each while the unit runs
        states = [unit_state(invocation=OLD)] + [unit_state(active="activating", invocation=NEW)] * activating
        states.append(unit_state(invocation=NEW))
        operations, clock = self.operations(
            systemd_responses(d, states), remaining=self.backup_need, spend=lambda argv, timeout: timeout
        )
        started = clock.now
        self.assertTrue(operations.create_backup().startswith("s3://"))
        self.assertIsNone(self.marker())
        self.assertLessEqual(clock.now - started, d.BACKUP_LIFECYCLE_SECONDS)
        self.assertGreaterEqual(operations.budget.remaining(), d.MIGRATION_LIFECYCLE_SECONDS + d.SWITCH_ROLLBACK_RESERVE_SECONDS)
        self.assertEqual(operations.runner.calls[-1][0], d.JOURNALCTL)

    def test_backup_that_never_finishes_keeps_the_reserve(self):
        d = self.deploy
        states = [unit_state(invocation=OLD), unit_state(active="activating", invocation=NEW)]
        operations, clock = self.operations(
            systemd_responses(d, states), remaining=self.backup_need, spend=lambda argv, timeout: timeout
        )
        with self.assertRaises(d.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual(caught.exception.unknown_operation, "backup")
        self.assertGreaterEqual(operations.budget.remaining(), d.MIGRATION_LIFECYCLE_SECONDS + d.SWITCH_ROLLBACK_RESERVE_SECONDS)

    def test_migration_at_the_exact_budget_boundary_keeps_the_reserve(self):
        # Review scenario 4: start with exactly the permitted budget; launch, the full
        # 480 s wait and verification each consume their whole timeout.
        d = self.deploy
        operations, clock = self.operations(
            migration_responses(d), remaining=self.migration_need, spend=lambda argv, timeout: timeout
        )
        operations.migrate(self.release("b", "2"))
        self.assertEqual(operations.migration, "PASS")
        self.assertGreaterEqual(operations.budget.remaining(), d.SWITCH_ROLLBACK_RESERVE_SECONDS)
        operations.ensure_switch_budget()
        # Container removal is not on the reserved path.
        self.assertNotIn(["container", "rm"], self.verbs(operations))

    def test_migration_timing_out_at_the_boundary_keeps_the_reserve(self):
        d = self.deploy
        operations, clock = self.operations(
            migration_responses(d, status="running", wait=timed_out(d)),
            remaining=self.migration_need,
            spend=lambda argv, timeout: timeout,
        )
        with self.assertRaises(d.DeploymentError) as caught:
            operations.migrate(self.release("b", "2"))
        self.assertEqual(caught.exception.unknown_operation, "migration")
        self.assertGreaterEqual(operations.budget.remaining(), d.SWITCH_ROLLBACK_RESERVE_SECONDS)

    def test_every_lifecycle_command_is_bounded_by_its_deadline(self):
        d = self.deploy
        operations, _ = self.operations(migration_responses(d), spend=lambda argv, timeout: timeout)
        operations.migrate(self.release("b", "2"))
        self.assertEqual(
            operations.runner.timeouts,
            [d.LIFECYCLE_COMMAND_TIMEOUT_SECONDS, d.MIGRATION_TIMEOUT_SECONDS, d.LIFECYCLE_COMMAND_TIMEOUT_SECONDS],
        )

    def test_a_slow_launch_shortens_nothing_beyond_the_deadline(self):
        # The wait is measured from the lifecycle's absolute deadline, not restarted after launch.
        d = self.deploy
        spend = {"run": 25}
        operations, clock = self.operations(
            migration_responses(d), spend=lambda argv, timeout: spend.get(argv[1], timeout)
        )
        started = clock.now
        operations.migrate(self.release("b", "2"))
        self.assertLessEqual(clock.now - started, d.MIGRATION_LIFECYCLE_SECONDS)


class BackupLifecycleTests(LifecycleTestCase):
    def starts(self, operations):
        return [call for call in operations.runner.calls if call[:2] == [self.deploy.SYSTEMCTL, "start"]]

    def test_effective_unit_timeouts_must_match(self):
        cases = {
            "old 30 min start timeout": unit_state(start="30min"),
            "infinite start timeout": unit_state(start="infinity"),
            "default 1min 30s stop timeout": unit_state(stop="1min 30s"),
            "unit file changed but not reloaded": unit_state(reload="yes"),
            "properties missing": b"",
        }
        for name, state in cases.items():
            with self.subTest(name):
                operations, _ = self.operations(systemd_responses(self.deploy, [state]))
                with self.assertRaises(self.deploy.DeploymentError) as caught:
                    operations.create_backup()
                self.assertEqual(caught.exception.stage, "backup-unit-config")
                self.assertEqual(self.starts(operations), [])
                self.assertIsNone(self.marker())

    def test_timespan_parser(self):
        parse = self.deploy.parse_systemd_timespan
        self.assertEqual(parse("10min"), 600)
        self.assertEqual(parse("1min 30s"), 90)
        self.assertEqual(parse("30s"), 30)
        self.assertEqual(parse("500ms"), 0.5)
        for value in ("infinity", "", "10 minutes", "-5s"):
            self.assertIsNone(parse(value))

    def test_successful_terminal_state_is_reconciled(self):
        states = [unit_state(invocation=OLD), unit_state(active="activating", invocation=NEW), unit_state(invocation=NEW)]
        operations, _ = self.operations(systemd_responses(self.deploy, states))
        self.assertTrue(operations.create_backup().startswith("s3://"))
        self.assertIsNone(self.marker())
        self.assertEqual(self.starts(operations), [[self.deploy.SYSTEMCTL, "start", "--no-block", self.deploy.BACKUP_SERVICE]])
        journal = operations.runner.calls[-1]
        self.assertIn(f"_SYSTEMD_INVOCATION_ID={NEW}", journal)

    def test_failed_backup_is_terminal_and_known(self):
        states = [unit_state(invocation=OLD), unit_state(active="failed", result="exit-code", invocation=NEW)]
        operations, _ = self.operations(systemd_responses(self.deploy, states))
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual(caught.exception.stage, "backup")
        self.assertIsNone(caught.exception.unknown_operation)
        self.assertIsNone(self.marker())

    def test_client_timeout_while_service_remains_active_is_unknown(self):
        states = [unit_state(invocation=OLD), unit_state(active="activating", invocation=NEW)]
        operations, clock = self.operations(
            systemd_responses(self.deploy, states, start_error=self.deploy.DeploymentError("backup", detail="timeout"))
        )
        started = clock.now
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual((caught.exception.unknown_operation, caught.exception.detail), ("backup", "outcome-unknown"))
        # Waited through execution and termination, not a shortened window.
        self.assertGreaterEqual(clock.now - started, 600 + 30)
        self.assertIn("operation=backup", self.marker())
        self.assertIn("target-sha=" + "b" * 40, self.marker())
        self.assertIn(f"reference={OLD}", self.marker())

    def test_completion_without_a_new_invocation_id_is_not_cleared(self):
        # Review scenario 3: the unit is inactive again but its InvocationID never changed,
        # so there is no evidence that the requested run happened or finished.
        states = [unit_state(invocation=OLD), unit_state(invocation=OLD)]
        operations, clock = self.operations(systemd_responses(self.deploy, states))
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual(caught.exception.unknown_operation, "backup")
        self.assertIn("operation=backup", self.marker())
        self.assertNotIn([self.deploy.JOURNALCTL], [call[:1] for call in operations.runner.calls])

    def test_observation_failures_are_never_terminal(self):
        states = [unit_state(invocation=OLD)]
        responses = systemd_responses(self.deploy, states)
        calls = {"show": 0}

        def show(argv):
            calls["show"] += 1
            if calls["show"] == 1:
                return completed(argv, stdout=unit_state(invocation=OLD))
            return completed(argv, returncode=1, stderr=b"Failed to connect to bus: Connection refused\n")

        responses[0] = ([self.deploy.SYSTEMCTL, "show"], show)
        operations, _ = self.operations(responses)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.create_backup()
        self.assertEqual(caught.exception.unknown_operation, "backup")
        self.assertIsNotNone(self.marker())

    def test_concurrent_backup_is_refused(self):
        for state, queued in ((unit_state(active="activating"), False), (unit_state(), True)):
            with self.subTest(state=state, queued=queued):
                operations, _ = self.operations(systemd_responses(self.deploy, [state], queued=lambda q=queued: q))
                with self.assertRaises(self.deploy.DeploymentError) as caught:
                    operations.create_backup()
                self.assertEqual(caught.exception.stage, "backup-concurrent")
                self.assertEqual(self.starts(operations), [])
                self.assertIsNone(self.marker())


class MigrationLifecycleTests(LifecycleTestCase):
    def migrate(self, responses):
        operations, _ = self.operations(responses)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.migrate(self.release("b", "2"))
        return operations, caught.exception

    def assert_unknown(self, operations, error):
        self.assertEqual((error.unknown_operation, error.detail), ("migration", "outcome-unknown"))
        self.assertIn("operation=migration", self.marker())
        self.assertRegex(self.marker(), r"reference=personalhub-migration-bbbbbbbbbbbb-\d+")
        for verb in self.verbs(operations):
            self.assertNotIn(verb, (["container", "stop"], ["container", "kill"], ["container", "rm"]))
        self.assertNotEqual(operations.migration, "PASS")

    def test_successful_migration_is_reconciled_and_removed_after_the_release(self):
        operations, _ = self.operations(migration_responses(self.deploy))
        operations.migrate(self.release("b", "2"))
        self.assertEqual(operations.migration, "PASS")
        self.assertIsNone(self.marker())
        self.assertEqual(self.verbs(operations), [["run", "--detach"], ["container", "wait"], ["container", "inspect"]])
        run = operations.runner.calls[0]
        self.assertIn(self.deploy.MIGRATION_LABEL, run)
        self.assertNotIn("--rm", run)
        operations.remove_migration_container()
        self.assertEqual(operations.runner.calls[-1][1:3], ["container", "rm"])

    def test_deploy_transaction_removes_the_container_only_after_a_healthy_release(self):
        operations = FakeOperations(self.deploy)
        order = []
        operations.remove_migration_container = lambda: order.append(list(operations.events))
        self.deploy.deploy_transaction("b" * 40, operations)
        self.assertIn("health", " ".join(order[0]))
        self.assertFalse(any(event.startswith("record") for event in order[0]))

    def test_failed_migration_is_terminal_and_known(self):
        operations, error = self.migrate(migration_responses(self.deploy, exit_code=1))
        self.assertIsNone(error.unknown_operation)
        self.assertIsNone(self.marker())

    def test_client_timeout_while_container_remains_active_is_unknown(self):
        operations, error = self.migrate(
            migration_responses(self.deploy, status="running", wait=timed_out(self.deploy))
        )
        self.assert_unknown(operations, error)

    def test_docker_run_timeout_then_daemon_unreachable_is_unknown(self):
        # Review scenario 1.
        operations, error = self.migrate(
            migration_responses(self.deploy, run=timed_out(self.deploy), inspect=DAEMON_DOWN)
        )
        self.assert_unknown(operations, error)
        self.assertNotIn(["container", "wait"], self.verbs(operations))

    def test_docker_run_timeout_then_confirmed_absence_is_still_unknown(self):
        # The daemon may still be creating the container the timed-out client asked for.
        operations, error = self.migrate(
            migration_responses(self.deploy, run=timed_out(self.deploy), inspect=lambda argv: no_such_container(argv[-1]))
        )
        self.assert_unknown(operations, error)

    def test_refused_launch_then_daemon_unreachable_is_unknown(self):
        operations, error = self.migrate(
            migration_responses(self.deploy, run=completed(returncode=125, stderr=b"docker: error\n"), inspect=DAEMON_DOWN)
        )
        self.assert_unknown(operations, error)

    def test_nonzero_launch_exit_with_confirmed_absence_is_unknown(self):
        # Independent review of 5660231: docker run exits 125 after a transport EOF, and an
        # immediate exact-name inspection says "No such container". The request may still
        # have reached the daemon, so this is not a refusal: UNKNOWN, marker kept.
        cases = {
            "transport EOF": b"docker: error during connect: Post \"http://%2Fvar%2Frun%2Fdocker.sock/v1.47/containers/create\": EOF.\n",
            "daemon error response": b"docker: Error response from daemon: Conflict.\n",
            "no output at all": b"",
        }
        for name, stderr in cases.items():
            with self.subTest(name):
                self.deploy.UNRECONCILED_MARKER.unlink(missing_ok=True)
                operations, error = self.migrate(
                    migration_responses(
                        self.deploy,
                        run=completed(returncode=125, stderr=stderr),
                        inspect=lambda argv: no_such_container(argv[-1]),
                    )
                )
                self.assert_unknown(operations, error)
                self.assertNotIn(["container", "wait"], self.verbs(operations))

    def test_nonzero_launch_exit_then_absence_blocks_the_next_deployment(self):
        eof = b"docker: error during connect: Post \"http://%2Fvar%2Frun%2Fdocker.sock/v1.47/containers/create\": EOF.\n"
        operations, error = self.migrate(
            migration_responses(
                self.deploy,
                run=completed(returncode=125, stderr=eof),
                inspect=lambda argv: no_such_container(argv[-1]),
            )
        )
        lines = self.deploy.failure_lines("b" * 40, error, operations)
        self.assertIn("operation-outcome=UNKNOWN", lines)
        self.assertIn("unreconciled-operation=migration", lines)
        del operations

        # A later, separate helper run passes neither the retry guard nor reaches Docker.
        retry, _ = self.operations([])
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("c" * 40, retry)
        self.assertEqual((caught.exception.stage, caught.exception.detail), ("unreconciled-operation", "outcome-unknown"))
        self.assertEqual(retry.runner.calls, [])
        with mock.patch.object(self.deploy.os, "geteuid", return_value=0), mock.patch.object(
            sys, "argv", ["personalhub-deploy", "c" * 40]
        ), mock.patch("sys.stdout"), mock.patch("sys.stderr") as err:
            self.assertEqual(self.deploy.main(), 1)
        printed = "".join(c.args[0] for c in err.write.call_args_list if c.args)
        self.assertIn("failed-stage=unreconciled-operation", printed)
        self.assertIn("operation=migration", self.marker())

    def test_nonzero_launch_exit_with_confirmed_terminal_state_is_known(self):
        # Confirmed terminal handling is unchanged: an exited, labelled container decides.
        for exit_code in (0, 1):
            with self.subTest(exit_code=exit_code):
                self.deploy.UNRECONCILED_MARKER.unlink(missing_ok=True)
                operations, _ = self.operations(
                    migration_responses(self.deploy, exit_code=exit_code, run=completed(returncode=125))
                )
                if exit_code == 0:
                    operations.migrate(self.release("b", "2"))
                    self.assertEqual(operations.migration, "PASS")
                else:
                    with self.assertRaises(self.deploy.DeploymentError) as caught:
                        operations.migrate(self.release("b", "2"))
                    self.assertIsNone(caught.exception.unknown_operation)
                self.assertIsNone(self.marker())

    def test_unexecutable_client_is_known(self):
        operations, error = self.migrate(
            migration_responses(self.deploy, run=lambda argv: self.deploy.DeploymentError("migration", detail="launch"))
        )
        self.assertEqual((error.detail, error.unknown_operation), ("launch", None))
        self.assertIsNone(self.marker())

    def test_container_gone_after_an_accepted_launch_is_unknown(self):
        operations, error = self.migrate(
            migration_responses(self.deploy, inspect=lambda argv: no_such_container(argv[-1]))
        )
        self.assert_unknown(operations, error)

    def test_inconclusive_inspection_is_unknown(self):
        cases = {
            "inspect timeout": timed_out(self.deploy),
            "unparseable output": completed(stdout=b"not json"),
            "other error": completed(returncode=1, stderr=b"Error response from daemon: i/o timeout\n"),
            "absence of a different name": completed(returncode=1, stderr=b"Error: No such container: other\n"),
        }
        for name, inspect in cases.items():
            with self.subTest(name):
                self.deploy.UNRECONCILED_MARKER.unlink(missing_ok=True)
                operations, error = self.migrate(migration_responses(self.deploy, inspect=inspect))
                self.assert_unknown(operations, error)
        with self.subTest("uncorrelated label"):
            self.deploy.UNRECONCILED_MARKER.unlink(missing_ok=True)
            operations, error = self.migrate(migration_responses(self.deploy, label="other"))
            self.assert_unknown(operations, error)
        with self.subTest("created but never started"):
            self.deploy.UNRECONCILED_MARKER.unlink(missing_ok=True)
            operations, error = self.migrate(migration_responses(self.deploy, status="created"))
            self.assert_unknown(operations, error)

    def test_unknown_migration_stops_the_transaction_before_switching(self):
        operations = FakeOperations(self.deploy)

        def unknown(candidate):
            operations.events.append("migrate")
            raise self.deploy.DeploymentError("migration", detail="outcome-unknown", unknown_operation="migration")

        operations.migrate = unknown
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        self.assertFalse(caught.exception.switch_attempted)
        self.assertEqual(operations.events[-1], "migrate")
        lines = self.deploy.failure_lines("b" * 40, caught.exception, self.deploy.ProductionOperations())
        self.assertIn("operation-outcome=UNKNOWN", lines)
        self.assertIn("unreconciled-operation=migration", lines)
        self.assertIn("app-health=NOT_SWITCHED", lines)


class UnreconciledPersistenceTests(LifecycleTestCase):
    def quiet(self, function, *args, **kwargs):
        with mock.patch("sys.stdout") as out, mock.patch("sys.stderr") as err:
            code = function(*args, **kwargs)
        printed = "".join(c.args[0] for c in out.write.call_args_list + err.write.call_args_list if c.args)
        return code, printed

    def test_unknown_state_persists_across_helper_exit_and_the_next_invocation(self):
        # Review scenario 6: one helper run leaves UNKNOWN; a later, separate run is refused.
        first, _ = self.operations(migration_responses(self.deploy, status="running", wait=timed_out(self.deploy)))
        with self.assertRaises(self.deploy.DeploymentError):
            first.migrate(self.release("b", "2"))
        del first

        second, _ = self.operations([])
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("c" * 40, second)
        self.assertEqual((caught.exception.stage, caught.exception.detail), ("unreconciled-operation", "outcome-unknown"))
        self.assertEqual(second.runner.calls, [])

        with mock.patch.object(self.deploy.os, "geteuid", return_value=0), mock.patch.object(
            sys, "argv", ["personalhub-deploy", "c" * 40]
        ):
            code, printed = self.quiet(self.deploy.main)
        self.assertEqual(code, 1)
        self.assertIn("failed-stage=unreconciled-operation", printed)
        self.assertIsNotNone(self.marker())

    def test_an_unreadable_marker_still_blocks(self):
        operations, _ = self.operations([])
        with mock.patch.object(self.deploy.os, "lstat", side_effect=PermissionError):
            with self.assertRaises(self.deploy.DeploymentError) as caught:
                operations.require_reconciled()
        self.assertEqual(caught.exception.stage, "unreconciled-operation")
        self.assertEqual(operations.runner.calls, [])

    def test_running_migration_container_blocks_a_new_deployment(self):
        operations, _ = self.operations([([self.deploy.DOCKER, "container", "ls"], completed(stdout=b"abc\n"))])
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.require_reconciled()
        self.assertEqual(caught.exception.stage, "unreconciled-operation")
        self.assertIn("label=" + self.deploy.MIGRATION_LABEL, operations.runner.calls[0])

    def test_unreachable_docker_blocks_a_new_deployment(self):
        operations, _ = self.operations([([self.deploy.DOCKER, "container", "ls"], DAEMON_DOWN)])
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.require_reconciled()
        self.assertEqual(caught.exception.stage, "unreconciled-operation")

    def test_operator_modes_are_refused_while_unreconciled(self):
        self.deploy.STATE_DIR.mkdir()
        self.deploy.UNRECONCILED_MARKER.write_text("operation=backup\nreference=none\n")
        with mock.patch.object(self.deploy, "ProductionOperations") as factory:
            factory.return_value.require_reconciled.side_effect = self.deploy.DeploymentError("unreconciled-operation")
            self.assertEqual(self.quiet(self.deploy.prune_main, True)[0], 1)
            self.assertEqual(self.quiet(self.deploy.record_main, "b" * 40, "sha256:" + "1" * 64)[0], 1)
            factory.return_value.cleanup_obsolete_images.assert_not_called()
            factory.return_value.record_operator_previous_release.assert_not_called()


class ReconcileTests(LifecycleTestCase):
    NAME = "personalhub-migration-bbbbbbbbbbbb-1764800000"

    def write(self, text):
        self.deploy.STATE_DIR.mkdir(exist_ok=True)
        self.deploy.UNRECONCILED_MARKER.write_text(text)

    def reconcile(self, responses, *, clear):
        runner = ScriptedRunner(self.deploy, responses)
        real = self.deploy.ProductionOperations

        class Operations(real):
            def __init__(inner):
                super().__init__()
                inner.runner = runner

        with mock.patch.object(self.deploy, "ProductionOperations", Operations), mock.patch(
            "sys.stdout"
        ) as out, mock.patch("sys.stderr") as err:
            code = self.deploy.reconcile_main(clear=clear)
        printed = "".join(c.args[0] for c in out.write.call_args_list + err.write.call_args_list if c.args)
        return code, printed

    def test_reconcile_clear_is_refused_while_docker_is_unreachable(self):
        # Review scenario 2.
        self.write(f"operation=migration\nreference={self.NAME}\n")
        code, printed = self.reconcile(migration_responses(self.deploy, inspect=DAEMON_DOWN), clear=True)
        self.assertEqual(code, 1)
        self.assertIn("migration-state=observation-failed", printed)
        self.assertIn("operation-terminal=NO", printed)
        self.assertIsNotNone(self.marker())

    def test_reconcile_never_clears_inconclusive_migration_evidence(self):
        self.write(f"operation=migration\nreference={self.NAME}\n")
        for name, responses in {
            "running": migration_responses(self.deploy, status="running"),
            "created, never started": migration_responses(self.deploy, status="created"),
            "absent": migration_responses(self.deploy, inspect=lambda argv: no_such_container(argv[-1])),
            "inspect timeout": migration_responses(self.deploy, inspect=timed_out(self.deploy)),
            "uncorrelated label": migration_responses(self.deploy, label="other"),
        }.items():
            with self.subTest(name):
                code, printed = self.reconcile(responses, clear=True)
                self.assertEqual(code, 1)
                self.assertIn("operator-reconciliation=REQUIRED", printed)
                self.assertIsNotNone(self.marker())

    def test_confirmed_terminal_migration_allows_safe_reconciliation(self):
        # Review scenario 7.
        self.write(f"operation=migration\nreference={self.NAME}\n")
        code, printed = self.reconcile(migration_responses(self.deploy, exit_code=0), clear=False)
        self.assertEqual(code, 0)
        self.assertIn("database-review=REQUIRED", printed)
        self.assertIn("migration-exit-code=0", printed)
        self.assertIsNotNone(self.marker())
        code, printed = self.reconcile(migration_responses(self.deploy, exit_code=0), clear=True)
        self.assertEqual(code, 0)
        self.assertIn("reconcile=CLEARED", printed)
        self.assertIsNone(self.marker())

    def test_backup_reconcile_requires_a_new_terminal_invocation(self):
        self.write(f"operation=backup\nreference={OLD}\n")
        for name, responses in {
            "still running": systemd_responses(self.deploy, [unit_state(active="activating", invocation=NEW)]),
            "job still queued": systemd_responses(self.deploy, [unit_state(invocation=NEW)], queued=lambda: True),
            "same invocation": systemd_responses(self.deploy, [unit_state(invocation=OLD)]),
            "systemd unreachable": systemd_responses(
                self.deploy, [unit_state()], show_error=completed(returncode=1, stderr=b"Failed to connect to bus\n")
            ),
        }.items():
            with self.subTest(name):
                code, _ = self.reconcile(responses, clear=True)
                self.assertEqual(code, 1)
                self.assertIsNotNone(self.marker())
        code, printed = self.reconcile(
            systemd_responses(self.deploy, [unit_state(active="failed", result="timeout", invocation=NEW)]), clear=True
        )
        self.assertEqual(code, 0)
        self.assertIn("backup-result=timeout", printed)
        self.assertIsNone(self.marker())

    def test_invalid_or_unreadable_marker_is_never_cleared(self):
        for text in ("operation=other\n", "operation=migration\nreference=../../etc\n", "garbage"):
            with self.subTest(text):
                self.write(text)
                code, printed = self.reconcile([], clear=True)
                self.assertEqual(code, 1)
                self.assertIsNotNone(self.marker())


# ---------------------------------------------------------------------------
# Real subprocess classification: only a definitive non-start is "launch"
# ---------------------------------------------------------------------------

FAKE_DOCKER = """\
import sys, time
log, argv = {log!r}, sys.argv[1:]
if argv[:1] == ["run"]:
    name = argv[argv.index("--name") + 1]
    with open(log, "a") as f:
        f.write("run " + name + "\\n")
    sys.stdout.write("0123abcd\\n")
    sys.stdout.flush()
    time.sleep(0.5)
    sys.exit(0)
if argv[:2] == ["container", "inspect"]:
    sys.stderr.write("Error: No such container: " + argv[2] + "\\n")
    sys.exit(1)
if argv[:2] == ["container", "ls"]:
    sys.exit(0)
sys.exit(2)
"""


class RealRunnerTests(LifecycleTestCase):
    def setUp(self):
        super().setUp()
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: subprocess.run(["rm", "-rf", str(self.root)], check=False))
        self.log = self.root / "submissions.log"
        docker = self.root / "docker"
        docker.write_text(f"#!{sys.executable}\n" + FAKE_DOCKER.format(log=str(self.log)))
        docker.chmod(0o755)
        patch = mock.patch.object(self.deploy, "DOCKER", str(docker))
        patch.start()
        self.addCleanup(patch.stop)
        self.runner = self.deploy.CommandRunner()

    def submissions(self):
        return self.log.read_text().splitlines() if self.log.exists() else []

    def enomem_after_submission(self):
        """Make the first poll() after the child recorded its submission fail with ENOMEM."""
        log = self.log
        real = subprocess._PopenSelector
        state = {"raised": False}

        class FailingSelector(real):
            def select(self, timeout=None):
                if not state["raised"] and log.exists():
                    state["raised"] = True
                    raise OSError(errno.ENOMEM, "Cannot allocate memory")
                return super().select(timeout)

        return mock.patch.object(subprocess, "_PopenSelector", FailingSelector), state

    def test_enomem_while_polling_after_submission_is_ambiguous(self):
        patch, state = self.enomem_after_submission()
        with patch, self.assertRaises(self.deploy.DeploymentError) as caught:
            self.runner.run([self.deploy.DOCKER, "run", "--name", "x"], "migration", timeout=20)
        self.assertTrue(state["raised"])
        self.assertEqual(caught.exception.detail, "ambiguous")
        self.assertEqual(self.submissions(), ["run x"])

    def test_enomem_after_migration_submission_keeps_the_barrier(self):
        # Codex reproduction: a real child records the migration submission, then poll()
        # fails with ENOMEM. Previously this was "launch", the marker was cleared and a
        # second migration could be submitted.
        operations = self.deploy.ProductionOperations()
        patch, state = self.enomem_after_submission()
        with patch, self.assertRaises(self.deploy.DeploymentError) as caught:
            operations.migrate(self.release("b", "2"))
        self.assertTrue(state["raised"])
        self.assertEqual((caught.exception.unknown_operation, caught.exception.detail), ("migration", "outcome-unknown"))
        self.assertEqual(len(self.submissions()), 1)
        marker = self.marker()
        self.assertIn("operation=migration", marker)
        self.assertIn("reference=" + self.submissions()[0].split()[1], marker)

        # A fresh helper invocation cannot submit another migration.
        with self.assertRaises(self.deploy.DeploymentError) as retry:
            self.deploy.deploy_transaction("c" * 40, self.deploy.ProductionOperations())
        self.assertEqual(retry.exception.stage, "unreconciled-operation")
        with mock.patch.object(self.deploy.os, "geteuid", return_value=0), mock.patch.object(
            sys, "argv", ["personalhub-deploy", "c" * 40]
        ), mock.patch("sys.stdout"), mock.patch("sys.stderr") as err:
            self.assertEqual(self.deploy.main(), 1)
        self.assertIn("failed-stage=unreconciled-operation", "".join(c.args[0] for c in err.write.call_args_list))
        self.assertEqual(len(self.submissions()), 1)
        self.assertEqual(self.marker(), marker)

    def test_process_creation_failure_is_ambiguous(self):
        # Popen can fail after fork or exec, so even this is not proof of non-submission.
        with mock.patch.object(subprocess, "Popen", side_effect=OSError(errno.ENOMEM, "fork")):
            with self.assertRaises(self.deploy.DeploymentError) as caught:
                self.runner.run([self.deploy.DOCKER, "run"], "migration", timeout=5)
        self.assertEqual(caught.exception.detail, "ambiguous")

        operations = self.deploy.ProductionOperations()
        with mock.patch.object(subprocess, "Popen", side_effect=OSError(errno.EAGAIN, "fork")):
            with self.assertRaises(self.deploy.DeploymentError) as caught:
                operations.migrate(self.release("b", "2"))
        self.assertEqual(caught.exception.unknown_operation, "migration")
        self.assertIsNotNone(self.marker())

    def test_genuinely_missing_executable_is_a_definitive_launch_failure(self):
        missing = self.root / "missing-docker"
        not_executable = self.root / "not-executable"
        not_executable.write_text("#!/bin/sh\n")
        not_executable.chmod(0o644)
        for path in (missing, not_executable, self.root, Path("docker")):
            with self.subTest(path=str(path)):
                with mock.patch.object(subprocess, "Popen") as popen, self.assertRaises(self.deploy.DeploymentError) as caught:
                    self.runner.run([str(path), "run"], "migration", timeout=5)
                self.assertEqual(caught.exception.detail, "launch")
                popen.assert_not_called()

        with mock.patch.object(self.deploy, "DOCKER", str(missing)):
            operations = self.deploy.ProductionOperations()
            with self.assertRaises(self.deploy.DeploymentError) as caught:
                operations.migrate(self.release("b", "2"))
        self.assertEqual((caught.exception.detail, caught.exception.unknown_operation), ("launch", None))
        self.assertIsNone(self.marker())
        self.assertEqual(self.submissions(), [])

    def test_timeout_kills_and_reaps_within_the_command_timeout(self):
        started = time.monotonic()
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.runner.run([sys.executable, "-c", "import time; time.sleep(60)"], "stage", timeout=1.0)
        self.assertEqual(caught.exception.detail, "timeout")
        # Creation, communication and cleanup all fit inside the one timeout (no extra reap).
        self.assertLess(time.monotonic() - started, 1.0 + 0.25)

    def run_on_fake_clock(self, timeout, *, create=0.0, failure, child_exits=False):
        """Drive CommandRunner.run on a fake monotonic clock at the deadline boundary.

        communicate() consumes every second it is offered and then fails with
        ``failure``; wait() consumes every second it is offered and, unless
        child_exits, still finds the child alive (the worst case for reaping).
        """
        clock = FakeClock()
        seen = {}
        process = mock.Mock(stdin=None, stdout=None, stderr=None, returncode=None)

        def popen(*args, **kwargs):
            clock.now += create
            return process

        def communicate(input=None, timeout=None):
            seen["communicate"] = timeout
            clock.now += timeout
            raise failure

        def wait(timeout=None):
            seen["wait"] = timeout
            if child_exits:
                return -9
            clock.now += timeout
            raise subprocess.TimeoutExpired("docker", timeout)

        process.communicate.side_effect = communicate
        process.wait.side_effect = wait
        started = clock.now
        with mock.patch.object(self.deploy, "time", mock.Mock(monotonic=clock)), mock.patch.object(
            subprocess, "Popen", side_effect=popen
        ), self.assertRaises(self.deploy.DeploymentError) as caught:
            self.runner.run([self.deploy.DOCKER, "run"], "migration", timeout=timeout)
        process.kill.assert_called_once()
        return caught.exception, seen, clock.now - started

    def test_communicate_using_its_whole_share_leaves_the_reap_inside_the_timeout(self):
        # Codex boundary: communicate() consumed the entire timeout, then the reap added 5 s.
        reserve = self.deploy.REAP_TIMEOUT_SECONDS
        for timeout in (self.deploy.LIFECYCLE_COMMAND_TIMEOUT_SECONDS, self.deploy.COMMAND_TIMEOUT_SECONDS):
            with self.subTest(timeout=timeout):
                error, seen, elapsed = self.run_on_fake_clock(
                    timeout, failure=subprocess.TimeoutExpired("docker", timeout)
                )
                self.assertEqual(error.detail, "timeout")
                self.assertEqual(seen["communicate"], timeout - reserve)
                self.assertEqual(seen["wait"], reserve)
                self.assertEqual(elapsed, timeout)

    def test_post_creation_failure_at_the_boundary_reaps_only_within_the_time_left(self):
        error, seen, elapsed = self.run_on_fake_clock(30, failure=OSError(errno.ENOMEM, "poll"))
        self.assertEqual(error.detail, "ambiguous")
        self.assertEqual(seen["wait"], self.deploy.REAP_TIMEOUT_SECONDS)
        self.assertEqual(elapsed, 30)

    def test_slow_process_creation_is_charged_to_the_same_deadline(self):
        error, seen, elapsed = self.run_on_fake_clock(
            30, create=10, failure=subprocess.TimeoutExpired("docker", 15)
        )
        self.assertEqual(seen["communicate"], 30 - 10 - self.deploy.REAP_TIMEOUT_SECONDS)
        self.assertEqual(elapsed, 30)

    def test_creation_using_the_whole_timeout_leaves_no_extra_wait(self):
        error, seen, elapsed = self.run_on_fake_clock(30, create=30, failure=subprocess.TimeoutExpired("docker", 0))
        self.assertEqual((seen["communicate"], seen["wait"]), (0, 0))
        self.assertEqual(elapsed, 30)

    def test_short_timeouts_keep_half_for_cleanup(self):
        error, seen, elapsed = self.run_on_fake_clock(2, failure=subprocess.TimeoutExpired("docker", 1))
        self.assertEqual((seen["communicate"], seen["wait"]), (1, 1))
        self.assertEqual(elapsed, 2)

    def test_a_child_that_dies_promptly_is_reaped_immediately(self):
        error, seen, elapsed = self.run_on_fake_clock(
            30, failure=subprocess.TimeoutExpired("docker", 25), child_exits=True
        )
        self.assertEqual(elapsed, 30 - self.deploy.REAP_TIMEOUT_SECONDS)

    def test_lifecycle_deadlines_and_reserve_are_unchanged(self):
        d = self.deploy
        self.assertEqual(d.SWITCH_ROLLBACK_RESERVE_SECONDS, 930)
        self.assertEqual(d.BACKUP_LIFECYCLE_SECONDS, 815)
        self.assertEqual(d.MIGRATION_LIFECYCLE_SECONDS, 540)

    def test_timeout_is_still_ambiguous_for_a_migration_launch(self):
        operations = self.deploy.ProductionOperations()
        with mock.patch.object(operations, "_within", return_value=0.2):
            with self.assertRaises(self.deploy.DeploymentError) as caught:
                operations.migrate(self.release("b", "2"))
        self.assertEqual(caught.exception.unknown_operation, "migration")
        self.assertIsNotNone(self.marker())

    def test_normal_process_behaviour_is_unchanged(self):
        result = self.runner.run(
            [sys.executable, "-c", "import sys; sys.stdout.write(sys.stdin.read().upper()); sys.stderr.write('e')"],
            "stage",
            timeout=10,
            input_bytes=b"abc",
        )
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"ABC", b"e"))
        failing = [sys.executable, "-c", "import sys; sys.stderr.write('no space left on device'); sys.exit(3)"]
        self.assertEqual(self.runner.run(failing, "stage", timeout=10, check=False).returncode, 3)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.runner.run(failing, "stage", timeout=10, classify=True)
        self.assertEqual(caught.exception.detail, "no-space")
        self.assertNotIn("no space", str(caught.exception))

    def test_only_definitive_non_start_clears_a_lifecycle_marker(self):
        # Audit: migrate is the only caller that treats a runner error as proof of
        # non-submission, and it accepts nothing but detail="launch".
        source = TEMPLATE.read_text(encoding="utf-8")
        self.assertEqual(source.count('detail == "launch"'), 1)
        self.assertNotIn('detail == "ambiguous"', source)
        self.assertNotIn("subprocess.run(", source)


class ScopedInstallTests(HardeningTestCase):
    def tasks(self):
        return {task["name"]: task for task in yaml.safe_load(RUNTIME_TASKS.read_text(encoding="utf-8"))}

    def test_scoped_install_reloads_systemd_when_the_unit_changes(self):
        tasks = self.tasks()
        reload = tasks["Reload systemd for PostgreSQL backup unit changes"]
        self.assertTrue(reload["ansible.builtin.systemd_service"]["daemon_reload"])
        self.assertIn("personalhub_deploy_helper", reload["tags"])
        condition = reload["when"]
        # Must not fail when the untagged timer task was skipped.
        self.assertIn("personalhub_runtime_backup_timer_unit is defined", condition)
        self.assertIn("personalhub_runtime_backup_service_unit is changed", condition)
        unit = tasks["Install the production PostgreSQL backup service"]
        self.assertEqual(unit["register"], "personalhub_runtime_backup_service_unit")

    def test_scoped_install_verifies_effective_timeouts_matching_the_helper(self):
        tasks = self.tasks()
        read = tasks["Read the effective PostgreSQL backup unit timeouts"]["ansible.builtin.command"]["argv"]
        self.assertEqual(read[:3], ["/usr/bin/systemctl", "show", "personalhub-postgres-backup.service"])
        for prop in ("TimeoutStartUSec", "TimeoutStopUSec", "NeedDaemonReload"):
            self.assertIn(f"--property={prop}", read)
        assertions = " ".join(tasks["Verify the effective PostgreSQL backup unit timeouts"]["ansible.builtin.assert"]["that"])
        start = re.search(r"TimeoutStartUSec=(\S+?)'", assertions).group(1)
        stop = re.search(r"TimeoutStopUSec=(\S+?)'", assertions).group(1)
        self.assertEqual(self.deploy.parse_systemd_timespan(start), self.deploy.BACKUP_UNIT_START_TIMEOUT_SECONDS)
        self.assertEqual(self.deploy.parse_systemd_timespan(stop), self.deploy.BACKUP_UNIT_STOP_TIMEOUT_SECONDS)
        self.assertIn("NeedDaemonReload=no", assertions)

    def test_scoped_install_leaves_unrelated_tasks_untagged(self):
        for name, task in self.tasks().items():
            if name in (
                "Install the production PostgreSQL backup timer",
                "Enable and start the production PostgreSQL backup timer",
                "Install the production PostgreSQL backup helper",
                "Install the private production Compose definition",
            ):
                with self.subTest(name):
                    self.assertNotIn("tags", task)


if __name__ == "__main__":
    unittest.main()
