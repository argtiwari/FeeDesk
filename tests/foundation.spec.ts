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
  await page.goto("/demo/");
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
      new RegExp("/demo/" + (path ? path + "/" : "") + "$"),
    );
    await page.reload();
    await fits(page);
  }
});
test("directory, filters, back navigation and reminders", async ({
  page,
  viewport,
}) => {
  await page.goto("/demo/students/");
  const search = page.getByRole("searchbox");
  await search.pressSequentially("HFA1001");
  await expect(search).toHaveValue("HFA1001");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  for (const value of ["aarav", "HFA1001", "0000010001"]) {
    await search.fill(value);
    await expect(search).toHaveValue(value);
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
  await page.goto("/demo/pending/");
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
  await page.goto("/demo/collect/");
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
  await page.goto("/demo/collect/?id=HFA1001");
  await page.getByText("Enter payment", { exact: true }).click();
  await page.locator(".pay-input").fill("5000");
  await page.setViewportSize({ width: viewport!.width, height: 360 });
  await page.locator(".pay-input").focus();
  await page.locator(".pay-input").scrollIntoViewIfNeeded();
  await expect(page.locator(".pay-input")).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize({ width: viewport!.width, height: 620 });
  await page.locator(".pay-input").blur();
  const action = page.getByRole("button", { name: "Review payment" });
  await action.scrollIntoViewIfNeeded();
  const nav = await page.getByRole("navigation").boundingBox();
  const box = await action.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y);
  await action.click();
  await expect(page.locator(".total .money")).toHaveText("₹0");
});

test("pending totals, clear search and student breakdown", async ({
  page,
  viewport,
}) => {
  await page.goto("/demo/pending/");
  const mobile = viewport!.width < 768;
  const search = page.getByRole("searchbox");
  await search.fill("nonexistent");
  await expect(page.getByText(/No matching students/)).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toBeFocused();
  await search.fill("HFA1001");
  await expect(page.locator(".stat .money")).toHaveText("₹4,000");
  if (mobile) await page.getByRole("button", { name: "Filters" }).click();
  await page
    .getByRole("combobox", { name: "Fee status" })
    .selectOption("All outstanding");
  if (mobile) await page.getByText(/Show results/).click();
  await expect(page.locator(".stat .money")).toHaveText("₹5,000");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByText("Aarav Singh").click();
  await expect(page.locator("dialog .ledger .money")).toHaveText([
    "₹4,000",
    "₹1,000",
    "₹5,000",
  ]);
  await page.keyboard.press("Escape");
  await page.locator("tbody a").click();
  await expect(page.locator(".pay-panel")).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("HFA1001");
  await expect(page.locator(".stat .money")).toHaveText("₹5,000");
});

test("reference lifecycle, edit payment and changing students", async ({
  page,
  viewport,
}) => {
  await page.goto("/demo/collect/");
  const mobile = viewport!.width < 1024;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = page.locator(".pay-input");
  const ref = page.getByPlaceholder("Enter reference");
  if (mobile) {
    await page.getByRole("searchbox").fill("HFA1001");
    await page.locator(".student-list button").first().click();
    await button("Enter payment").click();
  }
  await expect(ref).toHaveCount(0);
  await field.fill("1200");
  await button("UPI").click();
  await ref.fill("old");
  await button("Bank").click();
  await expect(ref).toHaveValue("");
  await ref.fill("BANK15");
  await button("Review payment").click();
  const panel = page.locator(".pay-panel");
  for (const text of ["Aarav Singh", "Bank", "BANK15", "₹1,200", "₹3,800"])
    await expect(panel).toContainText(text);
  await button("Edit payment").click();
  await expect(field).toHaveValue("1200");
  await expect(ref).toHaveValue("BANK15");
  await button("Cash").click();
  await expect(ref).toHaveCount(0);
  await button("UPI").click();
  await expect(ref).toHaveValue("");
  if (mobile) {
    await page.goBack();
    await expect(page.getByRole("searchbox")).toHaveValue("HFA1001");
    await button("Clear search").click();
  }
  await page
    .locator(".student-list button")
    .filter({ hasText: "Aditya Verma" })
    .click();
  if (mobile) await button("Enter payment").click();
  await expect(field).toHaveValue("");
  await expect(button("Cash")).toHaveAttribute("aria-pressed", "true");
});

test("long names, larger type, large balances and sticky mobile search", async ({
  page,
  viewport,
}) => {
  await page.goto("/demo/students/");
  await page.waitForSelector("tbody tr");
  await page.evaluate(() => {
    document.querySelector("header strong")!.textContent =
      "The Hunt International Academy of Football and Sports Education";
    document.querySelector("tbody strong")!.textContent =
      "Venkatanarasimharaju Chinnaswamy Krishnamurthy";
    const amount = document.querySelector("tbody .money")!;
    amount.classList.add("large");
    amount.textContent = "₹12,34,56,789.99";
    const nodes = [
      ...document.querySelectorAll<HTMLElement>("body *:not(svg,svg *)"),
    ];
    const sizes = nodes.map((n) => parseFloat(getComputedStyle(n).fontSize));
    nodes.forEach((n, i) => (n.style.fontSize = sizes[i] * 1.25 + "px"));
  });
  await fits(page);
  if (viewport!.width < 768)
    expect(
      await page
        .locator("tbody .large")
        .evaluate((el) => el.getClientRects().length),
    ).toBe(1);
  if (viewport!.width < 1024) {
    await page.locator(".workspace").evaluate((el) => el.scrollTo(0, 800));
    await expect(page.getByRole("searchbox")).toBeInViewport();
  }
});
