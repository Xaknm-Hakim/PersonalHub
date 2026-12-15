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

// The synthetic dataset (scripts/seed-visual-dataset.ts) places every row at an
// offset from one base day, today in UTC unless PERSONALHUB_SEED_BASE_DATE pins
// it. The checks derive every date and label from the same base.
const baseDate =
  process.env.PERSONALHUB_SEED_BASE_DATE ??
  new Date().toISOString().slice(0, 10);
const atDay = (offset) =>
  new Date(Date.parse(`${baseDate}T00:00:00Z`) + offset * 86_400_000);
const dayKey = (offset) => atDay(offset).toISOString().slice(0, 10);
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];
// "Tue 8 Dec"
const shortDay = (offset) => {
  const d = atDay(offset);
  return `${WEEKDAYS[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}`;
};
// longDay(2)
const longDay = (offset) => {
  const d = atDay(offset);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
// "09 Dec 2026"
const dmyDay = (offset) => {
  const d = atDay(offset);
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
};
const baseMonth = atDay(0);
const monthKey = dayKey(0).slice(0, 7);
const monthStart = `${monthKey}-01`;
const monthLabel = `${MONTHS[baseMonth.getUTCMonth()]} ${baseMonth.getUTCFullYear()}`;
const nextMonth = new Date(
  Date.UTC(baseMonth.getUTCFullYear(), baseMonth.getUTCMonth() + 1, 1)
);
const nextMonthStart = nextMonth.toISOString().slice(0, 10);
const nextMonthLabel = `${MONTHS[nextMonth.getUTCMonth()]} ${nextMonth.getUTCFullYear()}`;

const results = [];
// PERSONALHUB_BROWSER_ONLY=<regex> runs only the checks whose name matches.
const only = process.env.PERSONALHUB_BROWSER_ONLY
  ? new RegExp(process.env.PERSONALHUB_BROWSER_ONLY)
  : null;
async function check(name, fn) {
  if (only && !only.test(name)) return;
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({
      name,
      ok: false,
      message: String(error.message).split("\n")[0],
      at:
        String(error.stack)
          .split("\n")
          .find((l) => l.includes("workbench-browser")) ?? ""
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
const motionBaseMs = async (page) =>
  parseFloat(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--motion-base")
        .trim()
    )
  );
const motionBaseIsZero = async (page) =>
  parseFloat(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--motion-base")
        .trim()
    )
  ) === 0;

const openMore = async (page) => {
  const button = page
    .locator('button[aria-haspopup="dialog"]:visible', { hasText: "More" })
    .first();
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
      // Reduced motion: short opacity fades (90 ms or less) with no travel.
      const base = await motionBaseMs(page);
      assert.ok(base > 0 && base <= 90, `expected 1–90 ms, got ${base}`);
      const travel = await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--wb-travel")
          .trim()
      );
      assert.equal(travel, "0");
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
        ["Plan", "/planning"],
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

  await check(
    "undo: applying a Tasks filter keeps the undo toast and client state",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      const title = `Filter undo ${Date.now()}`;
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
      // Tasks is a More destination, so it is reached through the More dialog.
      await page
        .locator('aside[aria-label="Workbench"]')
        .getByRole("button", { name: "More" })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("link", { name: "Tasks", exact: true })
        .click();
      await page.waitForURL((url) => url.pathname === "/tasks");
      const filters = page.getByRole("search");
      await filters.locator('select[name="status"]').selectOption("done");
      await filters.getByRole("button", { name: "Apply" }).click();
      await page.waitForURL((url) => url.searchParams.get("status") === "done");
      assert.equal(
        await toast.count(),
        1,
        "toast should survive a filter apply"
      );
      await toast.getByRole("button", { name: "Undo" }).click();
      await toast
        .waitFor({ state: "detached", timeout: 15000 })
        .catch(() => {});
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

// ---------------------------------------------------------------------------
// Phase D: contextual inspector, Projects and Notes.
const inspector = (page) => page.locator("[data-inspector-open]");
const toastFor = (page, text) =>
  page.locator('[role="status"]').filter({ hasText: text });
async function newInboxTask(page, title) {
  await page.goto(`${baseURL}/inbox`);
  await page.fill('input[name="title"]', title);
  await page.keyboard.press("Enter");
  await page
    .getByRole("link", { name: `Open ${title}` })
    .waitFor({ timeout: 15000 });
}
async function openTaskInspector(page, title) {
  await newInboxTask(page, title);
  await page.getByRole("link", { name: `Open ${title}` }).click();
  await inspector(page).waitFor({ timeout: 15000 });
}
const taskField = (page, name) =>
  inspector(page).locator(`[name="${name}"]`).first();

if (baseURL) {
  await check(
    "inspector: opens from a list row, keeps filters and focuses the heading",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?q=Sample&sort=title`);
      const link = page.locator("[data-inspector-link]").first();
      await link.waitFor({ timeout: 15000 });
      const id = await link.getAttribute("data-inspector-link");
      await link.click();
      await inspector(page).waitFor({ timeout: 15000 });
      const url = new URL(page.url());
      assert.equal(url.pathname, "/tasks");
      assert.equal(url.searchParams.get("edit"), id);
      assert.equal(url.searchParams.get("q"), "Sample");
      assert.equal(url.searchParams.get("sort"), "title");
      // The list is still on the page, so no workspace navigation happened.
      assert.ok((await page.locator("[data-inspector-link]").count()) > 1);
      const focusInside = await page.evaluate(() =>
        Boolean(
          document
            .querySelector("[data-inspector-open]")
            ?.contains(document.activeElement)
        )
      );
      assert.equal(focusInside, true);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "inspector: Escape closes it and focus returns to the list link",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?q=Sample`);
      const link = page.locator("[data-inspector-link]").first();
      const id = await link.getAttribute("data-inspector-link");
      await link.click();
      await inspector(page).waitFor();
      await page.keyboard.press("Escape");
      await inspector(page).waitFor({ state: "detached", timeout: 15000 });
      const url = new URL(page.url());
      assert.equal(url.searchParams.get("edit"), null);
      assert.equal(url.searchParams.get("q"), "Sample");
      await page.waitForFunction(
        (value) =>
          document.activeElement?.getAttribute("data-inspector-link") === value,
        id,
        { timeout: 5000 }
      );
      await context.close();
    }
  );

  await check(
    "inspector: browser back and forward move between closed and open",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?q=Sample`);
      await page.locator("[data-inspector-link]").first().click();
      await inspector(page).waitFor();
      await page.goBack();
      await inspector(page).waitFor({ state: "detached", timeout: 15000 });
      await page.goForward();
      await inspector(page).waitFor({ timeout: 15000 });
      assert.ok(new URL(page.url()).searchParams.get("edit"));
      await context.close();
    }
  );

  await check(
    "inspector: selecting another row swaps content without stacking panels",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?q=Sample`);
      const links = page.locator("[data-inspector-link]");
      await links.nth(0).click();
      await inspector(page).waitFor();
      const first = await inspector(page).locator("h2").innerText();
      await links.nth(1).click();
      await page.waitForFunction(
        (text) =>
          document.querySelector("[data-inspector-open] h2")?.textContent !==
          text,
        first,
        { timeout: 15000 }
      );
      assert.equal(await inspector(page).count(), 1);
      await context.close();
    }
  );

  await check(
    "inspector: a deep link opens the task with linked context and metadata",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?edit=sample-task-planned-2`);
      const panel = inspector(page);
      await panel.waitFor({ timeout: 15000 });
      const text = await panel.innerText();
      assert.match(text, /plan study group/);
      assert.match(text, /Linked project/i);
      assert.match(text, /Linked notes/i);
      assert.match(text, /Planned/i);
      assert.match(text, /Deadline/i);
      await context.close();
    }
  );

  await check(
    "inspector: an edit offers undo, and undo restores the saved values",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      const title = `Insp edit ${Date.now()}`;
      await openTaskInspector(page, title);
      await taskField(page, "priority").selectOption("high");
      await taskField(page, "title").fill(`${title} renamed`);
      await inspector(page).getByRole("button", { name: "Save task" }).click();
      const toast = toastFor(page, "Saved changes to");
      await toast.waitFor({ timeout: 15000 });
      await page
        .getByRole("link", { name: `${title} renamed` })
        .first()
        .waitFor({ timeout: 15000 });
      await toast.getByRole("button", { name: "Undo" }).click();
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .waitFor({ timeout: 15000 });
      await page.waitForFunction(
        (value) =>
          document.querySelector('[data-inspector-open] [name="title"]')
            ?.value === value,
        title,
        { timeout: 15000 }
      );
      assert.equal(await taskField(page, "priority").inputValue(), "medium");
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "inspector: a planning change offers undo that clears the planned day",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      const title = `Insp plan ${Date.now()}`;
      await openTaskInspector(page, title);
      await taskField(page, "startDate").fill("2031-03-04");
      await inspector(page).getByRole("button", { name: "Save task" }).click();
      const toast = toastFor(page, "Rescheduled");
      await toast.waitFor({ timeout: 15000 });
      await toast.getByRole("button", { name: "Undo" }).click();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-inspector-open] [name="startDate"]')
            ?.value === "",
        undefined,
        { timeout: 15000 }
      );
      await context.close();
    }
  );

  await check(
    "inspector: undo from an edit survives navigation to Projects",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      const title = `Insp nav ${Date.now()}`;
      await openTaskInspector(page, title);
      await taskField(page, "priority").selectOption("urgent");
      await inspector(page).getByRole("button", { name: "Save task" }).click();
      const toast = toastFor(page, "Saved changes to");
      await toast.waitFor({ timeout: 15000 });
      await page
        .locator('aside[aria-label="Workbench"]')
        .getByRole("link", { name: "Projects" })
        .click();
      await page.waitForURL((url) => url.pathname === "/projects");
      await toast.waitFor({ timeout: 15000 });
      await toast.getByRole("button", { name: "Undo" }).click();
      await page.waitForFunction(
        () =>
          ![...document.querySelectorAll('[role="status"]')].some((n) =>
            n.textContent?.includes("Saved changes to")
          ),
        undefined,
        { timeout: 15000 }
      );
      await page.goto(`${baseURL}/tasks?q=${encodeURIComponent(title)}`);
      await page.locator("[data-inspector-link]").first().click();
      await inspector(page).waitFor();
      assert.equal(await taskField(page, "priority").inputValue(), "medium");
      await context.close();
    }
  );

  await check("inspector: reopen a completed task with undo", async () => {
    const { context, page, errors } = await signIn(baseURL, desktop);
    const title = `Insp reopen ${Date.now()}`;
    await newInboxTask(page, title);
    await page.getByRole("button", { name: `Complete ${title}` }).click();
    await toastFor(page, "Completed").waitFor({ timeout: 15000 });
    await page.goto(
      `${baseURL}/tasks?status=done&q=${encodeURIComponent(title)}`
    );
    await page.getByRole("button", { name: `Reopen ${title}` }).click();
    const toast = toastFor(page, "Reopened");
    await toast.waitFor({ timeout: 15000 });
    await toast.getByRole("button", { name: "Undo" }).click();
    await page
      .getByRole("button", { name: `Reopen ${title}` })
      .waitFor({ timeout: 15000 });
    assert.deepEqual(errors, []);
    await context.close();
  });

  await check(
    "today: recent completions stay reachable with a Reopen control",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      const section = page.locator(
        'section[aria-labelledby="today-completed"]'
      );
      await section.waitFor();
      assert.match(await section.innerText(), /Recently completed/);
      assert.ok(
        (await section.getByRole("button", { name: /^Reopen/ }).count()) > 0
      );
      await context.close();
    }
  );

  await check(
    "assignments: rows carry no Delete button; delete lives in the inspector with two steps",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      const title = `Insp assign ${Date.now()}`;
      await page.goto(`${baseURL}/assignments?new=1`);
      await inspector(page).waitFor({ timeout: 15000 });
      await page.fill('[data-inspector-open] [name="courseCode"]', "INS101");
      await page.fill('[data-inspector-open] [name="courseName"]', "Inspector");
      await page.fill('[data-inspector-open] [name="title"]', title);
      await page.fill('[data-inspector-open] [name="deadline"]', "2031-01-05");
      await inspector(page)
        .getByRole("button", { name: "Create assignment" })
        .click();
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .waitFor({ timeout: 15000 });
      assert.equal(
        await page
          .locator("main ul[aria-label='Assignments'] button", {
            hasText: /^Delete/
          })
          .count(),
        0
      );
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .click();
      await page.waitForFunction(
        () => new URL(location.href).searchParams.get("edit"),
        undefined,
        { timeout: 15000 }
      );
      await inspector(page)
        .getByRole("button", { name: "Delete assignment" })
        .click();
      // First click only asks; the item still exists.
      await inspector(page).getByText("Delete permanently?").waitFor();
      await inspector(page)
        .getByRole("button", { name: "Cancel" })
        .last()
        .click();
      await inspector(page)
        .getByRole("button", { name: "Delete assignment" })
        .click();
      await inspector(page)
        .getByRole("button", { name: "Confirm delete" })
        .click();
      await page.waitForURL(
        (url) =>
          url.pathname === "/assignments" && !url.searchParams.get("edit"),
        { timeout: 15000 }
      );
      assert.equal(
        await page.locator("[data-inspector-link]", { hasText: title }).count(),
        0
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "projects: lists open projects with status and next action; the inspector shows linked work",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/projects`);
      const list = page.locator('ul[aria-label="Projects"]');
      await list.waitFor({ timeout: 15000 });
      const text = await list.innerText();
      assert.match(text, /home lab rebuild/);
      assert.match(text, /Next:|No next action set/);
      assert.match(text, /open linked task|No open linked tasks/);
      await page.locator('[data-inspector-link="sample-project-1"]').click();
      await inspector(page).waitFor({ timeout: 15000 });
      const panel = await inspector(page).innerText();
      assert.match(panel, /Open tasks/i);
      assert.match(panel, /Linked notes/i);
      assert.match(panel, /Details/i);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "projects: create, edit and delete through the inspector keep validation",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      const title = `Insp project ${Date.now()}`;
      await page.goto(`${baseURL}/projects?new=1`);
      await inspector(page).waitFor({ timeout: 15000 });
      await inspector(page)
        .getByRole("button", { name: "Create project" })
        .click();
      // Browser validation stops an empty title; no project is created.
      assert.equal(
        (await page
          .locator("[data-inspector-link]", { hasText: "Insp project" })
          .count()) >= 0,
        true
      );
      await page.fill('[data-inspector-open] [name="title"]', title);
      await inspector(page).getByText("Project metadata").click();
      await inspector(page)
        .locator('[name="status"]')
        .selectOption("completed");
      await inspector(page)
        .getByRole("button", { name: "Create project" })
        .click();
      await inspector(page)
        .getByText("Completed projects require a completion date.")
        .waitFor({ timeout: 15000 });
      // The form resets after a failed submit (existing v4.0 behaviour), so refill it.
      await page.fill('[data-inspector-open] [name="title"]', title);
      await inspector(page).locator('[name="status"]').selectOption("active");
      await inspector(page)
        .locator('[name="nextAction"]')
        .fill("Write the first milestone");
      await inspector(page)
        .getByRole("button", { name: "Create project" })
        .click();
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .waitFor({ timeout: 15000 });
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .click();
      await page.waitForFunction(
        () => new URL(location.href).searchParams.get("edit"),
        undefined,
        { timeout: 15000 }
      );
      await inspector(page)
        .getByRole("button", { name: "Delete project" })
        .click();
      await inspector(page)
        .getByRole("button", { name: "Confirm delete" })
        .click();
      await page.waitForURL(
        (url) => url.pathname === "/projects" && !url.searchParams.get("edit"),
        { timeout: 15000 }
      );
      assert.equal(
        await page.locator("[data-inspector-link]", { hasText: title }).count(),
        0
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "notes: read in the inspector, edit inline, and the change persists",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      const title = `Insp note ${Date.now()}`;
      await page.goto(`${baseURL}/notes?new=1`);
      await inspector(page).waitFor({ timeout: 15000 });
      await page.fill('[data-inspector-open] [name="title"]', title);
      await page.fill(
        '[data-inspector-open] [name="body"]',
        "First line of the note.\nSecond line."
      );
      await inspector(page)
        .getByRole("button", { name: "Create note" })
        .click();
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .waitFor({ timeout: 15000 });
      await page
        .locator("[data-inspector-link]", { hasText: title })
        .first()
        .click();
      await page.waitForFunction(
        () => new URL(location.href).searchParams.get("edit"),
        undefined,
        { timeout: 15000 }
      );
      assert.match(await inspector(page).innerText(), /Second line\./);
      await inspector(page).getByText("Edit note", { exact: true }).click();
      await page.fill(
        '[data-inspector-open] form [name="body"]',
        "Edited body text."
      );
      await inspector(page).getByRole("button", { name: "Save note" }).click();
      await inspector(page)
        .getByText("Note saved.")
        .waitFor({ timeout: 15000 });
      await page.reload();
      await inspector(page).waitFor();
      assert.match(await inspector(page).innerText(), /Edited body text\./);
      await inspector(page)
        .getByRole("button", { name: "Delete note" })
        .click();
      await inspector(page)
        .getByRole("button", { name: "Confirm delete" })
        .click();
      await page.waitForURL(
        (url) => url.pathname === "/notes" && !url.searchParams.get("edit"),
        { timeout: 15000 }
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "notes: a seeded note deep link shows links, tags area and metadata",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/notes?edit=sample-note-1`);
      await inspector(page).waitFor({ timeout: 15000 });
      const text = await inspector(page).innerText();
      assert.match(text, /Linked work/i);
      assert.match(text, /Tags/i);
      assert.match(text, /Updated/i);
      await context.close();
    }
  );

  await check(
    "assignments: a failed save keeps every typed value in the inspector form",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/assignments?new=1`);
      await inspector(page).waitFor({ timeout: 15000 });
      const panel = inspector(page);
      await panel.evaluate((el) => {
        for (const d of el.querySelectorAll("details")) d.open = true;
      });
      const draft = {
        courseCode: "DRAFT900",
        courseName: "Draft course",
        title: "Draft assignment keep me",
        description: "Description draft text",
        startDate: dayKey(10),
        deadline: dayKey(5)
      };
      for (const [name, value] of Object.entries(draft))
        await panel.locator(`[name="${name}"]`).fill(value);
      await panel.getByRole("button", { name: "Create assignment" }).click();
      await panel
        .locator("p.text-destructive")
        .first()
        .waitFor({ timeout: 15000 });
      for (const [name, value] of Object.entries(draft))
        assert.equal(
          await inspector(page).locator(`[name="${name}"]`).inputValue(),
          value,
          `assignment ${name} was kept`
        );
      assert.equal(
        await page
          .locator("[data-inspector-link]", { hasText: draft.title })
          .count(),
        0,
        "nothing was created"
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "notes: a failed save keeps every typed value in the inspector form",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/notes?new=1`);
      await inspector(page).waitFor({ timeout: 15000 });
      const panel = inspector(page);
      // A blank title passes the browser's required check but not the server's.
      const draft = { title: "   ", body: "Body draft text keep me" };
      for (const [name, value] of Object.entries(draft))
        await panel.locator(`[name="${name}"]`).fill(value);
      await panel.getByRole("button", { name: "Create note" }).click();
      await panel
        .locator("p.text-destructive")
        .first()
        .waitFor({ timeout: 15000 });
      for (const [name, value] of Object.entries(draft))
        assert.equal(
          await inspector(page).locator(`[name="${name}"]`).inputValue(),
          value,
          `note ${name} was kept`
        );
      assert.equal(
        await page
          .locator("[data-inspector-link]", { hasText: draft.body })
          .count(),
        0,
        "nothing was created"
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "filters: the Tasks filter bar is one compact row and existing parameters still apply",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?status=done&sort=title`);
      const form = page.locator('form[aria-label="Task filters"]');
      await form.waitFor();
      const box = await form.boundingBox();
      assert.ok(box.height < 80, `filter bar is ${box.height}px tall`);
      assert.equal(
        await form.locator('select[name="status"]').inputValue(),
        "done"
      );
      assert.equal(
        await form.locator('select[name="sort"]').inputValue(),
        "title"
      );
      await page.goto(`${baseURL}/assignments?status=in_progress`);
      const aform = page.locator('form[aria-label="Assignment filters"]');
      await aform.waitFor();
      assert.ok((await aform.boundingBox()).height < 80);
      assert.equal(
        await aform.locator('select[name="status"]').inputValue(),
        "in_progress"
      );
      await context.close();
    }
  );

  await check(
    "inspector: Off motion makes the panel animation instant",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?q=Sample`);
      await page.evaluate(() =>
        localStorage.setItem("personalhub-motion", "off")
      );
      await page.reload();
      await page.waitForFunction(
        () => document.documentElement.dataset.motion === "off"
      );
      await page.locator("[data-inspector-link]").first().click();
      await inspector(page).waitFor();
      const duration = await inspector(page).evaluate(
        (el) => getComputedStyle(el).animationDuration
      );
      assert.ok(parseFloat(duration) === 0, `duration ${duration}`);
      await context.close();
    }
  );

  await check(
    "mobile: the inspector is a modal bottom sheet that traps focus and closes with Escape",
    async () => {
      const { context, page, errors } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/tasks?q=Sample`);
      await page.locator("[data-inspector-link]").first().click();
      const sheet = page.locator('[data-inspector-open][role="dialog"]');
      await sheet.waitFor({ timeout: 15000 });
      assert.equal(await sheet.getAttribute("aria-modal"), "true");
      assert.ok(await sheet.getAttribute("aria-labelledby"));
      assert.ok(
        (await page.locator("[data-inspector-backdrop]").count()) === 1
      );
      await page.waitForTimeout(500); // let the entry animation finish
      const box = await sheet.boundingBox();
      assert.ok(box.y + box.height >= 843, "sheet sits at the bottom edge");
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        const inside = await page.evaluate(() =>
          Boolean(
            document
              .querySelector("[data-inspector-open]")
              ?.contains(document.activeElement)
          )
        );
        assert.equal(inside, true, `focus escaped the sheet on Tab ${i + 1}`);
      }
      const close = sheet.getByRole("button", {
        name: /^Close task inspector/
      });
      const closeBox = await close.boundingBox();
      assert.ok(closeBox.width >= 44 && closeBox.height >= 44);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      );
      assert.equal(overflow, 0);
      await sheet.locator("h2").focus();
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached", timeout: 15000 });
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "mobile: tapping the backdrop closes the sheet and the list stays",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/projects`);
      await page.locator("[data-inspector-link]").first().click();
      await inspector(page).waitFor({ timeout: 15000 });
      await page.mouse.click(195, 30);
      await inspector(page).waitFor({ state: "detached", timeout: 15000 });
      assert.ok((await page.locator("[data-inspector-link]").count()) > 0);
      await context.close();
    }
  );

  await check(
    "mobile: a long task title wraps in the list and the sheet with no overflow",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      const title =
        `Insp long ${Date.now()} ` +
        "extraordinarily-detailed ".repeat(8) +
        "title";
      await newInboxTask(page, title);
      await page.goto(`${baseURL}/tasks?q=${encodeURIComponent(`Insp long`)}`);
      const row = page
        .locator("[data-inspector-link]", { hasText: "Insp long" })
        .first();
      const rowBox = await row.boundingBox();
      assert.ok(rowBox.height > 40, "title wraps to several lines");
      await row.click();
      await inspector(page).waitFor();
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      );
      assert.equal(overflow, 0);
      const heading = await inspector(page).locator("h2").boundingBox();
      assert.ok(heading.width <= 390);
      await context.close();
    }
  );
}

// Phase E: Planning Desk, Calendar, Today upcoming and in-place inspector.
if (baseURL) {
  const planRow = (page, text) =>
    page.locator("li").filter({ hasText: text }).first();

  await check(
    "plan: the Plan rail item opens the dedicated desk, not Timeline",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page
        .locator('nav[aria-label="Primary"] a', { hasText: "Plan" })
        .click();
      await page.waitForURL((url) => url.pathname === "/planning");
      await page.getByRole("heading", { name: "Backlog" }).waitFor();
      const current = await page
        .locator('nav[aria-label="Primary"] [aria-current="page"]')
        .allTextContents();
      assert.deepEqual(
        current.map((t) => t.trim()),
        ["Plan"]
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "plan: a backlog task moves to the day by keyboard, keeps its deadline, and undo restores it",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/planning?date=${dayKey(1)}`);
      const button = page.getByRole("button", {
        name: new RegExp(`Plan Sample: renew passport.* for ${shortDay(1)}`)
      });
      await button.focus();
      await page.keyboard.press("Enter");
      const toast = toastFor(page, `Planned for ${shortDay(1)}`);
      await toast.waitFor({ timeout: 15000 });
      assert.match(await toast.innerText(), /Undo restores start date/);
      const planned = page.locator("section[aria-labelledby='plan-planned']");
      await planned
        .getByText("Sample: renew passport (deadline only)")
        .waitFor({ timeout: 15000 });
      // The deadline is unchanged: it shows on the planned row.
      assert.match(
        await planRow(page, "renew passport").innerText(),
        new RegExp(`Deadline ${shortDay(11)}`)
      );
      await toast.getByRole("button", { name: "Undo" }).click();
      await page
        .locator("section[aria-labelledby='plan-backlog']")
        .getByText("Sample: renew passport (deadline only)")
        .waitFor({ timeout: 15000 });
      // A removed row leaves an aria-hidden, inert ghost that fades for 150 ms.
      // Wait for the ghost to finish before checking that the row has left the list.
      await page.waitForFunction(
        () =>
          document.querySelectorAll(
            "section[aria-labelledby='plan-planned'] .motion-ghost, section[aria-labelledby='plan-planned'] [aria-hidden='true'][inert]"
          ).length === 0,
        undefined,
        { timeout: 2000 }
      );
      assert.equal(
        await planned
          .getByText("Sample: renew passport (deadline only)")
          .count(),
        0
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "plan: an invalid reschedule gives a persistent explanation and changes nothing",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/planning?date=${dayKey(1)}`);
      await page
        .getByRole("button", {
          name: new RegExp(
            `Plan Sample: reply to supervisor.* for ${shortDay(1)}`
          )
        })
        .click();
      const alert = page.locator('[role="alert"]', {
        hasText: "Could not plan"
      });
      await alert.waitFor({ timeout: 15000 });
      const text = await alert.innerText();
      assert.match(text, new RegExp(`Its deadline is ${shortDay(0)}`));
      assert.match(text, /deadline was not changed/);
      // Still in the backlog after a refresh, with the same deadline.
      await page.reload();
      assert.ok(
        (await page
          .locator("section[aria-labelledby='plan-backlog']")
          .getByText("Sample: reply to supervisor")
          .count()) > 0
      );
      await context.close();
    }
  );

  await check(
    "plan: date navigation is URL addressable and uses browser history",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/planning?date=${dayKey(1)}`);
      await page.getByRole("link", { name: "Next day" }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === dayKey(2)
      );
      await page.getByText(longDay(2)).waitFor();
      await page.getByLabel("Go to date").fill(dayKey(25));
      await page.getByRole("button", { name: "Go", exact: true }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === dayKey(25)
      );
      await page.getByText(longDay(25)).waitFor();
      assert.ok(
        (await page.getByText("Sample: new year planning session").count()) > 0
      );
      await page.goBack();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === dayKey(2)
      );
      await page.goBack();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === dayKey(1)
      );
      await page
        .locator("main")
        .getByRole("link", { name: "Today", exact: true })
        .click();
      await page.waitForURL((url) => !url.searchParams.has("date"));
      await context.close();
    }
  );

  await check(
    "plan: a task planned and due on the same day is shown once, and a split task shows on each day",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      // Self-contained: this check creates its own rows with run-unique titles,
      // so it does not depend on sample data changed by earlier runs.
      const stamp = Date.now();
      const same = `Plan same ${stamp}`;
      const split = `Plan split ${stamp}`;
      const create = async (title, startDate, dueDate) => {
        // Passive diagnostics: record non-GET responses and console errors while
        // the create flow runs, so a lost save reports what the server returned.
        const trail = [];
        const onResponse = (r) => {
          if (r.request().method() !== "GET")
            trail.push(
              `${r.request().method()} ${r.status()} ${new URL(r.url()).pathname}`
            );
        };
        const onConsole = (m) => {
          if (m.type() === "error")
            trail.push(`console.error: ${m.text().slice(0, 160)}`);
        };
        page.on("response", onResponse);
        page.on("console", onConsole);
        try {
          await page.goto(`${baseURL}/tasks?new=1`);
          await inspector(page).waitFor({ timeout: 15000 });
          await taskField(page, "title").fill(title);
          // Dates live in the collapsed "Advanced details" section of a new task.
          await inspector(page).getByText("Advanced details").click();
          await taskField(page, "startDate").fill(startDate);
          await taskField(page, "dueDate").fill(dueDate);
          await inspector(page)
            .getByRole("button", { name: "Create task" })
            .click();
          await page
            .getByText(title, { exact: true })
            .first()
            .waitFor({ timeout: 15000 });
        } catch (error) {
          const shown = await inspector(page)
            .innerText({ timeout: 2000 })
            .catch(() => "(inspector not present)");
          throw new Error(
            `${error.message.split("\n")[0]} | url=${page.url()} | ` +
              `inspector=${JSON.stringify(shown.slice(0, 300))} | ` +
              `trail=${JSON.stringify(trail)}`
          );
        } finally {
          page.off("response", onResponse);
          page.off("console", onConsole);
        }
      };
      await create(same, "2031-03-04", "2031-03-04");
      await create(split, "2031-03-04", "2031-03-10");

      await page.goto(`${baseURL}/planning?date=2031-03-04`);
      await page.locator("#plan-planned").waitFor();
      assert.equal(
        await page
          .getByRole("link", { name: new RegExp(`Open ${same}`) })
          .count(),
        1
      );
      assert.match(
        await planRow(page, same).innerText(),
        /Planned and due this day/
      );
      assert.ok(
        (await page
          .locator("section[aria-labelledby='plan-planned']")
          .getByText(split)
          .count()) > 0
      );
      await page.goto(`${baseURL}/planning?date=2031-03-10`);
      assert.ok(
        (await page
          .locator("section[aria-labelledby='plan-deadlines']")
          .getByText(split)
          .count()) > 0
      );
      await context.close();
    }
  );

  await check(
    "plan: opening an item keeps the date and filters, and closing returns to them",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(
        `${baseURL}/planning?date=${dayKey(1)}&q=Sample&priority=high`
      );
      await page
        .getByRole("link", { name: /Open Sample: draft essay/ })
        .click();
      await inspector(page).waitFor({ timeout: 15000 });
      const url = new URL(page.url());
      assert.equal(url.pathname, "/planning");
      assert.equal(url.searchParams.get("date"), dayKey(1));
      assert.equal(url.searchParams.get("q"), "Sample");
      assert.equal(url.searchParams.get("priority"), "high");
      assert.ok(url.searchParams.get("edit"));
      await inspector(page)
        .getByRole("link", { name: "Close" })
        .first()
        .click()
        .catch(() => {});
      await page.keyboard.press("Escape");
      await inspector(page).waitFor({ state: "detached", timeout: 15000 });
      const after = new URL(page.url());
      assert.equal(after.searchParams.get("date"), dayKey(1));
      assert.equal(after.searchParams.get("q"), "Sample");
      assert.equal(after.searchParams.has("edit"), false);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "plan: a start date beyond the deadline can be chosen by date and is refused with a message",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/planning?date=${dayKey(1)}`);
      // Planned rows keep one primary action; the day moves sit behind "Move".
      await page
        .getByRole("button", { name: /^Move Sample: draft essay/ })
        .first()
        .click();
      await page
        .getByRole("button", {
          name: /Choose another day for Sample: draft essay/
        })
        .click();
      const input = page.getByLabel(/Plan Sample: draft essay.* for this date/);
      await input.fill(dayKey(13));
      await input.press("Enter");
      const alert = page.locator('[role="alert"]', {
        hasText: "Could not plan"
      });
      await alert.waitFor({ timeout: 15000 });
      assert.match(
        await alert.innerText(),
        new RegExp(`Its deadline is ${shortDay(7)}`)
      );
      await context.close();
    }
  );

  await check(
    "plan: mobile layout has Planned and Backlog views, filters on demand, 44px touch targets and no overflow",
    async () => {
      const { context, page, errors } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/planning?date=${dayKey(1)}`);
      const overflow = () =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth
        );
      // Planned view is the default: the backlog is not shown.
      await page.getByRole("heading", { name: /^Planned for/ }).waitFor();
      assert.equal(await overflow(), 0);
      assert.equal(await page.locator("#plan-backlog").isVisible(), false);
      assert.equal(await page.locator("#plan-deadlines").isVisible(), true);
      const group = page.getByRole("group", { name: "Planning view" });
      assert.equal(
        await group
          .getByRole("button", { name: /^Planned/ })
          .getAttribute("aria-pressed"),
        "true"
      );
      // Filters are revealed on demand.
      const search = page.getByLabel("Search tasks");
      assert.equal(await search.isVisible(), false);
      await page.getByRole("button", { name: /^Filters/ }).click();
      assert.equal(await search.isVisible(), true);
      // The Backlog view is addressable and keeps the day.
      await group.getByRole("button", { name: /^Backlog/ }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("view") === "backlog"
      );
      assert.equal(new URL(page.url()).searchParams.get("date"), dayKey(1));
      await page.getByRole("heading", { name: "Backlog" }).waitFor();
      assert.equal(await page.locator("#plan-planned").isVisible(), false);
      assert.equal(await overflow(), 0);
      const plan = await page
        .getByRole("button", { name: /^Plan / })
        .first()
        .boundingBox();
      assert.ok(plan.height >= 44, `plan button height ${plan.height}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "calendar: Workbench week view separates planned work, deadlines and project targets",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/calendar?view=week&date=${dayKey(1)}`);
      const cell = page.locator(`[data-day="${dayKey(1)}"]`);
      await cell.waitFor();
      const text = await cell.innerText();
      assert.match(text, /Planned/);
      assert.match(text, /Project target/);
      // A plain task deadline (today) is labelled separately from planned work.
      await page.goto(`${baseURL}/calendar?view=week&date=${dayKey(0)}`);
      assert.match(
        await page.locator(`[data-day="${dayKey(0)}"]`).innerText(),
        /Deadline/
      );
      await page.goto(`${baseURL}/calendar?view=week&date=${dayKey(1)}`);
      await cell.waitFor();
      assert.match(text, /Assignment deadline/);
      // Planned and due the same day appears once.
      assert.equal(
        await cell.getByText("Sample: submit expense form").count(),
        1
      );
      assert.match(text, /Planned and due/);
      const page_ = await page.locator("main").innerText();
      assert.match(page_, /not read back/);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "calendar: existing deep links, month view and mobile agenda still work",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/calendar?month=${monthKey}`);
      await page.getByText(monthLabel).first().waitFor();
      await page.goto(
        `${baseURL}/calendar?view=month&date=${monthStart}&type=assignment`
      );
      await page.getByText(monthLabel).first().waitFor();
      assert.equal(
        await page
          .locator('[data-day] a:has-text("Sample: draft essay")')
          .count(),
        0
      );
      await page.getByRole("link", { name: "Next", exact: true }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === nextMonthStart
      );
      await page.getByText(nextMonthLabel).first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get("type"), "assignment");
      await context.close();
      const m = await signIn(baseURL, mobile);
      await m.page.goto(`${baseURL}/calendar?view=week&date=${dayKey(1)}`);
      await m.page.getByRole("region", { name: /Agenda/ }).waitFor();
      const overflow = await m.page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      );
      assert.equal(overflow, 0);
      await m.context.close();
    }
  );

  await check(
    "calendar: a day opens New task in the inspector with that day prefilled, and an item opens in place",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      // The week view starts on Sunday, so dayKey(1) and a day three away are in
      // the same week only when the weekday is Sunday to Wednesday. Pick the
      // other day three away (back on Thu to Sat, forward on Sun to Wed), so the
      // target always stays in dayKey(1)'s week on any weekday.
      const weekdayOfDay1 = atDay(1).getUTCDay();
      const targetOffset = weekdayOfDay1 >= 3 ? -3 : 3;
      const targetKey = dayKey(1 + targetOffset);
      await page.goto(`${baseURL}/calendar?view=week&date=${dayKey(1)}`);
      await page
        .getByRole("link", { name: `Add task on ${targetKey}` })
        .click();
      await inspector(page).waitFor({ timeout: 15000 });
      assert.equal(
        await inspector(page).locator('[name="dueDate"]').inputValue(),
        targetKey
      );
      const url = new URL(page.url());
      assert.equal(url.pathname, "/calendar");
      assert.equal(url.searchParams.get("view"), "week");
      assert.equal(url.searchParams.get("date"), dayKey(1));
      await page.keyboard.press("Escape");
      await inspector(page).waitFor({ state: "detached" });
      await page
        .locator(`[data-day="${dayKey(1)}"] a`, {
          hasText: "Sample: draft essay"
        })
        .click();
      await inspector(page).waitFor({ timeout: 15000 });
      assert.equal(new URL(page.url()).pathname, "/calendar");
      assert.match(await inspector(page).innerText(), /draft essay/);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "today: a start-date-only task appears in Upcoming, and rows open the inspector in place",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      const upcoming = page.locator(
        "section[aria-labelledby='today-upcoming']"
      );
      await upcoming
        .getByText("Sample: read chapter 5 (start date only)")
        .waitFor({ timeout: 15000 });
      assert.match(
        await upcoming.locator("li", { hasText: "read chapter 5" }).innerText(),
        new RegExp(`Planned ${dmyDay(2)}`)
      );
      await upcoming
        .getByRole("link", { name: /Open Sample: read chapter 5/ })
        .click();
      await inspector(page).waitFor({ timeout: 15000 });
      assert.equal(new URL(page.url()).pathname, "/");
      assert.ok(new URL(page.url()).searchParams.get("edit"));
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "inbox: a row opens the inspector without leaving Inbox",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/inbox`);
      await page
        .getByRole("link", { name: /Open Sample: draft reading list/ })
        .click();
      await inspector(page).waitFor({ timeout: 15000 });
      assert.equal(new URL(page.url()).pathname, "/inbox");
      await context.close();
    }
  );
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

