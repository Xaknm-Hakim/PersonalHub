// Focused browser checks for the command palette and shortcuts.
// Run against a loopback server that is already started:
//   PERSONALHUB_BROWSER_URL=http://127.0.0.1:3100 \
//   PERSONALHUB_BROWSER_OWNER_PASSWORD=... node scripts/browser-palette.mjs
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
const context = await browser.newContext({
  baseURL,
  viewport: { width: 1280, height: 860 }
});
const page = await context.newPage();
const palette = 'dialog[aria-labelledby="command-palette-title"]';
const input = page.getByRole("combobox", { name: "Filter commands" });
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

async function activeLabel() {
  return page.evaluate(
    () =>
      document.activeElement?.getAttribute("aria-label") ||
      document.activeElement?.textContent?.trim().slice(0, 40) ||
      document.activeElement?.tagName
  );
}

async function signIn() {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.fill("#owner-password", ownerPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

await signIn();

await check(
  "Ctrl+K opens the palette with focus in its named input",
  async () => {
    await page.goto("/notes", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Tags" }).first().focus();
    await page.keyboard.press("Control+k");
    await input.waitFor();
    assert.equal(await page.locator(palette).evaluate((d) => d.open), true);
    assert.equal(
      await input.evaluate((el) => el === document.activeElement),
      true
    );
  }
);

await check("running a command navigates", async () => {
  await input.fill("timeline");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/timeline$/);
});

await check("Escape closes and restores focus to the opener", async () => {
  await page.goto("/notes", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Tags" }).first().focus();
  await page.keyboard.press("Control+k");
  await input.waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    (sel) => document.querySelector(sel)?.open === false,
    palette
  );
  assert.equal(await activeLabel(), "Tags");
});

await check("arrow keys keep the selected command in view", async () => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.keyboard.press("Control+k");
  await input.waitFor();
  await input.fill("");
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowDown");
  const inView = await page.evaluate(() => {
    const active = document.querySelector('[aria-selected="true"]');
    const list = document.getElementById("command-palette-list");
    if (!active || !list) return false;
    const a = active.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    return a.top >= l.top - 1 && a.bottom <= l.bottom + 1;
  });
  assert.equal(inView, true);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 860 });
});

await check(
  "capture on Tasks keeps the query and leaves the URL intact",
  async () => {
    await page.goto("/tasks?status=todo&q=alpha", { waitUntil: "networkidle" });
    await page.keyboard.press("Control+k");
    await input.waitFor();
    await input.fill("capture");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.activeElement?.id === "quick-title"
    );
    assert.equal(new URL(page.url()).search, "?status=todo&q=alpha");
  }
);

await check("capture on Tasks keeps an open editor", async () => {
  // Create a task first, so the check does not depend on earlier browser scripts.
  await page.goto("/tasks", { waitUntil: "networkidle" });
  await page.fill("#quick-title", `Palette check ${Date.now()}`);
  await page.getByRole("button", { name: "Add task" }).click();
  await page.waitForURL(/\/tasks/);
  await page.waitForLoadState("networkidle");
  const editHref = await page.evaluate(() => {
    const a = [...document.querySelectorAll("a")].find((x) =>
      (x.getAttribute("href") || "").includes("edit=")
    );
    return a ? a.getAttribute("href") : null;
  });
  assert.ok(editHref, "the synthetic data needs at least one task to edit");
  await page.goto(editHref, { waitUntil: "networkidle" });
  await page.keyboard.press("Control+k");
  await input.waitFor();
  await input.fill("capture");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  assert.match(page.url(), /edit=/);
  await page.keyboard.press("Escape").catch(() => {});
});

await check(
  "shell trigger opens the palette and restores focus to it",
  async () => {
    await page.goto("/notes", { waitUntil: "networkidle" });
    const trigger = page.getByRole("button", { name: "Commands", exact: true });
    await trigger.click();
    await input.waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      (sel) => document.querySelector(sel)?.open === false,
      palette
    );
    assert.equal(await activeLabel(), "Commands");
  }
);

await check(
  "single keys stay off by default and never fire in the input",
  async () => {
    await page.goto("/notes", { waitUntil: "networkidle" });
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("d");
    await page.waitForTimeout(300);
    assert.match(page.url(), /\/notes$/);
  }
);

await browser.close();

if (failures.length) {
  console.error(`${failures.length} palette check(s) failed.`);
  process.exit(1);
}
console.log("All palette checks passed.");
