from pathlib import Path
import unittest

from jinja2 import Environment, StrictUndefined
import yaml


TEMPLATE = (
    Path(__file__).parents[1]
    / "roles/personalhub_runtime/templates/compose.production.yml.j2"
)


def render_compose(
    workbench_enabled: bool = False,
    remote_mcp_enabled: bool = False,
    remote_mcp_write_enabled: bool = False,
    prayer_tracking_start: str = "",
) -> dict:
    rendered = Environment(undefined=StrictUndefined).from_string(
        TEMPLATE.read_text(encoding="utf-8")
    ).render(
        personalhub_postgres_image="postgres:test",
        personalhub_database_name="personalhub",
        personalhub_database_user="personalhub",
        personalhub_time_zone="Asia/Kuala_Lumpur",
        personalhub_cloudflared_image="cloudflared:test",
        personalhub_workbench_enabled=workbench_enabled,
        personalhub_remote_mcp_enabled=remote_mcp_enabled,
        personalhub_remote_mcp_write_enabled=remote_mcp_write_enabled,
        personalhub_prayer_zone="SGR01",
        personalhub_prayer_tracking_start=prayer_tracking_start,
    )
    document = yaml.safe_load(rendered)
    if not isinstance(document, dict):
        raise AssertionError("rendered Compose definition is not a mapping")
    return document


class WorkbenchFlagTests(unittest.TestCase):
    def test_workbench_flag_defaults_off_and_follows_the_variable(self) -> None:
        off = render_compose()["services"]["app"]["environment"]
        on = render_compose(workbench_enabled=True)["services"]["app"]["environment"]
        self.assertEqual(off["PERSONALHUB_WORKBENCH"], "false")
        self.assertEqual(on["PERSONALHUB_WORKBENCH"], "true")


class RemoteMcpFlagTests(unittest.TestCase):
    def test_remote_mcp_flag_defaults_off_and_follows_the_variable(self) -> None:
        off = render_compose()["services"]["app"]["environment"]
        on = render_compose(remote_mcp_enabled=True)["services"]["app"]["environment"]
        self.assertEqual(off["PERSONALHUB_REMOTE_MCP"], "false")
        self.assertEqual(on["PERSONALHUB_REMOTE_MCP"], "true")

    def test_remote_mcp_write_flag_defaults_off_and_follows_the_variable(self) -> None:
        off = render_compose(remote_mcp_enabled=True)["services"]["app"]["environment"]
        on = render_compose(remote_mcp_enabled=True, remote_mcp_write_enabled=True)[
            "services"
        ]["app"]["environment"]
        self.assertEqual(off["PERSONALHUB_REMOTE_MCP_WRITE"], "false")
        self.assertEqual(on["PERSONALHUB_REMOTE_MCP_WRITE"], "true")

    def test_remote_mcp_adds_no_published_ports(self) -> None:
        for enabled in (False, True):
            services = render_compose(remote_mcp_enabled=enabled)["services"]
            for name, service in services.items():
                self.assertNotIn("ports", service, name)


class ProductionComposeTopologyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.compose = render_compose()

    def test_services_have_only_the_required_networks(self):
        services = self.compose["services"]
        self.assertEqual(services["postgres"]["networks"], ["backend"])
        self.assertEqual(
            services["app"]["networks"], ["backend", "app_egress"]
        )
        self.assertEqual(
            services["cloudflared"]["networks"], ["backend", "edge"]
        )

    def test_network_isolation_and_egress_are_explicit(self):
        networks = self.compose["networks"]
        self.assertEqual(
            networks["backend"],
            {"name": "personalhub-production-backend", "internal": True},
        )
        self.assertEqual(
            networks["app_egress"],
            {"name": "personalhub-production-app-egress"},
        )
        self.assertEqual(
            networks["edge"], {"name": "personalhub-production-edge"}
        )

    def test_no_service_publishes_host_ports(self):
        for name, service in self.compose["services"].items():
            with self.subTest(service=name):
                self.assertNotIn("ports", service)

    def test_postgres_uses_the_existing_named_volume(self):
        self.assertEqual(
            self.compose["volumes"]["postgres_data"]["name"],
            "personalhub-production-postgres-data",
        )
        self.assertEqual(
            self.compose["services"]["postgres"]["volumes"],
            ["postgres_data:/var/lib/postgresql/data"],
        )


if __name__ == "__main__":
    unittest.main()


class PrayerTrackerConfigTests(unittest.TestCase):
    def test_prayer_tracking_is_off_by_default_and_follows_the_variables(self) -> None:
        off = render_compose()["services"]["app"]["environment"]
        on = render_compose(prayer_tracking_start="2026-12-18")["services"]["app"]["environment"]
        self.assertEqual(off["PERSONALHUB_PRAYER_TRACKING_START"], "")
        self.assertEqual(on["PERSONALHUB_PRAYER_TRACKING_START"], "2026-12-18")
        self.assertEqual(on["PERSONALHUB_PRAYER_ZONE"], "SGR01")
