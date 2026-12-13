import { cameraPath, clamp, ease, finale, mix } from "./tour";
import type { buildCrew } from "./crew";

export function scrollToChapter(root: HTMLElement, chapter: number, immediate = false) {
  const top = (chapter * (root.scrollHeight - root.clientHeight)) / finale;
  root.scrollTo({
    top,
    behavior:
      immediate || matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  });
}

export function mountWelcomeMotion(
  root: HTMLElement,
  select: (chapter: number, destination: number) => void,
) {
  const controls = new AbortController();
  const { signal } = controls;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const portrait = matchMedia("(max-aspect-ratio: 1/1)");
  const sky = root.querySelector<HTMLElement>(".opening-sky")!;
  const clouds = sky.querySelector<HTMLElement>(".clouds")!;
  const orbit = sky.querySelector<HTMLElement>(".orbit")!;
  const mac = root.querySelector<HTMLElement>(".mac")!;
  const mobile = root.querySelector<HTMLElement>(".phone")!;
  const mates = root.querySelector<HTMLElement>(".mates")!;
  const sections = root.querySelectorAll<HTMLElement>("main section");
  const progress = root.querySelectorAll<HTMLElement>(".chapters button");
  let crew: ReturnType<typeof buildCrew> | undefined;
  let frameId = 0,
    settleTimer = 0,
    last = 0,
    position = 0,
    active = -1,
    dirty = true;
  function compose(p: number) {
    const compact = portrait.matches;
    const { index, center: x, sweep, opening, laptop, phone } = cameraPath(p, compact);
    sky.style.opacity = String(opening);
    sky.hidden = opening === 0;
    mates.hidden = !crew && opening === 0;
    if (opening > 0) {
      clouds.style.transform = `translate3d(${(x - 0.5) * 12}%,${(1 - opening) * 13}%,0)`;
      orbit.style.transform = `translate3d(${compact ? 0 : (x - 0.713) * 100}vw,-50%,0) rotate(${p * 24}deg) scale(${0.64 + 0.36 * opening})`;
    }
    const center = (isPhone: boolean) =>
      `translate3d(${x * 100}vw,${compact ? (isPhone ? 68 : 67) : 52}dvh,0) translate(-50%,-50%)`;
    const spatial = root.classList.contains("spatial");
    mac.style.opacity = String(spatial && laptop > 0 ? 1 : laptop);
    mac.style.pointerEvents = laptop > 0.93 ? "auto" : "none";
    mac.style.transform = spatial
      ? "none"
      : `${center(false)} translateY(${(1 - laptop) * 19 + sweep * 3}vh) rotateY(${(index % 2 ? 1 : -1) * sweep * 24}deg) rotateX(${sweep * 8}deg) scale(${0.73 + 0.27 * laptop - 0.135 * sweep})`;
    mobile.style.opacity = String(phone);
    mobile.style.transform = `${center(true)} translateY(${(1 - phone) * 24}vh) rotateY(${(1 - phone) * 47}deg) scale(${0.7 + 0.3 * phone})`;
    mates.style.setProperty(
      "--desk-edge",
      `${compact || laptop < 0.8 ? 0 : Math.abs(x - 0.5) * 212}%`,
    );
    mates.style.setProperty("--desk-dir", x > 0.5 ? "to right" : "to left");
    sections.forEach((section, i) => {
      const delta = i - p,
        visibility = 1 - ease((Math.abs(delta) - 0.14) / 0.39);
      section.style.opacity = String(visibility);
      section.style.transform = `translate3d(0,calc(-50% + ${Math.sign(delta) * (1 - visibility) * (compact ? 8 : 20)}vh),0)`;
    });
    progress.forEach((button, i) =>
      button.style.setProperty("--part", `${clamp(p + 1 - i) * 100}%`),
    );
  }
  const target = () =>
    finale * clamp(root.scrollTop / Math.max(1, root.scrollHeight - root.clientHeight));
  function schedule() {
    if (!frameId && !document.hidden && !signal.aborted) frameId = requestAnimationFrame(frame);
  }
  function frame(now: number) {
    frameId = 0;
    const goal = target();
    const next = reduced.matches
      ? Math.round(goal)
      : mix(position, goal, 1 - Math.exp(-Math.min(80, now - last) / 71));
    last = now;
    if (dirty || next !== position) {
      position = Math.abs(next - goal) < 0.0003 ? goal : next;
      if (Math.round(position) !== active) {
        active = Math.round(position);
        select(active, Math.round(goal));
      }
      compose(position);
      dirty = false;
    }
    crew?.draw(position, now / 1000, reduced.matches);
    if (!reduced.matches && (crew || position !== goal)) schedule();
  }
  function invalidate() {
    dirty = true;
    schedule();
  }
  function resize() {
    crew?.resize(portrait.matches);
    invalidate();
  }
  root.addEventListener(
    "scroll",
    () => {
      schedule();
      clearTimeout(settleTimer);
      if (!reduced.matches)
        settleTimer = window.setTimeout(() => {
          const goal = target();
          if (Math.abs(goal - Math.round(goal)) > 0.22) scrollToChapter(root, Math.round(goal));
        }, 400);
    },
    { passive: true, signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.target instanceof HTMLInputElement ||
        root.querySelector("dialog[open]") ||
        event.metaKey ||
        event.altKey ||
        event.ctrlKey
      )
        return;
      if (["ArrowRight", "ArrowLeft", "PageUp", "PageDown"].includes(event.key)) {
        event.preventDefault();
        scrollToChapter(root, active + (["ArrowRight", "PageDown"].includes(event.key) ? 1 : -1));
      }
    },
    { signal },
  );
  window.addEventListener("resize", resize, { signal });
  reduced.addEventListener("change", invalidate, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      cancelAnimationFrame(frameId);
      frameId = 0;
      invalidate();
    },
    { signal },
  );
  invalidate();
  void import("./crew")
    .then(({ buildCrew }) => {
      if (signal.aborted) return;
      crew = buildCrew(root, invalidate);
      resize();
    })
    .catch(() => {
      if (!signal.aborted)
        root
          .querySelectorAll<HTMLButtonElement>(".hitboxes button")
          .forEach((button) => (button.hidden = true));
    });
  return () => {
    controls.abort();
    cancelAnimationFrame(frameId);
    clearTimeout(settleTimer);
    crew?.dispose();
  };
}
