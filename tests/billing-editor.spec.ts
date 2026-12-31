import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { BillingSettings } from "../src/lib/fees-api";

const id = "12345678-1234-1234-1234-123456789abc";
const row: BillingSettings = {
  institute_id: id,
  version: 3,
  generation_mode: "automatic",
  billing_cycle: "calendar_month",
  first_month_mode: "pro_rata",
  free_last_n_days: 0,
  due_day: 10,
  advance_discount_min_months: 6,
  advance_discount_bps: 250,
};

let script = "",
  style = "";
test.beforeAll(async () => {
  const { build } = await import("vite");
  const output = await build({
    configFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: {
        entry: "tests/billing-editor.fixture.tsx",
        formats: ["iife"],
        name: "BillingFixture",
      },
    },
  });
  for (const bundle of [output].flat()) {
    if (!("output" in bundle)) throw Error("Missing fixture bundle");
    for (const file of bundle.output) {
      if (file.type === "chunk") script += file.code;
      else if (file.fileName.endsWith(".css")) style += file.source;
    }
  }
  expect(style).toContain(".billing-editor");
});
test.beforeEach(async ({ page }) => {
  const font = readFileSync(
    "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  ).toString("base64");
  await page.setContent('<main id="root"></main>');
  await page.addStyleTag({
    content:
      `@font-face{font-family:"Inter Variable";src:url(data:font/woff2;base64,${font})}body{background:#f8fafc;margin:clamp(8px,3vw,36px)}` +
      style,
  });
  await page.addScriptTag({ content: script });
});
async function show(
  page: Page,
  settings: BillingSettings | null | undefined,
  institute = id,
) {
  await page.evaluate(
    ({ institute, settings }) => window.billing.render(institute, settings),
    { institute, settings },
  );
}
async function fits(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
test("defaults, keyboard errors, responsive review and duplicate prevention", async ({
  page,
}, info) => {
  await show(page, undefined);
  await expect(page.getByRole("status")).toContainText("Loading");
  await show(page, null);
  await expect(page.getByText("Unsaved defaults")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Billing cycle")).toBeFocused();
  expect(
    await page
      .getByLabel("Billing cycle")
      .evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("solid");
  const due = page.getByLabel("Payment due day");
  await due.fill(" ");
  await due.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(due).toBeFocused();
  await expect(due).toHaveAccessibleDescription(/whole number/);
  await due.fill("12");
  await page.getByLabel("Minimum months").fill("6");
  await page.getByLabel("Discount (%)").fill("2.5");
  await fits(page);
  await page.evaluate(() =>
    document.fonts.ready.then(
      () =>
        document.activeElement instanceof HTMLElement &&
        document.activeElement.blur(),
    ),
  );
  await page.screenshot({
    path: info.outputPath("editor.png"),
    fullPage: true,
  });
  await page.getByText("Review & save").click();
  await expect(page.getByRole("heading")).toBeFocused();
  await fits(page);
  await page.getByText("Confirm preview").evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(page.getByRole("status")).toContainText("Checking");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeDisabled();
  const calls = await page.evaluate(() => window.billing.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    p_expected_version: null,
    p_advance_discount_bps: 250,
    p_due_day: 12,
  });
  expect(calls[0]).not.toHaveProperty("p_request_key");
  await page.evaluate(() => window.billing.finish("preview"));
  await expect(page.getByRole("status")).toContainText("No changes were saved");
});
test("stale review, cancel protection, remount and tenant isolation", async ({
  page,
}) => {
  await show(page, row);
  await expect(page.getByText("Automatic selected")).toBeVisible();
  const due = page.getByLabel("Payment due day");
  await due.fill("18");
  expect(
    await page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ),
  ).toBe(true);
  await page.getByText("Review & save").click();
  await expect(page.getByText("10 → 18")).toBeVisible();
  await expect(page.getByText("Minimum months")).toHaveCount(0);
  await show(page, { ...row, version: 4 });
  await expect(page.getByText("Confirm preview")).toBeDisabled();
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("10 → 18")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("form")).toHaveCount(0);
  await show(page, row);
  await expect(due).toHaveValue("10");
  await due.fill("22");
  await show(page, null, "22345678-1234-1234-1234-123456789abc");
  await expect(due).toHaveValue("10");
  await show(page, row, "22345678-1234-1234-1234-123456789abc");
  await expect(page.getByRole("alert")).toContainText("could not be verified");
  expect(await page.evaluate(() => window.billing.calls)).toHaveLength(0);
});
test("incomplete discount, explicit removal, failure and unknown outcome", async ({
  page,
}) => {
  await show(page, { ...row, advance_discount_bps: 0 });
  await expect(page.getByText(/saved discount is incomplete/)).toBeVisible();
  await page.getByText("Turn off discount").click();
  await page.getByText("Review & save").click();
  await page.getByText("Back to edit").click();
  await expect(page.getByLabel("Minimum months")).toHaveValue("0");
  await page.getByLabel("Minimum months").fill("00");
  await page.getByLabel("Discount (%)").fill("0.00");
  await expect(page.getByText("Turn off discount")).toBeDisabled();
  await page.getByText("Review & save").click();
  await page.getByText("Confirm preview").click();
  await page.evaluate(() => window.billing.finish("rejected"));
  await expect(page.getByRole("alert")).toContainText("failed");
  await page.getByText("Review & save").click();
  await page.getByText("Confirm preview").click();
  await page.evaluate(() => window.billing.finish("uncertain"));
  await expect(page.getByRole("alert")).toContainText("unknown");
  await expect(page.getByText("Confirm preview")).toBeDisabled();
  await page.addStyleTag({ content: "html{font-size:200%}" });
  await fits(page);
});

test("a delayed old snapshot cannot unlock confirmation after a conflict", async ({
  page,
}) => {
  await show(page, row);
  await page.getByLabel("Billing cycle").selectOption("anniversary");
  await page.getByLabel("First month").selectOption("next_month");
  await page.addStyleTag({ content: "html{font-size:200%}" });
  await fits(page);
  await page.getByText("Review & save").click();
  await expect(page.getByText(/Calendar month →/)).toBeVisible();
  await show(page, { ...row, version: 4 });
  await expect(page.getByText("Confirm preview")).toBeDisabled();
  await show(page, row);
  await expect(page.getByText("Confirm preview")).toBeDisabled();
});

test("preserves a dirty draft through repeated loading and invalid snapshots", async ({
  page,
}) => {
  await show(page, row);
  const due = page.getByLabel("Payment due day");
  await due.fill("18");
  for (const incoming of [undefined, { ...row, due_day: 0 }, undefined]) {
    await show(page, incoming);
    await expect(due).toBeFocused();
    await expect(page.getByText(/Your draft is kept/)).toBeVisible();
    await expect(page.getByText("Review & save")).toBeDisabled();
    await due.press("Enter");
    await expect(due).toHaveValue("18");
    await show(page, row);
    await expect(due).toHaveValue("18");
  }
});

test("only meaningful fields appear in review", async ({ page }) => {
  await show(page, row);
  const due = page.getByLabel("Payment due day");
  const review = page.getByText("Review & save");
  await due.fill("010");
  await page.getByLabel("Discount (%)").fill("2.50");
  await expect(review).toBeDisabled();
  await due.fill(" 10 ");
  await expect(review).toBeDisabled();
  await due.fill("");
  await review.click();
  await expect(due).toBeFocused();
  await due.fill("11");
  await review.click();
  await expect(page.getByText("10 → 11")).toBeVisible();
  await expect(page.getByText("Discount (%)")).toHaveCount(0);
});

test("long native selections stay readable at double text size", async ({
  page,
}, info) => {
  await show(page, row);
  await page.getByLabel("Billing cycle").selectOption("anniversary");
  await fits(page);
  await page.addStyleTag({
    content: "html{font-size:200%} main{max-width:390px}",
  });
  await fits(page);
  await page.screenshot({ path: info.outputPath("large.png"), fullPage: true });
  for (const name of ["Billing cycle", "First month"]) {
    const select = page.getByLabel(name);
    const selected = await select.locator("option:checked").innerText();
    await expect(
      page.locator(".be-selection").filter({ hasText: selected }),
    ).toBeVisible();
    await expect(select).toHaveAccessibleDescription(new RegExp(selected));
  }
});

const invalid = { ...row, due_day: 0 };
const other = "22345678-1234-1234-1234-123456789abc";

async function startReview(page: Page, settings: BillingSettings | null = row) {
  await show(page, settings);
  await page.getByLabel("Payment due day").fill("18");
  await page.getByText("Review & save").click();
  await expect(page.getByText("Confirm preview")).toBeEnabled();
}

async function attemptTwice(page: Page) {
  await page.getByText("Confirm preview").evaluate((button) => {
    (button as HTMLElement).click();
    (button as HTMLElement).click();
  });
}

test("refresh blocks confirmation, keeps focus and never unlocks a conflict", async ({
  page,
}) => {
  const confirm = page.getByText("Confirm preview");
  for (const incoming of [undefined, invalid]) {
    await startReview(page);
    await confirm.focus();
    await show(page, incoming);
    await expect(confirm).toBeFocused();
    await expect(confirm).toBeDisabled();
    await attemptTwice(page);
    await show(page, row);
    await expect(confirm).toBeEnabled();
    await show(page, { ...row, version: 4 });
    await show(page, incoming);
    await show(page, row);
    await expect(page.getByRole("alert")).toContainText("Settings changed");
    await expect(confirm).toBeDisabled();
    await attemptTwice(page);
    await page.evaluate(() => window.billing.dispose());
  }
  await startReview(page);
  await show(page, { ...row, free_last_n_days: 2 });
  await expect(confirm).toBeDisabled();
  expect(await page.evaluate(() => window.billing.calls)).toHaveLength(0);
});

test("pending ownership survives refresh, then permits a distinct edit", async ({
  page,
}) => {
  await startReview(page);
  await attemptTwice(page);
  for (const incoming of [undefined, invalid]) {
    await show(page, incoming);
    await attemptTwice(page);
    await show(page, row);
    await expect(page.getByRole("status")).toContainText("Checking preview");
    await attemptTwice(page);
  }
  expect(await page.evaluate(() => window.billing.calls)).toHaveLength(1);
  await show(page, undefined);
  await page.evaluate(() => window.billing.finish("preview"));
  await expect(page.getByText(/Preview complete/)).toBeVisible();
  await expect(page.getByText("Review & save")).toBeDisabled();
  await show(page, row);
  await page.getByLabel("Payment due day").fill("19");
  await page.getByText("Review & save").click();
  await attemptTwice(page);
  expect(
    await page.evaluate(() =>
      window.billing.calls.map((p) => [p.p_expected_version, p.p_due_day]),
    ),
  ).toEqual([
    [3, 18],
    [3, 19],
  ]);
});

test("failure and uncertain outcomes during refresh retain their distinct guards", async ({
  page,
}) => {
  await startReview(page);
  await attemptTwice(page);
  await show(page, undefined);
  await page.evaluate(() => window.billing.finish("rejected"));
  await show(page, row);
  await expect(page.getByRole("alert")).toContainText("failed");
  await expect(page.getByLabel("Payment due day")).toHaveValue("18");
  for (const outcome of ["throw", "uncertain"] as const) {
    await page.getByText("Review & save").click();
    await attemptTwice(page);
    await show(page, undefined);
    await page.evaluate((value) => window.billing.finish(value), outcome);
    await expect(page.getByRole("alert")).toContainText("unknown");
    for (const current of [row, undefined, invalid, row]) {
      await show(page, current);
      await expect(page.getByText("Confirm preview")).toBeDisabled();
      await attemptTwice(page);
    }
    await page.evaluate(() => window.billing.dispose());
    await show(page, row);
    await page.getByLabel("Payment due day").fill("19");
  }
  expect(await page.evaluate(() => window.billing.calls)).toHaveLength(3);
});

test("verified absence survives refresh until another session creates settings", async ({
  page,
}) => {
  await show(page, null);
  await expect(page.getByText("Review & save")).toBeEnabled();
  await startReview(page, null);
  await show(page, undefined);
  await show(page, null);
  await expect(page.getByText("18", { exact: true })).toBeVisible();
  await expect(page.getByText("Confirm preview")).toBeEnabled();
  await show(page, row);
  await expect(page.getByText("Confirm preview")).toBeDisabled();
  await show(page, null);
  await expect(page.getByText("Confirm preview")).toBeDisabled();
});

test("late completions cannot affect a new institute or reopened editor", async ({
  page,
}) => {
  await startReview(page);
  await attemptTwice(page);
  await show(page, undefined, other);
  await show(page, null, other);
  await expect(page.getByLabel("Payment due day")).toHaveValue("10");
  await page.getByText("Review & save").click();
  await attemptTwice(page);
  await page.evaluate(() => window.billing.finish("uncertain", 0));
  await expect(page.getByRole("status")).toContainText("Checking preview");
  await show(page, row);
  await expect(page.getByLabel("Payment due day")).toHaveValue("10");
  await page.evaluate(() => window.billing.dispose());
  await page.evaluate(() => window.billing.finish("preview", 1));
  await show(page, row);
  await expect(page.getByText("Review & save")).toBeDisabled();
  await expect(page.getByRole("status")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.billing.calls.map((p) => p.p_institute_id),
    ),
  ).toEqual([id, other]);
});

