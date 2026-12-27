"use client";

import { useId, useRef, useState } from "react";

/**
 * The box for writing a comment.
 * One comment is sent at a time: while one is on its way, a second Enter or a second
 * click on Reply does nothing, so the same comment cannot be posted twice.
 * The box empties the moment the comment is sent, so the next one can be written straight away.
 * If the comment is not posted, the words are put back.
 *
 * The same box is used for a reply under a comment: `replyTo` names who is being answered,
 * `initial` can start the box with their @username, and `onCancel` adds a way to close it.
 */
export function CommentForm({ onSend, onError, replyTo, initial = "", onCancel }: {
  onSend: (body: string) => Promise<void>; onError: (message: string) => void; replyTo?: string | null; initial?: string; onCancel?: () => void;
}) {
  const [body, setBody] = useState(initial);
  const id = useId();
  const reply = replyTo !== undefined;
  const label = reply ? `Reply to ${replyTo ? `@${replyTo}` : "this comment"}` : "Write a comment";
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
    <form className={reply ? "mt-2 flex flex-wrap gap-2" : "flex gap-2 border-b border-line px-4 py-3 md:px-6"} onSubmit={submit} aria-busy={busy} data-comment-form={reply ? "reply" : "comment"}>
      <label htmlFor={id} className="sr-only">{label}</label>
      {/* Typing a reply is why the box was opened, so the cursor starts in it. */}
      <input id={id} className={`field min-w-0 flex-1 ${reply ? "basis-44" : ""}`} value={body} onChange={(e) => setBody(e.target.value)} placeholder={label} maxLength={1000} autoFocus={reply} />
      <button className="btn-primary" disabled={busy || !body.trim()}>{busy ? "Sending" : reply ? "Reply" : "Comment"}</button>
      {onCancel && <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>}
    </form>
  );
}
