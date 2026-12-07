// Browser checks for the v5.0 Workbench shell (Phase B). Run against loopback
// servers that are already started, one with PERSONALHUB_WORKBENCH=true and,
// optionally, one without it for the flag-off regression:
//   PERSONALHUB_BROWSER_URL=http://127.0.0.1:3100 \
//   PERSONALHUB_BROWSER_OFF_URL=http://127.0.0.1:3101 \
//   PERSONALHUB_BROWSER_OWNER_PASSWORD=... node scripts/workbench-browser.mjs
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const baseURL = process.env.PERSONALHUB_BROWSER_URL;
const offURL = process.env.PERSONALHUB_BROWSER_OFF_URL;
const ownerPassword = process.env.PERSONALHUB_BROWSER_OWNER_PASSWORD;
for (const url of [baseURL, offURL].filter(Boolean))
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
    throw new Error("Browser URLs must be explicit loopback URLs.");
if (!baseURL) throw new Error("PERSONALHUB_BROWSER_URL is required.");
if (!ownerPassword) throw new Error("Browser owner password is required.");

const modulePath = process.env.PLAYWRIGHT_MODULE;
const playwrightModule = modulePath
  ? await import(pathToFileURL(modulePath).href)
  : await import("playwright");
const { chromium } = playwrightModule.default ?? playwrightModule;

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({
      name,
      ok: false,
      message: String(error.message).split("\n")[0]
    });
  }
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
  args: ["--no-sandbox"]
});

