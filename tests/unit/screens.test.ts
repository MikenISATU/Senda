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

describe("Week 1 test page, on the registry in use (update renames)", () => {
  const on = { enabled: true, network: "testnet", explorer: "https://stellar.expert/explorer/testnet", contracts: { handleRegistry: "CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P", creatorPay: "CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C" }, me: { username: "miken", wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", handle: null } };

  it("says why when it is switched off, and shows none of the steps", async () => {
    answers["/api/week1?v=2"] = { enabled: false, reason: "The Week 1 test page is switched off. Set WEEK1_TEST_ENABLED=true to use it." };
    const t = text(await html("@/app/(app)/week1-test/page"));
    expect(t).toContain("The Week 1 test page is switched off.");
    expect(t).not.toContain("Claim a handle");
    // The switch stays, so a registry that is not set up can be left again.
    expect(t).toContain("Registry 1 update forwards");
  });

  it("shows the three steps, the two contracts and who is signed in", async () => {
    answers["/api/week1?v=2"] = on;
    const markup = await html("@/app/(app)/week1-test/page");
    const t = text(markup);
    for (const words of ["Test network only", "1. Claim a handle", "2. List a post that pays several people", "3. Buy the post from another account", "Signed in as @miken", "Who shares the price", "Every share needs a username."]) expect(t).toContain(words);
    expect(markup).toContain('href="https://stellar.expert/explorer/testnet/contract/CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P"');
    expect(markup).toContain('href="https://stellar.expert/explorer/testnet/contract/CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C"');
    // The page opens on the registry in use, with the switch to the first one beside it.
    expect(markup).toMatch(/<button[^>]*aria-pressed="true"[^>]*><span[^>]*>Registry 2<\/span><span[^>]*>update renames<\/span><\/button>/);
    expect(markup).toMatch(/<button[^>]*aria-pressed="false"[^>]*><span[^>]*>Registry 1<\/span><span[^>]*>update forwards<\/span><\/button>/);
    expect(t).toContain("You are on the handle registry in use , where update renames a handle.");
    expect(markup).not.toContain("CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ");
    // One address only: nothing on the page links to a second test page.
    expect(markup).not.toContain("week1-testv2");
    // Nothing to claim or list until a handle has been checked and a second person named.
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Claim handle<\/button>/);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>List the post<\/button>/);
  });

  it("tells a person who already holds a handle, instead of offering another", async () => {
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken" } };
    expect(text(await html("@/app/(app)/week1-test/page"))).toContain("Your wallet holds @miken on the registry.");
  });

  it("shows a person without a handle the three actions switched off, and a place to accept one", async () => {
    answers["/api/week1?v=2"] = on;
    const markup = await html("@/app/(app)/week1-test/page");
    const t = text(markup);
    expect(t).toContain("Accept a handle from someone");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Accept the handle<\/button>/);
    // update (rename), transfer and release are on screen, so this registry can be compared with the other one.
    expect(markup).toContain('data-handle-tools="locked"');
    for (const words of ["Manage your handle", "Your wallet holds no handle on this registry yet. Claim one above and these three actions switch on.", "Change your handle", "Rename", "Give it to another person", "Start the hand-over", "Give it up", "Give up your handle"]) expect(t).toContain(words);
    // Nothing in them can be used until a handle is held: the whole group is switched off.
    expect(markup).toMatch(/<fieldset[^>]*disabled=""/);
    expect(t).not.toContain("Manage @");
  });

  it("switches the three actions on once the wallet holds a handle", async () => {
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: null } };
    const markup = await html("@/app/(app)/week1-test/page");
    expect(markup).toContain('data-handle-tools="open"');
    expect(markup).not.toMatch(/<fieldset[^>]*disabled=""/);
    expect(text(markup)).not.toContain("Your wallet holds no handle on this registry yet");
    // A wallet that holds a handle is not offered someone else's.
    expect(text(markup)).not.toContain("Accept a handle from someone");
  });

  it("lets the holder of a handle rename it, hand it over or give it up", async () => {
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: null } };
    const markup = await html("@/app/(app)/week1-test/page");
    const t = text(markup);
    for (const words of ["Manage @miken", "Change your handle", "Nobody can claim @miken for 30 days after you leave it, including you.", "After a rename you wait 7 days before the next one.", "Give it to another person", "The contract needs both of you to sign.", "Give up @miken"]) expect(t).toContain(words);
    // Nothing is asked of the wallet until a name is typed; the 30-day warning and the approval only show after a click.
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Rename<\/button>/);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Start the hand-over<\/button>/);
    for (const words of ["Accept a handle from someone", "Approve with my wallet", "Yes, give it up", "points", "Payments to"]) expect(t).not.toContain(words);
  });

  it("says when a handle that was just renamed can be renamed again", async () => {
    const soon = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: soon } };
    const waiting = await html("@/app/(app)/week1-test/page");
    expect(text(waiting)).toMatch(/You renamed this handle recently\. You can rename it again on .*\d{4}/);
    expect(waiting).toMatch(/<button[^>]*disabled=""[^>]*>Rename<\/button>/);
    // Once the 7 days are over the note goes away.
    answers["/api/week1?v=2"] = { ...on, me: { ...on.me, handle: "miken", renameAt: new Date(Date.now() - 1000).toISOString() } };
    expect(text(await html("@/app/(app)/week1-test/page"))).not.toContain("You renamed this handle recently");
  });
});

