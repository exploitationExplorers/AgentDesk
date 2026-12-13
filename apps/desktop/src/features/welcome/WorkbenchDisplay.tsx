import { useRef, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { WelcomeCopy } from "./WelcomePage";
import { modules, type ModuleName } from "./tour";
import chassis from "./previews/macbook.webp";

const shots = import.meta.glob<string>("./previews/screens/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const focusPoints: Record<ModuleName, [number, number]> = {
  dashboard: [47, 42],
  inbox: [43, 29],
  collaboration: [75, 78],
  bot: [55, 87],
  code: [64, 47],
  sessions: [36, 18],
  projects: [38, 36],
  deploy: [56, 36],
  workflow: [57, 47],
  automations: [49, 29],
  feed: [44, 39],
  learning: [57, 47],
  skills: [39, 33],
  disk: [62, 44],
  settings: [49, 29],
  graph: [65, 48],
};
// Sidebar offsets in the source captures, before the perspective projection.
const rows = [
  140.75, 176.75, 212.75, 248.75, 284.75, 320.75, 388.5, 424.5, 460.5, 496.5, 564.25, 600.25,
  636.25, 672.25, 807,
];
const paths = [
  ["M408 295 C425 295 420 388 437 388", "#32cdff"],
  ["M408 356 C425 356 420 412 437 412", "#bf93ff"],
  ["M408 417 C423 417 421 435 437 435", "#47ffc7"],
  ["M661 423 C679 423 671 289 690 289", "#32cdff"],
  ["M661 455 C680 455 671 386 690 386", "#47ffc7"],
];

export function WorkbenchDisplay({
  name,
  locale,
  copy,
  onSelect,
  onZoom,
  visible,
}: {
  name: ModuleName;
  locale: string;
  copy: WelcomeCopy;
  onSelect: (name: ModuleName) => void;
  onZoom: (open: boolean) => void;
  visible: boolean;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [world, setWorld] = useState<HTMLElement | null>(null);
  const src = shots[`./previews/screens/${locale}-${name}.webp`];
  const alt = copy.modules[modules.indexOf(name)];
  const selected = modules.indexOf(name === "graph" ? "code" : name);
  const [left, top] = focusPoints[name];
  useEffect(() => setWorld(viewer.current!.closest<HTMLElement>(".world")), []);
  useEffect(() => {
    if (!visible || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const origin = { left: "12.8%", top: `${3.7 + (rows[selected]! + 17) * 0.107}%` };
    const animation = cursor.current!.animate(
      [
        origin,
        { ...origin, transform: "scale(.7)", offset: 0.1 },
        {
          left: `${left * 0.59}%`,
          top: `${Math.max(7, top - 11)}%`,
          transform: "scale(1)",
          offset: 0.58,
        },
        { left: `${left}%`, top: `${top}%`, offset: 0.87 },
        { transform: "scale(.68)", offset: 0.93 },
        { transform: "scale(1)" },
      ],
      { duration: 1760, easing: "ease-in-out" },
    );
    return () => animation.cancel();
  }, [selected, left, top, visible]);
  function open() {
    onZoom(true);
    viewer.current?.showModal();
  }
  const inspect = (
    <button className="inspect" hidden={!visible} onClick={open}>
      {copy.zoom}
    </button>
  );
  return (
    <>
      <div className="mac" inert={!visible}>
        <img className="chassis" src={chassis} alt="" />
        <div className="screen">
          <div className={`content ${name === "graph" ? "show-execution" : ""}`}>
            <img aria-hidden={!visible} alt={visible ? alt : ""} data-shot={name} src={src} />
            <button className="enlarge" aria-label={copy.zoom} onClick={open} />
            <svg className="execution" viewBox="0 0 920 575" aria-hidden="true">
              {paths.map(([d, color], i) => (
                <path
                  key={d}
                  d={d}
                  pathLength="100"
                  style={{ color, animationDelay: `${-i * 0.43}s` }}
                />
              ))}
            </svg>
            {rows.map((offset, index) => (
              <button
                key={offset}
                data-module={modules[index]}
                style={{ top: `${(100 * offset) / 900}%` }}
                title={copy.modules[index]}
                aria-label={copy.modules[index]}
                aria-pressed={index === selected}
                onClick={() => onSelect(modules[index]!)}
              />
            ))}
          </div>
          <div
            aria-hidden={!visible}
            ref={cursor}
            className="cursor"
            style={{ left: `${left}%`, top: `${top}%` }}
          >
            <svg viewBox="0 0 27 33">
              <path d="M2 2L24 19L14 20L10 30Z" stroke="white" strokeWidth="2" fill="#11182a" />
            </svg>
          </div>
        </div>
      </div>
      {world && createPortal(inspect, world)}
      <dialog
        className="viewer"
        aria-label={copy.zoom}
        ref={viewer}
        onClose={() => onZoom(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) viewer.current?.close();
        }}
      >
        <div className="viewerTools">
          <select
            value={name}
            aria-label={copy.browse}
            onChange={(event) => onSelect(modules[event.target.selectedIndex]!)}
          >
            {modules.map((item, index) => (
              <option key={item} value={item}>
                {copy.modules[index]}
              </option>
            ))}
          </select>
          <button aria-label={copy.close} onClick={() => viewer.current?.close()}>
            <X />
          </button>
        </div>
        <div className="viewport">
          <img src={src} alt={alt} />
        </div>
      </dialog>
    </>
  );
}
