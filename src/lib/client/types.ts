import type { ReactionKey } from "@/lib/reactions";
export type PublicProfile = {
  id: string; username: string | null; display_name: string | null; bio: string | null; avatar_url: string | null;
  follower_count: number; following_count: number; role: "user" | "admin" | "mediator"; created_at: string;
};
export type PublicConfig = {
  network: "testnet" | "mainnet"; faucetEnabled: boolean; escrowConfigured: boolean; platformFeeBps: number; sendFeeBps: number; targetAprDisplay: number;
  earn: { enabled: boolean; experimental: boolean; reason: string | null };
  realtime: boolean;
  prices: boolean; milestonesConfigured: boolean;
};
export type Summary = { title: string; lines: { label: string; value: string; detail?: boolean }[]; network: string; feeNote: string };
export type PreparedIntent = { intentId: string; hash: string; expiresAt: string; summary: Summary; signer: string };
export type IntentStatus = { intentId: string; kind: string; status: "prepared" | "submitted" | "confirmed" | "failed" | "expired"; hash: string; error: string | null; explorerUrl: string | null; summary: Summary };
export type Media = { id: string; mime: string; url: string | null };
export type Post = {
  id: string; author_id: string; body: string; repost_of: string | null; is_premium: boolean; status: "active" | "hidden" | "removed"; like_count: number; comment_count: number;
  repost_count: number; tip_total_usdc: string; created_at: string; author: PublicProfile | null; liked: boolean; media: Media[];
  /** True when the viewer has shared this post to their followers. */
  reposted?: boolean;
  /** The viewer's own reaction, and how many of each this post has (most used first). */
  reaction?: ReactionKey | null; reactions?: { reaction: ReactionKey; count: number }[];
  product: { id: string; price: string; asset: "XLM" | "USDC" } | null; owned: boolean; owners: number; ownerList: { username: string; display_name: string | null; avatar_url: string | null }[]; premiumBody: string | null; original?: Post | null;
};
