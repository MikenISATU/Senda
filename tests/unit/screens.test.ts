/**
 * Screens that need a signed-in session cannot be opened in a browser without the sign-in service,
 * so they are rendered here to plain HTML with stand-in data. This catches a screen that throws,
 * and checks the words and controls that should be on it.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const answers: Record<string, unknown> = {};
vi.mock("swr", () => ({ default: (key: string | null) => ({ data: key ? answers[key] : undefined, error: undefined, mutate: () => undefined, isLoading: false }) }));
vi.mock("@/lib/client/session", () => ({ useSession: () => ({ api: async () => ({}), profile: { id: "me", username: "miken", display_name: "Miken", avatar_url: null, bio: "" }, wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", config: { escrowConfigured: true, network: "testnet" }, refresh: async () => undefined, signOut: async () => undefined }) }));
vi.mock("@/lib/client/useTx", () => ({ useTx: () => ({ run: () => undefined }) }));
vi.mock("@/lib/client/useSignHash", () => ({ useSignHash: () => async () => "0x" }));
vi.mock("@/components/app/AppShell", () => ({ PageHeader: ({ title, children }: { title: string; children?: unknown }) => createElement("div", null, createElement("h1", null, title), children as never) }));
vi.mock("@/components/app/ThemeToggle", () => ({ ThemePicker: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), usePathname: () => "/jobs" }));
vi.mock("@privy-io/react-auth/extended-chains", () => ({ useExportWallet: () => ({ exportWallet: () => undefined }) }));
vi.mock("@/lib/client/upload", () => ({ uploadFile: async () => "" }));

const html = async (path: string) => renderToStaticMarkup(createElement((await import(path)).default));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

beforeEach(() => { for (const k of Object.keys(answers)) delete answers[k]; });

describe("Week 1 test page v2 (the registry in use: update renames)", () => {
  const on = { enabled: true, network: "testnet", explorer: "https://stellar.expert/explorer/testnet", contracts: { handleRegistry: "CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P", creatorPay: "CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C" }, me: { username: "miken", wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", handle: null } };

  it("says why when it is switched off, and shows none of the steps", async () => {
    answers["/api/week1?v=2"] = { enabled: false, reason: "The Week 1 test page is switched off. Set WEEK1_TEST_ENABLED=true to use it." };
    const t = text(await html("@/app/(app)/week1-testv2/page"));
    expect(t).toContain("The Week 1 test page is switched off.");
    expect(t).not.toContain("Claim a handle");
  });

  it("shows the three steps, the two contracts and who is signed in", async () => {
    answers["/api/week1?v=2"] = on;
    const markup = await html("@/app/(app)/week1-testv2/page");
    const t = text(markup);
    expect(t).toContain("Week 1 test v2");
    expect(t).toContain("This page uses the handle registry in use , where update renames a handle.");
    expect(markup).toContain('href="/week1-test"');
    for (const words of ["Test network only", "1. Claim a handle", "2. List a post that pays several people", "3. Buy the post from another account", "Signed in as @miken", "Who shares the price", "Every share needs a username."]) expect(t).toContain(words);
    expect(markup).toContain('href="https://stellar.expert/explorer/testnet/contract/CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P"');
    expect(markup).toContain('href="https://stellar.expert/explorer/testnet/contract/CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C"');
    // Nothing to claim or list until a handle has been checked and a second person named.
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Claim handle<\/button>/);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>List the post<\/button>/);
  });

  it("tells a person who already holds a handle, instead of offering another", async () => {
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken" } };
    expect(text(await html("@/app/(app)/week1-testv2/page"))).toContain("Your wallet holds @miken on the registry.");
  });

  it("offers a person without a handle a place to accept one, and nothing to manage", async () => {
    answers["/api/week1?v=2"] = on;
    const markup = await html("@/app/(app)/week1-testv2/page");
    const t = text(markup);
    expect(t).toContain("Accept a handle from someone");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Accept the handle<\/button>/);
    for (const words of ["Manage @", "Give it to another person", "Give it up"]) expect(t).not.toContain(words);
  });

  it("lets the holder of a handle rename it, hand it over or give it up", async () => {
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: null } };
    const markup = await html("@/app/(app)/week1-testv2/page");
    const t = text(markup);
    for (const words of ["Manage @miken", "Change your handle", "Nobody can claim @miken for 30 days after you leave it, including you.", "After a rename you wait 7 days before the next one.", "Give it to another person", "The contract needs both of you to sign.", "Give up @miken"]) expect(t).toContain(words);
    // Nothing is asked of the wallet until a name is typed; the 30-day warning and the approval only show after a click.
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Rename<\/button>/);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Start the hand-over<\/button>/);
    for (const words of ["Accept a handle from someone", "Approve with my wallet", "Yes, give it up", "Change where it points", "Payments to"]) expect(t).not.toContain(words);
  });

  it("says when a handle that was just renamed can be renamed again", async () => {
    const soon = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: soon } };
    const waiting = await html("@/app/(app)/week1-testv2/page");
    expect(text(waiting)).toMatch(/You renamed this handle recently\. You can rename it again on .*\d{4}/);
    expect(waiting).toMatch(/<button[^>]*disabled=""[^>]*>Rename<\/button>/);
    // Once the 7 days are over the note goes away.
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: new Date(Date.now() - 1000).toISOString() } };
    expect(text(await html("@/app/(app)/week1-testv2/page"))).not.toContain("You renamed this handle recently");
  });
});

describe("Week 1 test page (the first registry: update re-points)", () => {
  const first = { enabled: true, version: 1, network: "testnet", explorer: "https://stellar.expert/explorer/testnet", contracts: { handleRegistry: "CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ", creatorPay: "CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C" }, me: { username: "miken", wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", handle: null } };

  it("is its own page on the first registry, and says where the other one is", async () => {
    answers["/api/week1?v=1"] = first;
    const markup = await html("@/app/(app)/week1-test/page");
    const t = text(markup);
    for (const words of ["Week 1 test", "This page uses the first handle registry , where update points a handle at another wallet.", "A handle claimed on one does not exist on the other.", "1. Claim a handle", "point it at another wallet", "Accept a handle from someone"]) expect(t).toContain(words);
    expect(t).not.toContain("Week 1 test v2");
    expect(markup).toContain('href="/week1-testv2"');
    expect(markup).toContain('href="https://stellar.expert/explorer/testnet/contract/CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ"');
    expect(markup).not.toContain("CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P");
  });

  it("lets the holder of a handle point it at another wallet, hand it over or give it up, and offers no rename", async () => {
    answers["/api/week1?v=1"] = { ...first, me: { ...first.me, handle: "miken", pointsTo: first.me.wallet, pointsToUsername: "miken" } };
    const markup = await html("@/app/(app)/week1-test/page");
    const t = text(markup);
    for (const words of ["Manage @miken", "Payments to @miken go to your wallet.", "Point it at another person's wallet", "This is update on the first registry.", "You still own @miken.", "Give it to another person", "Give up @miken"]) expect(t).toContain(words);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Change where it points<\/button>/);
    for (const words of ["Change your handle", "Rename", "7 days"]) expect(t).not.toContain(words);
  });

  it("says where a handle points when that is someone else's wallet", async () => {
    answers["/api/week1?v=1"] = { ...first, me: { ...first.me, handle: "miken", pointsTo: "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI", pointsToUsername: "ana" } };
    expect(text(await html("@/app/(app)/week1-test/page"))).toMatch(/Payments to @miken go to\s*@ana\s*GBZXN\S*MADI\s*\./);
  });
});

describe("Jobs list", () => {
  it("shows a job's categories under its title, as dark chips", async () => {
    answers["/api/jobs?scope=open"] = [
      { id: "j1", title: "Now Hiring: Community Growth Ambassadors", role: "Social Media Management", budget: "4", agreed_amount: null, asset: "USDC", deadline: "2027-01-31T10:00:00Z", status: "DRAFT", created_at: new Date(Date.now() - 86_400_000).toISOString(), client: { id: "c", username: "web3iloilo", display_name: "Web3 Iloilo", avatar_url: null }, freelancer: null, client_id: "c", categories: ["human_centric_jobs", "smm", "not_a_real_category"] },
      { id: "j2", title: "Looking for Creative Meme Makers", role: null, budget: "4", agreed_amount: null, asset: "USDC", deadline: "2027-01-31T10:00:00Z", status: "DRAFT", created_at: new Date().toISOString(), client: { id: "c", username: "web3iloilo", display_name: "Web3 Iloilo", avatar_url: null }, freelancer: null, client_id: "c" },
    ];
    const markup = await html("@/app/(app)/jobs/page");
    const lists = markup.match(/<ul aria-label="Categories"[\s\S]*?<\/ul>/g) ?? [];
    expect(lists).toHaveLength(1); // the job with no categories shows no empty row
    const chips = lists[0] ?? "";
    expect(text(chips)).toContain("Human-Centric Jobs");
    expect(text(chips)).toContain("SMM");
    expect(text(chips)).not.toContain("not_a_real_category");
    expect(chips.match(/category-chip/g)).toHaveLength(2);
    // Title first, then its categories.
    expect(markup.indexOf("Community Growth Ambassadors")).toBeLessThan(markup.indexOf('aria-label="Categories"'));
  });
});

describe("Job search box", () => {
  it("is labelled for jobs, not people", async () => {
    const { JobSearch } = await import("@/components/app/JobSearch");
    const markup = renderToStaticMarkup(createElement(JobSearch));
    expect(markup).toContain('placeholder="Search jobs"');
    expect(text(markup)).toContain("Search jobs");
    expect(markup).not.toContain("Search people");
  });
});

describe("Settings", () => {
  it("shows the wallet address short, with a button to show all of it", async () => {
    const markup = await html("@/app/(app)/settings/page");
    expect(markup).toContain("GD3SX...Q4DOA");
    expect(markup).toContain('aria-label="Show full wallet address"');
    expect(markup).toContain('aria-pressed="false"');
    // The full address is not on the page until asked for.
    expect(markup).not.toContain("GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA");
  });
});

describe("Account menu (log out on every screen size)", () => {
  it("shows who is signed in on the chip, on wide screens and on phones", async () => {
    const { AccountMenu } = await import("@/components/app/AccountMenu");
    for (const place of ["side", "top"] as const) {
      const markup = renderToStaticMarkup(createElement(AccountMenu, { place }));
      expect(markup).toContain(`data-account-menu="${place}"`);
      expect(markup).toContain('aria-label="Account menu for @miken"');
      expect(markup).toContain('aria-expanded="false"');
      expect(text(markup)).toContain("Miken");
      // Closed until tapped.
      expect(markup).not.toContain('role="menu"');
    }
  });

  it("opens to the account and a log out button, and offers no way to add another account", async () => {
    const { AccountMenu } = await import("@/components/app/AccountMenu");
    for (const place of ["side", "top"] as const) {
      const markup = renderToStaticMarkup(createElement(AccountMenu, { place, defaultOpen: true }));
      const t = text(markup);
      expect(markup).toContain('role="menu"');
      expect(markup).toContain('href="/u/miken"');
      expect(markup).toMatch(/<button[^>]*role="menuitem"[^>]*>.*Log out @miken.*<\/button>/);
      expect(t).not.toMatch(/add an existing account/i);
    }
  });
});

describe("Test money panel", () => {
  const status = {
    enabled: true, network: "testnet", accountExists: true, hasUsdcTrustline: true, signup: { xlm: true, usdc: true },
    nextRepeatAt: { XLM: null, USDC: null }, amounts: { repeatXlm: 20, repeatUsdc: 2, signupUsdc: 2 }, circleFaucet: true, recent: [],
  };
  const render = async (props: Record<string, unknown> = {}) => {
    const { FaucetPanel } = await import("@/components/app/FaucetPanel");
    return renderToStaticMarkup(createElement(FaucetPanel, props));
  };

  it("offers Circle's faucet with the person's own address, once the wallet can hold dollars", async () => {
    answers["/api/faucet"] = status;
    const markup = await render();
    const t = text(markup);
    expect(t).toContain("Claim test USDC from Circle");
    expect(t).toContain("Stellar Testnet");
    expect(markup).toContain('href="https://faucet.circle.com/"');
    expect(markup).toContain('rel="noreferrer"');
    expect(markup).toMatch(/data-circle-address="true"[^>]*>GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA</);
    // Senda's own daily claim is still there.
    expect(t).toContain("Claim 2 USDC");
  });

  it("leaves Circle's faucet out until dollars are turned on, since the wallet could not receive it", async () => {
    answers["/api/faucet"] = { ...status, hasUsdcTrustline: false, signup: { xlm: true, usdc: false } };
    expect(text(await render())).not.toContain("Claim test USDC from Circle");
  });

  it("leaves it out when the app is not using Circle's test USDC, and in the short onboarding version", async () => {
    answers["/api/faucet"] = { ...status, circleFaucet: false };
    expect(text(await render())).not.toContain("Claim test USDC from Circle");
    answers["/api/faucet"] = status;
    expect(text(await render({ compact: true }))).not.toContain("Claim test USDC from Circle");
  });
});
