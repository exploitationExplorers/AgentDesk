import { Button } from "@agentdesk/ui";
import { useTranslation } from "react-i18next";
import {
  Brain,
  Pause,
  Play,
  Focus,
  Orbit,
  RotateCcw,
  RotateCw,
  Tag,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

interface Props {
  brain: boolean;
  auto: boolean;
  paused: boolean;
  pause: () => void;
  reduced: boolean;
  labels: boolean;
  view: (brain: boolean) => void;
  zoom: (inward: boolean) => void;
  rotate: (right: boolean) => void;
  toggle: () => void;
  toggleLabels: () => void;
  reset: () => void;
}

export function MemoryViewControls(p: Props) {
  const { t } = useTranslation("team");
  const actions = [
    [ZoomOut, t("memoryGraph.zoomOut"), () => p.zoom(false)],
    [ZoomIn, t("memoryGraph.zoomIn"), () => p.zoom(true)],
    [RotateCcw, t("memoryGraph.rotateLeft"), () => p.rotate(false)],
    [RotateCw, t("memoryGraph.rotateRight"), () => p.rotate(true)],
    [Orbit, t("memoryGraph.autoOrbit"), p.toggle, p.auto && !p.reduced, p.reduced],
    [Tag, t("memoryAtlas.labels"), p.toggleLabels, p.labels],
    [
      p.paused ? Play : Pause,
      t(p.paused ? "memoryAtlas.play" : "memoryAtlas.pause"),
      p.pause,
      undefined,
      p.reduced,
    ],
    [Focus, t("memoryGraph.resetView"), p.reset],
  ] as const;
  return (
    <>
      <div className="atlas-mode" role="group" aria-label={t("memoryAtlas.nav")}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={!p.brain}
          onClick={() => p.view(false)}
        >
          <Orbit size={15} />
          {t("memoryGraph.galaxy")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={p.brain}
          onClick={() => p.view(true)}
        >
          <Brain size={15} />
          {t("memoryGraph.brain")}
        </Button>
      </div>
      <div role="group" aria-label={t("memoryGraph.navLabel")} className="atlas-controls">
        {actions.map(([Icon, label, click, pressed, disabled]) => (
          <Button
            key={label}
            variant="ghost"
            size="sm"
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={click}
          >
            <Icon size={15} />
          </Button>
        ))}
      </div>
    </>
  );
}
