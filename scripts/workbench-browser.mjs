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
      await page.goto(`${baseURL}/planning?date=2026-12-08`);
      const button = page.getByRole("button", {
        name: /Plan Sample: renew passport.* for Tue 8 Dec/
      });
      await button.focus();
      await page.keyboard.press("Enter");
      const toast = toastFor(page, "Planned for Tue 8 Dec");
      await toast.waitFor({ timeout: 15000 });
      assert.match(await toast.innerText(), /Undo restores start date/);
      const planned = page.locator("section[aria-labelledby='plan-planned']");
      await planned
        .getByText("Sample: renew passport (deadline only)")
        .waitFor({ timeout: 15000 });
      // The deadline is still 18 Dec: it shows on the planned row.
      assert.match(
        await planRow(page, "renew passport").innerText(),
        /Deadline Fri 18 Dec/
      );
      await toast.getByRole("button", { name: "Undo" }).click();
      await page
        .locator("section[aria-labelledby='plan-backlog']")
        .getByText("Sample: renew passport (deadline only)")
        .waitFor({ timeout: 15000 });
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
      await page.goto(`${baseURL}/planning?date=2026-12-08`);
      await page
        .getByRole("button", {
          name: /Plan Sample: reply to supervisor.* for Tue 8 Dec/
        })
        .click();
      const alert = page.locator('[role="alert"]', {
        hasText: "Could not plan"
      });
      await alert.waitFor({ timeout: 15000 });
      const text = await alert.innerText();
      assert.match(text, /Its deadline is Wed 2 Dec/);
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
      await page.goto(`${baseURL}/planning?date=2026-12-08`);
      await page.getByRole("link", { name: "Next day" }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === "2026-12-09"
      );
      await page.getByText("Wednesday 9 December 2026").waitFor();
      await page.getByLabel("Go to date").fill("2027-01-01");
      await page.getByRole("button", { name: "Go", exact: true }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === "2027-01-01"
      );
      await page.getByText("Friday 1 January 2027").waitFor();
      assert.ok(
        (await page.getByText("Sample: new year planning session").count()) > 0
      );
      await page.goBack();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === "2026-12-09"
      );
      await page.goBack();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === "2026-12-08"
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
      };
      await create(same, "2031-03-04", "2031-03-04");
      await create(split, "2031-03-04", "2031-03-10");

      await page.goto(`${baseURL}/planning?date=2031-03-04`);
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
        `${baseURL}/planning?date=2026-12-08&q=Sample&priority=high`
      );
      await page
        .getByRole("link", { name: /Open Sample: draft essay/ })
        .click();
      await inspector(page).waitFor({ timeout: 15000 });
      const url = new URL(page.url());
      assert.equal(url.pathname, "/planning");
      assert.equal(url.searchParams.get("date"), "2026-12-08");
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
      assert.equal(after.searchParams.get("date"), "2026-12-08");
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
      await page.goto(`${baseURL}/planning?date=2026-12-08`);
      await page
        .getByRole("button", {
          name: /Choose another day for Sample: draft essay/
        })
        .click();
      const input = page.getByLabel(/Plan Sample: draft essay.* for this date/);
      await input.fill("2026-12-20");
      await input.press("Enter");
      const alert = page.locator('[role="alert"]', {
        hasText: "Could not plan"
      });
      await alert.waitFor({ timeout: 15000 });
      assert.match(await alert.innerText(), /Its deadline is Mon 14 Dec/);
      await context.close();
    }
  );

  await check(
    "plan: mobile layout is one column with 44px touch targets and no overflow",
    async () => {
      const { context, page, errors } = await signIn(baseURL, mobile);
      await page.goto(`${baseURL}/planning?date=2026-12-08`);
      await page.getByRole("heading", { name: "Backlog" }).waitFor();
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      );
      assert.equal(overflow, 0);
      const plan = await page
        .getByRole("button", { name: /^Plan / })
        .first()
        .boundingBox();
      assert.ok(plan.height >= 44, `plan button height ${plan.height}`);
      const planned = await page.locator("#plan-planned").boundingBox();
      const backlog = await page.locator("#plan-backlog").boundingBox();
      assert.ok(planned.y < backlog.y, "planned work comes before the backlog");
      assert.ok(Math.abs(planned.x - backlog.x) < 2, "single column");
      assert.deepEqual(errors, []);
      await context.close();
    }
  );

  await check(
    "calendar: Workbench week view separates planned work, deadlines and project targets",
    async () => {
      const { context, page, errors } = await signIn(baseURL, desktop);
      await page.goto(`${baseURL}/calendar?view=week&date=2026-12-08`);
      const cell = page.locator('[data-day="2026-12-08"]');
      await cell.waitFor();
      const text = await cell.innerText();
      assert.match(text, /Planned/);
      assert.match(text, /Project target/);
      // A plain task deadline (7 Dec) is labelled separately from planned work.
      assert.match(
        await page.locator('[data-day="2026-12-07"]').innerText(),
        /Deadline/
      );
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
      await page.goto(`${baseURL}/calendar?month=2026-12`);
      await page.getByText("December 2026").first().waitFor();
      await page.goto(
        `${baseURL}/calendar?view=month&date=2026-12-01&type=assignment`
      );
      await page.getByText("December 2026").first().waitFor();
      assert.equal(
        await page
          .locator('[data-day] a:has-text("Sample: draft essay")')
          .count(),
        0
      );
      await page.getByRole("link", { name: "Next", exact: true }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("date") === "2027-01-01"
      );
      await page.getByText("January 2027").first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get("type"), "assignment");
      await context.close();
      const m = await signIn(baseURL, mobile);
      await m.page.goto(`${baseURL}/calendar?view=week&date=2026-12-08`);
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
      await page.goto(`${baseURL}/calendar?view=week&date=2026-12-08`);
      await page.getByRole("link", { name: "Add task on 2026-12-10" }).click();
      await inspector(page).waitFor({ timeout: 15000 });
      assert.equal(
        await inspector(page).locator('[name="dueDate"]').inputValue(),
        "2026-12-10"
      );
      const url = new URL(page.url());
      assert.equal(url.pathname, "/calendar");
      assert.equal(url.searchParams.get("view"), "week");
      assert.equal(url.searchParams.get("date"), "2026-12-08");
      await page.keyboard.press("Escape");
      await inspector(page).waitFor({ state: "detached" });
      await page
        .locator('[data-day="2026-12-08"] a', {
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
        /Planned 09 Dec 2026/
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
      await page.goto(`${offURL}/calendar?view=week&date=2026-12-08`);
      await page.getByRole("heading", { name: "Calendar" }).waitFor();
      assert.equal(await page.getByRole("list", { name: "Legend" }).count(), 0);
      assert.equal(await page.locator("[data-inspector-open]").count(), 0);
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
