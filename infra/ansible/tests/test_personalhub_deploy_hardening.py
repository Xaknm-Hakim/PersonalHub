"""Regression tests for disk preflight, sanitized errors, and image retention.

The October 2026 automatic release failed while pulling the candidate image
because the production root volume was out of space, and the failure was
reported as ``app-health=FAIL``. These tests pin the hardened behaviour.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess
import sys
import unittest
from unittest import mock

from jinja2 import Environment, StrictUndefined
import yaml

sys.path.insert(0, str(Path(__file__).parent))
from test_personalhub_deploy import FakeOperations, TEMPLATE, load_deploy_module  # noqa: E402

GROUP_VARS = Path(__file__).parents[1] / "group_vars/personalhub_hosts.yml"
DEPLOY_WORKFLOW = Path(__file__).parents[3] / ".github/workflows/deploy-production.yml"
GIB = 1024 * 1024 * 1024

# A stderr sample that mixes a real failure cause with material that must never
# be echoed (account-specific registry host, bearer-like token, request id).
SENSITIVE_STDERR = (
    b"failed to register layer: write /var/lib/docker/overlay2/abc/diff/app/node_modules/x: "
    b"no space left on device; registry=210855481769.dkr.ecr.ap-southeast-1.amazonaws.com "
    b"Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.SECRET request-id=0f3e"
)


def completed(argv, returncode=0, stdout=b"", stderr=b""):
    return subprocess.CompletedProcess(argv, returncode, stdout, stderr)


class ScriptedRunner:
    """Fake CommandRunner that answers by argv prefix and records every call."""

    def __init__(self, module, responses):
        self.module = module
        self.responses = responses
        self.calls = []

    def run(self, argv, stage, *, input_bytes=None, check=True, timeout=None, classify=False):
        self.calls.append(argv)
        for prefix, response in self.responses:
            if argv[: len(prefix)] == prefix:
                result = response(argv) if callable(response) else response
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

    def image(self, image_id_digit: str, sha_char: str, digest_digit: str, **extra):
        image = {
            "Id": "sha256:" + image_id_digit * 64,
            "RepoTags": [f"{self.repository}:{sha_char * 40}"],
            "RepoDigests": [f"{self.repository}@sha256:{digest_digit * 64}"],
            "Created": "2026-10-01T00:00:00Z",
            "Size": 400_000_000,
        }
        image.update(extra)
        return image


class TemplateRenderingTests(HardeningTestCase):
    def test_template_renders_with_production_vars_and_compiles(self):
        variables = yaml.safe_load(GROUP_VARS.read_text(encoding="utf-8"))
        rendered = Environment(undefined=StrictUndefined).from_string(
            TEMPLATE.read_text(encoding="utf-8")
        ).render(**variables)
        compile(rendered, "personalhub-deploy", "exec")
        self.assertNotIn("{{", rendered)
        self.assertIn('PREVIOUS_RELEASE_ENV = Path("/etc/personalhub/previous-release.env")', rendered)


class DiskCapacityPreflightTests(HardeningTestCase):
    def test_disk_failure_stops_before_pull_backup_and_switch(self):
        operations = FakeOperations(self.deploy, fail_disk=True)
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(caught.exception.stage, "disk-capacity")
        self.assertEqual(caught.exception.detail, "no-space")
        self.assertFalse(caught.exception.switch_attempted)
        self.assertEqual(operations.events, ["preflight", "verify:" + "b" * 40, "disk"])

    def test_required_free_space_scales_with_compressed_layers_and_has_a_floor(self):
        self.assertEqual(self.deploy.required_free_bytes(1), 2 * GIB)
        self.assertEqual(self.deploy.required_free_bytes(500_000_000), 500_000_000 * 3 + GIB)
        with self.assertRaises(self.deploy.DeploymentError):
            self.deploy.required_free_bytes(0)

    def test_observed_production_free_space_is_rejected(self):
        operations = self.deploy.ProductionOperations()
        candidate = self.release("b", "2")
        with mock.patch.object(operations, "_candidate_compressed_bytes", return_value=250_000_000), \
                mock.patch.object(operations, "_free_bytes", return_value=int(1.2 * 1000**3)):
            with self.assertRaises(self.deploy.DeploymentError) as caught:
                operations.ensure_disk_capacity(candidate)
        self.assertEqual(caught.exception.stage, "disk-capacity")
        self.assertEqual(operations.disk_capacity.free_bytes, int(1.2 * 1000**3))
        self.assertEqual(operations.disk_capacity.required_bytes, 2 * GIB)

    def test_sufficient_free_space_passes(self):
        operations = self.deploy.ProductionOperations()
        with mock.patch.object(operations, "_candidate_compressed_bytes", return_value=250_000_000), \
                mock.patch.object(operations, "_free_bytes", return_value=10 * GIB):
            operations.ensure_disk_capacity(self.release("b", "2"))
        self.assertEqual(operations.disk_capacity.required_bytes, 2 * GIB)

    def test_candidate_size_is_summed_from_arm64_manifest_layers(self):
        arm_digest = "sha256:" + "3" * 64
        index = {
            "images": [
                {
                    "imageManifest": json.dumps(
                        {
                            "manifests": [
                                {"digest": "sha256:" + "4" * 64, "platform": {"os": "unknown", "architecture": "unknown"}},
                                {"digest": arm_digest, "platform": {"os": "linux", "architecture": "arm64"}},
                            ]
                        }
                    )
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

    def test_free_space_uses_the_smallest_image_storage_filesystem(self):
        operations = self.deploy.ProductionOperations()
        operations.runner = ScriptedRunner(
            self.deploy,
            [([self.deploy.DOCKER, "info"], completed([], stdout=b'{"DockerRootDir": "/tmp"}'))],
        )
        sizes = {"/var/lib/docker": 5 * GIB, "/var/lib/containerd": 3 * GIB, "/tmp": 9 * GIB}

        class Stats:
            def __init__(self, free):
                self.f_bavail = free
                self.f_frsize = 1

        with mock.patch.object(self.deploy.Path, "is_dir", return_value=True), \
                mock.patch.object(self.deploy.os, "statvfs", side_effect=lambda path: Stats(sizes[str(path)])):
            self.assertEqual(operations._free_bytes("disk-capacity"), 3 * GIB)


class SanitizedErrorTests(HardeningTestCase):
    def test_failure_categories(self):
        cases = {
            SENSITIVE_STDERR: "no-space",
            b"Error response from daemon: Get https://x/v2/: net/http: TLS handshake timeout": "timeout",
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
        error = self.deploy.DeploymentError("candidate-pull", detail="Bearer SECRET")
        self.assertIsNone(error.detail)

    def test_real_command_failure_exposes_only_stage_and_category(self):
        runner = self.deploy.CommandRunner()
        script = "printf '%s' \"$1\" >&2; exit 1"
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            runner.run(["/bin/sh", "-c", script, "sh", SENSITIVE_STDERR.decode()], "candidate-pull", classify=True)
        self.assertEqual(caught.exception.stage, "candidate-pull")
        self.assertEqual(caught.exception.detail, "no-space")
        self.assertEqual(str(caught.exception), "candidate-pull")

    def test_stalled_command_is_bounded_and_classified_as_timeout(self):
        runner = self.deploy.CommandRunner()
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            runner.run(["/bin/sleep", "5"], "candidate-pull", timeout=0.2, classify=True)
        self.assertEqual(caught.exception.detail, "timeout")

    def test_pull_is_bounded_and_classified(self):
        operations = self.deploy.ProductionOperations()
        operations.runner = mock.Mock()
        operations.runner.run.side_effect = [None, self.deploy.DeploymentError("candidate-pull", detail="no-space")]
        with self.assertRaises(self.deploy.DeploymentError):
            operations.pull_candidate(self.release("b", "2"))
        pull_call = operations.runner.run.call_args_list[1]
        self.assertEqual(pull_call.args[1], "candidate-pull")
        self.assertEqual(pull_call.kwargs["timeout"], self.deploy.PULL_TIMEOUT_SECONDS)
        self.assertTrue(pull_call.kwargs["classify"])


class StageReportingTests(HardeningTestCase):
    def failure_output(self, operations_kwargs):
        operations = FakeOperations(self.deploy, **operations_kwargs)
        production = self.deploy.ProductionOperations()
        with self.assertRaises(self.deploy.DeploymentError) as caught:
            self.deploy.deploy_transaction("b" * 40, operations)
        return self.deploy.failure_lines("b" * 40, caught.exception, production)

    def test_pull_failure_is_not_reported_as_application_health_failure(self):
        lines = self.failure_output({"fail_pull": "no-space"})
        self.assertIn("failed-stage=candidate-pull", lines)
        self.assertIn("failure-detail=no-space", lines)
        self.assertIn("release-switch=NOT_ATTEMPTED", lines)
        self.assertIn("app-health=NOT_SWITCHED", lines)
        self.assertIn("backup-object=NOT_CREATED", lines)
        self.assertIn("migration-result=NOT_RUN", lines)
        self.assertNotIn("app-health=FAIL", " ".join(lines))

    def test_post_switch_failure_reports_attempted_switch_and_rollback(self):
        lines = self.failure_output({"fail_health": True})
        self.assertIn("failed-stage=post-switch-health", lines)
        self.assertIn("release-switch=ATTEMPTED", lines)
        self.assertIn("app-health=FAIL", lines)
        self.assertIn("application-rollback=PASS", lines)

    def test_disk_failure_reports_capacity_numbers(self):
        production = self.deploy.ProductionOperations()
        production.disk_capacity = self.deploy.DiskCapacity(1_200_000_000, 2 * GIB)
        error = self.deploy.DeploymentError("disk-capacity", detail="no-space")
        lines = self.deploy.failure_lines("b" * 40, error, production)
        self.assertIn("disk-free-bytes=1200000000", lines)
        self.assertIn(f"disk-required-bytes={2 * GIB}", lines)

    def test_every_failure_field_passes_the_workflow_allowlist(self):
        workflow = DEPLOY_WORKFLOW.read_text(encoding="utf-8")
        fragments = re.findall(r"safe_failure_fields\+?='([^']*)'", workflow)
        pattern = re.compile("".join(fragments))
        production = self.deploy.ProductionOperations()
        production.disk_capacity = self.deploy.DiskCapacity(1, 2)
        production.backup_object = "s3://personalhub-production-210855481769-pg-backups/postgresql/scheduled/personalhub-20261012T000000000000Z.dump"
        for switch_attempted in (False, True):
            error = self.deploy.DeploymentError(
                "candidate-pull", "PASS", "no-space", switch_attempted=switch_attempted
            )
            for line in self.deploy.failure_lines("b" * 40, error, production):
                with self.subTest(line=line):
                    self.assertRegex(line, pattern)
        self.assertNotRegex("failure-detail=" + SENSITIVE_STDERR.decode(), pattern)

    def test_every_success_cleanup_field_is_in_the_workflow_allowlist(self):
        workflow = DEPLOY_WORKFLOW.read_text(encoding="utf-8")
        fragments = re.findall(r"safe_success_fields\+?='([^']*)'", workflow)
        pattern = re.compile("".join(fragments))
        report = self.deploy.CleanupReport("PASS", 1, 2, 0, 3)
        for line in self.deploy.cleanup_lines(report, report.status) + ["retained-previous-sha=" + "a" * 40]:
            with self.subTest(line=line):
                self.assertRegex(line, pattern)


class RetentionTransactionTests(HardeningTestCase):
    def test_cleanup_failure_never_fails_a_healthy_release(self):
        operations = FakeOperations(self.deploy, fail_cleanup=True)
        result = self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(result.image_cleanup, "FAIL")
        self.assertEqual(result.rollback, "NOT_REQUIRED")
        self.assertNotIn("write:" + "a" * 40, operations.events)

    def test_record_failure_skips_cleanup(self):
        operations = FakeOperations(self.deploy, fail_record=True)
        result = self.deploy.deploy_transaction("b" * 40, operations)
        self.assertEqual(result.image_cleanup, "SKIPPED_RECORD_FAILED")
        self.assertFalse(any(event.startswith("cleanup:") for event in operations.events))

    def test_failed_deployment_never_cleans_images(self):
        for kwargs in ({"fail_health": True}, {"fail_migration": True}, {"fail_pull": "network"}, {"fail_disk": True}):
            with self.subTest(kwargs=kwargs):
                operations = FakeOperations(self.deploy, **kwargs)
                with self.assertRaises(self.deploy.DeploymentError):
                    self.deploy.deploy_transaction("b" * 40, operations)
                self.assertFalse(any(event.startswith(("record:", "cleanup:")) for event in operations.events))


class ImageSelectionTests(HardeningTestCase):
    def test_only_unused_full_sha_application_images_are_selected(self):
        current = self.image("1", "c", "a")
        previous = self.image("2", "b", "b")
        obsolete = self.image("3", "a", "c")
        in_use = self.image("4", "d", "d")
        foreign = self.image("5", "e", "e", RepoTags=[f"{self.repository}:{'e' * 40}", "postgres:16-alpine"])
        manual_tag = self.image("6", "f", "f", RepoTags=[f"{self.repository}:latest"])
        untagged = self.image("7", "f", "f", RepoTags=[])
        malformed = {"Id": "not-an-id"}
        keep = {current["Id"], previous["Id"]}
        removable, skipped = self.deploy.select_obsolete_images(
            [current, previous, obsolete, in_use, foreign, manual_tag, untagged, malformed],
            keep,
            {in_use["Id"]},
        )
        self.assertEqual([image["Id"] for image in removable], [obsolete["Id"]])
        self.assertEqual(skipped, 4)

    def test_release_from_image_requires_one_tag_and_one_digest(self):
        image = self.image("1", "c", "a")
        self.assertEqual(self.deploy.release_from_image(image), self.release("c", "a"))
        image["RepoTags"].append(f"{self.repository}:{'d' * 40}")
        self.assertIsNone(self.deploy.release_from_image(image))


class ImageCleanupCommandTests(HardeningTestCase):
    def make_operations(self, images, *, containers=None, rm_fails=(), missing=()):
        deploy = self.deploy
        by_reference = {}
        for image in images:
            for tag in image["RepoTags"]:
                by_reference[tag] = image
                for digest in image["RepoDigests"]:
                    by_reference[f"{tag}@{digest.partition('@')[2]}"] = image
            by_reference[image["Id"]] = image
        containers = containers or {}

        def inspect_image(argv):
            references = argv[3:]
            found = [by_reference[ref] for ref in references if ref in by_reference and ref not in missing]
            if len(found) != len(references):
                return completed(argv, 1, stderr=b"No such image")
            return completed(argv, stdout=json.dumps(found).encode())

        def list_images(argv):
            return completed(argv, stdout="\n".join(image["Id"] for image in images).encode())

        def list_containers(argv):
            return completed(argv, stdout="\n".join(containers).encode())

        def inspect_containers(argv):
            return completed(argv, stdout=json.dumps([{"Image": containers[c]} for c in argv[3:]]).encode())

        def remove(argv):
            return completed(argv, 1 if argv[3] in rm_fails else 0)

        operations = deploy.ProductionOperations()
        operations.runner = ScriptedRunner(
            deploy,
            [
                ([deploy.DOCKER, "image", "inspect"], inspect_image),
                ([deploy.DOCKER, "image", "ls"], list_images),
                ([deploy.DOCKER, "container", "ls"], list_containers),
                ([deploy.DOCKER, "container", "inspect"], inspect_containers),
                ([deploy.DOCKER, "image", "rm"], remove),
            ],
        )
        return operations

    def removal_calls(self, operations):
        return [call for call in operations.runner.calls if call[1:3] == ["image", "rm"]]

    def test_keeps_current_and_previous_and_removes_older_releases(self):
        current, previous = self.image("1", "c", "a"), self.image("2", "b", "b")
        older, oldest = self.image("3", "a", "c"), self.image("4", "9", "d")
        operations = self.make_operations([current, previous, older, oldest])
        report = operations.cleanup_obsolete_images(self.release("c", "a"), self.release("b", "b"))
        self.assertEqual(report.status, "PASS")
        self.assertEqual(report.removed, 2)
        self.assertEqual(report.retained, 2)
        self.assertEqual(report.reclaimed_bytes, 800_000_000)
        self.assertEqual(
            self.removal_calls(operations),
            [[self.deploy.DOCKER, "image", "rm", older["Id"]], [self.deploy.DOCKER, "image", "rm", oldest["Id"]]],
        )

    def test_never_forces_or_prunes_or_touches_volumes(self):
        current, older = self.image("1", "c", "a"), self.image("3", "a", "c")
        operations = self.make_operations([current, older])
        operations.cleanup_obsolete_images(self.release("c", "a"), None)
        for call in operations.runner.calls:
            flattened = " ".join(call)
            for forbidden in ("--force", " -f", "prune", "volume", "system", "builder", "network"):
                self.assertNotIn(forbidden, flattened)
            self.assertNotIn("postgres", flattened)

    def test_images_used_by_any_container_are_kept(self):
        current, older = self.image("1", "c", "a"), self.image("3", "a", "c")
        operations = self.make_operations([current, older], containers={"e" * 64: older["Id"]})
        report = operations.cleanup_obsolete_images(self.release("c", "a"), None)
        self.assertEqual(report.removed, 0)
        self.assertEqual(self.removal_calls(operations), [])

    def test_unresolved_current_release_skips_all_cleanup(self):
        current, older = self.image("1", "c", "a"), self.image("3", "a", "c")
        current_release = self.release("c", "a")
        operations = self.make_operations([current, older], missing={current_release.reference})
        report = operations.cleanup_obsolete_images(current_release, None)
        self.assertEqual(report.status, "SKIPPED_CURRENT_UNRESOLVED")
        self.assertEqual(self.removal_calls(operations), [])

    def test_refused_removal_is_reported_as_partial(self):
        current, older = self.image("1", "c", "a"), self.image("3", "a", "c")
        operations = self.make_operations([current, older], rm_fails={older["Id"]})
        report = operations.cleanup_obsolete_images(self.release("c", "a"), None)
        self.assertEqual(report.status, "PARTIAL")
        self.assertEqual(report.removed, 0)
        self.assertEqual(report.skipped, 1)

    def test_dry_run_reports_without_removing(self):
        current, older = self.image("1", "c", "a"), self.image("3", "a", "c")
        operations = self.make_operations([current, older])
        report = operations.cleanup_obsolete_images(self.release("c", "a"), None, apply=False)
        self.assertEqual(report.status, "DRY_RUN")
        self.assertEqual(report.removed, 1)
        self.assertEqual(self.removal_calls(operations), [])

    def test_fallback_previous_is_the_newest_other_release(self):
        current = self.image("1", "c", "a", Created="2026-09-30T00:00:00Z")
        newer_other = self.image("2", "b", "b", Created="2026-09-20T00:00:00Z")
        older_other = self.image("3", "a", "c", Created="2026-08-01T00:00:00Z")
        operations = self.make_operations([current, newer_other, older_other])
        self.assertEqual(operations.newest_other_release(self.release("c", "a")), self.release("b", "b"))


class CommandLineTests(HardeningTestCase):
    def test_ssm_shaped_arguments_cannot_reach_prune_mode(self):
        # The SSM document only forwards ^[0-9a-f]{40}$, so the prune flags are
        # operator-only. A SHA-shaped argument must take the deployment path.
        self.assertFalse(re.fullmatch(r"[0-9a-f]{40}", self.deploy.PRUNE_FLAG))
        with mock.patch.object(self.deploy.os, "geteuid", return_value=0), \
                mock.patch.object(self.deploy, "prune_main", return_value=0) as prune, \
                mock.patch.object(sys, "argv", ["personalhub-deploy", self.deploy.PRUNE_FLAG, "--unexpected"]):
            self.assertEqual(self.deploy.main(), 1)
        prune.assert_not_called()


if __name__ == "__main__":
    unittest.main()