describe("Week 1 test page, on the first registry (update forwards payments)", () => {
  const first = { enabled: true, version: 1, network: "testnet", explorer: "https://stellar.expert/explorer/testnet", contracts: { handleRegistry: "CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ", creatorPay: "CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C" }, me: { username: "miken", wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", handle: null as string | null } };
  const render = async () => {
    const { Week1Test } = await import("@/components/app/Week1Test");
    return renderToStaticMarkup(createElement(Week1Test, { version: 1, onVersion: () => undefined }));
  };

  it("calls the first registry, says so, and keeps the same steps", async () => {
    answers["/api/week1?v=1"] = first;
    const markup = await render();
    const t = text(markup);
    for (const words of ["Week 1 test", "You are on the first handle registry , where update points a handle at another wallet (forwarding).", "A handle claimed on one registry does not exist on the other.", "1. Claim a handle", "2. List a post that pays several people", "3. Buy the post from another account"]) expect(t).toContain(words);
    expect(markup).toMatch(/<button[^>]*aria-pressed="true"[^>]*><span[^>]*>Registry 1<\/span>/);
    expect(markup).toMatch(/<button[^>]*aria-pressed="false"[^>]*><span[^>]*>Registry 2<\/span>/);
    expect(markup).toContain('href="https://stellar.expert/explorer/testnet/contract/CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ"');
    expect(markup).not.toContain("CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P");
  });

  it("lets the holder of a handle point it at another wallet, hand it over or give it up, and offers no rename", async () => {
    answers["/api/week1?v=1"] = { ...first, me: { ...first.me, handle: "miken", pointsTo: first.me.wallet, pointsToUsername: "miken" } };
    const markup = await render();
    const t = text(markup);
    for (const words of ["Manage @miken", "Payments to @miken go to your wallet.", "Point it at another person's wallet", "This is update on the first registry.", "You still own @miken.", "Give it to another person", "Give it up"]) expect(t).toContain(words);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Change where it points<\/button>/);
    for (const words of ["Change your handle", "Rename", "7 days"]) expect(t.replace("update renames", "")).not.toContain(words);
  });

  it("says where a handle points when that is someone else's wallet", async () => {
    answers["/api/week1?v=1"] = { ...first, me: { ...first.me, handle: "miken", pointsTo: "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI", pointsToUsername: "ana" } };
    expect(text(await render())).toMatch(/Payments to @miken go to\s*@ana\s*GBZXN\S*MADI\s*\./);
  });

  it("does not carry a handle from one registry to the other", async () => {
    // The same person holds @miken on the registry in use and nothing on the first one.
    answers["/api/week1?v=2"] = { ...first, version: 2, me: { ...first.me, handle: "miken" } };
    answers["/api/week1?v=1"] = first;
    const markup = await render();
    const t = text(markup);
    expect(t).not.toContain("Your wallet holds @miken");
    // On the first registry the three actions are still shown, switched off, with forwarding in place of rename.
    expect(markup).toContain('data-handle-tools="locked"');
    for (const words of ["Manage your handle", "Point it at another person's wallet", "Change where it points", "Give it to another person", "Give up your handle"]) expect(t).toContain(words);
    expect(t).not.toContain("Change your handle");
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
  it("offers Senda's own daily claims and sends nobody to an outside faucet", async () => {
    answers["/api/faucet"] = {
      enabled: true, network: "testnet", accountExists: true, hasUsdcTrustline: true, signup: { xlm: true, usdc: true },
      nextRepeatAt: { XLM: null, USDC: null }, amounts: { repeatXlm: 20, repeatUsdc: 2, signupUsdc: 2 }, recent: [],
    };
    const { FaucetPanel } = await import("@/components/app/FaucetPanel");
    const markup = renderToStaticMarkup(createElement(FaucetPanel));
    const t = text(markup);
    expect(t).toContain("Claim 2 USDC");
    expect(t).toContain("Claim 20 XLM");
    expect(t).not.toMatch(/circle/i);
    expect(markup).not.toContain("faucet.circle.com");
  });
});

describe("Comments under a post", () => {
  const row = (id: string, username: string, extra: Record<string, unknown> = {}) => ({ id, body: `words of ${id}`, created_at: new Date().toISOString(), author: { username, avatar_url: null }, ...extra });
  const render = async (comments: unknown[]) => {
    const { Comments } = await import("@/components/app/Comments");
    return renderToStaticMarkup(createElement(Comments, { comments: comments as never, onReply: async () => undefined, onReact: () => undefined, onError: () => undefined }));
  };

  it("shows a reply under the comment it answers, each with one reaction button and Reply", async () => {
    const markup = await render([
      row("a", "alice", { parent_id: null, reactions: [{ reaction: "haha", count: 2, mine: true }] }),
      row("b", "bob", { parent_id: null, reactions: [] }),
      row("a1", "carol", { parent_id: "a", reactions: [] }),
    ]);
    expect(markup.match(/data-comment="comment"/g)).toHaveLength(2);
    expect(markup.match(/data-comment="reply"/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Replies to @alice"');
    // The reply is inside alice's thread, before bob's comment starts.
    expect(markup.indexOf("words of a1")).toBeGreaterThan(markup.indexOf("words of a"));
    expect(markup.indexOf("words of a1")).toBeLessThan(markup.indexOf("words of b"));
    expect(markup.match(/data-reaction-button/g)).toHaveLength(3);
    expect(markup.match(/>Reply<\/button>/g)).toHaveLength(3);
    // Mine is shown as pressed, with the count of all reactions.
    expect(markup).toMatch(/aria-pressed="true"[^>]*aria-label="Remove your reaction \(Haha\)\. 2 reactions"|aria-label="Remove your reaction \(Haha\)\. 2 reactions"/);
    // No reply box until Reply is pressed.
    expect(markup).not.toContain('data-comment-form="reply"');
  });

  it("leaves Reply and reactions out when the database has no replies yet, and while a comment is still sending", async () => {
    const old = await render([row("a", "alice"), row("b", "bob")]);
    expect(text(old)).toContain("words of a");
    expect(old).not.toContain("data-reaction-button");
    expect(old).not.toContain(">Reply</button>");
    const sending = await render([row("a", "alice", { parent_id: null, sending: true })]);
    expect(text(sending)).toContain("Sending");
    expect(sending).not.toContain("data-reaction-button");
  });
});

describe("Post card", () => {
  const post = (over: Record<string, unknown> = {}) => ({
    id: "p1", author_id: "someone", body: "hello", repost_of: null, is_premium: false, status: "active", like_count: 0, comment_count: 0, repost_count: 2, tip_total_usdc: "0",
    created_at: new Date().toISOString(), author: { id: "someone", username: "gab3", display_name: "Gab", avatar_url: null }, liked: false, media: [], reaction: null, reactions: [],
    product: null, owned: false, owners: 0, ownerList: [], premiumBody: null, ...over,
  });
  const render = async (p: Record<string, unknown>) => {
    const [{ PostCard }, { DialogProvider }] = await Promise.all([import("@/components/app/PostCard"), import("@/components/ui/Dialogs")]);
    return renderToStaticMarkup(createElement(DialogProvider, null, createElement(PostCard, { post: p as never })));
  };
  const share = (markup: string) => markup.match(/<button[^>]*data-repost[^>]*>/)?.[0] ?? "";

  it("lets a person share their own post to their followers, like anyone else's", async () => {
    const mine = share(await render(post({ author_id: "me", author: { id: "me", username: "miken", display_name: "Miken", avatar_url: null } })));
    const theirs = share(await render(post()));
    for (const button of [mine, theirs]) {
      expect(button).toContain('aria-label="Share to your followers. 2 shares"');
      expect(button).not.toContain("disabled");
    }
  });
});

describe("Post card: the share button answers at once", () => {
  const post = (over: Record<string, unknown> = {}) => ({
    id: "p1", author_id: "someone", body: "hello", repost_of: null, is_premium: false, status: "active", like_count: 0, comment_count: 0, repost_count: 2, tip_total_usdc: "0",
    created_at: new Date().toISOString(), author: { id: "someone", username: "gab3", display_name: "Gab", avatar_url: null }, liked: false, media: [], reaction: null, reactions: [],
    product: null, owned: false, owners: 0, ownerList: [], premiumBody: null, ...over,
  });
  const button = async (p: Record<string, unknown>) => {
    const [{ PostCard }, { DialogProvider }] = await Promise.all([import("@/components/app/PostCard"), import("@/components/ui/Dialogs")]);
    return renderToStaticMarkup(createElement(DialogProvider, null, createElement(PostCard, { post: p as never }))).match(/<button[^>]*data-repost[^>]*>/)?.[0] ?? "";
  };

  it("shows a post the viewer has not shared as a plain button with its count", async () => {
    const b = await button(post());
    expect(b).toContain('aria-pressed="false"');
    expect(b).toContain('aria-label="Share to your followers. 2 shares"');
    expect(b).not.toContain("text-mint-deep");
  });

  it("shows a post the viewer has shared as pressed, and says a tap takes it back", async () => {
    const b = await button(post({ reposted: true, repost_count: 1 }));
    expect(b).toContain('aria-pressed="true"');
    expect(b).toContain('aria-label="Shared to your followers. Tap to take it back. 1 share"');
    expect(b).toContain("text-mint-deep");
  });

  it("shows the state of the first post on someone's share of it", async () => {
    const b = await button({ ...post({ id: "r1", author_id: "me", body: "", repost_of: "p1" }), original: post({ reposted: true, repost_count: 3 }) });
    expect(b).toContain('aria-pressed="true"');
    expect(b).toContain("3 shares");
  });
});
