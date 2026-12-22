import lightImage from "../assets/theme/light-mode.png";
import darkImage from "../assets/theme/dark-mode.png";
import { setTheme, useTheme } from "../lib/theme";
import { tr } from "../lib/i18n";

/**
 * One switch for the colour theme. It shows the image of the theme in use; clicking it
 * cross-fades to the other image and switches the whole site.
 */
export default function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const theme = useTheme();
  const isLight = theme === "light";
  const label = isLight ? tr("Switch to dark mode") : tr("Switch to light mode");
  return (
    <button type="button" role="switch" aria-checked={isLight} aria-label={tr("Light mode")} title={label}
      className={`theme-toggle${compact ? " theme-toggle--compact" : ""} is-${theme}`}
      onClick={() => setTheme(isLight ? "dark" : "light")}>
      <img className="theme-toggle__image theme-toggle__image--dark" src={darkImage} alt="" width={156} height={70} draggable={false} />
      <img className="theme-toggle__image theme-toggle__image--light" src={lightImage} alt="" width={153} height={72} draggable={false} />
    </button>
  );
}
