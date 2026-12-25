import { Address, authorizeEntry, Keypair, nativeToScVal, Networks, StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { approvalHash, approvalIsSigned, parseApproval, readApproval, senderApproval, signApproval, withExpiry } from "@/lib/stellar/authEntry";

/**
 * Approvals for calls that need two people (handle_registry.transfer). No network here: these check that
 * what Senda asks a wallet to sign is exactly what the Stellar SDK would sign, and that anything changed,
 * signed by someone else, or shaped differently is refused.
 */
const NET = Networks.TESTNET;
const owner = Keypair.random();
const receiver = Keypair.random();
const registry = StrKey.encodeContract(Buffer.alloc(32, 7));
const sig = (kp: Keypair, hash: Buffer) => `0x${Buffer.from(kp.sign(hash)).toString("hex")}`;

const invocation = (handle = "miken", to = receiver.publicKey(), nested: xdr.SorobanAuthorizedInvocation[] = []) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(registry).toScAddress(), functionName: "transfer", args: [nativeToScVal(handle, { type: "string" }), new Address(to).toScVal()] }),
    ),
    subInvocations: nested,
  });
const FORMS = ["sorobanCredentialsAddress", "sorobanCredentialsAddressV2"] as const;
/** An unsigned approval as the network's dry run returns it: no last ledger yet, no signature. */
const fromNetwork = (form: (typeof FORMS)[number], inv = invocation()) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials[form](new xdr.SorobanAddressCredentials({ address: new Address(owner.publicKey()).toScAddress(), nonce: 987654321n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() })),
    rootInvocation: inv,
  });

describe.each(FORMS)("an approval in the network's %s form", (form) => {
  it("says exactly what it allows", () => {
    const call = readApproval(withExpiry(fromNetwork(form), 5000));
    expect(call).toMatchObject({ signer: owner.publicKey(), contract: registry, method: "transfer", validUntilLedger: 5000, signed: false });
    expect(call.args).toHaveLength(2);
  });

  it("asks the wallet to sign the same 32 bytes the Stellar SDK signs", async () => {
    const entry = withExpiry(fromNetwork(form), 5000);
    let sdkPayload: Buffer | null = null;
    await authorizeEntry(entry, async (_preimage, payload) => { sdkPayload = Buffer.from(payload); return owner.sign(Buffer.from(payload)); }, 5000, NET);
    expect(approvalHash(entry, NET).equals(sdkPayload!)).toBe(true);
    // Another network, another last ledger or another handle is a different thing to sign.
    expect(approvalHash(entry, Networks.PUBLIC).equals(sdkPayload!)).toBe(false);
    expect(approvalHash(withExpiry(entry, 5001), NET).equals(sdkPayload!)).toBe(false);
    expect(approvalHash(withExpiry(fromNetwork(form, invocation("other")), 5000), NET).equals(sdkPayload!)).toBe(false);
  });

  it("takes the owner's signature and survives being sent as text", async () => {
    const entry = withExpiry(fromNetwork(form), 5000);
    const signed = await signApproval(entry, sig(owner, approvalHash(entry, NET)), NET);
    const code = signed.toXDR("base64");
    const back = parseApproval(code)!;
    expect(back.credentials.type).toBe(form);
    expect(readApproval(back)).toMatchObject({ signer: owner.publicKey(), validUntilLedger: 5000, signed: true });
    expect(approvalIsSigned(back, NET)).toBe(true);
    // Pasted with line breaks or spaces, as chat apps add them.
    expect(parseApproval(`  ${code.slice(0, 50)}\n${code.slice(50)} `)?.toXDR("base64")).toBe(code);
  });

  it("refuses a signature from anyone else, or over anything else", async () => {
    const entry = withExpiry(fromNetwork(form), 5000);
    await expect(signApproval(entry, sig(receiver, approvalHash(entry, NET)), NET)).rejects.toThrow();
    await expect(signApproval(entry, sig(owner, approvalHash(withExpiry(entry, 6000), NET)), NET)).rejects.toThrow();
    await expect(signApproval(entry, "0x1234", NET)).rejects.toThrow();
    expect(approvalIsSigned(entry, NET)).toBe(false);
  });

  it("is worthless once any part of it is changed", async () => {
    const entry = withExpiry(fromNetwork(form), 5000);
    const signed = await signApproval(entry, sig(owner, approvalHash(entry, NET)), NET);
    const creds = signed.credentials.value as xdr.SorobanAddressCredentials;
    const rebuilt = (over: Partial<{ ledger: number; inv: xdr.SorobanAuthorizedInvocation }>) =>
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials[form](new xdr.SorobanAddressCredentials({ address: creds.address, nonce: creds.nonce, signatureExpirationLedger: over.ledger ?? 5000, signature: creds.signature })),
        rootInvocation: over.inv ?? signed.rootInvocation,
      });
    expect(approvalIsSigned(rebuilt({}), NET)).toBe(true);
    expect(approvalIsSigned(rebuilt({ ledger: 9000 }), NET)).toBe(false);
    expect(approvalIsSigned(rebuilt({ inv: invocation("miken", Keypair.random().publicKey()) }), NET)).toBe(false);
    expect(approvalIsSigned(rebuilt({ inv: invocation("someone_else") }), NET)).toBe(false);
    expect(approvalIsSigned(signed, Networks.PUBLIC)).toBe(false);
  });
});

describe("what is not an approval", () => {
  it("refuses text that is not one, and text with anything extra in it", () => {
    for (const junk of ["", "hello", "!!!!", Buffer.from("not an approval at all, just bytes").toString("base64"), "A".repeat(5000)]) expect(parseApproval(junk)).toBeNull();
    const code = withExpiry(fromNetwork("sorobanCredentialsAddressV2"), 5000).toXDR("base64");
    expect(parseApproval(code)).not.toBeNull();
    expect(parseApproval(`${code}AAAA`)).toBeNull();
  });

  it("refuses an approval that also allows calls inside the call", () => {
    const nested = fromNetwork("sorobanCredentialsAddressV2", invocation("miken", receiver.publicKey(), [invocation("inner")]));
    expect(() => readApproval(nested)).toThrow("more than one call");
  });

  it("the sender's own entry carries no signature and is not readable as an approval", () => {
    const mine = senderApproval(fromNetwork("sorobanCredentialsAddressV2"));
    expect(mine.credentials.type).toBe("sorobanCredentialsSourceAccount");
    expect(() => readApproval(mine)).toThrow();
    expect(approvalIsSigned(mine, NET)).toBe(false);
  });
});
