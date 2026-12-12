"use client";

import { useEffect, useRef } from "react";

/**
 * The picture beside "Money, made social": a slowly turning group of people
 * with small payments travelling between them. Drawn on a plain 2D canvas with
 * a little maths for depth, so it needs no library and costs almost nothing to load.
 *
 * It is decorative (hidden from screen readers), never blocks scrolling, draws
 * only while it is on screen and the tab is visible, and holds still as one
 * picture for people who ask for less motion.
 */
const PEOPLE = ["you", "maria", "ana", "jo", "lena", "ben", "carlo", "mika", "paolo", "tess", "rico", "ivy", "sam"];
const COLOURS = ["#101B2D", "#4169F5", "#0B7A63", "#6C8CFF", "#2D4FD6", "#12A88A"];
const AMOUNTS = ["$12.50", "+$1.95", "$20", "+$2", "$5", "$50"];
const DISPLAY = '"Space Grotesk Variable", "Space Grotesk", sans-serif';
const BODY = '"Manrope Variable", "Manrope", sans-serif';

type Node = { name: string; x: number; y: number; z: number; colour: string; pop: number };
type Pulse = { from: number; to: number; start: number; amount: string; landed?: boolean };

/** "you" sits in the middle; everyone else is spread evenly over a flattened ball around it. */
function buildNodes(): Node[] {
  const others = PEOPLE.length - 1;
  return PEOPLE.map((name, i) => {
    if (i === 0) return { name, x: 0, y: 0, z: 0, colour: COLOURS[0], pop: 0 };
    const k = i - 1;
    const y = 1 - (k / (others - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const a = k * 2.39996;
    return { name, x: Math.cos(a) * r, y: y * 0.62, z: Math.sin(a) * r, colour: COLOURS[1 + (k % 5)], pop: 0 };
  });
}

/** Each person is linked to their two nearest neighbours, and every other one to "you". */
function buildEdges(nodes: Node[]): [number, number][] {
  const edges: [number, number][] = [];
  const has = (a: number, b: number) => edges.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
  nodes.forEach((n, i) => {
    if (i === 0) return;
    nodes
      .map((m, j) => [j, (n.x - m.x) ** 2 + (n.y - m.y) ** 2 + (n.z - m.z) ** 2] as const)
      .filter(([j]) => j !== i && j !== 0)
      .sort((p, q) => p[1] - q[1])
      .slice(0, 2)
      .forEach(([j]) => { if (!has(i, j)) edges.push([i, j]); });
    if (i % 2) edges.push([0, i]);
  });
  return edges;
}

export function AboutScene({ className = "" }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = box.current;
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!el || !cv || !ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const nodes = buildNodes();
    const edges = buildEdges(nodes);
    const ptr = { x: 0, y: 0, tx: 0, ty: 0, px: -999, py: -999 };
    let pulses: Pulse[] = [];
    let lastPulse = 0;
    let w = 0, h = 0, dpr = 1, shown = nodes.length;
    let raf = 0, onScreen = false, started = 0;

    const size = () => {
      const r = el.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = r.width; h = r.height;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      shown = w < 420 ? 9 : nodes.length; // fewer people on a phone, so it stays readable
    };

    const pill = (x: number, y: number, text: string, bg: string, fg: string) => {
      ctx.font = `700 12.5px ${BODY}`;
      const pw = ctx.measureText(text).width + 18;
      const cx = Math.max(pw / 2 + 4, Math.min(w - pw / 2 - 4, x));
      ctx.fillStyle = bg;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(cx - pw / 2, y - 12, pw, 24, 12); else ctx.rect(cx - pw / 2, y - 12, pw, 24);
      ctx.fill();
      ctx.fillStyle = fg; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(text, cx, y + 0.5);
    };

    const draw = (t: number) => {
      ptr.x += (ptr.tx - ptr.x) * 0.06; ptr.y += (ptr.ty - ptr.y) * 0.06;
      // How far the picture has travelled up the screen, 0 to 1. Scrolling turns the group a little.
      const r = el.getBoundingClientRect();
      const scrolled = Math.min(1, Math.max(0, (window.innerHeight - r.top) / (window.innerHeight + r.height)));
      const turn = (still ? 0.5 : t * 0.14) + ptr.x * 0.55 + scrolled * 1.2;
      const tilt = 0.32 + ptr.y * 0.22;
      const radius = Math.min(w, h * 1.35) * 0.36;
      const depth = 3.4;
      const ca = Math.cos(turn), sa = Math.sin(turn), ct = Math.cos(tilt), st = Math.sin(tilt);
      const P = nodes.map((n, i) => {
        const x = n.x * ca - n.z * sa, z0 = n.x * sa + n.z * ca;
        const y = n.y * ct - z0 * st, z = n.y * st + z0 * ct;
        const s = depth / (depth - z);
        return { i, sx: w / 2 + x * radius * s, sy: h / 2 + y * radius * s, s, z, on: i < shown };
      });

      // Who is under the cursor, if anyone.
      let hot = -1, best = 34 * 34;
      for (const p of P) { if (!p.on) continue; const d = (p.sx - ptr.px) ** 2 + (p.sy - ptr.py) ** 2; if (d < best) { best = d; hot = p.i; } }

      if (!still && t - lastPulse > 0.75) {
        lastPulse = t;
        const live = edges.filter(([a, b]) => a < shown && b < shown);
        const e = live[Math.floor(Math.random() * live.length)];
        const flip = Math.random() < 0.5;
        if (e) pulses.push({ from: flip ? e[0] : e[1], to: flip ? e[1] : e[0], start: t, amount: AMOUNTS[Math.floor(Math.random() * AMOUNTS.length)] });
      }
      pulses = pulses.filter((p) => t - p.start < 1.9);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      for (const [a, b] of edges) {
        const p = P[a], q = P[b];
        if (!p.on || !q.on) continue;
        const lit = hot === a || hot === b;
        ctx.strokeStyle = lit ? "rgba(65,105,245,.75)" : `rgba(65,105,245,${0.13 + 0.1 * ((p.s + q.s) / 2 - 0.8)})`;
        ctx.lineWidth = lit ? 2.2 : 1.4;
        ctx.beginPath(); ctx.moveTo(p.sx, p.sy); ctx.lineTo(q.sx, q.sy); ctx.stroke();
      }

      for (const p of [...P].filter((x) => x.on).sort((a, b) => a.z - b.z)) {
        const n = nodes[p.i], me = p.i === 0;
        const rr = (me ? 25 : 17) * p.s * (w < 420 ? 0.86 : 1) * (1 + n.pop * 0.25);
        n.pop *= 0.92;
        ctx.globalAlpha = Math.min(1, 0.45 + (p.s - 0.75) * 1.3);
        if (n.pop > 0.03) { ctx.strokeStyle = `rgba(36,203,168,${n.pop})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.sx, p.sy, rr + 8 + (1 - n.pop) * 16, 0, 7); ctx.stroke(); }
        if (me || hot === p.i) {
          const g = ctx.createLinearGradient(p.sx - rr, p.sy - rr, p.sx + rr, p.sy + rr);
          g.addColorStop(0, "#6C8CFF"); g.addColorStop(1, "#24CBA8");
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.sx, p.sy, rr + 4, 0, 7); ctx.fill();
          ctx.fillStyle = "#F5F7FC"; ctx.beginPath(); ctx.arc(p.sx, p.sy, rr + 1.5, 0, 7); ctx.fill();
        }
        ctx.fillStyle = n.colour; ctx.beginPath(); ctx.arc(p.sx, p.sy, rr, 0, 7); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.font = `700 ${Math.round(rr * 0.78)}px ${DISPLAY}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(n.name.slice(0, 2).toUpperCase(), p.sx, p.sy + 1);
        ctx.globalAlpha = 1;
      }

      for (const pl of pulses) {
        const k = Math.min(1, (t - pl.start) / 1.5);
        const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        const p = P[pl.from], q = P[pl.to];
        if (!p.on || !q.on) continue;
        if (k >= 1 && !pl.landed) { pl.landed = true; nodes[pl.to].pop = 1; }
        if (k < 1) {
          const x = p.sx + (q.sx - p.sx) * e, y = p.sy + (q.sy - p.sy) * e;
          ctx.fillStyle = "#24CBA8"; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill();
          pill(x, y - 20, pl.amount, "#DDF7F0", "#0B7A63");
        }
      }
      if (hot >= 0) pill(P[hot].sx, P[hot].sy + 22 * P[hot].s + 18, `@${nodes[hot].name}`, "#101B2D", "#fff");
      // The still picture shows one payment, so it reads the same without motion.
      if (still) pill((P[0].sx + P[1].sx) / 2, (P[0].sy + P[1].sy) / 2 - 16, "$12.50", "#DDF7F0", "#0B7A63");
    };

    const loop = (now: number) => {
      if (!started) started = now;
      draw((now - started) / 1000);
      raf = requestAnimationFrame(loop);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      if (still) { draw(0); return; }
      if (onScreen && !document.hidden) raf = requestAnimationFrame(loop);
    };

    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      ptr.tx = ((e.clientX - r.left) / r.width) * 2 - 1; ptr.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      ptr.px = e.clientX - r.left; ptr.py = e.clientY - r.top;
      if (still) draw(0);
    };
    const leave = () => { ptr.tx = 0; ptr.ty = 0; ptr.px = -999; ptr.py = -999; if (still) draw(0); };

    size();
    const io = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; run(); }, { rootMargin: "120px" });
    io.observe(el);
    const ro = new ResizeObserver(() => { size(); if (still) draw(0); });
    ro.observe(el);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerdown", move);
    el.addEventListener("pointerleave", leave);
    document.addEventListener("visibilitychange", run);
    // The site's fonts can arrive after the first frame; redraw the still picture once they do.
    document.fonts?.ready.then(() => { if (still) draw(0); }).catch(() => {});

    return () => {
      cancelAnimationFrame(raf); io.disconnect(); ro.disconnect();
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerdown", move); el.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);

  return (
    <div ref={box} aria-hidden className={`about-scene relative touch-pan-y ${className}`}>
      <canvas ref={canvas} className="absolute inset-0 block size-full" />
    </div>
  );
}
