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
