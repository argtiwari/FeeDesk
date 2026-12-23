import { expect, test } from "@playwright/test";
test("static navigation and responsive shell", async ({ page, viewport }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Welcome to FeeDesk" }),
  ).toBeVisible();
  const toggle = page.getByRole("button", { name: "Collapse sidebar" });
  if (viewport!.width >= 768) {
    await toggle.click();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
  } else {
    await expect(toggle).toBeHidden();
    await expect(page.getByRole("navigation")).toBeInViewport();
  }
  await page.getByText("Application shell", { exact: true }).click();
  await expect(page.getByText(/Collapse the sidebar/)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(viewport!.width);
  await page.getByText("View release notes").click();
  await expect(page).toHaveURL(/release-notes\/$/);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Release notes" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(viewport!.width);
  await page.getByRole("navigation").getByText("Overview").click();
  await expect(
    page.getByRole("heading", { name: "Welcome to FeeDesk" }),
  ).toBeVisible();
});
