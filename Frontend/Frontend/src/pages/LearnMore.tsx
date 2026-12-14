import { useEffect, type ReactNode } from "react";
import Experience from "../three/Experience";
import { pulseLotus } from "../three/signals";
import "../styles/learn-more.css";

type Card = { title: string; body: string };

const ABOUT: Card[] = [
  { title: "Everyday skills", body: "Practice calming and reflection exercises at your own pace." },
  { title: "Your privacy", body: "Your sessions and mood history stay yours, and you choose what to share." },
  { title: "Made for you", body: "Short, guided sessions that fit around your day, on phone or VR." },
];

const FEATURES: Card[] = [
  { title: "Immersive VR Experiences", body: "Step into calm, guided scenes built for emotional practice." },
  { title: "Adaptive Support", body: "Gentle prompts adjust to how you are feeling each day." },
  { title: "Track Your Progress", body: "See your mood calendar and notice patterns build over time." },
];

const RESOURCES: Card[] = [
  { title: "Breathing guides", body: "Short exercises to settle your body before a hard conversation." },
  { title: "Mood journal prompts", body: "Simple questions that help you name what you feel." },
  { title: "Caregiver guides", body: "Practical ways to support someone who is working through a difficult time." },
];

// The design shows the questions only; please review these draft answers.
const FAQ = [
  { q: "Do I need a VR headset to use AERIA?", a: "No. Short, guided sessions fit around your day, on phone or VR." },
  { q: "Can I use AERIA on my phone?", a: "Yes. Guided sessions work on your phone as well as in VR." },
  { q: "Is my mood history private?", a: "Your sessions and mood history stay yours, and you choose what to share." },
  { q: "How do I get started?", a: "Select Get Started, create your account, and verify your email address before signing in." },
];

function Section({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section id={id} className={`section section--${id}`} aria-labelledby={`${id}-title`}>
      {/* The design's "Head artwork · lotus" slot: the 3D lotus is positioned from this box. */}
      <div className="lotus-slot" data-lotus-slot aria-hidden="true" />
      <div className="section__content">{children}</div>
    </section>
  );
}

function Cards({ items, heading: Heading = "h3" }: { items: Card[]; heading?: "h2" | "h3" }) {
  return (
    <ul className="cards">
      {items.map(({ title, body }) => (
        <li key={title} className="card" onPointerEnter={() => pulseLotus(0.6)}>
          <Heading>{title}</Heading>
          <p>{body}</p>
        </li>
      ))}
    </ul>
  );
}

export default function LearnMore() {
  // The page is lazy-loaded, so the browser can't jump to #faq etc. by itself.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: "instant" });
  }, []);

  return (
    <Experience>
      <Section id="about">
        <h1 id="about-title" className="display">Built to help you feel <span className="accent">steady.</span></h1>
        <p className="lead">
          AERIA brings guided VR therapy and everyday emotional support into one calm space, so you can understand what you
          feel and practice what helps.
        </p>
        <Cards items={ABOUT} heading="h2" />
      </Section>

      <Section id="features">
        <h2 id="features-title" className="display">Everything in one <span className="accent">calm place.</span></h2>
        <p className="lead">Three ways AERIA supports you, both inside sessions and between them.</p>
        <Cards items={FEATURES} />
      </Section>

      <Section id="resources">
        <h2 id="resources-title" className="display">Tools for <span className="accent">every day.</span></h2>
        <p className="lead">Short reads and practices you can use anytime, with or without a session.</p>
        <Cards items={RESOURCES} />
      </Section>

      <Section id="faq">
        <h2 id="faq-title" className="display">Questions, <span className="accent">answered.</span></h2>
        <div className="faq">
          {FAQ.map(({ q, a }) => (
            <details key={q} onToggle={(event) => event.currentTarget.open && pulseLotus(1)}>
              <summary>{q}<span aria-hidden="true">+</span></summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </Section>
    </Experience>
  );
}
