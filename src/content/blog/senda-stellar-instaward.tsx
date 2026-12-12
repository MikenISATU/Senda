import type { Article } from "./index";

/** The text of the article, one entry per paragraph. A "big" entry is set as a large standalone line. */
const PARAGRAPHS: (string | { big: string })[] = [
  "Back in November 2026, Senda was only an idea, with a bigger vision behind it.",
  "At that point in our startup journey, we were planning to pursue two different ideas. The more we worked on them, the more Senda stood out. It was the one we wanted to put first and turn into something real.",
  "So we put our energy into Senda. That decision led to a milestone I'm still proud of: winning first place.",
  "It was an encouraging sign that the idea made sense to people other than us. But I knew that winning was only the beginning. The next challenge was finding the right opportunities, resources and ecosystem to keep building.",
  "That's when I started looking into whether we could apply for funding through Stellar's Instawards program.",
  { big: "And here we are." },
  "I'm excited to share that Senda has been accepted into the Stellar Instawards program. It's another important step in our journey from an early-stage idea toward a real product.",
  "I also want to be clear about what that means. We've been accepted into the program. Any funding that follows is tied to an agreed project plan, so the real work starts now.",
  "For us, this is more than a milestone. It's a chance to keep developing Senda, to learn from the ecosystem, and to turn our vision into something meaningful.",
  "There's still a lot of work ahead, and we're excited about what's next.",
  "Thank you to everyone who has supported us from the beginning. We're just getting started.",
];

const SLUG = "senda-stellar-instaward";

export const article: Article = {
  slug: SLUG,
  title: "From a Startup Idea to First Place: Senda's Journey to Stellar",
  description: "Senda began in November 2026 as one of two ideas. Founder Miles on choosing it, winning first place, and being accepted into the Stellar Instawards program.",
  seoTitle: "Senda's Journey to Stellar Instawards: A Founder's Story",
  seoDescription: "How Senda went from one of two startup ideas to first place, and what being accepted into the Stellar Instawards program means for what we build next.",
  category: "Company milestones",
  date: "2026-12-12",
  author: { name: "Miles", role: "Founder of Senda", initials: "MN" },
  cover: {
    png: `/blog/${SLUG}/cover.png`,
    webp: `/blog/${SLUG}/cover.webp`,
    width: 1200,
    height: 630,
    alt: "A line runs from the idea, through first place, to a marker labelled Stellar Instawards, accepted. The Senda logo sits at the top left.",
  },
  text: PARAGRAPHS.map((p) => (typeof p === "string" ? p : p.big)).join(" "),
  Body: () => (
    <>
      {PARAGRAPHS.map((p, i) =>
        typeof p === "string" ? <p key={i}>{p}</p> : <p key={i} className="article-big">{p.big}</p>,
      )}
      <p className="article-sign"><b>Miles</b>Founder, Senda</p>
    </>
  ),
};
