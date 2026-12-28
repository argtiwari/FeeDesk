// Run against next dev on port 4312. Only fictional, in-memory records.
import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [390, 1440, 320, 768, 1024]) {
    const page = await browser.newPage({
      viewport: { width, height: width < 600 ? 680 : 870 },
    });
    await page.clock.setFixedTime(new Date("2026-12-28T10:00:00Z"));
    const errors = [];
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => page.getByRole("button", { name }).first();
    for (const path of [
      "fees/",
      "receipts/",
      "pending/",
      "collect/?student=proto-stu-0001",
    ]) {
      await page.goto("http://127.0.0.1:4312/prototype/" + path);
      await page.locator("h1").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      if (path === "fees/")
        await expect(
          page.getByText("₹70,500", { exact: true }).first(),
        ).toBeVisible();
      if (path === "pending/") {
        await page.getByLabel("Search pending students").fill("nobodyhere");
        await expect(
          page.getByText("No students in this due view"),
        ).toBeVisible();
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        path,
      ).toBe(width);
    }
    const amount = page.getByLabel("Amount 1", { exact: true });
    await page.getByLabel("Reference 1", { exact: true }).fill("old-ref");
    await button(/^Cash$/).click();
    await expect(page.getByLabel("Reference 1", { exact: true })).toHaveCount(
      0,
    );
    await button(/^UPI$/).click();
    await expect(page.getByLabel("Reference 1", { exact: true })).toHaveValue(
      "",
    );
    await amount.fill("500.25");
    await button(/^Review/).click();
    await button("Confirm & issue receipt").click();
    await expect(page.getByText(/RCP-2026-0028/).first()).toBeVisible();
    if (width === 1440) {
      await button("View / Print receipt").click();
      await button("A4 Dual copy").click();
      await expect(page.locator(".fm-print-scroll")).toContainText(
        "Parent Copy",
      );
      await expect(page.locator(".fm-print-scroll")).toContainText(
        "Institute Copy",
      );
      await expect(
        page.locator(".fm-print-scroll").getByText(/RCP-2026-0028/),
      ).toHaveCount(2);
      await button("Close receipt preview").click();
    }
    await button("Collect another payment").click();
    await button(/Aarav Singh/).click();
    await amount.fill("500.25");
    await button(/^Review/).click();
    await expect(page.getByText("Possible duplicate payment")).toBeVisible();
    await button(/^Cancel$/).click();
    if (width === 390 || width === 1440) {
      await page.goto(
        "http://127.0.0.1:4312/prototype/collect/?student=proto-stu-0003",
      );
      await amount.fill("123.45");
      await button(/^Review/).click();
      await button("Confirm & issue receipt").click();
      await page.getByRole("link", { name: "View statement" }).click();
      await expect(page.getByLabel("Select student for statement")).toHaveValue(
        "proto-stu-0003",
      );
      await expect(page.locator("main")).toContainText("RCP-2026-0028");
      await page.getByLabel("Statement end date").fill("2026-01-01");
      await expect(button("Print / PDF statement")).toBeDisabled();
    }
    expect(errors).toEqual([]);
    console.log("PASS", width);
    await page.close();
  }
} finally {
  await browser.close();
}
