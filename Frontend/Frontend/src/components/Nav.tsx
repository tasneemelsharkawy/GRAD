import { useEffect, useState } from "react";
import { Link, usePath } from "../lib/router";
import logo from "../assets/icons/logo.svg";
import { homeFor, useAuth } from "../lib/auth";
import ThemeToggle from "./ThemeToggle";

export const SECTIONS = [
  { id: "about", label: "About" },
  { id: "how-it-works", label: "How it works" },
  { id: "experiences", label: "Experiences" },
  { id: "faq", label: "FAQ" },
] as const;

export default function Nav() {
  const onLearnMore = usePath().startsWith("/learn-more");
  const { user } = useAuth();
  const [active, setActive] = useState<string>();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
      if (!onLearnMore) return setActive(undefined);
      // The active section is the last one whose top has passed the middle of the screen.
      let current: string = SECTIONS[0].id;
      for (const { id } of SECTIONS) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= window.innerHeight / 2) current = id;
      }
      setActive(current); // React skips the render when the value is unchanged.
    };
    onScroll();
    // The page is lazy-loaded: run again once its sections exist.
    const observer = new MutationObserver(onScroll);
    observer.observe(document.getElementById("main") ?? document.body, { childList: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [onLearnMore]);

  return (
    <header className={`nav${scrolled ? " nav--scrolled" : ""}`}>
      <div className="nav__inner">
        <Link className="brand" href="/">
          <img src={logo} width={50} height={42} alt="" />
          <span>MindWell</span>
        </Link>
        <nav className="nav__links" aria-label="Main">
          {SECTIONS.map(({ id, label }) => (
            <Link key={id} href={`/learn-more#${id}`} aria-current={active === id ? "location" : undefined}>
              {label}
            </Link>
          ))}
          <Link href="/support">Support</Link>
        </nav>
        <div className="nav__actions">
          <ThemeToggle />
          {user
            ? <Link className="button button--primary button--small" href={homeFor(user.role)}>Dashboard</Link>
            : <><Link className="button button--primary button--small" href="/sign-in">Sign In</Link><Link className="button button--ghost button--small nav__signup" href="/sign-up">Sign Up</Link></>}
        </div>
      </div>
    </header>
  );
}
