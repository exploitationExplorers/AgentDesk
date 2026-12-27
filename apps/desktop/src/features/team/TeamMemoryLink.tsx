import { Orbit } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./team-memory-link.css";

export function TeamMemoryLink({ openMemory }: { openMemory: () => void }) {
  const { t } = useTranslation("team");
  const label = t("page.tabs.memory");
  return (
    <button
      type="button"
      className="memory-link"
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      onClick={openMemory}
    >
      <Orbit size={17} aria-hidden />
      <span className="rail-text">{label}</span>
    </button>
  );
}
