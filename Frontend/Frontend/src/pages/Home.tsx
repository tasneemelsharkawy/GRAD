import { Link } from "../lib/router";
import Experience from "../three/Experience";
import arrow from "../assets/icons/arrow.svg";
import controller from "../assets/icons/controller.svg";
import heart from "../assets/icons/heart.svg";
import bars from "../assets/icons/bars.svg";
import "../styles/home.css";
import { tr } from "../lib/i18n";

const HIGHLIGHTS = [
  { icon: controller, width: 50, lines: ["Immersive", "VR Experiences"] },
  { icon: heart, width: 43, lines: ["Guided by", "Your Therapist"] },
  { icon: bars, width: 39, lines: ["Track Your", "Progress"] },
];

export default function Home() {
  return (
    <Experience variant="hero">
      <div className="home">
        <div className="home__hero">
          <div className="home__copy">
            <h1 className="display">{tr("A calmer mind,")}<br />a <span className="gradient-text">{tr("brighter")}</span>{" "}{tr("you.")}</h1>
            <p className="lead">{tr("Therapist-guided VR exposure sessions that help you face fears of water and heights, one calm step at a time.")}</p>
            <div className="home__actions">
              <Link className="button button--primary" href="/sign-up">{tr("Get Started")}{" "}<img src={arrow} width={16} height={15} alt="" />
              </Link>
              <Link className="button button--ghost" href="/learn-more">{tr("Learn More")}</Link>
            </div>
          </div>
          <div className="home__visual">
            <div className="home__lotus-slot" data-lotus-slot aria-hidden="true" />
          </div>
        </div>
        <ul className="home__highlights">
          {HIGHLIGHTS.map(({ icon, width, lines }) => (
            <li key={lines[0]}>
              <img src={icon} width={width} height={42} alt="" />
              <span>{tr(lines[0]!)}<br />{tr(lines[1]!)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Experience>
  );
}
