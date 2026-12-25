import { expect, test } from "@playwright/test";

// These tests are about the page itself. The cookie card has its own tests in privacy-cookies.spec.ts,
// so here the visitor has already made a choice and the card stays away.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("senda-cookies", "needed"); } catch { /* no storage on this page */ } });
});

test("landing renders, has no horizontal overflow, and exposes the CTA", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Send money.");
  await expect(page.getByRole("link", { name: "Open Senda" }).first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("tap targets in the header and hero are at least 44px", async ({ page }) => {
  await page.goto("/");
  for (const name of ["Open Senda", "How it works"]) {
    const box = await page.getByRole("link", { name }).first().boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  }
});

test("reduced motion: the backdrop, the hero cards and the top strip stand still", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/");
  const moving = await page.evaluate(() =>
    [...document.querySelectorAll(".backdrop i, .bob, .ticker-track, .rise")].filter((el) => getComputedStyle(el).animationName !== "none").length,
  );
  expect(moving).toBe(0);
  await ctx.close();
});

test("with motion allowed, the top strip loops and the backdrop moves", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".ticker")).toContainText("Free preview with test money");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".ticker-track")!).animationName)).toBe("marquee-rtl");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".backdrop .floor")!).animationName)).toBe("backdrop-floor");
});

test("team, roadmap and partners are present; no tech jargon in the hero", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Miles Kenneth Napilan")).toBeVisible();
  await expect(page.getByText("Alicia Amor Cerrudo")).toBeVisible();
  await expect(page.locator("#roadmap [aria-current=step]")).toContainText("Testnet");
  for (const name of ["Web3 Iloilo", "Stellar Philippines", "Web3 Aklan", "Web3 Bacolod"]) await expect(page.locator("#partners")).toContainText(name);
  await expect(page.locator("#roadmap")).toContainText("Bidding");
  await expect(page.locator("#roadmap")).toContainText("Savings with APR");
  // Both social links are there, drawn in Senda's own colours rather than each brand's.
  for (const name of [/Senda on X/, /Senda on Facebook/]) await expect(page.getByRole("link", { name })).toBeVisible();
  const hero = await page.locator("main section").first().innerText();
  expect(hero).not.toMatch(/stellar|blockchain|usdc|xlm|smart contract|on-chain/i);
});

test("the hero sentence is one line on desktop and wraps on smaller screens", async ({ page }) => {
  await page.goto("/");
  const line = page.getByText("Pay friends by username, tip creators and hire people safely. One simple app.");
  await expect(line).toBeVisible();
  const { lines, inside } = await line.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { lines: Math.round(r.height / parseFloat(getComputedStyle(el).lineHeight)), inside: r.left >= 0 && r.right <= window.innerWidth };
  });
  const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
  if (desktop) expect(lines).toBe(1); else expect(lines).toBeGreaterThan(1);
  expect(inside).toBe(true);
});

test("hero example cards: three side by side on desktop, one at a time that moves on by itself on smaller screens", async ({ page }) => {
  await page.goto("/");
  const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
  const shown = () => page.locator(".fan-slot").evaluateAll((els) => els.filter((el) => { const r = el.firstElementChild!.getBoundingClientRect(); return getComputedStyle(el.firstElementChild!).visibility !== "hidden" && r.width > 0 && Number(getComputedStyle(el).opacity || 1) === 1; }).map((el) => (el as HTMLElement).innerText.split("\n")[0]));
  const dots = page.getByRole("group", { name: "Example screens" });
  if (desktop) {
    // The cards take a moment to lay out after the page loads, so look until they are all there.
    await expect.poll(shown).toEqual(["Chat with @maria", "Total balance", "Logo for a bakery"]);
    await expect(dots).toBeHidden();
    return;
  }
  // One card, starting with the wallet, the same height whichever card is showing.
  await expect.poll(shown).toEqual(["Total balance"]);
  await page.locator(".fan").scrollIntoViewIfNeeded();
  const height = (await page.locator(".fan").boundingBox())!.height;
  // It moves on by itself, in order.
  await expect.poll(shown, { timeout: 9000 }).toEqual(["Chat with @maria"]);
  await expect.poll(shown, { timeout: 9000 }).toEqual(["Logo for a bakery"]);
  expect((await page.locator(".fan").boundingBox())!.height).toBe(height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // Choosing a card shows it and stops the movement.
  const first = dots.getByRole("button", { name: /Show example 1 of 3: the wallet/ });
  expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await first.click();
  await expect.poll(shown).toEqual(["Total balance"]);
  await expect(first).toHaveAttribute("aria-current", "true");
  await page.waitForTimeout(5500);
  expect(await shown()).toEqual(["Total balance"]);
});

test("hero example cards stay still for people who asked for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  test.skip((page.viewportSize()?.width ?? 0) >= 1024, "the cards only take turns on smaller screens");
  await page.locator(".fan").scrollIntoViewIfNeeded();
  const active = () => page.locator('.fan-slot[data-pos="active"]').innerText().then((t) => t.split("\n")[0]);
  await page.waitForTimeout(5500);
  expect(await active()).toBe("Total balance");
  // The dots still work.
  await page.getByRole("button", { name: /Show example 3 of 3/ }).click();
  expect(await active()).toBe("Logo for a bakery");
});

