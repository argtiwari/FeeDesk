// Run separately against next dev. These routes must not exist in out/.
import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [320, 390, 768, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: width > 600 ? 768 : 655 },
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await page.goto("http://127.0.0.1:4312/prototype/students/");
    await click("Add student");
    await page.fill("#adm-name", "Test Admission");
    await page.fill("#adm-mobile", "9000000099");
    await page.fill("#adm-guardian", "Guardian Test");
    await page.selectOption("#adm-class", "cls-senior");
    await page.selectOption("#adm-batch", "batch-u16-boys");
    await expect(page.locator("input[type=file][accept*=image]")).toHaveCount(
      0,
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await click("Save student");
    await expect(page.locator("#adm-name")).toHaveCount(0);
    await page
      .locator("input[type=search]:visible")
      .first()
      .fill("Test Admission");
    await page
      .getByRole("button", { name: /profile for Test Admission/i })
      .first()
      .click();
    const profile = page.getByRole("dialog").first();
    const id = (await profile.innerText()).match(/STU-\d+/)?.[0];
    expect(id).toBeTruthy();
    await click("Transfer");
    await page.selectOption("#tr-target", "batch-u11-mixed");
    await click("Confirm transfer");
    await expect(profile).toContainText("U-11");
    await expect(profile).toContainText(id);
    await page.keyboard.press("Escape");
    if (
      await page.getByRole("button", { name: "More", exact: true }).isVisible()
    ) {
      await click("More");
      await expect(
        page.getByRole("dialog", { name: "More options" }),
      ).toBeVisible();
    }
    await page.locator('a[href="/prototype/classes/"]:visible').first().click();
    await expect(page.locator("body")).toContainText("33 / 49");
    await click("Archive Senior Youth");
    await expect(page.getByRole("alertdialog")).toContainText("active student");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await click("Add class");
    await page.fill("#cls-name", "Test program");
    await click("Create class");
    await expect(
      page.getByRole("button", { name: "Edit Test program", exact: true }),
    ).toBeVisible();
    if (width === 1440) {
      await click("Accountant");
      await expect(page.getByRole("button", { name: "Add class" })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("button", { name: "Admit" }).first(),
      ).toBeVisible();
    }
    expect(errors).toEqual([]);
    console.log("Passed", width);
    await page.close();
  }
} finally {
  await browser.close();
}
