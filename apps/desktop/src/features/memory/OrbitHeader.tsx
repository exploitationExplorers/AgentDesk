import { useContext, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MemoryFinish } from "../team/memory-finish";
import type { Finish } from "../team/memory-planet";

export interface OrbitHeaderProps {
  team: boolean;
  choose: (team: boolean) => void;
  setFinish: (finish: Finish) => void;
  title: string;
  personalLabel: string;
  teamLabel: string;
  children?: ReactNode;
}

export function OrbitHeader({
  team,
  choose,
  setFinish,
  title,
  personalLabel,
  teamLabel,
  children,
}: OrbitHeaderProps) {
  const { t } = useTranslation("team");
  const finish = useContext(MemoryFinish);
  return (
    <header className="orbit-head">
      <div className="orbit-brand">
        <Link to="/" aria-label={t("memoryAtlas.home")} title={t("memoryAtlas.home")}>
          <ArrowLeft size={17} />
        </Link>
        <h1>{title}</h1>
      </div>
      <div className="orbit-switch" role="group" aria-label={title}>
        <button type="button" aria-pressed={!team} onClick={() => choose(false)}>
          {personalLabel}
        </button>
        <button type="button" aria-pressed={team} onClick={() => choose(true)}>
          {teamLabel}
        </button>
      </div>
      <div className="orbit-slot">
        <div role="group" className="orbit-finishes" aria-label={t("memoryAtlas.finish")}>
          {(["silver", "paper", "porcelain"] as const).map((item) => (
            <button
              key={item}
              type="button"
              data-tone={item}
              aria-pressed={finish === item}
              title={t(`memoryAtlas.${item}`)}
              aria-label={t(`memoryAtlas.${item}`)}
              onClick={() => setFinish(item)}
            />
          ))}
        </div>
        {children}
      </div>
    </header>
  );
}
