import type { createMac } from "./mac-scene";
import { phoneChapter } from "./tour";

export type Pose = [number, number, number, number];
type MacScene = Awaited<ReturnType<typeof createMac>>;
export interface CrewViewport {
  width: number;
  height: number;
  unit: number;
  portrait: boolean;
  viewTop: number;
  mac: MacScene | undefined;
}
export const openingDesktop: Pose[] = [
  [0.704, 0.475, 0.48, -0.39],
  [0.895, 0.314, 0.222, -0.54],
  [0.529, 0.667, 0.225, 0.57],
];
export const openingPortrait: Pose[] = [
  [0.5, 0.667, 0.29, -0.32],
  [0.837, 0.587, 0.131, -0.54],
  [0.159, 0.755, 0.137, 0.57],
];
// Land near the keyboard without projecting against a moving or uninitialized camera.
const deskArrival: Pose[] = [
  [0.254, 0.726, 0.077, -0.14],
  [0.358, 0.703, 0.067, -0.32],
  [0.18, 0.748, 0.069, 0.31],
];
const compactArrival: Pose[] = [
  [0.5, 0.78, 0.046, -0.14],
  [0.636, 0.77, 0.04, -0.32],
  [0.36, 0.8, 0.041, 0.31],
];
export const desktopPoses: Pose[][] = [
  [
    [0.896, 0.616, 0.17, -0.69],
    [0.524, 0.396, 0.162, 0.6],
    [0.54, 0.76, 0.134, 0.41],
  ],
  [
    [0.279, 0.458, 0.365, 0.3],
    [0.129, 0.668, 0.235, 0.45],
    [0.444, 0.659, 0.232, -0.45],
  ],
];
export const compactPoses: Pose[][] = [
  [
    [0.858, 0.703, 0.136, -0.67],
    [0.141, 0.601, 0.12, 0.61],
    [0.146, 0.815, 0.115, 0.6],
  ],
  [
    [0.498, 0.654, 0.267, 0.27],
    [0.174, 0.748, 0.134, 0.47],
    [0.827, 0.744, 0.143, -0.58],
  ],
];
export function anchoredFrame(
  frame: number,
  index: number,
  frames: Pose[][],
  viewport: CrewViewport,
): Pose {
  const { width, height, unit, portrait, viewTop, mac } = viewport;
  if (frame === 0) return (portrait ? openingPortrait : openingDesktop)[index]!;
  if (frame === 1 && !mac) return (portrait ? compactArrival : deskArrival)[index]!;
  if (frame >= phoneChapter) return frames[frame - phoneChapter]![index]!;
  const laptopWidth = portrait
    ? Math.min(width * 1.05, height * 0.5)
    : Math.min(width * 0.56, height * 0.91);
  const centerX = portrait ? 0.5 : frame % 2 ? 0.28 : 0.714;
  const role = (index + frame) % 3;
  const [offsetX, offsetY, scale] = (
    [
      [0.391, 0.245, 0.166],
      [-0.247, -0.41, 0.108],
      [-0.386, 0.236, 0.139],
    ] as const
  )[role]!;
  if (mac) {
    const [x, y] = mac.anchor(role, viewTop);
    return [
      x / width,
      (y - laptopWidth * scale * 0.435) / height,
      (laptopWidth * scale) / unit,
      offsetX > 0 ? -0.59 : 0.53,
    ];
  }
  return [
    centerX + (offsetX * laptopWidth) / width,
    (portrait ? 0.67 : 0.52) + (offsetY * laptopWidth) / height,
    (laptopWidth * scale) / unit,
    offsetX > 0 ? -0.59 : 0.53,
  ];
}
