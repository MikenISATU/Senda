import { describe, expect, it } from "vitest";
import { isOAuthReturn, OAUTH_RETURN_WAIT_MS } from "@/lib/oauth-return";

describe("login: coming back from Google", () => {
  it("knows a return from Google by what Privy puts in the address", () => {
    expect(isOAuthReturn("?privy_oauth_state=abc&privy_oauth_provider=google&privy_oauth_code=xyz")).toBe(true);
    expect(isOAuthReturn("?next=%2Fwallet&privy_oauth_code=xyz")).toBe(true);
    expect(isOAuthReturn("?privy_oauth_state=abc")).toBe(true);
  });
  it("treats an ordinary visit to the login page as ordinary", () => {
    expect(isOAuthReturn("")).toBe(false);
    expect(isOAuthReturn("?next=%2Fhome")).toBe(false);
    // The words alone, as a value, are not a return.
    expect(isOAuthReturn("?next=privy_oauth_code")).toBe(false);
  });
  it("gives the form back after a while if the sign-in never finishes", () => {
    expect(OAUTH_RETURN_WAIT_MS).toBeGreaterThanOrEqual(10_000);
    expect(OAUTH_RETURN_WAIT_MS).toBeLessThanOrEqual(30_000);
  });
});
