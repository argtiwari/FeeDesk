import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

test("homepage, menu focus, anchor targets and touch sizes", async ({
  page,
  viewport,
}) => {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("h1")).toContainText("Who paid?");
  await expect(page.locator(".hero .cta")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".app")).toHaveCount(0);
  await expect(page.locator(".register-total")).toContainText("₹4,000");
  await expect(page.locator(".register-total")).toContainText("₹2,000");
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
  await expect(page.locator(".compare")).toHaveCSS("animation-name", "none");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect(
    await page
      .locator("a")
      .evaluateAll((links) =>
        links
          .map((a) => a.getAttribute("href"))
          .filter(
            (h) =>
              h !== "/demo/" &&
              h !== "/login/" &&
              h !== "/register/" &&
              !/^https:\/\/wa\.me\/[1-9]\d{7,14}\?text=.+$/.test(h ?? "") &&
              (!h?.startsWith("#") || !document.getElementById(h.slice(1))),
          ),
      ),
  ).toEqual([]);
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL ===
      "https://myfeedeskfixtureonly.supabase.co" &&
    process.env.NEXT_PUBLIC_REGISTRATION_ENABLED === "true"
  )
    await expect(page.locator('a[href="/register/"]')).toHaveCount(2);
  const signIn = page.locator('a[href="/login/"]');
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ) {
    await expect(signIn).toHaveText("Sign in");
  } else await expect(signIn).toHaveCount(0);
  const menu = page.locator(".menu-trigger");
  const nav = page.getByRole("navigation", { name: "Website" });
  const mobile = viewport!.width < 880;
  if (mobile) {
    await expect(nav).toBeHidden();
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(nav).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(nav.getByText("Features")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await menu.click();
  }
  expect(
    await page
      .locator("a:visible, button:visible, summary")
      .evaluateAll((nodes) =>
        nodes
          .filter(
            (e) =>
              e.getBoundingClientRect().width < 44 ||
              e.getBoundingClientRect().height < 44,
          )
          .map((e) => e.textContent),
      ),
  ).toEqual([]);
  for (const id of ["features", "how-it-works", "pricing", "faq"]) {
    if (mobile && id !== "features") await menu.click();
    const link = nav.locator('a[href="#' + id + '"]');
    await link.click();
    await expect(page).toHaveURL(new RegExp("#" + id + "$"));
    await expect(page.locator("#" + id)).toBeFocused();
    await expect(page.locator("#" + id + " h2")).toBeInViewport();
    await expect(page.locator("header")).toBeInViewport();
    if (mobile) await expect(nav).toBeHidden();
  }
  await page.locator("header .word").click();
  await page.getByText("Explore Pricing").click();
  await expect(page.locator(".prices h2")).toBeInViewport();
  await expect(page.locator(".plans article")).toHaveCount(3);
  await expect(page.locator(".recommended")).toContainText("₹4,999/year");
});

test("actual product previews and keyboard FAQ", async ({ page, viewport }) => {
  await page.goto("/");
  const screen = viewport!.width < 880 ? "phone" : "desktop";
  const image = page.locator("." + screen + "-shot img");
  for (const [name, src] of [
    ["Collect fees", "collect"],
    ["Pending fees", "pending"],
    ["Dashboard", "dashboard"],
  ]) {
    const button = page.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(image).toHaveAttribute(
      "src",
      new RegExp("/" + src + "(-phone)?.webp$"),
    );
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
  }
  const items = page.locator("details");
  await expect(items).toHaveCount(10);
  for (const item of await items.all()) {
    const summary = item.locator("summary");
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(item.locator("p")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(item.locator("p")).toBeHidden();
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test("demo entry points, back to website and legacy bookmarks", async ({
  page,
  viewport,
}) => {
  await page.goto("/");
  const links = page.locator('a[href="/demo/"]');
  await expect(links).toHaveCount(9);
  // Exercise every placement on one phone and desktop per browser.
  const all = [390, 1440].includes(viewport!.width);
  for (const link of all ? await links.all() : [page.locator(".hero .cta")]) {
    if (!(await link.isVisible())) await page.getByLabel("Open menu").click();
    await link.click();
    await expect(page).toHaveURL(/\/demo\/$/);
    await expect(page.getByText("Demo Mode")).toBeVisible();
    await expect(page.locator(".site-head")).toHaveCount(0);
    if (viewport!.width < 1024)
      await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("link", { name: "Back to website" }).click();
    await expect(page.locator(".hero")).toBeVisible();
  }
  await page.goto("/collect/?id=HFA1001&q=Aarav#payment");
  await expect(page).toHaveURL(
    /\/demo\/collect\/\?id=HFA1001&q=Aarav#payment$/,
  );
  await expect(page.locator(".pay-panel")).toContainText("Aarav Singh");
  await page.reload();
  await expect(page.locator(".pay-panel")).toContainText("HFA1001");
});