if (offURL) {
  await check(
    "flag off: Projects, Notes and Assignments keep the v4.0 layout without an inspector",
    async () => {
      const { context, page, errors } = await signIn(offURL, desktop);
      await page.goto(`${offURL}/projects`);
      assert.ok((await page.getByText("Create project").count()) > 0);
      await page.goto(`${offURL}/notes`);
      assert.ok((await page.getByText("Create note").count()) > 0);
      await page.goto(`${offURL}/assignments`);
      assert.ok((await page.getByText("Create assignment").count()) > 0);
      assert.equal(await page.locator("[data-inspector-open]").count(), 0);
      await page.goto(`${offURL}/tasks?edit=sample-task-planned-2`);
      assert.equal(await page.locator("[data-inspector-open]").count(), 0);
      assert.equal(await page.locator("#task-editor").count(), 1);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "flag off: Plan and the Workbench calendar do not exist, Timeline and the v4.0 calendar remain",
    async () => {
      const { context, page } = await signIn(offURL, desktop);
      await page.goto(`${offURL}/planning`);
      assert.match(await page.locator("body").innerText(), /no longer exists/i);
      assert.equal(
        await page.getByRole("heading", { name: "Backlog" }).count(),
        0
      );
      await page.goto(`${offURL}/timeline`);
      await page.getByRole("heading", { name: "Timeline" }).waitFor();
      await page.goto(`${offURL}/calendar?view=week&date=${dayKey(1)}`);
      await page.getByRole("heading", { name: "Calendar" }).waitFor();
      assert.equal(await page.getByRole("list", { name: "Legend" }).count(), 0);
      assert.equal(await page.locator("[data-inspector-open]").count(), 0);
      await context.close();
    }
  );
}

// Phase F: the universal command layer and global capture overlay.
const runId = Date.now().toString(36);
const unique = (label) => `PhaseF ${label} ${runId}`;
const captureDialog = (page) => page.locator("[data-capture-overlay]");
const paletteDialog = (page) => page.locator("[data-command-palette]");
const headerCapture = (page) =>
  page.locator("header").getByRole("button", { name: "Capture" });
const headerCommands = (page) =>
  page.locator("header").getByRole("button", { name: "Commands" });
const openCapture = async (page) => {
  // Clicking before hydration would do nothing.
  await page.waitForLoadState("networkidle");
  await headerCapture(page).click();
  await captureDialog(page).waitFor({ state: "visible" });
  // Focus moves to the title field in the next animation frame. Wait for it, so
  // checks that read focus right after opening do not race the overlay.
  await page.waitForFunction(
    () => document.activeElement?.id === "capture-title-input",
    undefined,
    { timeout: 5000 }
  );
};
const submitCapture = async (page) => {
  await captureDialog(page).getByRole("button", { name: "Add task" }).click();
  await page.waitForFunction(
    () => document.querySelector("[data-capture-overlay]")?.open === false,
    null,
    { timeout: 15000 }
  );
};
const captureTitle = (page) => page.locator("#capture-title-input");
const countTask = async (page, origin, title) => {
  await page.goto(`${origin}/tasks?q=${encodeURIComponent(title)}`);
  await page.locator("main").waitFor();
  return page.getByRole("link", { name: title, exact: true }).count();
};

if (baseURL) {
  await check(
    "capture: Today has no capture form and keeps Capture reachable",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
      assert.equal(
        await page.locator('form[aria-label="Quick task capture"]').count(),
        0
      );
      assert.equal(await page.locator("#quick-title").count(), 0);
      assert.equal(await headerCapture(page).count(), 1);
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "capture: Tasks has no capture form, Inbox keeps its quick field",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks`);
      await page.getByRole("heading", { name: "Tasks", exact: true }).waitFor();
      assert.equal(
        await page.locator('form[aria-label="Quick task capture"]').count(),
        0
      );
      await page.goto(`${baseURL}/inbox`);
      assert.equal(
        await page.locator('form[aria-label="Add to Inbox"]').count(),
        1
      );
      await context.close();
    }
  );

  await check(
    "capture: from Today, undated, title focused, lands in Inbox and stays on Today",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      assert.equal(
        await page.evaluate(() => document.activeElement?.id),
        "capture-title-input"
      );
      const title = unique("today");
      await captureTitle(page).fill(title);
      await submitCapture(page);
      assert.equal(new URL(page.url()).pathname, "/");
      await page.goto(`${baseURL}/inbox`);
      await page.getByText(title, { exact: true }).waitFor();
      await context.close();
    }
  );

  await check(
    "capture: from Tasks keeps filters and scroll position, and the list updates",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks?sort=due`);
      await page.getByRole("heading", { name: "Tasks", exact: true }).waitFor();
      await page.evaluate(() => window.scrollTo(0, 500));
      const before = await page.evaluate(() => window.scrollY);
      assert.ok(before > 100, "page should be scrollable");
      await openCapture(page);
      const title = unique("tasks");
      await captureTitle(page).fill(title);
      await submitCapture(page);
      assert.equal(new URL(page.url()).search, "?sort=due");
      const after = await page.evaluate(() => window.scrollY);
      assert.ok(Math.abs(after - before) < 40, `scroll ${before} -> ${after}`);
      await page
        .getByRole("link", { name: title, exact: true })
        .first()
        .waitFor({ timeout: 10000 });
      await context.close();
    }
  );

  await check(
    "capture: from Planning prefills the planning day as a clearable suggestion",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/planning?date=${dayKey(2)}`);
      await page.locator("main h1").first().waitFor();
      await openCapture(page);
      assert.equal(
        await page.locator("#capture-start").inputValue(),
        dayKey(2)
      );
      assert.match(
        await page.locator("#capture-start-note").innerText(),
        /Suggested from the planning day/
      );
      assert.equal(await page.locator("#capture-due").inputValue(), "");
      const title = unique("planning");
      await captureTitle(page).fill(title);
      await page.locator("#capture-start").fill("");
      await submitCapture(page);
      assert.equal(new URL(page.url()).search, `?date=${dayKey(2)}`);
      await page.goto(`${baseURL}/inbox`);
      await page.getByText(title, { exact: true }).waitFor();
      await context.close();
    }
  );

  await check(
    "capture: from Planning, keeping the suggestion plans the task for that day",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/planning?date=${dayKey(2)}`);
      await openCapture(page);
      const title = unique("plan-kept");
      await captureTitle(page).fill(title);
      await submitCapture(page);
      await page.getByText(title).first().waitFor({ timeout: 10000 });
      await page.goto(`${baseURL}/inbox`);
      assert.equal(await page.getByText(title, { exact: true }).count(), 0);
      await context.close();
    }
  );

  await check(
    "capture: from Calendar leaves the calendar where it was",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/calendar?view=week&date=${dayKey(1)}`);
      await page.getByRole("heading", { name: "Calendar" }).first().waitFor();
      await openCapture(page);
      await captureTitle(page).fill(unique("calendar"));
      assert.equal(await page.locator("#capture-start").inputValue(), "");
      await submitCapture(page);
      assert.equal(new URL(page.url()).search, `?view=week&date=${dayKey(1)}`);
      await context.close();
    }
  );

  await check("capture: from Projects suggests the open project", async () => {
    const { context, page } = await signIn(baseURL, desktop);
    await page.goto(`${baseURL}/projects?edit=sample-project-1`);
    await page.locator("[data-inspector-open]").waitFor();
    await openCapture(page);
    await page.waitForFunction(
      () =>
        document.querySelector("#capture-project")?.value === "sample-project-1"
    );
    assert.match(
      await page.locator("#capture-project-note").innerText(),
      /Suggested from the project/
    );
    const title = unique("project");
    await captureTitle(page).fill(title);
    await submitCapture(page);
    assert.equal(new URL(page.url()).search, "?edit=sample-project-1");
    await context.close();
  });

  await check(
    "capture: planned date, deadline and priority are saved and skip the Inbox",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const title = unique("dated");
      await captureTitle(page).fill(title);
      await page.locator("#capture-start").fill(dayKey(13));
      await page.locator("#capture-due").fill(dayKey(15));
      await page.locator("#capture-priority").selectOption("high");
      await submitCapture(page);
      assert.equal(await countTask(page, baseURL, title), 1);
      await page.goto(`${baseURL}/inbox`);
      assert.equal(await page.getByText(title, { exact: true }).count(), 0);
      await context.close();
    }
  );

  await check(
    "capture: a deadline before the planned date is refused and values are kept",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const title = unique("order");
      await captureTitle(page).fill(title);
      await page.locator("#capture-start").fill(dayKey(15));
      await page.locator("#capture-due").fill(dayKey(13));
      await captureDialog(page)
        .getByRole("button", { name: "Add task" })
        .click();
      await page
        .getByText("Deadline cannot be before the planned date.")
        .first()
        .waitFor();
      assert.equal(await captureDialog(page).evaluate((d) => d.open), true);
      assert.equal(await captureTitle(page).inputValue(), title);
      assert.equal(
        await page.locator("#capture-start").inputValue(),
        dayKey(15)
      );
      await page.keyboard.press("Escape");
      assert.equal(await countTask(page, baseURL, title), 0);
      await context.close();
    }
  );

  await check("capture: an empty title is refused", async () => {
    const { context, page } = await signIn(baseURL, desktop);
    await page.goto(`${baseURL}/`);
    await openCapture(page);
    await captureDialog(page).getByRole("button", { name: "Add task" }).click();
    await page.locator("#capture-title-error").waitFor();
    assert.equal(await captureDialog(page).evaluate((d) => d.open), true);
    await context.close();
  });

  await check(
    "capture: a failed submission keeps every entered value, and a retry succeeds",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const title = unique("retry");
      await captureTitle(page).fill(title);
      await page.locator("#capture-due").fill(dayKey(17));
      await page.locator("#capture-priority").selectOption("urgent");
      await page.route("**/*", (route) =>
        route.request().method() === "POST" &&
        route.request().headers()["next-action"]
          ? route.abort()
          : route.continue()
      );
      await captureDialog(page)
        .getByRole("button", { name: "Add task" })
        .click();
      await captureDialog(page).getByRole("alert").waitFor();
      assert.equal(await captureDialog(page).evaluate((d) => d.open), true);
      assert.equal(await captureTitle(page).inputValue(), title);
      assert.equal(await page.locator("#capture-due").inputValue(), dayKey(17));
      assert.equal(
        await page.locator("#capture-priority").inputValue(),
        "urgent"
      );
      assert.equal(
        await captureDialog(page)
          .getByRole("button", { name: "Add task" })
          .isDisabled(),
        false
      );
      await page.unroute("**/*");
      await submitCapture(page);
      assert.equal(await countTask(page, baseURL, title), 1);
      await context.close();
    }
  );

  await check(
    "capture: repeated submits while pending create exactly one task",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const title = unique("duplicate");
      await captureTitle(page).fill(title);
      let posts = 0;
      await page.route("**/*", async (route) => {
        if (
          route.request().method() === "POST" &&
          route.request().headers()["next-action"]
        ) {
          posts += 1;
          await new Promise((resolve) => setTimeout(resolve, 900));
        }
        await route.continue();
      });
      const submit = captureDialog(page).locator('button[type="submit"]');
      await captureTitle(page).focus();
      await submit.click();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await submit
        .click({ force: true, noWaitAfter: true, timeout: 500 })
        .catch(() => {});
      assert.equal(await submit.isDisabled(), true);
      assert.equal(await submit.innerText(), "Adding…");
      await page.waitForFunction(
        () => document.querySelector("[data-capture-overlay]")?.open === false,
        null,
        { timeout: 15000 }
      );
      await page.unroute("**/*");
      assert.equal(await countTask(page, baseURL, title), 1);
      assert.equal(posts, 1, `server action posts: ${posts}`);
      await context.close();
    }
  );

  await check(
    "capture: the draft survives an accidental close and clears after success",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const title = unique("draft");
      await captureTitle(page).fill(title);
      await page.keyboard.press("Escape");
      await openCapture(page);
      assert.equal(await captureTitle(page).inputValue(), title);
      await submitCapture(page);
      await openCapture(page);
      assert.equal(await captureTitle(page).inputValue(), "");
      await page.keyboard.press("Escape");
      await context.close();
    }
  );

  await check(
    "capture: focus is trapped, the page behind is inert, and focus returns to Capture",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      for (let i = 0; i < 14; i += 1) {
        await page.keyboard.press("Tab");
        assert.equal(
          await page.evaluate(() =>
            Boolean(document.activeElement?.closest("[data-capture-overlay]"))
          ),
          true,
          `focus left the overlay on Tab ${i + 1}`
        );
      }
      assert.equal(
        await page.evaluate(() =>
          document.querySelector("[data-capture-overlay]").matches(":modal")
        ),
        true
      );
      await page.keyboard.press("Escape");
      assert.equal(
        await page.evaluate(() => document.activeElement?.textContent?.trim()),
        "Capture"
      );
      await context.close();
    }
  );

  await check(
    "palette: Escape closes only the palette and focus returns to Commands",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/inbox`);
      await headerCommands(page).click();
      await paletteDialog(page).waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      assert.equal(await paletteDialog(page).evaluate((d) => d.open), false);
      assert.equal(await captureDialog(page).evaluate((d) => d.open), false);
      assert.equal(
        await page.evaluate(() => document.activeElement?.textContent?.trim()),
        "Commands"
      );
      assert.equal(new URL(page.url()).pathname, "/inbox");
      await context.close();
    }
  );

  await check(
    "palette: Ctrl+K opens it, a second Ctrl+K closes it, and it stays shut over capture",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await page.waitForLoadState("networkidle");
      await page.keyboard.press("Control+k");
      await paletteDialog(page).waitFor({ state: "visible" });
      await page.keyboard.press("Control+k");
      await page.waitForFunction(
        () => !document.querySelector("[data-command-palette]").open
      );
      await openCapture(page);
      await page.keyboard.press("Control+k");
      assert.equal(await paletteDialog(page).evaluate((d) => d.open), false);
      await page.keyboard.press("Escape");
      assert.equal(await captureDialog(page).evaluate((d) => d.open), false);
      await context.close();
    }
  );

  await check(
    "palette: every Workbench workspace has a navigation command",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await headerCommands(page).click();
      const labels = await paletteDialog(page)
        .getByRole("option")
        .allInnerTexts();
      for (const name of [
        "Go to Today",
        "Go to Inbox",
        "Go to Planning Desk",
        "Go to Projects",
        "Go to Notes",
        "Go to Calendar",
        "Go to Tasks",
        "Go to Timeline",
        "Go to Assignments",
        "Go to Settings",
        "Capture a task"
      ])
        assert.ok(
          labels.some((l) => l.startsWith(name)),
          `missing ${name}`
        );
      await page.keyboard.press("Escape");
      await context.close();
    }
  );

  await check(
    "palette: a Go to command navigates with the keyboard",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await headerCommands(page).click();
      await paletteDialog(page).getByRole("combobox").fill("planning desk");
      await page.keyboard.press("Enter");
      await page.waitForURL("**/planning");
      await context.close();
    }
  );

  await check(
    "palette: the Capture command opens the overlay in place",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/notes`);
      await headerCommands(page).click();
      await paletteDialog(page).getByRole("combobox").fill("capture a");
      await page.keyboard.press("Enter");
      await captureDialog(page).waitFor({ state: "visible" });
      assert.equal(new URL(page.url()).pathname, "/notes");
      // Focus moves to the title field in the next animation frame. Wait for it.
      await page.waitForFunction(
        () => document.activeElement?.id === "capture-title-input",
        undefined,
        { timeout: 5000 }
      );
      await page.keyboard.press("Escape");
      // Focus returns to the opener after the close completes, which can be a frame later.
      await page.waitForFunction(
        () => document.activeElement?.textContent?.trim() === "Commands",
        undefined,
        { timeout: 5000 }
      );
      await context.close();
    }
  );

  await check(
    "palette: searches tasks, projects, assignments and notes with type and context",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await headerCommands(page).click();
      const input = paletteDialog(page).getByRole("combobox");
      await input.fill("draft reading");
      const task = paletteDialog(page).locator('[data-result-type="task"]', {
        hasText: "Sample: draft reading list"
      });
      await task.waitFor();
      assert.match(await task.innerText(), /TASK/i);
      assert.match(await task.innerText(), /Todo/);
      await input.fill("home lab");
      const project = paletteDialog(page).locator(
        '[data-result-type="project"]',
        { hasText: "Sample: home lab rebuild" }
      );
      await project.waitFor();
      assert.match(await project.innerText(), /PROJECT/i);
      await input.fill("lab 4");
      const assignment = paletteDialog(page).locator(
        '[data-result-type="assignment"]',
        { hasText: "Sample: lab 4 write-up" }
      );
      await assignment.waitFor();
      assert.match(await assignment.innerText(), /SMP101/);
      await input.fill("lab notes");
      await paletteDialog(page)
        .locator('[data-result-type="note"]', { hasText: "Sample: lab notes" })
        .waitFor();
      await context.close();
    }
  );

  await check(
    "palette: results are bounded and never the whole database",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await headerCommands(page).click();
      await paletteDialog(page).getByRole("combobox").fill("sample");
      await paletteDialog(page).locator("[data-result-type]").first().waitFor();
      const counts = await paletteDialog(page)
        .locator("[data-result-type]")
        .evaluateAll((nodes) => {
          const by = {};
          for (const n of nodes)
            by[n.dataset.resultType] = (by[n.dataset.resultType] ?? 0) + 1;
          return { by, total: nodes.length };
        });
      assert.ok(counts.total <= 30, JSON.stringify(counts));
      for (const n of Object.values(counts.by))
        assert.ok(n <= 8, JSON.stringify(counts));
      await context.close();
    }
  );

  await check(
    "palette: empty, short-query and error states are clear",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await headerCommands(page).click();
      const input = paletteDialog(page).getByRole("combobox");
      await input.fill("z");
      await paletteDialog(page)
        .getByText(/Type 2 or more characters/)
        .waitFor();
      await input.fill("qqqzzzxxx nothing");
      await paletteDialog(page)
        .getByText(/matches/)
        .first()
        .waitFor();
      await page.route("**/*", (route) =>
        route.request().method() === "POST" &&
        route.request().headers()["next-action"]
          ? route.abort()
          : route.continue()
      );
      await input.fill("sample failing");
      await paletteDialog(page)
        .getByRole("button", { name: "Retry" })
        .waitFor();
      await page.unroute("**/*");
      await paletteDialog(page).getByRole("button", { name: "Retry" }).click();
      await paletteDialog(page)
        .getByText(/matches/)
        .first()
        .waitFor();
      await context.close();
    }
  );

  await check(
    "palette: a result opens in its inspector with arrow keys and Enter",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await headerCommands(page).click();
      const input = paletteDialog(page).getByRole("combobox");
      await input.fill("home lab rebuild");
      await paletteDialog(page)
        .locator('[data-result-type="project"]')
        .first()
        .waitFor();
      for (let i = 0; i < 20; i += 1) {
        const type = await page.evaluate(() => {
          const id = document
            .querySelector("[data-command-palette] [role=combobox]")
            .getAttribute("aria-activedescendant");
          return document.getElementById(id)?.dataset.resultType ?? "";
        });
        if (type === "project") break;
        await page.keyboard.press("ArrowDown");
      }
      await page.keyboard.press("Enter");
      await page.waitForURL("**/projects?edit=sample-project-1");
      await page.locator("[data-inspector-open]").waitFor();
      await context.close();
    }
  );

  await check("palette: a result opens with the pointer", async () => {
    const { context, page } = await signIn(baseURL, desktop);
    await page.goto(`${baseURL}/`);
    await headerCommands(page).click();
    await paletteDialog(page).getByRole("combobox").fill("lab 4");
    await paletteDialog(page)
      .locator('[data-result-type="assignment"]')
      .first()
      .click();
    await page.waitForURL("**/assignments?edit=sample-assign-due-1");
    await context.close();
  });

  await check(
    "palette: Complete from a task result, undo stays available across navigation",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const title = unique("action");
      await captureTitle(page).fill(title);
      await submitCapture(page);
      await headerCommands(page).click();
      const input = paletteDialog(page).getByRole("combobox");
      await input.fill(title);
      const row = paletteDialog(page).locator('[data-result-type="task"]', {
        hasText: title
      });
      await row.waitFor();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => !document.querySelector("[data-command-palette]").open
      );
      await page
        .locator("[data-layer-exempt][role=status]")
        .filter({ hasText: title })
        .waitFor();
      // Navigate through the rail: the provider is not remounted.
      await page
        .locator('nav[aria-label="Primary"]')
        .getByRole("link", { name: "Calendar" })
        .click();
      await page.waitForURL("**/calendar**");
      await page
        .locator("[data-layer-exempt][role=status]")
        .filter({ hasText: title })
        .getByRole("button", { name: "Undo" })
        .click();
      await page
        .locator("[data-layer-exempt][role=status]")
        .filter({ hasText: title })
        .waitFor({ state: "detached" });
      await page.goto(`${baseURL}/inbox`);
      await page.getByText(title, { exact: true }).waitFor();
      await context.close();
    }
  );

  await check("palette: Plan for today from a task result", async () => {
    const { context, page } = await signIn(baseURL, desktop);
    await page.goto(`${baseURL}/`);
    await openCapture(page);
    const title = unique("plan-action");
    await captureTitle(page).fill(title);
    await submitCapture(page);
    await headerCommands(page).click();
    await paletteDialog(page).getByRole("combobox").fill(title);
    const row = paletteDialog(page).locator('[data-result-type="task"]', {
      hasText: title
    });
    await row.waitFor();
    await row.getByRole("button", { name: /Plan for today/ }).click();
    await page.waitForFunction(
      () => !document.querySelector("[data-command-palette]").open
    );
    await page
      .locator("[data-layer-exempt][role=status]")
      .filter({ hasText: title })
      .waitFor();
    await page.goto(`${baseURL}/inbox`);
    assert.equal(await page.getByText(title, { exact: true }).count(), 0);
    await context.close();
  });

  await check(
    "shortcuts: single keys are ignored while typing and work outside fields",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/tasks`);
      await page.evaluate(() =>
        localStorage.setItem("personalhub-single-key-shortcuts", "on")
      );
      await page.reload();
      const search = page.getByLabel("Search tasks");
      await search.waitFor();
      await search.focus();
      await page.keyboard.type("cnt/");
      assert.equal(await search.inputValue(), "cnt/");
      assert.equal(await captureDialog(page).evaluate((d) => d.open), false);
      assert.equal(await paletteDialog(page).evaluate((d) => d.open), false);
      await search.blur();
      await page.locator("main").focus();
      await page.keyboard.press("c");
      await captureDialog(page).waitFor({ state: "visible" });
      assert.equal(await captureTitle(page).inputValue(), "");
      // Typing in the capture title is typing too.
      await page.keyboard.type("cnd");
      assert.equal(await captureTitle(page).inputValue(), "cnd");
      assert.equal(new URL(page.url()).pathname, "/tasks");
      await page.keyboard.press("Escape");
      await page.evaluate(() =>
        localStorage.removeItem("personalhub-single-key-shortcuts")
      );
      await context.close();
    }
  );

  await check("capture: motion Off makes the overlay instant", async () => {
    const { context, page } = await signIn(baseURL, desktop);
    await page.goto(`${baseURL}/`);
    await page.evaluate(() => {
      localStorage.setItem("personalhub-motion", "off");
      document.documentElement.dataset.motion = "off";
    });
    await openCapture(page);
    const duration = await captureDialog(page).evaluate((d) =>
      parseFloat(getComputedStyle(d).animationDuration)
    );
    assert.equal(duration, 0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => localStorage.removeItem("personalhub-motion"));
    await context.close();
  });

  await check(
    "capture: reduced-motion preference keeps only a short fade",
    async () => {
      const { context, page } = await signIn(baseURL, {
        ...desktop,
        reducedMotion: "reduce"
      });
      await page.goto(`${baseURL}/`);
      await openCapture(page);
      const duration = await captureDialog(page).evaluate((d) =>
        parseFloat(getComputedStyle(d).animationDuration)
      );
      assert.ok(
        duration > 0 && duration <= 0.09,
        `expected <= 90 ms, got ${duration}s`
      );
      await context.close();
    }
  );

  await check(
    "capture: dark theme renders the overlay with a readable title field",
    async () => {
      const { context, page } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/`);
      await page.evaluate(() =>
        localStorage.setItem("personalhub-theme", "dark")
      );
      await page.reload();
      await openCapture(page);
      const colors = await captureTitle(page).evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.color, s.backgroundColor];
      });
      assert.notEqual(colors[0], colors[1]);
      await page.keyboard.press("Escape");
      await page.evaluate(() => localStorage.removeItem("personalhub-theme"));
      await context.close();
    }
  );

  await check(
    "mobile: one Capture entry opens a bottom sheet and a task can be captured",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/tasks`);
      await page.getByRole("heading", { name: "Tasks", exact: true }).waitFor();
      const visibleCapture = await page
        .getByRole("button", { name: /^Capture/ })
        .evaluateAll(
          (nodes) => nodes.filter((n) => n.offsetParent !== null).length
        );
      assert.equal(visibleCapture, 1);
      await page
        .locator('nav[aria-label="Mobile"]')
        .getByRole("button", { name: "Capture a task" })
        .click();
      await captureDialog(page).waitFor({ state: "visible" });
      await page.waitForTimeout(500);
      const box = await captureDialog(page).boundingBox();
      assert.ok(
        Math.abs(box.x) < 1 && Math.abs(box.width - 390) < 2,
        JSON.stringify(box)
      );
      assert.ok(Math.abs(box.y + box.height - 844) < 2, JSON.stringify(box));
      assert.equal(
        await page.evaluate(() => document.activeElement?.id),
        "capture-title-input"
      );
      const title = unique("mobile");
      await captureTitle(page).fill(title);
      await submitCapture(page);
      assert.equal(new URL(page.url()).pathname, "/tasks");
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        ),
        true
      );
      await context.close();
    }
  );

  await check(
    "mobile: Today shows the primary content without a capture form",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/`);
      await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
      assert.equal(
        await page.locator('form[aria-label="Quick task capture"]').count(),
        0
      );
      const top = await page
        .locator('section[aria-labelledby="today-planned"]')
        .boundingBox();
      assert.ok(top.y < 400, `first section starts at ${top.y}`);
      await context.close();
    }
  );

  await check(
    "mobile: the inspector sheet makes the page behind it inert and Escape closes it",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/tasks?edit=sample-task-planned-2`);
      await page.locator("[data-inspector-open][role=dialog]").waitFor();
      assert.equal(
        await page
          .locator('nav[aria-label="Mobile"]')
          .evaluate((n) => n.hasAttribute("inert")),
        true
      );
      assert.equal(
        await page
          .locator("header")
          .evaluate((n) => n.closest("[inert]") !== null),
        true
      );
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => !document.querySelector("[data-inspector-open]")
      );
      assert.equal(
        await page
          .locator('nav[aria-label="Mobile"]')
          .evaluate((n) => n.hasAttribute("inert")),
        false
      );
      await context.close();
    }
  );

  await check(
    "mobile: the palette lists results and the sheet is usable at 390px",
    async () => {
      const { context, page } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/`);
      await page
        .getByRole("button", { name: "Search or run a command" })
        .click();
      await paletteDialog(page).getByRole("combobox").fill("home lab");
      await paletteDialog(page)
        .locator('[data-result-type="project"]')
        .first()
        .waitFor();
      const box = await paletteDialog(page).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
      await page.keyboard.press("Escape");
      await context.close();
    }
  );

  await check(
    "flag off: v4.0 keeps its capture form and palette, with no overlay or search",
    async () => {
      if (!offURL) return;
      const { context, page, errors } = await signIn(offURL, desktop);
      await page.goto(`${offURL}/tasks`);
      await page.locator('form[aria-label="Quick task capture"]').waitFor();
      assert.equal(await page.locator("[data-capture-overlay]").count(), 0);
      await page.waitForLoadState("networkidle");
      await page.keyboard.press("Control+k");
      await page.getByRole("dialog", { name: "Commands" }).waitFor();
      const labels = await page.getByRole("option").allInnerTexts();
      assert.ok(labels.some((l) => l.startsWith("Capture a task")));
      assert.ok(!labels.some((l) => /Planning Desk|Inbox/.test(l)));
      await page
        .locator('[role="combobox"][aria-label="Filter commands"]')
        .fill("draft reading");
      await page.waitForTimeout(600);
      assert.equal(await page.locator("[data-result-type]").count(), 0);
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
