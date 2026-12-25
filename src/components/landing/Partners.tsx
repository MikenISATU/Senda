import { existsSync } from "node:fs";
import path from "node:path";
import { siStellar, siSupabase, siVercel } from "simple-icons";

/**
 * Partner strip that loops left to right.
 *
 * Logos: Stellar, Supabase and Vercel use their published marks from the
 * simple-icons package. For any partner, an official logo file placed at
 * public/partners/<slug>.svg (or .png, .webp) is shown instead, with no code
 * change. Partners without either are shown by name, never with a drawn stand-in.
 */
type Partner = { slug: string; name: string; note: string; icon?: { path: string }; word: string };

const ITEMS: Partner[] = [
  { slug: "stellar", name: "Stellar", note: "Network", icon: siStellar, word: "font-sans font-medium" },
  { slug: "supabase", name: "Supabase", note: "Database", icon: siSupabase, word: "font-sans font-medium" },
  { slug: "privy", name: "Privy", note: "Sign-in", word: "font-display font-bold" },
  { slug: "reflector", name: "Reflector", note: "Prices", word: "font-display font-bold" },
  { slug: "trustless-work", name: "Trustless Work", note: "Milestone payments", word: "font-display font-bold" },
  { slug: "vercel", name: "Vercel", note: "Hosting", icon: siVercel, word: "font-sans font-semibold" },
  { slug: "web3-iloilo", name: "Web3 Iloilo", note: "Community", word: "font-display font-bold" },
  { slug: "stellar-philippines", name: "Stellar Philippines", note: "Community", word: "font-display font-bold" },
  { slug: "web3-aklan", name: "Web3 Aklan", note: "Community", word: "font-display font-bold" },
  { slug: "web3-bacolod", name: "Web3 Bacolod", note: "Community", word: "font-display font-bold" },
];

/** Looked up once when the page is built. */
const FILES = new Map(
  ITEMS.map((p) => {
    const ext = ["svg", "png", "webp"].find((e) => existsSync(path.join(process.cwd(), "public", "partners", `${p.slug}.${e}`)));
    return [p.slug, ext ? `/partners/${p.slug}.${ext}` : null] as const;
  }),
);

function Brand({ p }: { p: Partner }) {
  const file = FILES.get(p.slug);
  // A supplied logo file usually carries the name already, so it is shown on its own.
  // eslint-disable-next-line @next/next/no-img-element
  if (file) return <img src={file} alt={p.name} loading="lazy" className="h-9 w-auto max-w-44 object-contain" />;
  return (
    <>
      {p.icon && <svg viewBox="0 0 24 24" className="size-7" fill="currentColor" aria-hidden><path d={p.icon.path} /></svg>}
      <span className={`text-[1.7rem] tracking-tight ${p.word}`}>{p.name}</span>
    </>
  );
}

function Row({ hidden }: { hidden?: boolean }) {
  return (
    <ul className="flex shrink-0 items-center" aria-hidden={hidden || undefined}>
      {[...ITEMS, ...ITEMS].map((p, i) => (
        <li key={i} className="flex shrink-0 items-center gap-3 px-10 text-slate md:px-14">
          <Brand p={p} />
          <span className="text-sm">{p.note}</span>
        </li>
      ))}
    </ul>
  );
}

export function Partners() {
  return (
    <div className="marquee relative overflow-hidden py-6 [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]">
      <div className="marquee-track flex w-max">
        <Row />
        <Row hidden />
      </div>
    </div>
  );
}
