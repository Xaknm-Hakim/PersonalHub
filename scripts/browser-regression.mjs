// Focused browser checks for v4.0 flows the smoke suite does not cover:
// calendar navigation across month and year boundaries, calendar-to-Tasks
// capture with saved filters, the mobile More sheet, and timeline filtering.
// Run against a loopback server that is already started:
//   PERSONALHUB_BROWSER_URL=http://127.0.0.1:3100 \
//   PERSONALHUB_BROWSER_OWNER_PASSWORD=... node scripts/browser-regression.mjs
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const baseURL = process.env.PERSONALHUB_BROWSER_URL;
const ownerPassword = process.env.PERSONALHUB_BROWSER_OWNER_PASSWORD;
if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL))
  throw new Error("PERSONALHUB_BROWSER_URL must be an explicit loopback URL.");
if (!ownerPassword) throw new Error("Browser owner password is required.");

const modulePath = process.env.PLAYWRIGHT_MODULE;
const playwrightModule = modulePath
  ? await import(pathToFileURL(modulePath).href)
  : await import("playwright");
const { chromium } = playwrightModule.default ?? playwrightModule;

const browser = await chromium.launch({ headless: true });
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}: ${error.message}`);
  }
}

async function signedInPage(options) {
  const context = await browser.newContext({ baseURL, ...options });
  const page = await context.newPage();
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.fill("#owner-password", ownerPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  return { context, page };
}

const desktop = await signedInPage({ viewport: { width: 1280, height: 860 } });
const page = desktop.page;

await check(
  "calendar week navigates forward across a year boundary",
  async () => {
    await page.goto("/calendar?view=week&date=2026-12-30", {
      waitUntil: "networkidle"
    });
    assert.equal(
      await page.locator("h1 + p").innerText(),
      "27 Dec 2026 to 2 Jan 2027"
    );
    await page.getByRole("link", { name: "Next", exact: true }).click();
    await page.waitForURL(/date=2027-01-06/);
    assert.equal(
      await page.locator("h1 + p").innerText(),
      "3 Jan 2027 to 9 Jan 2027"
    );
  }
);

await check(
  "calendar week navigates back and Today returns to the current week",
  async () => {
    await page.getByRole("link", { name: "Previous", exact: true }).click();
    await page.waitForURL(/date=2026-12-30/);
    await page.getByRole("link", { name: "Today", exact: true }).click();
    await page.waitForLoadState("networkidle");
    assert.match(new URL(page.url()).search, /view=week/);
  }
);

await check("calendar month crosses a year boundary", async () => {
  await page.goto("/calendar?view=month&date=2026-12-31", {
    waitUntil: "networkidle"
  });
  assert.equal(await page.locator("h1 + p").innerText(), "December 2026");
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await page.waitForURL(/date=2027-01-01/);
  assert.equal(await page.locator("h1 + p").innerText(), "January 2027");
});

await check(
  "calendar day capture keeps saved task filters and the capture hash",
  async () => {
    await page.goto("/tasks?status=todo&q=regression", {
      waitUntil: "networkidle"
    });
    await page.goto("/calendar?view=week&date=2027-01-01", {
      waitUntil: "networkidle"
    });
    await page.getByRole("link", { name: "Add task on 2027-01-01" }).click();
    await page.waitForURL(/\/tasks/);
    await page.waitForTimeout(500);
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("due"), "2027-01-01");
    assert.equal(url.searchParams.get("q"), "regression");
    assert.equal(url.searchParams.get("status"), "todo");
    assert.equal(url.hash, "#quick-title");
    assert.equal(await page.inputValue('input[name="dueDate"]'), "2027-01-01");
  }
);

await check("calendar ignores an invalid due value", async () => {
  await page.goto("/tasks?due=2027-02-30", { waitUntil: "networkidle" });
  assert.equal(await page.inputValue('input[name="dueDate"]'), "");
});

await check(
  "timeline filters by type and keeps only matching items",
  async () => {
    await page.goto("/timeline?range=all", { waitUntil: "networkidle" });
    await page.locator('select[name="type"]').selectOption("task");
    await page.getByRole("button", { name: "Apply" }).click();
    await page.waitForURL(/type=task/);
    const rows = await page.locator("main ol li p.text-sm").allInnerTexts();
    assert.ok(rows.length > 0, "expected task items in the timeline");
    assert.ok(
      rows.every((text) => text.startsWith("Task")),
      rows.join(" | ")
    );
  }
);

await desktop.context.close();

const mobile = await signedInPage({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true
});
const more = mobile.page.getByRole("button", { name: "More" });

await check(
  "mobile More sheet opens, closes with Escape and returns focus",
  async () => {
    await mobile.page.goto("/", { waitUntil: "networkidle" });
    await more.click();
    await mobile.page.waitForFunction(
      () => document.querySelector("dialog[open]") !== null
    );
    await mobile.page.keyboard.press("Escape");
    await mobile.page.waitForFunction(
      () => document.querySelector("dialog[open]") === null
    );
    assert.equal(
      await more.evaluate((el) => el === document.activeElement),
      true
    );
  }
);

await mobile.context.close();
await browser.close();

if (failures.length) {
  console.error(`${failures.length} regression check(s) failed.`);
  process.exit(1);
}
console.log("All regression checks passed.");