test("the footer has Senda's email, and it opens a new Gmail message to that address", async ({ page }) => {
  await page.goto("/");
  const mail = page.locator("footer").getByRole("link", { name: /Email sendastellar@gmail\.com/ });
  await expect(mail).toBeVisible();
  await expect(mail).toHaveText("sendastellar@gmail.com");
  const href = new URL((await mail.getAttribute("href"))!);
  expect(href.origin + href.pathname).toBe("https://mail.google.com/mail/");
  expect(href.searchParams.get("view")).toBe("cm");
  expect(href.searchParams.get("to")).toBe("sendastellar@gmail.com");
  await expect(mail).toHaveAttribute("target", "_blank");
  await expect(mail).toHaveAttribute("rel", /noopener/);
  const box = (await mail.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("About picture is decorative, sized and never causes sideways scroll", async ({ page }) => {
  await page.goto("/");
  const scene = page.locator("#about .about-scene");
  await expect(scene).toHaveAttribute("aria-hidden", "true");
  await scene.scrollIntoViewIfNeeded();
  await expect.poll(() => scene.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(300);
  // Something gets drawn once it is on screen: the canvas is not blank.
  const painted = () => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("#about canvas")!;
    if (!c.width || !c.height) return false;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) return true;
    return false;
  });
  await expect.poll(painted, { timeout: 8000 }).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("the film downloads nothing until play is pressed, then plays in place with controls", async ({ page }) => {
  const film: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/video/")) film.push(r.url()); });
  await page.goto("/");
  await page.locator("#watch").scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  expect(await page.locator("video").count()).toBe(0);
  expect(film).toEqual([]);
  const play = page.getByRole("button", { name: /Play the Senda film/ });
  expect((await play.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await play.click();
  const video = page.locator("#watch video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("controls", "");
  await expect.poll(() => film.length).toBeGreaterThan(0);
  expect(page.url()).not.toContain("/blog"); // still on the homepage: no pop-up, no new page
});

/** Articles are switched on and off in src/content/blog/index.ts (SHOW_ARTICLES). The tests below follow whichever it is. */
const articlesShown = async (page: import("@playwright/test").Page) => { await page.goto("/"); return (await page.locator("#latest").count()) > 0; };

test("Latest from Senda: when hidden, nothing of it is public", async ({ page, request }) => {
  test.skip(await articlesShown(page), "articles are shown");
  await expect(page.getByText("Latest from Senda")).toHaveCount(0);
  await expect(page.locator('a[href*="/blog"]')).toHaveCount(0);
  expect((await request.get("/blog/senda-stellar-instaward")).status()).toBe(404);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/blog/");
  // The page still reads straight through: the Team section is followed by Partners.
  await expect(page.locator("#partners")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("News row: Senda's article first, outside news beside it, moving on by itself with dots to choose", async ({ page }) => {
  test.skip(!(await articlesShown(page)), "articles are hidden for now");
  const latest = page.locator("#latest");
  const cards = latest.locator("[data-news] ul > li");
  await expect(cards).toHaveCount(4);
  await expect(cards.first().getByRole("heading", { level: 3 })).toContainText("Senda's Journey to Stellar");
  await expect(cards.first().locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
  await expect(latest.getByText(/view all/i)).toHaveCount(0);

  // Outside news opens in a new tab at the publisher's own address, and says so.
  for (const host of ["risein.com", "x.com", "stellar.org"]) {
    const link = latest.getByRole("link", { name: new RegExp(`^Read on ${host.replace(".", "\\.")}`) });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(link).toHaveAttribute("href", new RegExp(`^https://(www\\.)?${host.replace(".", "\\.")}/`));
    await expect(link).toHaveAccessibleName(/opens in a new tab/);
  }

  // The Rise In card carries its picture; the other outside cards keep a drawn cover.
  // (Asked for directly, so the row is not scrolled sideways to make the picture load.)
  await expect(cards.nth(1).locator("img")).toHaveAttribute("src", "/news/risein-instawards-dec-2026.jpg");
  await expect(cards.nth(1).locator("source")).toHaveAttribute("srcset", "/news/risein-instawards-dec-2026.webp");
  for (const [file, type] of [["jpg", "image/jpeg"], ["webp", "image/webp"]]) {
    const got = await page.request.get(`/news/risein-instawards-dec-2026.${file}`);
    expect(got.status()).toBe(200);
    expect(got.headers()["content-type"]).toContain(type);
  }

  await expect(cards.nth(2).locator("img")).toHaveAttribute("src", "/news/stellar-2026-unwrapped.jpg");
  expect((await page.request.get("/news/stellar-2026-unwrapped.webp")).status()).toBe(200);
  await expect(cards.nth(3).locator("img")).toHaveAttribute("src", "/news/stellar-2026-in-review.jpg");
  expect((await page.request.get("/news/stellar-2026-in-review.webp")).status()).toBe(200);

  // Every card fills its place in the row and all four are the same size, however little a card says.
  const sizes = await cards.evaluateAll((els) => els.map((li) => { const card = li.querySelector("article")!.getBoundingClientRect(); const slot = li.getBoundingClientRect(); return { card: [Math.round(card.width), Math.round(card.height)], slot: [Math.round(slot.width), Math.round(slot.height)] }; }));
  for (const s of sizes) { expect(s.card).toEqual(s.slot); expect(s.card).toEqual(sizes[0].card); }
  // A card's shadow fits inside the row, so it is never cut off in a straight line.
  const room = await latest.locator("[data-news] ul").evaluate((ul) => { const cs = getComputedStyle(ul); const shadow = getComputedStyle(ul.querySelector("article")!).boxShadow; return { below: parseFloat(cs.paddingBottom), side: parseFloat(cs.paddingLeft), shadow }; });
  const reach = [...room.shadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => ({ y: Number(m[2]), blur: Number(m[3]), spread: Number(m[4]) }));
  expect(reach.length).toBeGreaterThan(0);
  for (const r of reach) { expect(r.y + r.blur + r.spread).toBeLessThanOrEqual(room.below); expect(r.blur + r.spread).toBeLessThanOrEqual(room.side); }

  // Two cards across from tablet width up, one (with the next peeking in) on a phone.
  const width = page.viewportSize()!.width;
  const track = latest.locator("[data-news] ul");
  await track.scrollIntoViewIfNeeded();
  const [t, c] = await Promise.all([track.boundingBox(), cards.first().boundingBox()]);
  const share = c!.width / t!.width;
  if (width >= 768) { expect(share).toBeGreaterThan(0.44); expect(share).toBeLessThan(0.5); } else { expect(share).toBeGreaterThan(0.6); expect(share).toBeLessThan(0.9); }
  // On a phone the row runs to the screen's edge, so the next card shows it can be swiped.
  if (width < 768) { expect(Math.round(t!.x)).toBe(0); expect(Math.round(t!.x + t!.width)).toBe(width); }

  // No arrow buttons. Dots say where the row is and move it; each is big enough to tap.
  await expect(latest.getByRole("button", { name: /Previous news|More news/ })).toHaveCount(0);
  const dots = latest.getByRole("group", { name: "Choose a news card" }).getByRole("button");
  const stops = await dots.count();
  expect(stops).toBe(width >= 768 ? 3 : 4);
  await expect(dots.first()).toHaveAttribute("aria-current", "true");
  for (const d of await dots.all()) expect((await d.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // More than three cards: it moves on by itself, and starts again after the last one.
  await expect(latest.locator("[data-news]")).toHaveAttribute("data-loops", "yes");
  await page.mouse.move(2, 2); // not resting on the row, which would make it wait
  await expect.poll(() => track.evaluate((el) => Math.round(el.scrollLeft)), { timeout: 9000 }).toBeGreaterThan(c!.width * 0.9);
  await expect(dots.nth(1)).toHaveAttribute("aria-current", "true");

  // Choosing a dot goes there and stops the automatic movement.
  const settle = async () => { let before = -1; for (let i = 0; i < 25; i++) { const x = await track.evaluate((el) => Math.round(el.scrollLeft)); if (x === before) return; before = x; await page.waitForTimeout(120); } };
  await dots.last().click();
  await expect(dots.last()).toHaveAttribute("aria-current", "true");
  await expect(latest.locator("[data-news]")).toHaveAttribute("data-loops", "no");
  await settle();
  const [row, last] = await Promise.all([track.boundingBox(), cards.last().boundingBox()]);
  expect(last!.x).toBeGreaterThanOrEqual(row!.x - 1);
  expect(last!.x + last!.width).toBeLessThanOrEqual(row!.x + row!.width + 1);
  const parked = await track.evaluate((el) => Math.round(el.scrollLeft));
  await page.mouse.move(2, 2);
  await page.waitForTimeout(5600);
  expect(await track.evaluate((el) => Math.round(el.scrollLeft))).toBe(parked);
  await dots.first().click();
  await expect(dots.first()).toHaveAttribute("aria-current", "true");
  await expect.poll(() => track.evaluate((el) => Math.round(el.scrollLeft))).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await latest.getByRole("link", { name: /Read full story/ }).click();
  await expect(page).toHaveURL(/\/blog\/senda-stellar-instaward$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("From a Startup Idea to First Place");
  await expect(page.getByText("And here we are.")).toBeVisible();
  await expect(page.getByText(/not affiliated with, sponsored by or endorsed by the Stellar Development Foundation/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("article page: search and share details, share links, and the way back", async ({ page, request }) => {
  test.skip(!(await articlesShown(page)), "articles are hidden for now");
  await page.goto("/blog/senda-stellar-instaward");
  await expect(page).toHaveTitle(/Senda's Journey to Stellar Instawards/);
  const meta = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).first().getAttribute("content");
  expect(await meta("og:type")).toBe("article");
  expect(await meta("og:image")).toMatch(/\/blog\/senda-stellar-instaward\/cover\.png$/);
  expect(await meta("twitter:card")).toBe("summary_large_image");
  expect((await meta("description"))!.length).toBeLessThanOrEqual(160);
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(/\/blog\/senda-stellar-instaward$/);
  const data = JSON.parse((await page.locator('script[type="application/ld+json"]').first().textContent())!);
  expect(data["@type"]).toBe("BlogPosting");
  expect(data.author.name).toBe("Miles");
  for (const name of [/Share on X/, /Share on LinkedIn/, /Share on Facebook/]) {
    const link = page.getByRole("link", { name }).first();
    await expect(link).toHaveAttribute("target", "_blank");
    expect(await link.getAttribute("href")).toContain(encodeURIComponent("/blog/senda-stellar-instaward"));
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByRole("button", { name: /Copy link/ }).first()).toBeVisible();
  const cover = await request.get("/blog/senda-stellar-instaward/cover.png");
  expect(cover.status()).toBe(200);
  expect((await request.get("/blog/not-an-article")).status()).toBe(404);
  const map = await (await request.get("/sitemap.xml")).text();
  expect(map).toContain("/blog/senda-stellar-instaward");
  await page.getByRole("link", { name: /Latest from Senda/ }).first().click();
  await expect(page).toHaveURL(/\/#latest$/);
});

test("FAQ is keyboard operable", async ({ page }) => {
  await page.goto("/#faq");
  const item = page.locator("#faq details").filter({ hasText: "Is this real money?" });
  const question = item.locator("summary");
  // Press Enter on the question itself. Retried, because a busy test machine can move focus while the page settles.
  await expect(async () => {
    if (!(await item.evaluate((d) => (d as HTMLDetailsElement).open))) await question.press("Enter");
    await expect(item).toHaveAttribute("open", "", { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByText(/preview uses free test money/)).toBeVisible();
});

test("app routes require sign-in", async ({ page }) => {
  await page.goto("/wallet");
  await expect(page).toHaveURL(/\/(login|wallet)/);
});

test("API rejects unauthenticated money operations", async ({ request }) => {
  const r = await request.post("/api/payments/prepare", { data: { to: "@x", asset: "XLM", amount: "1" } });
  expect([401, 503]).toContain(r.status());
  const cron = await request.get("/api/cron/reconcile");
  expect([401, 503]).toContain(cron.status());
});

test("Senda so far: shown only with real counts, as four plain lines, and never wider than the screen", async ({ page }) => {
  await page.goto("/");
  const section = page.locator("#numbers");
  if ((await section.count()) === 0) {
    // No counts could be read here (no database): the section must be left out entirely, with no zeros or samples.
    await expect(page.getByText(/\busers\.$/)).toHaveCount(0);
    return;
  }
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole("heading", { level: 2, name: "Senda so far" })).toBeAttached();
  const lines = await section.locator("li .sr-only").allTextContents();
  expect(lines).toHaveLength(4);
  const shapes = [/^[\d,]+ users?\.$/, /^[\d,]+ payments?\.$/, /^[\d,]+ tips?\.$/, /^[\d,]+ jobs? paid\.$/];
  lines.forEach((line, i) => expect(line).toMatch(shapes[i]));
  expect(Number(lines[0].split(" ")[0].replace(/,/g, ""))).toBeGreaterThan(0);
  await expect(section.locator("[aria-hidden] a, [aria-hidden] button")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("header menu: links in the bar on a wide screen, behind a menu button on phones and tablets", async ({ page }) => {
  await page.goto("/");
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  const button = page.getByRole("button", { name: /^(Open|Close) menu$/ });
  const blogShown = (await page.locator("#latest").count()) > 0;
  const names = ["About", "How it works", "Roadmap", "Team", ...(blogShown ? ["Blog"] : []), "Partners", "Questions"];

  if (wide) {
    await expect(button).toBeHidden();
    const bar = page.getByRole("navigation", { name: "Primary" });
    expect(await bar.getByRole("link").allTextContents()).toEqual(names);
    const header = await page.locator("header").boundingBox();
    for (const link of await bar.getByRole("link").all()) { // every link sits on one row, inside the header
      const b = await link.boundingBox();
      expect(b && b.y >= header!.y && b.y + b.height <= header!.y + header!.height).toBe(true);
    }
    return;
  }

  await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();
  const menu = page.locator("#site-menu");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toBeHidden();
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(menu).toBeVisible();
  expect(await menu.getByRole("link").allTextContents()).toEqual(names);
  await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = (await menu.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height); // the whole list fits without scrolling
  for (const link of await menu.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();

  await button.click();
  await page.locator("main").dispatchEvent("pointerdown"); // a tap outside closes it
  await expect(menu).toBeHidden();

  await button.click();
  await menu.getByRole("link", { name: blogShown ? "Blog" : "Team" }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(blogShown ? /#latest$/ : /#team$/);
  await expect(page.locator(blogShown ? "#latest" : "#team")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("article page: one share bar, one column, and it opens at the top", async ({ page }) => {
  test.skip(!(await articlesShown(page)), "articles are hidden for now");
  const width = page.viewportSize()!.width;

  // From far down the homepage, the article still opens at its top.
  const link = page.locator('#latest a[href^="/blog/"]').last();
  await link.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  await link.click();
  await expect(page).toHaveURL(/\/blog\/senda-stellar-instaward$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(0);

  // Share and the way back appear once, above the article, not again below it.
  for (const name of [/Share on X/, /Share on LinkedIn/, /Share on Facebook/]) await expect(page.getByRole("link", { name })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Copy link/ })).toHaveCount(1);
  await expect(page.locator('main a[href="/#latest"]')).toHaveCount(1);

  // Heading, cover, text and the closing note share one column. On a desktop it is a wide one.
  const boxes = await page.evaluate(() => {
    const box = (el: Element | null) => { const r = el!.getBoundingClientRect(); return { left: Math.round(r.left), width: Math.round(r.width) }; };
    const article = document.querySelector("main article")!;
    return { head: box(article.querySelector("h1")!.parentElement), cover: box(article.querySelector("figure")), text: box(article.querySelector(".article-prose")), about: box(article.querySelector("aside")) };
  });
  for (const part of [boxes.cover, boxes.text, boxes.about]) expect(part).toEqual(boxes.head);
  if (width >= 1440) expect(boxes.text.width).toBeGreaterThanOrEqual(880);
  expect(boxes.text.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  // Leaving with the browser's Back button and returning with Forward puts the reader back where they were.
  await page.evaluate(() => scrollTo(0, 600));
  await page.goBack();
  await expect(page).toHaveURL(/\/$|#latest$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/blog\/senda-stellar-instaward$/);
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBeGreaterThan(300);
});

test("News row stays still for people who asked for less motion", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/");
  if ((await page.locator("#latest").count()) === 0) { await ctx.close(); test.skip(true, "articles are hidden for now"); }
  const track = page.locator("#latest [data-news] ul");
  await track.scrollIntoViewIfNeeded();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(6200);
  expect(await track.evaluate((el) => Math.round(el.scrollLeft))).toBe(0);
  // The dots still work, without a sliding animation.
  const dots = page.locator("#latest").getByRole("group", { name: "Choose a news card" }).getByRole("button");
  await dots.nth(1).click();
  await expect(dots.nth(1)).toHaveAttribute("aria-current", "true");
  await ctx.close();
});
