"""Release governance: automatic main releases publish only; promotion is manual.

These tests read the GitHub workflow files and execute their promotion-rule
shell steps against a throwaway Git repository and fake ``gh``/``aws`` CLIs.
They never contact GitHub or AWS.
"""

from __future__ import annotations

import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml

REPO_ROOT = Path(__file__).parents[3]
WORKFLOWS = REPO_ROOT / ".github/workflows"
DEPLOY = WORKFLOWS / "deploy-production.yml"
RELEASE = WORKFLOWS / "release-production.yml"
PUBLISH = WORKFLOWS / "publish-image.yml"
CI = WORKFLOWS / "ci.yml"
TERRAFORM = REPO_ROOT / "infra/terraform/production"


def load(path: Path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def triggers(workflow: dict) -> dict:
    # PyYAML reads the bare key `on` as boolean True.
    value = workflow.get("on", workflow.get(True))
    return value if isinstance(value, dict) else {name: None for name in value}


def step(workflow: dict, *, name: str | None = None, step_id: str | None = None, job: str = "deploy") -> str:
    for candidate in workflow["jobs"][job]["steps"]:
        if (name and candidate.get("name") == name) or (step_id and candidate.get("id") == step_id):
            return candidate["run"]
    raise AssertionError(name or step_id)


def git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
        env=dict(
            os.environ,
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@example.invalid",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@example.invalid",
        ),
    ).stdout.strip()


class WorkflowStructureTests(unittest.TestCase):
    def test_deploy_is_dispatch_or_release_call_only(self):
        self.assertEqual(set(triggers(load(DEPLOY))), {"workflow_dispatch", "workflow_call"})

    def test_deploy_call_accepts_only_a_sha_and_promotion(self):
        call = triggers(load(DEPLOY))["workflow_call"]["inputs"]
        self.assertEqual(set(call), {"image_sha", "promotion"})
        self.assertNotIn("rollback", str(triggers(load(DEPLOY))["workflow_call"]))

    def test_promotion_input_is_an_explicit_choice(self):
        inputs = triggers(load(DEPLOY))["workflow_dispatch"]["inputs"]
        self.assertEqual(set(inputs), {"image_sha", "promotion"})
        promotion = inputs["promotion"]
        self.assertEqual(promotion["type"], "choice")
        self.assertEqual(promotion["options"], ["current-main", "rollback"])
        self.assertEqual(promotion["default"], "current-main")
        self.assertTrue(promotion["required"])

    def test_only_the_release_workflow_calls_the_deploy_workflow(self):
        callers = [
            path.name
            for path in WORKFLOWS.glob("*.yml")
            if any(
                job.get("uses") == "./.github/workflows/deploy-production.yml"
                for job in load(path)["jobs"].values()
            )
        ]
        self.assertEqual(callers, ["release-production.yml"])

    def test_automatic_release_chain_is_publish_then_deploy(self):
        release = load(RELEASE)
        self.assertEqual(
            set(release["jobs"]), {"require-green-main-ci", "publish", "deploy", "summarize"}
        )
        self.assertEqual(release["jobs"]["publish"]["uses"], "./.github/workflows/publish-image.yml")
        deploy = release["jobs"]["deploy"]
        self.assertEqual(deploy["uses"], "./.github/workflows/deploy-production.yml")
        self.assertEqual(deploy["with"]["promotion"], "current-main")
        self.assertIn("publish", deploy["needs"])
        self.assertIn("require-green-main-ci", deploy["needs"])
        self.assertEqual(deploy["if"], "needs.publish.result == 'success'")
        self.assertEqual(set(triggers(release)), {"workflow_run"})
        run = triggers(release)["workflow_run"]
        self.assertEqual((run["workflows"], run["branches"]), (["CI"], ["main"]))
        gate = release["jobs"]["require-green-main-ci"]["steps"][0]["run"]
        for check in ('test "$CI_EVENT" = push', 'test "$CI_HEAD_BRANCH" = main', 'test "$CI_CONCLUSION" = success'):
            self.assertIn(check, gate)

    def test_release_gate_requires_the_mcp_adapter_for_the_same_commit(self):
        gate_job = load(RELEASE)["jobs"]["require-green-main-ci"]
        self.assertEqual(gate_job["permissions"], {"actions": "read", "contents": "read"})
        script = step(load(RELEASE), name="Require the MCP adapter gate for the same revision", job="require-green-main-ci")
        self.assertIn("mcp-adapter.yml/runs", script)
        self.assertIn("head_sha=$CI_HEAD_SHA", script)
        self.assertIn('"completed success"', script)

    def test_release_concurrency_never_cancels(self):
        self.assertFalse(load(DEPLOY)["concurrency"]["cancel-in-progress"])
        self.assertEqual(load(DEPLOY)["concurrency"]["group"], "personalhub-production-deploy")
        publish = load(RELEASE)["jobs"]["publish"]["concurrency"]
        self.assertEqual(publish, {"group": "personalhub-production-release", "cancel-in-progress": False})

    def test_failed_or_cancelled_ci_cannot_enter_the_release_group(self):
        release = load(RELEASE)
        self.assertNotIn("concurrency", release)
        gate = release["jobs"]["require-green-main-ci"]
        self.assertNotIn("concurrency", gate)
        # Only the publish job, which needs a successful CI gate, takes the group.
        self.assertEqual(release["jobs"]["publish"]["needs"], "require-green-main-ci")

    def test_only_reviewed_triggers_can_request_aws_credentials(self):
        allowed = {"workflow_dispatch", "workflow_call", "workflow_run"}
        for path in WORKFLOWS.glob("*.yml"):
            workflow = load(path)
            permissions = [workflow.get("permissions") or {}] + [
                job.get("permissions") or {} for job in workflow["jobs"].values()
            ]
            if any(isinstance(p, dict) and p.get("id-token") == "write" for p in permissions):
                with self.subTest(workflow=path.name):
                    self.assertLessEqual(set(triggers(workflow)), allowed)

    def test_publication_is_called_only_by_the_release_workflow(self):
        callers = [
            path.name
            for path in WORKFLOWS.glob("*.yml")
            if "./.github/workflows/publish-image.yml" in path.read_text(encoding="utf-8")
        ]
        self.assertEqual(callers, ["release-production.yml"])

    def test_ci_triggers_stay_unfiltered_for_required_checks(self):
        ci = load(CI)
        self.assertEqual(ci["name"], "CI")
        on = triggers(ci)
        self.assertIsNone(on["pull_request"])
        self.assertEqual(on["push"], {"branches": ["main"]})

    def test_aws_oidc_trust_still_limited_to_main(self):
        self.assertIn('github_main_ref            = "repo:${local.github_owner_identity}/${local.github_repository_identity}:ref:refs/heads/main"',
                      (TERRAFORM / "github_oidc.tf").read_text())
        self.assertIn("values   = [local.github_main_ref]", (TERRAFORM / "github_deploy.tf").read_text())


