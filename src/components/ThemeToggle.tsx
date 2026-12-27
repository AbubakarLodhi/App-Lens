import { useTheme } from "../context/ThemeContext";
import Icon from "./icons";

export default function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";

  return (
    <button
      type="button"
      className={`theme-toggle icon-btn ${className}`.trim()}
      onClick={toggleTheme}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      <span className={`theme-toggle-icon ${theme}`} key={theme}>
        <Icon name={theme === "dark" ? "moon" : "sun"} size={18} />
      </span>
    </button>
  );
}
