import { useEffect, type ReactNode } from "react";
import Experience from "../three/Experience";
import { pulseLotus } from "../three/signals";
import { Link } from "../lib/router";
import { useApi } from "../lib/api";
import type { Scene } from "../lib/api";
import "../styles/learn-more.css";

type Card = { title: string; body: string };

const ABOUT: Card[] = [
  { title: "Guided by your therapist", body: "Every session is planned, supervised and adjusted by a licensed therapist. MindWell is not a self-help or diagnosis tool." },
  { title: "Your privacy", body: "Therapists see your data only after you accept their request, and you can remove their access at any time." },
  { title: "Gradual exposure", body: "Your therapist starts the scene at a level you can handle and changes it only when you're ready." },
];

const STEPS: Card[] = [
  { title: "1. Connect with your therapist", body: "Create an account and share your patient code. Your therapist sends a request, and you decide whether to accept it." },
  { title: "2. Your therapist plans the session", body: "They choose a VR scene and its starting settings, such as how close you stand to the water or how high up you are." },
  { title: "3. A guided VR session", body: "You wear a VR headset while your therapist guides you. You can pause or stop at any time." },
  { title: "4. Review together", body: "Your therapist records how the session went and can share a summary with you in your dashboard." },
];

const FAQ = [
  { q: "Does MindWell diagnose or treat me on its own?", a: "No. MindWell supports sessions that a licensed therapist plans and guides. It doesn't diagnose, and it isn't a replacement for professional care." },
  { q: "Do I need my own VR headset?", a: "Sessions take place with your therapist, who provides the setup. Ask your therapist how they run VR sessions." },
  { q: "Who can see my information?", a: "Only therapists whose access request you accepted. You choose whether they also see your profile details, and you can remove access at any time." },
  { q: "Is MindWell for emergencies?", a: "No. If you are in crisis or in danger, contact your local emergency number or a crisis line right away." },
  { q: "How do I get started?", a: "Select Get Started, create your account, verify your email address, and share your patient code with your therapist." },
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

function Experiences() {
  const { data, error, loading } = useApi<{ scenes: Scene[] }>("/scenes");
  if (loading) return <p className="lead" role="status">Loading experiences…</p>;
  if (error || !data) return <p className="lead">The list of experiences couldn't be loaded right now.</p>;
  return <Cards items={data.scenes.map((s) => ({ title: s.name, body: `${s.summary} ${s.therapeuticPurpose}` }))} />;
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
          MindWell connects patients and therapists for guided virtual-reality exposure sessions. Your therapist manages
          the sessions and the scene; MindWell keeps your information organised and private.
        </p>
        <Cards items={ABOUT} heading="h2" />
      </Section>

      <Section id="how-it-works">
        <h2 id="how-it-works-title" className="display">How it <span className="accent">works.</span></h2>
        <p className="lead">Four steps, always with your therapist.</p>
        <Cards items={STEPS} />
      </Section>

      <Section id="experiences">
        <h2 id="experiences-title" className="display">Available <span className="accent">experiences.</span></h2>
        <p className="lead">VR scenes your therapist can choose from today. More will be added over time.</p>
        <Experiences />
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
        <p className="lead">Still have a question? <Link href="/support">Contact us</Link>.</p>
      </Section>
    </Experience>
  );
}