class PromotionRuleTests(unittest.TestCase):
    """Runs the 'Verify the requested commit belongs to main' step."""

    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        root = Path(cls.directory.name)
        git(root, "init", "-q", "-b", "main")
        commits = []
        for index in range(3):
            (root / "file").write_text(str(index))
            git(root, "add", "file")
            git(root, "commit", "-q", "-m", f"c{index}")
            commits.append(git(root, "rev-parse", "HEAD"))
        git(root, "checkout", "-q", "-b", "side", commits[0])
        (root / "side").write_text("x")
        git(root, "add", "side")
        git(root, "commit", "-q", "-m", "side")
        cls.side = git(root, "rev-parse", "HEAD")
        git(root, "checkout", "-q", "main")
        cls.root = root
        cls.head, cls.older = commits[2], commits[0]
        cls.script = step(load(DEPLOY), name="Verify the requested commit belongs to main")

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def run_rule(self, sha: str, promotion: str, event: str = "workflow_dispatch") -> subprocess.CompletedProcess:
        return subprocess.run(
            ["bash", "-c", self.script],
            cwd=self.root,
            env=dict(os.environ, DEPLOY_SHA=sha, PROMOTION=promotion, GITHUB_EVENT_NAME=event),
            capture_output=True,
            text=True,
            timeout=30,
        )

    def test_rules(self):
        cases = [
            ("current-main head", self.head, "current-main", True),
            ("current-main older SHA", self.older, "current-main", False),
            ("rollback older SHA", self.older, "rollback", True),
            ("rollback head", self.head, "rollback", False),
            ("rollback off-main SHA", self.side, "rollback", False),
            ("current-main off-main SHA", self.side, "current-main", False),
            ("unknown promotion", self.head, "force", False),
        ]
        for name, sha, promotion, allowed in cases:
            with self.subTest(name):
                result = self.run_rule(sha, promotion)
                self.assertEqual(result.returncode == 0, allowed, result.stderr)

    def test_automatic_release_rules(self):
        # An automatic release may pass for an overtaken commit: the pre-invocation
        # re-read marks it SUPERSEDED. Off-main commits are always refused.
        cases = [
            ("automatic current head", self.head, True),
            ("automatic overtaken main-history commit", self.older, True),
            ("automatic off-main commit", self.side, False),
        ]
        for name, sha, allowed in cases:
            with self.subTest(name):
                result = self.run_rule(sha, "current-main", event="workflow_run")
                self.assertEqual(result.returncode == 0, allowed, result.stderr)

    def test_manual_current_main_still_requires_the_head(self):
        result = self.run_rule(self.older, "current-main", event="workflow_dispatch")
        self.assertNotEqual(result.returncode, 0)


