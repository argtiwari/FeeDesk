import { expect, test, type Page } from "@playwright/test";
async function fits(page: Page) {
  await expect(page.locator("h1")).toBeVisible();
  expect(
    await page
      .locator(".workspace")
      .evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBe(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect(
    await page
      .locator(".money")
      .evaluateAll((nodes) =>
        nodes
          .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.textContent),
      ),
  ).toEqual([]);
}
test("static routes, navigation and responsive shell", async ({
  page,
  viewport,
}) => {
  const desktop = viewport!.width >= 1024;
  await page.goto("/");
  await expect(page.getByText("Demo Mode")).toBeVisible();
  await expect(page.locator(".stat").first()).toContainText("₹14,000");
  await expect(page.locator(".stat .money").nth(1)).toHaveText(
    await page.locator(".donut .money").innerText(),
  );
  await page.getByLabel("Trend period").selectOption("14");
  await expect(page.locator(".point")).toHaveCount(14);
  await fits(page);
  if (desktop) {
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
  } else {
    await expect(page.getByRole("navigation")).toBeInViewport();
  }
  for (const [name, path] of [
    ["Students", "students"],
    ["Classes & Fees", "classes"],
    ["Collect", "collect"],
    [desktop ? "Pending Fees" : "Dues", "pending"],
    ["Reports", "reports"],
    ["Settings", "settings"],
    ["Profile", "profile"],
    [desktop ? "Dashboard" : "Home", ""],
  ]) {
    if (
      !desktop &&
      ["classes", "reports", "settings", "profile"].includes(path)
    )
      await page.getByRole("button", { name: "More" }).click();
    await page
      .getByRole("link", { name, exact: name !== "Collect" })
      .first()
      .click();
    await expect(page).toHaveURL(
      new RegExp("/" + (path ? path + "/" : "") + "$"),
    );
    await page.reload();
    await fits(page);
  }
});
test("directory, filters, back navigation and reminders", async ({
  page,
  viewport,
}) => {
  await page.goto("/students/");
  const search = page.getByRole("searchbox");
  for (const value of ["aarav", "HFA1001", "0000010001"]) {
    await search.fill(value);
    await expect(page.locator("tbody tr")).toHaveCount(1);
  }
  await page.getByText("Aarav Singh").click();
  await expect(page.getByText("Payment history")).toBeVisible();
  await page.keyboard.press("Escape");
  if (viewport!.width < 768)
    await page.getByLabel("Filters", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "All batches" })
    .selectOption("U-16 (Boys)");
  await page
    .getByRole("combobox", { name: "All students" })
    .selectOption("Active");
  await page
    .getByRole("combobox", { name: "All payments" })
    .selectOption("Partial");
  if (viewport!.width < 768) await page.getByText(/Show results/).click();
  await page.locator("tbody a").click();
  await expect(page.locator(".pay-panel")).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("0000010001");
  await expect(page).toHaveURL(/status=Partial/);
  await page.goto("/pending/");
  await page
    .getByRole("button", { name: /WhatsApp/ })
    .first()
    .click();
  await expect(page.getByText(/No message/)).toBeVisible();
  await fits(page);
});
test("partial payment, validation, review and simulation", async ({
  page,
  viewport,
}) => {
  await page.goto("/collect/");
  await page.getByRole("searchbox").fill("HFA1001");
  await page.locator(".student-list button").first().click();
  if (viewport!.width < 1024)
    await page.getByText("Enter payment", { exact: true }).click();
  const field = page.locator(".pay-input");
  const review = page.getByRole("button", { name: "Review payment" });
  await review.click();
  await expect(page.locator("#error")).toBeVisible();
  for (const v of ["0", "-1", "abc", "5000.01"]) {
    await field.fill(v);
    await expect(page.locator("#error")).toBeVisible();
  }
  await field.fill("1200.05");
  await page.getByRole("button", { name: "UPI" }).click();
  await expect(page.locator(".remaining")).toContainText("₹3,799.95");
  await fits(page);
  await review.click();
  await expect(page.locator(".ledger")).toContainText("₹3,799.95");
  await fits(page);
  const simulate = page.getByRole("button", { name: "Simulate payment" });
  await simulate.click();
  await expect(page.getByText("Simulating…")).toBeDisabled();
  await expect(page.getByText("Demo receipt preview")).toBeVisible();
  await page.getByText("Collect next payment").click();
  await expect(page.getByRole("searchbox")).toBeVisible();
  if (viewport!.width >= 1024) await expect(field).toHaveValue("");
});

test("short mobile screen keeps navigation outside the payment area", async ({
  page,
  viewport,
}) => {
  test.skip(viewport!.width >= 1024);
  await page.setViewportSize({ width: viewport!.width, height: 620 });
  await page.goto("/collect/?id=HFA1001");
  await page.getByText("Enter payment", { exact: true }).click();
  await page.locator(".pay-input").fill("5000");
  await page.locator(".pay-input").blur();
  const action = page.getByRole("button", { name: "Review payment" });
  await action.scrollIntoViewIfNeeded();
  const nav = await page.getByRole("navigation").boundingBox();
  const box = await action.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y);
  await action.click();
  await expect(page.locator(".total .money")).toHaveText("₹0");
});
