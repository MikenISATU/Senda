import { Address, authorizeEntry, buildAuthorizationEntryPreimage, hash, Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";

/**
 * Approvals for contract calls that need two people.
 *
 * A Soroban transaction is signed by the account that sends it. When the contract also asks a
 * second account to agree (handle_registry.transfer asks both the old and the new owner), that
 * account signs an "authorization entry": a statement that it allows one exact call, on one
 * network, until a given ledger. The entry then travels inside the other person's transaction.
 *
 * An approval cannot be changed after signing: the contract, the function, every argument,
 * the network and the last valid ledger are all part of what is signed.
 *
 * The network has two forms of approval (the newer one also signs over the approving account's
 * address). Which one is used is the network's choice, so both are read here, and the bytes to
 * sign always come from the Stellar SDK's own function for it.
 */

export type ApprovedCall = {
  /** The account that approves. */
  signer: string;
  contract: string;
  method: string;
  args: xdr.ScVal[];
  /** The last ledger on which the approval can be used. 0 until one is set. */
  validUntilLedger: number;
  /** True when the entry carries a signature. */
  signed: boolean;
};

const addressCredentials = (entry: xdr.SorobanAuthorizationEntry) => {
  const c = entry.credentials;
  // An approval signed through delegates is never one of ours.
  if (c.type !== "sorobanCredentialsAddress" && c.type !== "sorobanCredentialsAddressV2") throw new Error("Not an approval signed by one account");
  return { form: c.type, creds: c.value };
};

/** An approval from its text form, or null when the text is not one. */
export function parseApproval(text: string): xdr.SorobanAuthorizationEntry | null {
  const t = text.replace(/\s+/g, "");
  if (!t || t.length > 4000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return null;
  try {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(t, "base64");
    // Only the exact bytes that were signed are accepted: nothing extra, nothing re-ordered.
    return entry.toXDR("base64") === t ? entry : null;
  } catch {
    return null;
  }
}

/** What an approval allows. Throws when it is not a plain approval of one contract call. */
export function readApproval(entry: xdr.SorobanAuthorizationEntry): ApprovedCall {
  const { creds } = addressCredentials(entry);
  const fn = entry.rootInvocation.function;
  if (fn.type !== "sorobanAuthorizedFunctionTypeContractFn") throw new Error("Not an approval of a contract call");
  // An approval that also allows calls inside the call (moving tokens, say) is never one of ours.
  if (entry.rootInvocation.subInvocations.length) throw new Error("This approval allows more than one call");
  return {
    signer: Address.fromScAddress(creds.address).toString(),
    contract: Address.fromScAddress(fn.value.contractAddress).toString(),
    method: String(fn.value.functionName),
    args: fn.value.args,
    validUntilLedger: Number(creds.signatureExpirationLedger),
    signed: creds.signature.type !== "scvVoid",
  };
}

/** The same approval, unsigned, with the last ledger it may be used on. */
export function withExpiry(entry: xdr.SorobanAuthorizationEntry, validUntilLedger: number): xdr.SorobanAuthorizationEntry {
  const { form, creds } = addressCredentials(entry);
  const unsigned = new xdr.SorobanAddressCredentials({ address: creds.address, nonce: creds.nonce, signatureExpirationLedger: validUntilLedger, signature: xdr.ScVal.scvVoid() });
  return new xdr.SorobanAuthorizationEntry({
    credentials: form === "sorobanCredentialsAddressV2" ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(unsigned) : xdr.SorobanCredentials.sorobanCredentialsAddress(unsigned),
    rootInvocation: entry.rootInvocation,
  });
}

/** The 32 bytes the approving account signs: the network, the one-time number, the last valid ledger and the call. */
export function approvalHash(entry: xdr.SorobanAuthorizationEntry, networkPassphrase: string): Buffer {
  const { creds } = addressCredentials(entry);
  return Buffer.from(hash(buildAuthorizationEntryPreimage(entry, Number(creds.signatureExpirationLedger), networkPassphrase).toXDR()));
}

/**
 * Puts the account's signature on an approval. The signature is checked against the approving
 * account's own key first, so a signature from anyone else, or over anything else, is refused.
 */
export async function signApproval(entry: xdr.SorobanAuthorizationEntry, signatureHex: string, networkPassphrase: string): Promise<xdr.SorobanAuthorizationEntry> {
  const { creds } = addressCredentials(entry);
  const signature = Buffer.from(signatureHex.replace(/^0x/, ""), "hex");
  if (signature.length !== 64) throw new Error("Bad signature");
  return authorizeEntry(entry, async () => signature, Number(creds.signatureExpirationLedger), networkPassphrase);
}

/** True when the approval carries a signature by its own account over exactly what it says. */
export function approvalIsSigned(entry: xdr.SorobanAuthorizationEntry, networkPassphrase: string): boolean {
  try {
    const { creds } = addressCredentials(entry);
    const signer = Address.fromScAddress(creds.address).toString();
    const sigs = scValToNative(creds.signature) as { public_key: Uint8Array; signature: Uint8Array }[];
    if (!Array.isArray(sigs) || sigs.length !== 1) return false;
    const key = Keypair.fromPublicKey(signer);
    if (!Buffer.from(sigs[0].public_key).equals(key.rawPublicKey())) return false;
    return key.verify(approvalHash(entry, networkPassphrase), Buffer.from(sigs[0].signature));
  } catch {
    return false;
  }
}

/** The matching entry for the account that sends the transaction: its signature on the transaction is its approval. */
export function senderApproval(entry: xdr.SorobanAuthorizationEntry): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: entry.rootInvocation });
}
