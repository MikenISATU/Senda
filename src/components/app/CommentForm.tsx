"use client";

import { useRef, useState } from "react";

/**
 * The box for writing a comment.
 * One comment is sent at a time: while one is on its way, a second Enter or a second
 * click on Reply does nothing, so the same comment cannot be posted twice.
 * The box empties the moment the comment is sent, so the next one can be written straight away.
 * If the comment is not posted, the words are put back.
 */
export function CommentForm({ onSend, onError }: { onSend: (body: string) => Promise<void>; onError: (message: string) => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  // State alone is too slow for two submits in the same moment, so the lock is also kept here.
  const sending = useRef(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text || sending.current) return;
    sending.current = true;
    setBusy(true);
    setBody("");
    try {
      await onSend(text);
    } catch (x) {
      // Give the words back, unless the person has already started writing something else.
      setBody((now) => now || text);
      onError((x as Error).message || "Your comment was not posted. Try again.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="flex gap-2 border-b border-line px-4 py-3 md:px-6" onSubmit={submit} aria-busy={busy}>
      <label htmlFor="c" className="sr-only">Write a comment</label>
      <input id="c" className="field" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a comment" maxLength={1000} />
      <button className="btn-primary" disabled={busy || !body.trim()}>{busy ? "Sending" : "Reply"}</button>
    </form>
  );
}
