"use client";

import { PageSkeleton } from "@/components/ui/Loading";
import { Camera, Copy, MessageCircle, Pencil } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { EditProfile, PHOTO_TYPES } from "@/components/app/EditProfile";
import { Empty, Feed } from "@/components/app/Feed";
import { TipModal } from "@/components/app/TipModal";
import { Avatar, Notice, shortAddr } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";
import type { PublicProfile } from "@/lib/client/types";

// `banner` is the banner picture's address, or null for none. Left out when banners are not switched on
// (the database has not had migration 0014): the profile then looks as it did before banners.
type R = { profile: PublicProfile; banner?: string | null; wallet: string | null; following: boolean; isSelf: boolean };

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { api } = useSession();
  const router = useRouter();
  const { data, error, mutate } = useSWR(`/api/users/${username}`, (u: string) => api<R>(u));
  const [tip, setTip] = useState(false);
  // Open while the person edits their own profile; `photo` and `banner` are pictures already chosen with the camera buttons.
  const [edit, setEdit] = useState<{ photo: File | null; banner: File | null } | null>(null);
  // Counts saves, so the posts below are read again and show the new photo and name.
  const [saves, setSaves] = useState(0);
  if (error) return <div className="p-6"><Notice tone="danger">{(error as Error).message}</Notice></div>;
  if (!data) return <PageSkeleton label="Loading profile" />;
  const p = data.profile;
  const bannersOn = data.banner !== undefined;
  return (
    <div className="mx-auto w-full max-w-[780px]">
      <section className="border-b border-line pb-5">
        {bannersOn && (
          // The shape is fixed before the picture arrives, so the page below does not jump when it loads.
          <div data-banner className="relative aspect-[3/1] w-full overflow-hidden bg-linear-to-br from-cobalt-soft to-mint-soft md:rounded-b-2xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {data.banner && <img src={data.banner} alt="" decoding="async" className="size-full object-cover" />}
            {data.isSelf && (
              <label data-change-banner className="absolute bottom-3 right-3 inline-flex h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-ink px-3 text-sm font-semibold text-white ring-2 ring-white hover:bg-ink-2 has-[:focus-visible]:ring-cobalt">
                <Camera size={18} aria-hidden /><span className={data.banner ? "sr-only" : ""}>{data.banner ? "Change banner" : "Add a banner"}</span>
                <input type="file" accept={PHOTO_TYPES} className="sr-only" onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ""; if (f) setEdit({ photo: null, banner: f }); }} />
              </label>
            )}
          </div>
        )}
        <div className={bannersOn ? "px-4 md:px-6" : "px-4 pt-6 md:px-6"}>
          <div className="flex items-start justify-between gap-4">
            <span className={bannersOn ? "relative -mt-9 grid shrink-0 rounded-full ring-4 ring-cloud" : "relative shrink-0"}>
              <Avatar src={p.avatar_url} name={p.username} size={72} />
              {data.isSelf && (
                <label data-change-photo className="absolute -bottom-1 -right-1 grid size-9 cursor-pointer place-items-center rounded-full bg-ink text-white ring-2 ring-white before:absolute before:-inset-1.5 before:content-[''] hover:bg-ink-2 has-[:focus-visible]:ring-cobalt">
                  <Camera size={16} aria-hidden /><span className="sr-only">Change photo</span>
                  <input type="file" accept={PHOTO_TYPES} className="sr-only" onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ""; if (f) setEdit({ photo: f, banner: null }); }} />
                </label>
              )}
            </span>
            {data.isSelf && <button className={bannersOn ? "btn-outline mt-3" : "btn-outline"} onClick={() => setEdit({ photo: null, banner: null })}><Pencil size={16} aria-hidden /> Edit profile</button>}
            {!data.isSelf && (
              <div className={bannersOn ? "mt-3 flex flex-wrap justify-end gap-2" : "flex flex-wrap justify-end gap-2"}>
                <button className="btn-outline px-3" aria-label="Message" onClick={async () => { const c = await api<{ id: string }>("/api/conversations", { body: { username: p.username } }); router.push(`/messages/${c.id}`); }}><MessageCircle size={18} /></button>
                <button className="btn-outline" onClick={() => setTip(true)}>Tip</button>
                <button className={data.following ? "btn-outline" : "btn-ink"} onClick={async () => { await api("/api/follows", { body: { username: p.username, follow: !data.following } }); mutate(); }}>
                  {data.following ? "Following" : "Follow"}
                </button>
              </div>
            )}
          </div>
          <h1 className="mt-3 text-2xl font-semibold">{p.display_name ?? p.username}</h1>
          <p className="text-slate">@{p.username}</p>
          {p.bio && <p className="mt-2 max-w-prose whitespace-pre-wrap">{p.bio}</p>}
          <p className="mt-3 flex gap-4 text-sm"><span><b className="tabular">{p.following_count}</b> <span className="text-slate">following</span></span><span><b className="tabular">{p.follower_count}</b> <span className="text-slate">followers</span></span></p>
          {data.wallet && (
            <button className="mt-2 inline-flex items-center gap-1.5 text-sm text-slate hover:text-ink" onClick={() => navigator.clipboard.writeText(data.wallet!)}>
              <span className="tabular">{shortAddr(data.wallet)}</span> <Copy size={13} aria-hidden /><span className="sr-only">Copy address</span>
            </button>
          )}
        </div>
      </section>
      <Feed key={saves} query={`author=${p.id}`} empty={<Empty title="No posts yet" />} />
      {edit && data.isSelf && <EditProfile photo={edit.photo} banner={data.banner} bannerPhoto={edit.banner} onClose={() => setEdit(null)} onSaved={() => { mutate(); setSaves((n) => n + 1); }} />}
      {tip && p.username && <TipModal open={tip} onClose={() => setTip(false)} username={p.username} />}
    </div>
  );
}
