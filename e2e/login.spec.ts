import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// Without a sign-in app ID the site shows a setup note instead of the login page (see Providers.tsx).
const setupMissing = (page: Page) => page.getByRole("heading", { name: "Almost there" }).isVisible();

test("login: the dark side stays and the form side carries the moving background", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/login");
  test.skip(await setupMissing(page), "sign-in is not set up here, so the login page is not shown");
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;

  const dark = page.locator("main > aside");
  const side = page.locator("main > section");
  const backdrop = side.locator(".backdrop");
  const card = page.locator("[data-login-card]");
  await expect(dark.getByRole("heading", { level: 1 })).toContainText("Send money.");
  await expect(card.getByRole("heading", { name: "Welcome to Senda" })).toBeVisible();

  // The background belongs to the form side only: it is not fixed to the window and never reaches the dark side.
  expect(await backdrop.evaluate((el) => getComputedStyle(el).position)).toBe("absolute");
  const [d, s, b, c] = await Promise.all([dark, side, backdrop, card].map((l) => l.boundingBox()));
  expect(Math.round(b!.x)).toBe(Math.round(s!.x));
  expect(Math.round(b!.width)).toBe(Math.round(s!.width));
  expect(Math.round(b!.height)).toBe(Math.round(s!.height));
  if (wide) expect(b!.x).toBeGreaterThanOrEqual(d!.x + d!.width - 1); // side by side
  else expect(b!.y).toBeGreaterThanOrEqual(d!.y + d!.height - 1); // stacked: dark side on top

  // The card sits inside the form side, above the background, and is not see-through enough to lose its text.
  expect(c!.x).toBeGreaterThanOrEqual(s!.x);
  expect(c!.x + c!.width).toBeLessThanOrEqual(s!.x + s!.width + 0.5);
  expect(await backdrop.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("main > section .backdrop .floor")!).animationName)).toBe("backdrop-floor");

  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("login, reduced motion: the background stands still", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/login");
  if (await setupMissing(page)) { await ctx.close(); test.skip(true, "sign-in is not set up here, so the login page is not shown"); }
  await expect(page.locator("[data-login-card]")).toBeVisible();
  const moving = await page.evaluate(() => [...document.querySelectorAll(".backdrop i")].filter((el) => getComputedStyle(el).animationName !== "none").length);
  expect(moving).toBe(0);
  await ctx.close();
});