async function signIn(origin, options = {}) {
  const context = await browser.newContext(options);
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/login`);
  await page.fill('input[name="password"]', ownerPassword);
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 15000
  });
  return { context, page, errors };
}

const motionValue = (page) =>
  page.evaluate(() => document.documentElement.getAttribute("data-motion"));
// Browsers may serialise a zero duration as "0s" or "0ms", so compare numerically.
const motionBaseIsZero = async (page) =>
  parseFloat(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--motion-base")
        .trim()
    )
  ) === 0;

const openMore = async (page) => {
  const button = page.locator('button[aria-haspopup="dialog"]:visible').first();
  await button.evaluate((el) => el.setAttribute("data-focus-check", "more"));
  await button.click();
  await page.waitForFunction(
    () => document.querySelector("dialog")?.open === true
  );
  return button;
};
const dialogOpen = (page) =>
  page.evaluate(() => document.querySelector("dialog")?.open === true);

const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true
};

if (baseURL) {
  await check(
    "desktop: Inbox is a dedicated route and marks the rail",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/inbox`);
      const current = await page
        .locator('nav[aria-label="Primary"] [aria-current="page"]')
        .allTextContents();
      assert.deepEqual(
        current.map((t) => t.trim()),
        ["Inbox"]
      );
      await context.close();
    }
  );

  await check(
    "inbox: lists only open undated tasks, with no dated items",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/inbox`);
      const text = await page.locator("main").innerText();
      assert.match(text, /draft reading list/);
      assert.doesNotMatch(text, /write lab report outline/);
      assert.doesNotMatch(text, /email tutor/);
      await context.close();
    }
  );

  await check(
    "today: planned and due sections are separate and unique",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      const planned = await page
        .locator('section[aria-labelledby="today-planned"]')
        .innerText();
      const due = await page
        .locator('section[aria-labelledby="today-due"]')
        .innerText();
      assert.match(planned, /write lab report outline/);
      assert.match(due, /submit lab worksheet/);
      assert.doesNotMatch(due, /write lab report outline/);
      await context.close();
    }
  );

  await check(
    "desktop: More focus returns to its trigger on Escape",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      const trigger = await openMore(page);
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => document.querySelector("dialog")?.open === false
      );
      const focused = await page.evaluate(() =>
        document.activeElement?.getAttribute("data-focus-check")
      );
      assert.equal(focused, "more");
      await context.close();
    }
  );

  await check(
    "desktop: backdrop click closes More and returns focus",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openMore(page);
      await page.mouse.click(1300, 60);
      await page.waitForFunction(
        () => document.querySelector("dialog")?.open === false
      );
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-focus-check")
        ),
        "more"
      );
      await context.close();
    }
  );

  await check(
    "desktop: Close button closes More and returns focus",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openMore(page);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector("dialog")?.open === false
      );
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-focus-check")
        ),
        "more"
      );
      await context.close();
    }
  );

  await check(
    "resize: open More survives a switch from mobile to desktop width",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/`);
      await openMore(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      assert.equal(await dialogOpen(page), true);
      await page.keyboard.press("Escape");
      await context.close();
    }
  );

  await check(
    "motion: Off persists across reload and zeroes tokens",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openMore(page);
      await page.getByText("Off", { exact: true }).click();
      assert.equal(await motionValue(page), "off");
      await page.reload();
      await page.waitForFunction(
        () => document.documentElement.getAttribute("data-motion") === "off"
      );
      assert.equal(await motionBaseIsZero(page), true);
      await openMore(page);
      await page.getByText("Standard", { exact: true }).click();
      await context.close();
    }
  );

  await check(
    "motion: reduced motion applies from first render with no stored preference",
    async () => {
      const { context, page } = await signIn(baseURL, {
        ...desktop,
        reducedMotion: "reduce"
      });
      await page.evaluate(() => localStorage.removeItem("personalhub-motion"));
      await page.reload();
      assert.equal(await motionBaseIsZero(page), true);
      await context.close();
    }
  );

  await check(
    "navigation: back, forward and query parameters are preserved",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await page.goto(`${baseURL}/tasks?q=workbench`);
      await page.goto(`${baseURL}/notes`);
      await page.goBack();
      await page.waitForURL(
        (url) => url.pathname === "/tasks" && url.search === "?q=workbench"
      );
      await page.goForward();
      await page.waitForURL((url) => url.pathname === "/notes");
      await context.close();
    }
  );

  await check(
    "mobile: every module is reachable from the bottom bar and More sheet",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      const expectations = [
        ["Inbox", "/inbox"],
        ["Plan", "/timeline"],
        ["Projects", "/projects"],
        ["Notes", "/notes"],
        ["Timeline", "/timeline"],
        ["Assignments", "/assignments"],
        ["Tags", "/tags"],
        ["Settings", "/settings"]
      ];
      for (const [label, path] of expectations) {
        await page.goto(`${baseURL}/`);
        await openMore(page);
        await page
          .locator("dialog ul.lg\\:hidden a", { hasText: label })
          .first()
          .click();
        await page.waitForURL((url) => url.pathname === path, {
          timeout: 15000
        });
      }
      await page.goto(`${baseURL}/`);
      for (const [label, path] of [
        ["Tasks", "/tasks"],
        ["Calendar", "/calendar"],
        ["Today", "/"]
      ]) {
        await page
          .locator('nav[aria-label="Mobile"] a', { hasText: label })
          .first()
          .click();
        await page.waitForURL((url) => url.pathname === path, {
          timeout: 15000
        });
      }
      await context.close();
    }
  );

  await check(
    "mobile: Escape closes the sheet without navigating",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/notes`);
      await openMore(page);
      await page.keyboard.press("Escape");
      assert.ok(page.url().endsWith("/notes"));
      await context.close();
    }
  );

  for (const width of [320, 390, 768, 1024, 1440]) {
    await check(`layout: no horizontal overflow at ${width}px`, async () => {
      const { context, page } = await signIn(baseURL, {
        viewport: { width, height: 844 }
      });
      await page.goto(`${baseURL}/`);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      );
      assert.equal(overflow, 0);
      await context.close();
    });
  }
}

if (baseURL) {
  await check(
    "undo: survives navigation from Inbox to Today and back",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      const title = `Undo nav ${Date.now()}`;
      await page.goto(`${baseURL}/inbox`);
      await page.fill('input[name="title"]', title);
      await page.keyboard.press("Enter");
      await page
        .getByRole("link", { name: `Open ${title}` })
        .waitFor({ timeout: 15000 });
      await page.getByRole("button", { name: `Complete ${title}` }).click();
      const toast = page
        .locator('[role="status"]')
        .filter({ hasText: "Completed" });
      await toast.waitFor({ timeout: 15000 });
      const rail = page.locator('aside[aria-label="Workbench"]');
      await rail.getByRole("link", { name: "Today" }).click();
      await page.waitForURL((url) => url.pathname === "/");
      await toast.waitFor({ timeout: 15000 });
      await rail.getByRole("link", { name: "Inbox" }).click();
      await page.waitForURL((url) => url.pathname === "/inbox");
      await toast.getByRole("button", { name: "Undo" }).click();
      await page
        .getByRole("link", { name: `Open ${title}` })
        .waitFor({ timeout: 15000 });
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check("undo: a newer completion replaces the older toast", async () => {
    const { context, page, errors } = await signIn(baseURL, desktop);
    const first = `Undo first ${Date.now()}`;
    const second = `Undo second ${Date.now()}`;
    await page.goto(`${baseURL}/inbox`);
    for (const title of [first, second]) {
      await page.fill('input[name="title"]', title);
      await page.keyboard.press("Enter");
      await page
        .getByRole("link", { name: `Open ${title}` })
        .waitFor({ timeout: 15000 });
    }
    await page.getByRole("button", { name: `Complete ${first}` }).click();
    await page.getByRole("button", { name: `Complete ${second}` }).click();
    const toast = page
      .locator('[role="status"]')
      .filter({ hasText: "Completed" });
    await page.waitForFunction(
      (text) =>
        [...document.querySelectorAll('[role="status"]')].some(
          (node) =>
            node.textContent?.includes("Completed") &&
            node.textContent.includes(text)
        ),
      second,
      { timeout: 15000 }
    );
    assert.equal(await toast.count(), 1);
    assert.equal((await toast.innerText()).includes(first), false);
    await toast.getByRole("button", { name: "Undo" }).click();
    await page
      .getByRole("link", { name: `Open ${second}` })
      .waitFor({ timeout: 15000 });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

if (offURL) {
  await check(
    "flag off: v4.0 shell renders without the Workbench rail",
    async () => {
      const { context, page, errors } = await signIn(offURL, desktop);
      await page.goto(`${offURL}/tasks`);
      assert.equal(
        await page.locator('aside[aria-label="Workbench"]').count(),
        0
      );
      assert.equal(await page.locator('nav[aria-label="Mobile"]').count(), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(
  JSON.stringify(
    { passed: results.length - failed.length, failed: failed.length, results },
    null,
    2
  )
);
process.exit(failed.length ? 1 : 0);
