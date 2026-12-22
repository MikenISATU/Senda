import { expect, test } from "@playwright/test";

const card = (page: import("@playwright/test").Page) => page.getByRole("region", { name: "Cookies", exact: true });
const stored = (page: import("@playwright/test").Page) => page.evaluate(() => localStorage.getItem("senda-cookies"));
const sideways = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("first visit: the cookie card shows, fits the screen, and a choice is remembered", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(card(page)).toBeVisible();
  expect(await stored(page)).toBeNull();

  // Measure it once it has finished rising into place.
  await card(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  // It sits inside the screen, leaves most of it free, and never causes sideways scroll.
  const view = page.viewportSize()!;
  const box = (await card(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  expect(box.height).toBeLessThan(view.height * 0.5);
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  // Everything in it is big enough to tap.
  for (const control of [card(page).getByRole("button", { name: "Accept all" }), card(page).getByRole("button", { name: "Only needed" }), card(page).getByRole("link", { name: "Privacy" })]) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // It does not block the page: the main button is still reachable.
  await expect(page.getByRole("link", { name: "Open Senda" }).first()).toBeVisible();

  await card(page).getByRole("button", { name: "Only needed" }).click();
  await expect(card(page)).toHaveCount(0);
  expect(await stored(page)).toBe("needed");

  await page.reload();
  await page.waitForTimeout(1200);
  await expect(card(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Cookie settings in the footer brings the card back and the choice can be changed", async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("senda-cookies", "needed"); sessionStorage.setItem("seeded", "1"); } });
  await page.goto("/");
  await page.waitForTimeout(1000);
  await expect(card(page)).toHaveCount(0);

  const settings = page.locator("footer").getByRole("button", { name: "Cookie settings" });
  expect((await settings.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await settings.click();
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText("Your choice now: only needed.");
  await expect(card(page)).toBeFocused();

  await card(page).getByRole("button", { name: "Accept all" }).click();
  await expect(card(page)).toHaveCount(0);
  expect(await stored(page)).toBe("all");
  await expect(settings).toBeFocused();

  await settings.click();
  await expect(card(page)).toContainText("Your choice now: all on.");
});

test("the cookie card stands still for people who asked for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(card(page)).toBeVisible();
  expect(await card(page).evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
});

test("privacy page: reachable from the card and the footer, readable, and fits every screen", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await card(page).getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page).toHaveTitle("Privacy | Senda");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/privacy$/);

  const titles = ["What we keep", "What is public", "What we never have", "Cookies and your browser", "Who helps us run Senda", "Your choices"];
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveCount(titles.length);
  for (const t of titles) await expect(page.getByRole("heading", { level: 2, name: t, exact: true })).toBeVisible();
  await expect(page.getByText("We do not sell your data.")).toBeVisible();
  await expect(page.getByText("Only you can approve a payment.")).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  // The email opens a new Gmail message to Senda.
  const mail = page.getByRole("main").getByRole("link", { name: /Email sendastellar@gmail\.com/ });
  const href = new URL((await mail.getAttribute("href"))!);
  expect(href.searchParams.get("to")).toBe("sendastellar@gmail.com");
  expect((await mail.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // The card is here too, and the page's own Cookie settings reopen it after a choice.
  await card(page).getByRole("button", { name: "Accept all" }).click();
  await page.getByRole("main").getByRole("button", { name: "Cookie settings" }).click();
  await expect(card(page)).toContainText("Your choice now: all on.");
  await card(page).getByRole("button", { name: "Only needed" }).click();

  await page.getByRole("link", { name: /Back to Senda/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.locator("footer").getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);

  const map = await (await request.get("/sitemap.xml")).text();
  expect(map).toContain("/privacy</loc>");
  expect(errors).toEqual([]);
});