class PreCommandRecheckTests(unittest.TestCase):
    """Runs the SSM invocation step with fake gh/aws CLIs."""

    def run_step(self, *, sha: str, promotion: str, current_main: str, event: str = "workflow_dispatch"):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        bin_dir = root / "bin"
        bin_dir.mkdir()
        (bin_dir / "gh").write_text(f"#!/bin/bash\nprintf '%s\\n' {current_main}\n")
        (bin_dir / "aws").write_text(
            "#!/bin/bash\n"
            'printf "%s\\n" "$*" >> "$FAKE_ROOT/aws.log"\n'
            'printf "%s\\n" 01234567-89ab-cdef-0123-456789abcdef\n'
        )
        for tool in ("gh", "aws"):
            os.chmod(bin_dir / tool, 0o755)
        script = step(load(DEPLOY), step_id="command")
        workflow_env = {key: str(value) for key, value in load(DEPLOY)["env"].items() if "${{" not in str(value)}
        env = dict(
            os.environ,
            **workflow_env,
            PATH=f"{bin_dir}:{os.environ['PATH']}",
            FAKE_ROOT=str(root),
            DEPLOY_SHA=sha,
            PROMOTION=promotion,
            GITHUB_EVENT_NAME=event,
            GITHUB_REPOSITORY="owner/repo",
            GITHUB_OUTPUT=str(root / "output"),
            GITHUB_STEP_SUMMARY=str(root / "summary"),
        )
        result = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, timeout=30)
        log = (root / "aws.log").read_text() if (root / "aws.log").exists() else ""
        summary = (root / "summary").read_text() if (root / "summary").exists() else ""
        return result, log, summary, (root / "output").read_text() if (root / "output").exists() else ""

    def test_automatic_release_is_superseded_when_main_moved(self):
        result, log, summary, outputs = self.run_step(
            sha="a" * 40, promotion="current-main", current_main="b" * 40, event="workflow_run"
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("send-command", log)
        self.assertIn("superseded=true", outputs)
        self.assertIn("SUPERSEDED", summary)

    def test_automatic_release_invokes_ssm_when_still_head(self):
        result, log, _, _ = self.run_step(
            sha="a" * 40, promotion="current-main", current_main="a" * 40, event="workflow_run"
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(log.count("ssm send-command"), 1)

    def test_automatic_release_cannot_rollback(self):
        result, log, _, _ = self.run_step(
            sha="a" * 40, promotion="rollback", current_main="b" * 40, event="workflow_run"
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("send-command", log)

    def test_current_main_promotion_is_refused_when_main_moved(self):
        result, log, summary, _ = self.run_step(sha="a" * 40, promotion="current-main", current_main="b" * 40)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("send-command", log)
        self.assertIn("REFUSED", summary)

    def test_current_main_promotion_invokes_ssm_once(self):
        result, log, _, _ = self.run_step(sha="a" * 40, promotion="current-main", current_main="a" * 40)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(log.count("ssm send-command"), 1)
        self.assertIn("--document-name personalhub-production-deploy", log)

    def test_rollback_is_refused_if_it_became_the_main_head(self):
        result, log, _, _ = self.run_step(sha="a" * 40, promotion="rollback", current_main="a" * 40)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("send-command", log)

    def test_rollback_to_older_sha_invokes_ssm(self):
        result, log, _, _ = self.run_step(sha="a" * 40, promotion="rollback", current_main="b" * 40)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(log.count("ssm send-command"), 1)


def run_script(script: str, env: dict, root: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", "-c", script],
        env=dict(env, GITHUB_OUTPUT=str(root / "output"), GITHUB_STEP_SUMMARY=str(root / "summary")),
        capture_output=True,
        text=True,
        timeout=60,
    )


def read(root: Path, name: str) -> str:
    path = root / name
    return path.read_text() if path.exists() else ""


class FakeBinDirectory:
    """Creates fake gh/aws executables that log their arguments."""

    def __init__(self, files: dict[str, str]):
        self.directory = tempfile.TemporaryDirectory()
        self.addressed = Path(self.directory.name)
        self.bin = self.addressed / "bin"
        self.bin.mkdir()
        for name, body in files.items():
            tool = self.bin / name
            tool.write_text("#!/bin/bash\n" + body)
            os.chmod(tool, 0o755)

    def env(self, base: dict) -> dict:
        return dict(base, PATH=f"{self.bin}:{os.environ['PATH']}", FAKE_ROOT=str(self.addressed))

    def close(self):
        self.directory.cleanup()


class DeploymentOutcomeTests(unittest.TestCase):
    """Runs the wait step and the outcome step against fake SSM responses."""

    def run_wait(self, *, status: str, budget: str = "3200", stdout: str = "", stderr: str = ""):
        fake = FakeBinDirectory({
            "aws": (
                'printf "%s\\n" "$*" >> "$FAKE_ROOT/aws.log"\n'
                'case "$*" in\n'
                '  *StandardOutputContent*) cat "$FAKE_ROOT/stdout" ;;\n'
                '  *StandardErrorContent*) cat "$FAKE_ROOT/stderr" ;;\n'
                f'  *Status*) printf "%s\\n" "{status}" ;;\n'
                "esac\n"
            ),
        })
        self.addCleanup(fake.close)
        root = Path(fake.directory.name)
        (root / "stdout").write_text(stdout)
        (root / "stderr").write_text(stderr)
        workflow_env = {key: str(value) for key, value in load(DEPLOY)["env"].items() if "${{" not in str(value)}
        workflow_env["SSM_WAIT_BUDGET_SECONDS"] = budget
        env = fake.env(dict(
            os.environ,
            **workflow_env,
            COMMAND_ID="01234567-89ab-cdef-0123-456789abcdef",
            DEPLOY_SHA="a" * 40,
        ))
        result = run_script(step(load(DEPLOY), step_id="deployment"), env, root)
        log = read(root, "aws.log")
        return result, log, read(root, "summary")

    def test_success_requires_the_helper_pass_for_this_sha(self):
        good = "deployment-result=PASS\nfinal-deployed-sha=" + "a" * 40 + "\n"
        result, _, _ = self.run_wait(status="Success", stdout=good)
        self.assertEqual(result.returncode, 0, result.stderr)
        result, _, _ = self.run_wait(status="Success", stdout="deployment-result=PASS\nfinal-deployed-sha=" + "b" * 40)
        self.assertNotEqual(result.returncode, 0)

    def test_failed_deployment_fails_without_retry(self):
        result, log, summary = self.run_wait(
            status="Failed", stderr="failed-stage=candidate-pull\nfailure-detail=no-space\n"
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Production deployment failed", summary)
        self.assertIn("failed-stage=candidate-pull", result.stderr)
        self.assertNotIn("send-command", log)

    def test_unknown_outcome_when_polling_budget_is_exhausted(self):
        result, log, summary = self.run_wait(status="InProgress", budget="0")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("deployment-outcome=UNKNOWN", result.stderr)
        self.assertIn("Do not retry", summary)
        self.assertNotIn("send-command", log)


class ReleaseSummaryTests(unittest.TestCase):
    """Runs the automatic release summary against each chain outcome."""

    @classmethod
    def setUpClass(cls):
        cls.script = step(load(RELEASE), name="Record release-chain results", job="summarize")

    def summarize(self, **values: str) -> str:
        root = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: subprocess.run(["rm", "-rf", str(root)]))
        env = dict(
            os.environ,
            SOURCE_SHA="a" * 40,
            CI_RESULT="success",
            PUBLICATION_RESULT="success",
            DEPLOY_RESULT="success",
            RELEASE_STATUS="DEPLOYED",
            INDEX_DIGEST="sha256:" + "1" * 64,
            ARM64_DIGEST="sha256:" + "2" * 64,
            SCAN_CRITICAL="0", SCAN_HIGH="0", SCAN_MEDIUM="0", SCAN_LOW="0",
            GITHUB_STEP_SUMMARY=str(root / "summary"),
            GITHUB_OUTPUT=str(root / "output"),
        )
        env.update(values)
        result = subprocess.run(["bash", "-c", self.script], env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        return read(root, "summary")

    def test_successful_automatic_release(self):
        self.assertIn("- Production: DEPLOYED", self.summarize())

    def test_superseded_candidate_is_reported_as_skipped(self):
        summary = self.summarize(RELEASE_STATUS="SUPERSEDED")
        self.assertIn("SUPERSEDED", summary)
        self.assertNotIn("DEPLOYED", summary.replace("SUPERSEDED", ""))

    def test_failed_or_unknown_deployment_says_no_automatic_retry(self):
        summary = self.summarize(DEPLOY_RESULT="failure", RELEASE_STATUS="")
        self.assertIn("Automatic retry is disabled", summary)

    def test_publication_failure_means_production_not_run(self):
        summary = self.summarize(PUBLICATION_RESULT="failure", DEPLOY_RESULT="skipped", RELEASE_STATUS="")
        self.assertIn("NOT RUN", summary)


class McpGateTests(unittest.TestCase):
    """Runs the MCP adapter gate with a fake gh that reports a fixed run state."""

    def run_gate(self, api_output: str):
        fake = FakeBinDirectory({"gh": f"printf '%s\\n' '{api_output}'\n"})
        self.addCleanup(fake.close)
        script = step(load(RELEASE), name="Require the MCP adapter gate for the same revision", job="require-green-main-ci")
        root = Path(fake.directory.name)
        env = fake.env(dict(
            os.environ,
            GH_TOKEN="x",
            CI_HEAD_SHA="a" * 40,
            GITHUB_REPOSITORY="owner/repo",
        ))
        return run_script(script, env, root)

    def test_completed_success_passes(self):
        self.assertEqual(self.run_gate("completed success").returncode, 0)

    def test_failed_mcp_run_blocks_the_release(self):
        self.assertNotEqual(self.run_gate("completed failure").returncode, 0)

    def test_cancelled_mcp_run_blocks_the_release(self):
        self.assertNotEqual(self.run_gate("completed cancelled").returncode, 0)


class ReleaseEntryRuleTests(unittest.TestCase):
    """Runs the deploy job's first step for each trigger and promotion."""

    def run_entry(self, event: str, promotion: str) -> int:
        root = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: subprocess.run(["rm", "-rf", str(root)]))
        script = step(load(DEPLOY), name="Require an intended main-branch release context")
        env = dict(
            os.environ,
            GITHUB_REF="refs/heads/main",
            GITHUB_EVENT_NAME=event,
            GITHUB_ACTOR="tester",
            DEPLOY_SHA="a" * 40,
            PROMOTION=promotion,
            GITHUB_STEP_SUMMARY=str(root / "summary"),
        )
        return subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, timeout=30).returncode

    def test_entry_rules(self):
        cases = [
            ("workflow_dispatch", "current-main", True),
            ("workflow_dispatch", "rollback", True),
            ("workflow_run", "current-main", True),
            ("workflow_run", "rollback", False),
            ("push", "current-main", False),
        ]
        for event, promotion, allowed in cases:
            with self.subTest(event=event, promotion=promotion):
                self.assertEqual(self.run_entry(event, promotion) == 0, allowed)


if __name__ == "__main__":
    unittest.main()
