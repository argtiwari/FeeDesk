import { test, expect, type Page } from "@playwright/test";
import { enquiryLink } from "../src/lib/enquiry";

test.use({ reducedMotion: "reduce" });
async function fits(page: Page) {
  expect(
    await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          ".register, .simulation, .calculator, .price, .estimate dd",
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.tagName),
    ),
  ).toEqual([]);
}
test("sample payment validates, reviews, reconciles once, settles and resets", async ({
  page,
  viewport,
}) => {
  await page.goto("/");
  const student = page.getByRole("button", { name: "Aarav Singh" });
  const dialog = page.getByRole("dialog");
  const action = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const totals = page.locator(".register-total strong");
  const amount = dialog.getByLabel("Payment amount");
  const aarav = page.locator(".register tbody tr").first();
  await student.click();
  await expect(dialog).toContainText("₹1,500");
  await expect(amount).toHaveAttribute("inputmode", "decimal");
  for (const bad of ["", "-1", "0", "1000.123", "1500.01", "abc"]) {
    await amount.fill(bad);
    await action("Review payment").click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(totals).toHaveText(["₹4,000", "₹2,000"]);
  }
  await page.keyboard.press("Escape");
  await expect(student).toBeFocused();
  await student.press("Enter");
  await amount.fill("1000");
  if (viewport!.width < 768) {
    await page.setViewportSize({ width: viewport!.width, height: 360 });
    await amount.focus();
    await amount.scrollIntoViewIfNeeded();
    await expect(amount).toBeInViewport({ ratio: 0.95 });
    await fits(page);
    await page.setViewportSize(viewport!);
  }
  await action("UPI").click();
  await action("Review payment").click();
  await expect(dialog).toContainText("Aarav Singh");
  await expect(dialog).toContainText("UPI");
  await expect(dialog).toContainText("₹500");
  await action("Edit payment").click();
  await expect(amount).toHaveValue("1000");
  await expect(action("UPI")).toHaveAttribute("aria-pressed", "true");
  await action("Review payment").click();
  await action("Confirm simulation").evaluate((el) => {
    (el as HTMLButtonElement).click();
    (el as HTMLButtonElement).click();
  });
  await expect(dialog).toHaveAccessibleName("Simulated receipt");
  await expect(dialog).toContainText("₹1,000");
  await expect(dialog).toContainText("₹500");
  await fits(page);
  await action("Back to register").click();
  await expect(aarav).toContainText("Partial");
  await expect(aarav).toContainText("₹500 left");
  await expect(totals).toHaveText(["₹5,000", "₹1,000"]);
  await expect(page.getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    "500000",
  );
  await student.click();
  await amount.fill("500");
  await action("Bank").click();
  await action("Review payment").click();
  await action("Confirm simulation").click();
  await expect(dialog).toContainText("₹0");
  await action("Close").click();
  await expect(aarav).toContainText("Paid");
  await expect(totals).toHaveText(["₹5,500", "₹500"]);
  await student.click();
  await expect(dialog).toHaveAccessibleName("Paid in full");
  await expect(amount).toHaveCount(0);
  await action("Close").click();
  await page.getByRole("button", { name: "Reset demo" }).click();
  await expect(aarav).toContainText("Due");
  await expect(totals).toHaveText(["₹4,000", "₹2,000"]);
  await expect(page.getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    "400000",
  );
  await fits(page);
});

test("billing periods, calculator estimates, plan boundaries and WhatsApp configuration", async ({
  page,
}) => {
  await page.goto("/");
  const calc = page.locator(".calculator");
  const switcher = page.locator(".prices > .wrap > .billing");
  const rates = page.locator(".plans .price");
  const estimate = calc.getByRole("status");
  const count = calc.getByLabel("Number of active students");
  await expect(switcher.getByText("Monthly")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(rates).toHaveText(["₹0/month", "₹499/month", "₹999/month"]);
  await expect(estimate).toContainText("₹2.50");
  await expect(estimate).toContainText("₹16.63");
  await switcher.getByText("Yearly").click();
  await expect(rates).toHaveText(["₹0/year", "₹4,999/year", "₹9,999/year"]);
  await expect(page.locator(".plans .saving")).toHaveText([
    "Save ₹989 a year",
    "Save ₹1,989 a year",
  ]);
  await expect(calc.getByRole("button", { name: "Yearly" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(estimate).toContainText("₹2.08");
  await expect(estimate).toContainText("₹13.89");
  await fits(page);
  await calc.getByRole("button", { name: "Monthly" }).click();
  await expect(switcher.getByText("Monthly")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const value of [
    "",
    "0",
    "-10",
    "1.2",
    "1e2",
    "abc",
    "99999999999999999",
  ]) {
    await count.fill(value);
    await expect(calc.getByRole("alert")).toBeVisible();
    await expect(estimate).not.toContainText("₹");
  }
  await count.fill("49");
  await expect(estimate).toContainText("Free plan");
  const slider = calc.getByRole("slider");
  await slider.press("ArrowRight");
  await expect(count).toHaveValue("50");
  await expect(estimate).toContainText("Starter plan");
  await calc.getByRole("button", { name: "500", exact: true }).click();
  await expect(estimate).toContainText("Growth plan");
  await expect(slider).toHaveValue("500");
  const number = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  const links = page.locator('a[href^="https://wa.me/"]');
  const configured = !!enquiryLink(number);
  await expect(links).toHaveCount(configured ? 5 : 0);
  if (configured) {
    await expect(page.getByText("Contact via WhatsApp")).toHaveAttribute(
      "href",
      enquiryLink(number)!,
    );
    for (const plan of ["Free", "Starter", "Growth"])
      await expect(
        page.locator(".plans").getByText("Ask about " + plan + " on WhatsApp"),
      ).toHaveAttribute("href", enquiryLink(number, plan)!);
    await expect(calc.locator(".enquiry")).toHaveAttribute(
      "href",
      enquiryLink(number, "Growth", 500)!,
    );
  }
  await count.fill("10000");
  await expect(estimate).toContainText("Custom pricing for larger institutes.");
  await expect(estimate).not.toContainText("₹");
  if (configured)
    await expect(calc.locator(".enquiry")).toHaveAttribute(
      "href",
      enquiryLink(number, "Custom", 10000)!,
    );
  await fits(page);
});
