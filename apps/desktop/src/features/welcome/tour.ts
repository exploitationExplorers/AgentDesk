export const modules = [
  "dashboard",
  "inbox",
  "collaboration",
  "bot",
  "code",
  "sessions",
  "projects",
  "deploy",
  "workflow",
  "automations",
  "feed",
  "learning",
  "skills",
  "disk",
  "settings",
  "graph",
] as const;
export type ModuleName = (typeof modules)[number];

export const chapters: readonly (readonly ModuleName[])[] = [
  ["dashboard", "inbox"],
  ["collaboration", "bot"],
  ["projects", "code", "graph"],
  ["sessions", "disk"],
  ["workflow", "automations", "deploy"],
  ["feed", "learning"],
  ["skills", "settings"],
];
export const phoneChapter = chapters.length + 1;
export const finale = phoneChapter + 1;
export const clamp = (value: number) => Math.min(1, Math.max(0, value));
export const mix = (start: number, end: number, ratio: number) => start + (end - start) * ratio;
export function ease(value: number) {
  const fraction = clamp(value);
  return fraction * fraction * (3 - 2 * fraction);
}

export function cameraPath(position: number, portrait: boolean) {
  const index = Math.min(finale - 1, Math.floor(position));
  const ratio = position - index;
  const progress = ease((ratio - 0.12) / 0.76);
  const sweep = Math.sin(progress * Math.PI);
  const direction = index % 2 ? 1 : -1;
  const center = portrait ? 0.5 : 0.5 + direction * (progress - 0.5) * 0.426;
  const opening = 1 - ease((position - 0.12) / 0.64);
  const laptop =
    ease((position - 0.31) / 0.56) * (1 - ease((position - phoneChapter + 0.86) / 0.56));
  const phone =
    ease((position - phoneChapter + 0.55) / 0.44) *
    (1 - ease((position - phoneChapter - 0.14) / 0.6));
  return { index, progress, sweep, center, direction, opening, laptop, phone };
}