const actor = "11111111-1111-4111-8111-111111111111";
async function openMock(page: Page, user = actor, tenant = id) {
  await page.evaluate(
    ({ user, tenant, row }) =>
      window.mockBilling.open(user, tenant, { ...row, institute_id: tenant }),
    { user, tenant, row },
  );
  await expect(page.getByLabel("Payment due day")).toHaveValue("10");
}
async function reviewMock(page: Page) {
  await page.getByLabel("Discount (%)").fill("2.50");
  await page.getByLabel("Payment due day").fill("18");
  await page.getByText("Review & save").click();
  await expect(page.getByText("10 → 18")).toBeVisible();
  await expect(page.getByText("Discount (%)")).toHaveCount(0);
}

test("isolated mock sends the confirmed snapshot once and reads back a newer version", async ({
  page,
}) => {
  await openMock(page);
  await reviewMock(page);
  await page.evaluate(() => window.mockBilling.revalidate(undefined));
  await expect(page.getByText("Confirm preview")).toBeDisabled();
  await attemptTwice(page);
  expect(await page.evaluate(() => window.mockBilling.requests)).toHaveLength(
    0,
  );
  await page.evaluate((row) => window.mockBilling.revalidate(row), row);
  await expect(page.getByText("Confirm preview")).toBeEnabled();
  await attemptTwice(page);
  await expect(page.getByRole("status")).toContainText("Checking preview");
  expect(await page.evaluate(() => window.mockBilling.requests)).toEqual([
    {
      p_institute_id: id,
      p_request_key: "fixture-only-0",
      p_expected_version: 3,
      p_generation_mode: "automatic",
      p_billing_cycle: "calendar_month",
      p_first_month_mode: "pro_rata",
      p_free_last_n_days: 0,
      p_due_day: 18,
      p_advance_discount_min_months: 6,
      p_advance_discount_bps: 250,
    },
  ]);
  await page.evaluate(
    ({ row, actor }) => {
      window.mockBilling.readback = { ...row, version: 5, due_day: 21 };
      window.mockBilling.respond({
        status: 200,
        error: null,
        data: {
          replayed: true,
          settings: {
            ...row,
            due_day: 18,
            version: 4,
            updated_by: actor,
            created_at: "2026-12-28T00:00:00Z",
            updated_at: "2026-12-29T00:00:00Z",
          },
        },
      });
    },
    { row, actor },
  );
  await expect(page.getByRole("status")).toContainText(
    "Mock confirmation received. No real settings were saved. Refresh newer.",
  );
  await expect(page.getByRole("form")).toHaveCount(0);
});

