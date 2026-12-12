"use client";

import { useRef, useState } from "react";
import { Logo } from "@/components/Logo";

/**
 * The Senda film, played in place on the page.
 *
 * Until someone presses play, nothing of the film is downloaded: the thumbnail
 * is drawn with the page's own styles, and the <video> element is only created
 * on the first press. It never starts by itself. The browser's own controls
 * give pause, volume and full screen.
 */
export function VideoShowcase({ src, duration, title }: { src: string; duration: string; title: string }) {
  const [playing, setPlaying] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  return (
    <div className="video-frame relative aspect-video w-full overflow-hidden rounded-[clamp(1.1rem,2.4vw,1.9rem)] bg-night">
      {playing ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video ref={video} className="absolute inset-0 size-full bg-black" src={src} controls playsInline autoPlay preload="auto" aria-label={title} />
      ) : (
        <button type="button" onClick={() => setPlaying(true)} aria-label={`Play ${title}`} className="video-poster group absolute inset-0 size-full text-left text-white">
          <span aria-hidden className="video-dots" />
          <span className="absolute left-[5%] top-[7%] flex items-center gap-2.5 font-display text-[clamp(15px,2vw,22px)] font-bold"><span className="inline-flex rounded-[9px] ring-1 ring-white/20"><Logo size={34} /></span> Senda</span>
          <span className="absolute bottom-[9%] left-[5%] right-[26%]">
            <span className="hidden text-[clamp(11px,1.2vw,14px)] font-extrabold uppercase tracking-[0.1em] text-[#7CE8CF] sm:block">The film</span>
            <span className="mt-[0.3em] block font-display text-[clamp(20px,4.4vw,56px)] font-bold leading-[1.02] tracking-[-0.03em]">Send money.<br />Share moments.</span>
          </span>
          <span className="tabular absolute bottom-[9%] right-[5%] rounded-full bg-white/15 px-3 py-1 text-[clamp(12px,1.2vw,15px)] font-bold">{duration}</span>
          <span aria-hidden className="video-play absolute left-1/2 top-[40%] grid aspect-square w-[clamp(64px,9vw,104px)] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full sm:top-1/2">
            <svg viewBox="0 0 24 24" className="ml-[8%] w-[36%]"><path d="M6 3.5v17a1 1 0 0 0 1.5.86l14-8.5a1 1 0 0 0 0-1.72l-14-8.5A1 1 0 0 0 6 3.5z" fill="#0A1120" /></svg>
          </span>
        </button>
      )}
    </div>
  );
}
