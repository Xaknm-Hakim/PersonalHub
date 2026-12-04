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


def step(workflow: dict, *, name: str | None = None, step_id: str | None = None) -> str:
    for candidate in workflow["jobs"]["deploy"]["steps"]:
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
    def test_deploy_is_manual_dispatch_only(self):
        self.assertEqual(set(triggers(load(DEPLOY))), {"workflow_dispatch"})

    def test_promotion_input_is_an_explicit_choice(self):
        inputs = triggers(load(DEPLOY))["workflow_dispatch"]["inputs"]
        self.assertEqual(set(inputs), {"image_sha", "promotion"})
        promotion = inputs["promotion"]
        self.assertEqual(promotion["type"], "choice")
        self.assertEqual(promotion["options"], ["current-main", "rollback"])
        self.assertEqual(promotion["default"], "current-main")
        self.assertTrue(promotion["required"])

    def test_no_workflow_calls_the_deploy_workflow(self):
        for path in WORKFLOWS.glob("*.yml"):
            with self.subTest(workflow=path.name):
                self.assertNotIn("deploy-production.yml", "".join(
                    line for line in path.read_text(encoding="utf-8").splitlines(keepends=True)
                    if "uses:" in line
                ))

    def test_automatic_release_only_publishes(self):
        release = load(RELEASE)
        self.assertEqual(set(release["jobs"]), {"require-green-main-ci", "publish", "summarize"})
        self.assertEqual(release["jobs"]["publish"]["uses"], "./.github/workflows/publish-image.yml")
        self.assertEqual(set(triggers(release)), {"workflow_run"})
        run = triggers(release)["workflow_run"]
        self.assertEqual((run["workflows"], run["branches"]), (["CI"], ["main"]))
        gate = release["jobs"]["require-green-main-ci"]["steps"][0]["run"]
        for check in ('test "$CI_EVENT" = push', 'test "$CI_HEAD_BRANCH" = main', 'test "$CI_CONCLUSION" = success'):
            self.assertIn(check, gate)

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

    def run_rule(self, sha: str, promotion: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            ["bash", "-c", self.script],
            cwd=self.root,
            env=dict(os.environ, DEPLOY_SHA=sha, PROMOTION=promotion),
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


class PreCommandRecheckTests(unittest.TestCase):
    """Runs the SSM invocation step with fake gh/aws CLIs."""

    def run_step(self, *, sha: str, promotion: str, current_main: str):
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
            GITHUB_REPOSITORY="owner/repo",
            GITHUB_OUTPUT=str(root / "output"),
            GITHUB_STEP_SUMMARY=str(root / "summary"),
        )
        result = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, timeout=30)
        log = (root / "aws.log").read_text() if (root / "aws.log").exists() else ""
        summary = (root / "summary").read_text() if (root / "summary").exists() else ""
        return result, log, summary

    def test_current_main_promotion_is_refused_when_main_moved(self):
        result, log, summary = self.run_step(sha="a" * 40, promotion="current-main", current_main="b" * 40)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("send-command", log)
        self.assertIn("REFUSED", summary)

    def test_current_main_promotion_invokes_ssm_once(self):
        result, log, _ = self.run_step(sha="a" * 40, promotion="current-main", current_main="a" * 40)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(log.count("ssm send-command"), 1)
        self.assertIn("--document-name personalhub-production-deploy", log)

    def test_rollback_is_refused_if_it_became_the_main_head(self):
        result, log, _ = self.run_step(sha="a" * 40, promotion="rollback", current_main="a" * 40)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("send-command", log)

    def test_rollback_to_older_sha_invokes_ssm(self):
        result, log, _ = self.run_step(sha="a" * 40, promotion="rollback", current_main="b" * 40)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(log.count("ssm send-command"), 1)


if __name__ == "__main__":
    unittest.main()