test("validation retains the draft, stale rejection cannot rebase or resubmit", async ({
  page,
}) => {
  await openMock(page);
  await reviewMock(page);
  await attemptTwice(page);
  await page.evaluate(() =>
    window.mockBilling.respond({
      status: 400,
      data: null,
      error: { code: "23514", message: "constraint" },
    }),
  );
  await expect(page.getByLabel("Payment due day")).toHaveValue("18");
  await page.getByText("Review & save").click();
  await attemptTwice(page);
  await page.evaluate(() =>
    window.mockBilling.respond({
      status: 409,
      data: null,
      error: { code: "40001", message: "Stale billing settings update" },
    }),
  );
  await expect(page.getByRole("alert")).toContainText("Settings changed");
  await page.evaluate((row) => window.mockBilling.revalidate(row), row);
  await expect(page.getByLabel("Payment due day")).toHaveValue("18");
  await expect(page.getByText("Review & save")).toBeDisabled();
  expect(
    await page.evaluate(() =>
      window.mockBilling.requests.map((r) => r.p_expected_version),
    ),
  ).toEqual([3, 3]);
});

test("logout, revocation and actor or institute switches dispose the actionable editor", async ({
  page,
}) => {
  await openMock(page);
  await reviewMock(page);
  await openMock(page, other);
  await reviewMock(page);
  await attemptTwice(page);
  await openMock(page, other, other);
  await page.evaluate(() =>
    window.mockBilling.respond(
      {
        status: 403,
        error: { code: "42501", message: "Access denied" },
        data: null,
      },
      0,
    ),
  );
  await expect(page.getByLabel("Payment due day")).toHaveValue("10");
  await reviewMock(page);
  await attemptTwice(page);
  await page.evaluate(() =>
    window.mockBilling.respond({
      status: 403,
      error: { code: "42501", message: "Access denied" },
      data: null,
    }),
  );
  await expect(page.getByRole("alert")).toContainText("access ended");
  await expect(page.getByRole("form")).toHaveCount(0);
  await openMock(page);
  await reviewMock(page);
  await attemptTwice(page);
  await page.evaluate(() => window.mockBilling.respond(null));
  await expect(page.getByRole("alert")).toContainText("unknown");
  await page.evaluate((row) => window.mockBilling.revalidate(row), row);
  await attemptTwice(page);
  await page.evaluate(() => window.mockBilling.close());
  await expect(page.getByRole("form")).toHaveCount(0);
  expect(await page.evaluate(() => window.mockBilling.requests)).toHaveLength(
    3,
  );
});
