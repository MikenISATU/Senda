"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { useActivity } from "@/components/ui/Activity";
import { FileText, Gem, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSession } from "@/lib/client/session";
import type { Post } from "@/lib/client/types";
import { uploadFile } from "@/lib/client/upload";

/** A chosen file and, for a photo or video, a link to show it from this device before it is uploaded. */
type Picked = { id: string; file: File; url: string | null };
type Draft = { body: string; files: File[]; premium: boolean; price: string; error: string };

export const MAX_FILES = 4;
/** Photos and videos can be shown before upload. Anything else (PDF, ZIP) is shown by name. */
export function previewKind(mime: string): "image" | "video" | "file" {
  return mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : "file";
}
function pick(file: File): Picked {
  const show = previewKind(file.type) !== "file" && typeof URL.createObjectURL === "function";
  return { id: crypto.randomUUID(), file, url: show ? URL.createObjectURL(file) : null };
}
const letGo = (list: Picked[]) => { for (const p of list) if (p.url) URL.revokeObjectURL(p.url); };

/** A post that did not go out while its box was closed or in use. It is put back the next time the box is free. */
let unsent: Draft | null = null;

/**
 * The box for writing a post.
 * Chosen photos and videos are shown straight away, before anything is uploaded, so the person sees what they are about to post.
 * Pressing Post empties the box at once. The upload and the posting carry on behind a small line at the bottom of the
 * screen, so the feed can be scrolled and used meanwhile. If it does not go out, the words and files are put back.
 */
export function Composer({ onPosted }: { onPosted: (p: Post) => void }) {
  const { api } = useSession();
  const activity = useActivity();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<Picked[]>([]);
  const [premium, setPremium] = useState(false);
  const [price, setPrice] = useState("2");
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The latest of what is in the box, for work that finishes later and for tidying up when the box closes.
  const now = useRef({ mounted: false, empty: true, files });
  now.current.empty = !body.trim() && files.length === 0;
  now.current.files = files;

  function restore(d: Draft) {
    setBody(d.body); setFiles(d.files.map(pick)); setPremium(d.premium); setPrice(d.price); setErr(d.error);
  }
  useEffect(() => {
    const box = now.current;
    box.mounted = true;
    if (unsent) { const d = unsent; unsent = null; restore(d); }
    return () => { box.mounted = false; letGo(box.files); };
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const draft: Draft = { body, files: files.map((p) => p.file), premium, price, error: "" };
    // Empty the box now. The files themselves are kept by the draft; only their on-screen previews are let go.
    letGo(files);
    setBody(""); setFiles([]); setPremium(false); setErr(null);
    const n = draft.files.length;
    const line = activity.start(n ? "Uploading your post" : "Posting");
    void (async () => {
      try {
        const media = [];
        for (const [i, f] of draft.files.entries()) {
          if (n > 1) line.update(`Uploading ${i + 1} of ${n}`);
          const s = await uploadFile(api, f, "post").catch((x: Error) => {
            throw new Error(`Couldn't upload ${f.name}: ${x.message}. Photos must be JPG, PNG, WebP or GIF; videos MP4; up to 25 MB.`);
          });
          media.push({ path: s.path, bucket: s.bucket, mime: f.type, size: f.size });
        }
        if (n) line.update("Posting");
        const post = await api<Post>("/api/posts", { body: { body: draft.body, media, ...(draft.premium ? { premium: { price: draft.price } } : {}) } });
        line.done("Posted");
        onPosted(post);
      } catch (x) {
        draft.error = (x as Error).message || "Your post did not go out. Try again.";
        // Back in the box if it is open and free. Otherwise kept for the next time it is.
        // The reason is shown as the app's usual error pop-up, so the line is not needed as well.
        if (now.current.mounted && now.current.empty) { line.remove(); restore(draft); }
        else { unsent = draft; line.fail("Your post didn't go out. It is kept for you in the post box."); }
      }
    })();
  }

  function remove(id: string) {
    letGo(files.filter((p) => p.id === id));
    setFiles(files.filter((p) => p.id !== id));
  }

  return (
    <form id="compose" onSubmit={submit} className="mx-4 mb-4 scroll-mt-24 rounded-[1.75rem] bg-white p-4 ring-1 ring-line md:mx-6 md:p-5" aria-label="New post">
      <label htmlFor="post-body" className="sr-only">What's happening</label>
      <textarea id="post-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={2}
        placeholder="What's new?" className="field min-h-16 resize-y border-transparent bg-cloud py-3 text-base" />
      {files.length > 0 && (
        <ul className={`mt-2 grid gap-2 ${files.length === 1 ? "grid-cols-1" : "grid-cols-2"} ${files.length > 2 ? "sm:grid-cols-4" : ""}`} aria-label="Chosen files" data-composer-previews>
          {files.map((p) => {
            const kind = p.url ? previewKind(p.file.type) : "file";
            return (
              <li key={p.id} data-preview={kind} className={`relative overflow-hidden rounded-2xl bg-cloud ring-1 ring-line ${files.length === 1 && kind !== "file" ? "" : "aspect-square"}`}>
                {kind === "image" && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url!} alt={`Preview of ${p.file.name}`} className={files.length === 1 ? "max-h-80 w-full object-contain" : "size-full object-cover"} />
                )}
                {kind === "video" && <video src={p.url!} muted playsInline preload="metadata" controls={files.length === 1} aria-label={`Preview of ${p.file.name}`} className={files.length === 1 ? "max-h-80 w-full bg-night" : "size-full bg-night object-cover"} />}
                {kind === "file" && (
                  <span className="flex size-full flex-col items-center justify-center gap-1.5 p-3 text-center">
                    <FileText size={26} aria-hidden className="text-slate" />
                    <span className="line-clamp-2 break-all text-sm font-semibold">{p.file.name}</span>
                  </span>
                )}
                <button type="button" aria-label={`Remove ${p.file.name}`} onClick={() => remove(p.id)} className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-full bg-night/75 text-white backdrop-blur hover:bg-night"><X size={16} aria-hidden /></button>
              </li>
            );
          })}
        </ul>
      )}
      {premium && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-cloud p-3 ring-1 ring-line">
          <span className="grad grid size-8 shrink-0 place-items-center rounded-xl"><Gem size={16} aria-hidden /></span>
          <label htmlFor="price" className="text-sm font-semibold">Your price</label>
          <span className="relative w-28">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate">$</span>
            <input id="price" className="field tabular" style={{ paddingLeft: "1.6rem" }} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))} aria-describedby="price-hint" />
          </span>
          <p id="price-hint" className="w-full text-sm text-slate sm:w-auto sm:flex-1">Everyone can see the post. People can buy it to own it.</p>
        </div>
      )}
      <ActionError error={err} onClose={() => setErr(null)} />
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,application/pdf,application/zip" multiple hidden
            onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? []).slice(0, MAX_FILES - files.length).map(pick)]); e.target.value = ""; }} />
          <button type="button" className="btn-ghost px-3" onClick={() => input.current?.click()} disabled={files.length >= MAX_FILES}><ImagePlus size={18} aria-hidden /> <span className="hidden sm:inline">Photo</span></button>
          <button type="button" className={`btn-ghost px-3 ${premium ? "bg-cobalt-soft" : ""}`} aria-pressed={premium} onClick={() => setPremium(!premium)}><Gem size={18} aria-hidden /> Sell</button>
        </div>
        <button className="btn-primary" disabled={(!body.trim() && !files.length) || (premium && !(Number(price) > 0))}>Post</button>
      </div>
    </form>
  );
}
