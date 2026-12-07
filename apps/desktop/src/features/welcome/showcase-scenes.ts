import {
  Blocks,
  BookOpen,
  Code2,
  GitPullRequest,
  MessagesSquare,
  Network,
  Search,
  Smartphone,
  Workflow,
} from "lucide-react";
import mobile from "./previews/mobile-tasks.jpg";
import desk from "./previews/mac-desk.webp";
import code from "./previews/code@2x.webp";
import team from "../../../../../assets/screenshots/team-execution.png";
import projects from "./previews/projects@2x.webp";
import feed from "./previews/feed@2x.webp";
import interview from "./previews/interview@2x.webp";
import workflow from "./previews/workflow@2x.webp";
import deploy from "./previews/deploy@2x.webp";
import learning from "./previews/learning@2x.webp";
import sessionHub from "./previews/session-hub.webp";
import sessionSearch from "./previews/session-search.webp";
import collaboration from "./previews/collaboration.webp";

export const scenes = [
  {
    kind: "laptop",
    camera: { radius: 107, pitch: 0.3, yaw: 0.24, targetHeight: 8 },
    title: "Agent 对话",
    headline: ["你的 Agent", "工作台。"],
    icon: MessagesSquare,
    image: desk,
    caption: "AgentDesk 桌面工作台",
    tint: "#b6eed5",
    links: [["打开 Bot", "/"]],
  },
  {
    kind: "editor",
    camera: { radius: 81, pitch: 0.13, yaw: 0.08, targetHeight: 13.5 },
    title: "项目与编码",
    headline: ["从想法，", "到代码。"],
    icon: Code2,
    image: code,
    caption: "编码工作台",
    tint: "#bfdbff",
    links: [
      ["编码工作台", "/code"],
      ["项目列表", "/projects"],
    ],
  },
  {
    kind: "phone",
    camera: { radius: 103, pitch: 1.54, yaw: 0, targetHeight: 0 },
    title: "手机工作台",
    headline: ["在手机上，", "接着工作。"],
    icon: Smartphone,
    image: mobile,
    caption: "手机远程任务",
    tint: "#c6e8dd",
    links: [],
  },
  {
    kind: "sessions",
    camera: { radius: 79, pitch: 0.16, yaw: -0.1, targetHeight: 13 },
    title: "会话中心",
    headline: ["找回会话，", "接着做。"],
    icon: Search,
    image: sessionSearch,
    caption: "会话中心按 PR #128 搜索并打开 Cursor 会话",
    tint: "#dccaff",
    links: [["打开会话中心", "/session-hub"]],
  },
  {
    kind: "collaboration",
    camera: { radius: 79, pitch: 0.16, yaw: 0.1, targetHeight: 13 },
    title: "Agent 协作视图",
    headline: ["谁在跑，", "跑到哪了。"],
    icon: Network,
    image: collaboration,
    caption: "Agent 协作视图中的主控调度、子 Agent 和成果交付",
    tint: "#c9e4fc",
    links: [["进入编码工作台", "/code"]],
  },
  {
    kind: "board",
    camera: { radius: 91, pitch: 0.25, yaw: -0.12, targetHeight: 10 },
    title: "团队协作",
    headline: ["和团队", "一起推进。"],
    icon: GitPullRequest,
    image: team,
    caption: "团队任务执行",
    tint: "#decaff",
    links: [
      ["本地群聊", "/collaboration"],
      ["团队开发", "/team"],
    ],
  },
  {
    kind: "canvas",
    camera: { radius: 82, pitch: 0.2, yaw: 0.1, targetHeight: 11 },
    title: "工作流与自动化",
    headline: ["把步骤", "连成流程。"],
    icon: Workflow,
    image: workflow,
    caption: "工作流画布",
    tint: "#ffe0a8",
    links: [
      ["工作流", "/workflows"],
      ["自动化", "/automations"],
      ["技能库", "/skills"],
    ],
  },
  {
    kind: "console",
    camera: { radius: 96, pitch: 0.32, yaw: 0.22, targetHeight: 9 },
    title: "部署与维护",
    headline: ["从部署", "到维护。"],
    icon: Blocks,
    image: deploy,
    caption: "部署工作台",
    tint: "#ffcbb8",
    links: [
      ["部署", "/deploy"],
      ["磁盘空间", "/disk"],
    ],
  },
  {
    kind: "journal",
    camera: { radius: 91, pitch: 0.24, yaw: 0.06, targetHeight: 9.2 },
    title: "发现与成长",
    headline: ["把发现", "变成进步。"],
    icon: BookOpen,
    image: learning,
    caption: "成长中心",
    tint: "#c6e4f3",
    links: [
      ["成长中心", "/learning"],
      ["技术热榜", "/feed"],
      ["面试练习", "/learning/interview"],
    ],
  },
] as const;

export type TourKind = (typeof scenes)[number]["kind"];

type DemoPoint = { title: string; description: string; image?: string };

export const tourPoints: Partial<Record<TourKind, readonly DemoPoint[]>> = {
  editor: [
    { title: "看懂代码", description: "在工作台里浏览目录、源码和 Agent 的分析。", image: code },
    { title: "选择项目", description: "从项目列表找到要改的仓库。", image: projects },
    { title: "复查执行", description: "核对 Agent 的执行记录、改动和验证结果。", image: team },
  ],
  phone: [
    { title: "查看任务", description: "离开电脑后，也能看到哪些任务还在运行。" },
    { title: "接着处理", description: "点进任务，查看执行详情和待确认的操作。" },
  ],
  sessions: [
    { title: "集中查看会话", description: "按工具或设备筛选，找到上次的工作。", image: sessionHub },
    {
      title: "按 PR 检索并继续",
      description: "输入 #128 查找相关会话，选中结果后回到 Cursor。",
      image: sessionSearch,
    },
  ],
  journal: [
    { title: "安排学习", description: "在成长中心留下计划和学习记录。", image: learning },
    { title: "发现技术趋势", description: "从技术热榜里挑一个值得深挖的方向。", image: feed },
    { title: "检验掌握程度", description: "用面试练习复盘知识点和薄弱环节。", image: interview },
  ],
};

export const collaborationIndex = scenes.findIndex((scene) => scene.kind === "collaboration");
export const phoneIndex = scenes.findIndex((scene) => scene.kind === "phone");

export function phoneTravel(progress: number) {
  const near = Math.max(0, Math.min(1, (0.92 - Math.abs(progress - phoneIndex)) / 0.86));
  return near * near * (3 - 2 * near);
}

export type DeskJump = { from: number; to: number };

export function deskFrame(progress: number, jump?: DeskJump) {
  const from = jump?.from ?? Math.floor(progress);
  const to = jump?.to ?? Math.min(from + 1, scenes.length - 1);
  const phase = to === from ? 0 : Math.max(0, Math.min(1, (progress - from) / (to - from)));
  const mix = phase * phase * (3 - 2 * phase);
  const fromSide = from % 2;
  const toSide = to % 2;
  return {
    from,
    to,
    phase,
    mix,
    side: fromSide + (toSide - fromSide) * mix,
    open: Math.sin(Math.PI * mix),
    travel: jump ? 0 : phoneTravel(progress),
  };
}
