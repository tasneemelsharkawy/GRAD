/** The nebula, glows and light streaks shared by every public screen in the design. */
import { FlowerPetals } from "./Atmosphere";
export default function Background() {
  return (
    <div className="backdrop" aria-hidden="true">
      <FlowerPetals />
      <i className="glow glow--center" />
      <i className="glow glow--upper" />
      <i className="glow glow--left" />
      <i className="glow glow--lower" />
      <i className="glow glow--core" />
      <i className="streak streak--left" />
      <i className="streak streak--center" />
      <i className="streak streak--right" />
      <i className="vignette" />
    </div>
  );
}
