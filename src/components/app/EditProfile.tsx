"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar, Notice } from "@/components/ui/bits";
import { Modal } from "@/components/ui/Modal";
import { bannerPhoto as cutBanner, squarePhoto } from "@/lib/client/photo";
import { useSession } from "@/lib/client/session";
import { uploadFile } from "@/lib/client/upload";

export const PHOTO_TYPES = "image/png,image/jpeg,image/webp";

type Picked = { file: File; url: string };

/**
 * Edit your own profile without leaving it: banner, photo, display name and bio in one sheet.
 * A chosen picture is cropped and shrunk on the device and shown at once; nothing is uploaded or saved until Save.
 * `photo` and `bannerPhoto` are pictures already chosen on the profile itself (the camera buttons there).
 * `banner` is the banner the profile has now, or null for none. Left out, banners are not switched on
 * (the database has not had migration 0014) and the sheet has no banner part.
 */
export function EditProfile({ onClose, onSaved, photo = null, banner, bannerPhoto = null }: { onClose: () => void; onSaved: () => void; photo?: File | null; banner?: string | null; bannerPhoto?: File | null }) {
  const { api, profile, refresh } = useSession();
  const [name, setName] = useState(profile?.display_name ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [picked, setPicked] = useState<Picked | null>(null);
  const [newBanner, setNewBanner] = useState<Picked | null>(null);
  // True once the person has asked for the banner to be taken off.
  const [noBanner, setNoBanner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Every preview address made here, so they can all be let go when the sheet closes.
  const previews = useRef<string[]>([]);

  async function choose(f: File | null | undefined, kind: "photo" | "banner") {
    if (!f) return;
    setErr(null);
    try {
      const file = kind === "photo" ? await squarePhoto(f) : await cutBanner(f);
      const url = URL.createObjectURL(file);
      previews.current.push(url);
      if (kind === "photo") setPicked({ file, url });
      else { setNewBanner({ file, url }); setNoBanner(false); }
    } catch (x) { setErr((x as Error).message); }
  }
  useEffect(() => {
    void choose(photo, "photo");
    void choose(bannerPhoto, "banner");
    const made = previews.current;
    return () => { for (const u of made) URL.revokeObjectURL(u); };
  // Only the pictures the sheet was opened with.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bannersOn = banner !== undefined;
  const bannerShown = newBanner?.url ?? (noBanner ? null : banner ?? null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const avatarPath = picked ? (await uploadFile(api, picked.file, "avatar")).avatarPath : undefined;
      // A new banner is uploaded; a removed one is sent as null; an untouched one is not sent at all.
      const bannerPath = newBanner ? (await uploadFile(api, newBanner.file, "banner")).bannerPath : noBanner && banner ? null : undefined;
      // An empty display name is left as it was: the name shown is never blank.
      await api("/api/profile", { method: "PATCH", body: { ...(name.trim() ? { displayName: name.trim() } : {}), bio: bio.trim(), ...(avatarPath ? { avatarPath } : {}), ...(bannerPath !== undefined ? { bannerPath } : {}) } });
      await refresh();
      onSaved();
      onClose();
    } catch (x) {
      setErr((x as Error).message || "Your profile was not saved. Try again.");
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Edit profile" dismissable={!busy}>
      <form onSubmit={save} className="space-y-4" data-edit-profile>
        {bannersOn && (
          <div data-edit-banner>
            <div className="aspect-[3/1] overflow-hidden rounded-xl bg-linear-to-br from-cobalt-soft to-mint-soft">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {bannerShown && <img src={bannerShown} alt="" className="size-full object-cover" />}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="btn-outline cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cobalt">
                {bannerShown ? "Change banner" : "Add a banner"}
                <input type="file" accept={PHOTO_TYPES} className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void choose(f, "banner"); }} />
              </label>
              {bannerShown && <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setNewBanner(null); setNoBanner(true); }}>Remove banner</button>}
            </div>
            <p className="mt-2 text-sm text-slate">{newBanner ? "New banner. Save to keep it." : noBanner && banner ? "Banner removed. Save to keep it that way." : "A wide picture works best. The middle strip is kept."}</p>
          </div>
        )}
        <div className="flex items-center gap-4">
          <Avatar src={picked?.url ?? profile?.avatar_url} name={profile?.username} size={80} />
          <div className="min-w-0">
            <label className="btn-outline cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cobalt">
              {picked || profile?.avatar_url ? "Change photo" : "Add a photo"}
              <input type="file" accept={PHOTO_TYPES} className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void choose(f, "photo"); }} />
            </label>
            <p className="mt-2 text-sm text-slate">{picked ? "New photo. Save to keep it." : "JPG, PNG or WebP. It is cropped to a square."}</p>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="ep-name">Display name</label>
          <input id="ep-name" className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="name" />
        </div>
        <div>
          <label className="label" htmlFor="ep-bio">Bio</label>
          <textarea id="ep-bio" className="field min-h-24 py-2.5" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={280} aria-describedby="ep-bio-left" />
          <p id="ep-bio-left" className="mt-1 text-right text-sm text-slate tabular">{bio.length} / 280</p>
        </div>
        {err && <Notice tone="danger">{err}</Notice>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? "Saving" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}
