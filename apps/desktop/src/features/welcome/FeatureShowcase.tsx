import remoteSetupGuide from "../../../../../deploy/cloud/README.md?url";
import { WelcomeLink } from "./WelcomeLink";
import { ArrowUpRight, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { DeskScene, frameCamera } from "./DeskScene";
import { deskFrame, phoneIndex, scenes, tourPoints, type DeskJump } from "./showcase-scenes";
import { TourPoints } from "./TourPoints";
import collaborationVideo from "./previews/collaboration.mp4";
import "./desk-scene.css";

const mobileGuide = "https://github.com/exploitationExplorers/AgentDesk/tree/main/apps/mobile";
const knowledgeGuide =
  "https://github.com/exploitationExplorers/AgentDesk/blob/main/deploy/team/README.md#共享知识";

const tourMedia = matchMedia(
  "(min-width: 901px) and (min-height: 620px) and (prefers-reduced-motion: no-preference)",
);
function subscribeTour(callback: () => void) {
  tourMedia.addEventListener("change", callback);
  return () => tourMedia.removeEventListener("change", callback);
}

export function FeatureShowcase() {
  const { t } = useTranslation("welcome");
  const tour = useSyncExternalStore(subscribeTour, () => tourMedia.matches);
  const [index, setIndex] = useState(0);
  const [settled, setSettled] = useState(true);
  const [inView, setInView] = useState(false);
  const [demoPaused, setDemoPaused] = useState(false);
  const [showRecording, setShowRecording] = useState(false);
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const visitChapter = useRef<(next: number) => void>(undefined);
  useEffect(() => {
    const element = section.current;
    const camera = stage.current;
    const root = element?.closest<HTMLElement>("[data-welcome-scroll]");
    if (!tour || !element || !camera || !root) return;
    const captions = Array.from(camera.querySelectorAll<HTMLElement>(".tour-caption"));
    const chapterTrack = element.querySelector<HTMLElement>(".tour-chapters");
    if (!chapterTrack) return;
    let frame = 0;
    let sectionTop = 0;
    let chapterHeight = 1;
    let last = -1;
    let jump: DeskJump | undefined;
    let queued: number | undefined;
    let scroll: { top: number; target: number; start: number; duration: number } | undefined;

    const position = () => (root.scrollTop - sectionTop) / chapterHeight;
    const visit = (next: number) => {
      if (scroll && jump) {
        queued = next;
        return;
      }
      const current = position();
      const from = Math.round(current);
      const atChapter = Math.abs(current - from) < 0.035;
      // The first chapter is already framed while the stage is entering the viewport.
      const onFirstChapter = from === 0 && current <= 0;
      jump =
        (atChapter || onFirstChapter) &&
        Math.abs(next - from) > 1 &&
        from !== phoneIndex &&
        next !== phoneIndex &&
        from >= 0 &&
        from < scenes.length
          ? { from: Math.min(from, next), to: Math.max(from, next) }
          : undefined;
      scroll = {
        top: root.scrollTop,
        target: sectionTop + next * chapterHeight,
        start: performance.now(),
        duration: jump ? 960 : 710,
      };
      last = -1;
      schedule();
    };
    const update = (now: number) => {
      frame = 0;
      let finished = false;
      if (scroll) {
        const elapsed = Math.min(1, (now - scroll.start) / scroll.duration);
        const ease = elapsed * elapsed * (3 - 2 * elapsed);
        root.scrollTo({
          top: scroll.top + (scroll.target - scroll.top) * ease,
          behavior: "instant",
        });
        finished = elapsed === 1;
        if (finished) scroll = undefined;
        else schedule();
      }
      const raw = position();
      const rounded = Math.round(raw);
      const progress = Math.max(
        0,
        Math.min(scenes.length - 1, Math.abs(raw - rounded) * chapterHeight < 1 ? rounded : raw),
      );
      if (jump && !scroll && (progress <= jump.from || progress >= jump.to)) jump = undefined;
      if (last !== progress || finished) {
        last = progress;
        const view = deskFrame(progress, jump);
        frameCamera(camera, progress, view, jump);
        const active = view.phase < 0.5 ? view.from : view.to;
        setSettled(Math.min(view.phase, 1 - view.phase) < 0.14);
        for (const [i, caption] of captions.entries()) {
          const offset = i === view.from ? -view.phase : i === view.to ? 1 - view.phase : 1;
          const fade = Math.max(0, Math.min(1, (Math.abs(offset) - 0.04) / 0.39));
          const away = fade * fade * (3 - 2 * fade);
          caption.style.opacity = String(1 - away);
          caption.style.visibility = away === 1 ? "hidden" : "visible";
          caption.style.transform = `translate3d(${(i % 2 ? 1 : -1) * away * 24}px, ${Math.sign(offset) * away * 7}vh, 0)`;
          caption.inert = i !== active || away > 0.95;
        }
        setIndex(active);
      }
      if (finished && queued !== undefined) {
        const next = queued;
        queued = undefined;
        visit(next);
      }
    };
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    const measure = () => {
      sectionTop =
        element.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
      chapterHeight = chapterTrack.getBoundingClientRect().height / scenes.length;
      last = -1;
      schedule();
    };
    const interrupt = () => {
      scroll = undefined;
      queued = undefined;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(chapterTrack);
    visitChapter.current = visit;
    const visibility = new IntersectionObserver(
      ([entry]) => setInView((entry?.intersectionRatio ?? 0) >= 0.65),
      {
        root,
        threshold: 0.65,
      },
    );
    visibility.observe(camera);
    root.addEventListener("scroll", schedule, { passive: true });
    root.addEventListener("wheel", interrupt, { passive: true });
    root.addEventListener("touchstart", interrupt, { passive: true });
    measure();
    return () => {
      visitChapter.current = undefined;
      observer.disconnect();
      visibility.disconnect();
      root.removeEventListener("scroll", schedule);
      root.removeEventListener("wheel", interrupt);
      root.removeEventListener("touchstart", interrupt);
      cancelAnimationFrame(frame);
    };
  }, [tour]);

  function visit(next: number) {
    if (!tour) {
      setIndex(next);
      setShowRecording(false);
      section.current?.querySelector(".tour-static-preview")?.scrollIntoView({
        block: "nearest",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
      return;
    }
    visitChapter.current?.(next);
  }
  const selected = scenes[index]!;
  const directory = (
    <nav className="tour-directory" aria-label="探索工作台目录">
      {scenes.map((scene, i) => (
        <button
          type="button"
          key={scene.title}
          aria-current={i === index ? "step" : undefined}
          onClick={() => visit(i)}
        >
          <scene.icon aria-hidden size={16} />
          <span>{scene.title}</span>
        </button>
      ))}
    </nav>
  );
  const chapter = (scene: (typeof scenes)[number], active = false) => {
    const points = tourPoints[scene.kind];
    return (
      <div className="tour-copy" style={{ "--tint": scene.tint } as CSSProperties}>
        <div className="tour-label">
          <scene.icon size={17} aria-hidden />
          {scene.title}
        </div>
        <h3>
          {scene.headline[0]}
          <br />
          {scene.headline[1]}
        </h3>
        <p>{t(`sceneDescription.${scene.kind}`)}</p>
        {tour && points && (
          <TourPoints kind={scene.kind} points={points} active={active && settled && inView} />
        )}
        {tour && scene.kind === "collaboration" && (
          <div className="tour-recording">
            <button type="button" onClick={() => setDemoPaused((value) => !value)}>
              {demoPaused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
              {demoPaused ? "继续播放" : "暂停演示"}
            </button>
            <a href={collaborationVideo} target="_blank" rel="noreferrer">
              <Play size={14} aria-hidden /> 播放协作录屏
            </a>
            <small>演示任务 · 登录状态恢复</small>
          </div>
        )}
        <div className="tour-links">
          {scene.kind === "phone" && (
            <>
              <a href={mobileGuide} target="_blank" rel="noreferrer">
                {t("guides.mobile")}
                <ArrowUpRight size={15} aria-hidden />
              </a>
              <a href={remoteSetupGuide} target="_blank" rel="noreferrer">
                {t("guides.remote")}
                <ArrowUpRight size={15} aria-hidden />
              </a>
            </>
          )}
          {scene.kind === "board" && (
            <a href={knowledgeGuide} target="_blank" rel="noreferrer">
              {t("guides.knowledge")}
              <ArrowUpRight size={15} aria-hidden />
            </a>
          )}
          {scene.links.map(([label, to]) => (
            <WelcomeLink key={to} to={to}>
              {label}
              <ArrowUpRight size={15} aria-hidden />
            </WelcomeLink>
          ))}
        </div>
      </div>
    );
  };
  return (
    <section id="cases" className="welcome-explorer" ref={section} aria-label="探索工作台">
      {tour ? (
        <>
          <div
            className="tour-stage"
            ref={stage}
            data-play-collaboration={
              selected.kind === "collaboration" && settled && inView && !demoPaused ? "" : undefined
            }
          >
            <DeskScene />
            {scenes.map((scene, i) => (
              <article
                className="tour-caption"
                key={scene.kind}
                data-side={i % 2 ? "right" : "left"}
              >
                {chapter(scene, index === i)}
              </article>
            ))}
            <div className="tour-bar">
              <h2>探索工作台</h2>
              {directory}
            </div>
          </div>
          <div className="tour-chapters" aria-hidden="true">
            {scenes.map((scene) => (
              <div className="tour-chapter" key={scene.title} />
            ))}
          </div>
        </>
      ) : (
        <div className="tour-static">
          <h2>探索工作台</h2>
          {directory}
          <div className="tour-static-preview">
            {selected.kind === "collaboration" && showRecording ? (
              <video
                aria-label="Agent 协作任务录屏"
                src={collaborationVideo}
                poster={selected.image}
                controls
                playsInline
                autoPlay
                muted
              />
            ) : (
              <>
                <img
                  className={selected.kind === "phone" ? "static-phone" : undefined}
                  src={selected.image}
                  alt={selected.caption}
                  width="1200"
                  height="750"
                  loading="lazy"
                />
                {selected.kind === "collaboration" && (
                  <button type="button" onClick={() => setShowRecording(true)}>
                    <Play size={14} aria-hidden /> 播放协作录屏
                  </button>
                )}
              </>
            )}
          </div>
          {chapter(selected)}
        </div>
      )}
    </section>
  );
}
