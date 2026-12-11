import { Badge, Glass, LiquidCard, StatusDot, motion, useReducedMotion } from "@agentdesk/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Aperture,
  ArrowUpRight,
  FolderGit2,
  Layers,
  Newspaper,
  Rocket,
  Sparkles,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { AppMark, useAppAvatar } from "../../components/AppMark";
import { api } from "../../lib/api";
import { compactNumber, greeting, todayLocal } from "../../lib/format";
import { PinnedCommandsBar } from "./PinnedCommandsBar";

interface SuggestionItem {
  title: string;
  prompt: string;
  agent?: string;
  icon: LucideIcon;
  badge: string;
}

const SUGGESTIONS: readonly SuggestionItem[] = [
  {
    title: "今日技术速览",
    prompt: "总结一下今天 GitHub 热榜和 HuggingFace 上最值得关注的 AI、前端、后端项目",
    agent: "research",
    icon: Layers,
    badge: "Research",
  },
  {
    title: "项目巡检",
    prompt: "巡检我所有的项目：哪些有未提交改动、未推送提交或待处理的 PR/MR？",
    agent: "project",
    icon: Zap,
    badge: "Projects",
  },
  {
    title: "部署 IM 后端",
    prompt: "帮我把 IM 项目部署到服务器",
    agent: "deploy",
    icon: Rocket,
    badge: "Deploy",
  },
  {
    title: "深入讲解",
    prompt: "从今天的热榜里挑一个最值得我学习的 Agent 项目，深入讲解它的原理和用法",
    agent: "research",
    icon: Aperture,
    badge: "Deep Dive",
  },
];

export function HomeHero({
  composer,
  onPick,
}: {
  composer: ReactNode;
  onPick: (prompt: string, agent?: string) => void;
}) {
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const digest = useQuery({
    queryKey: ["feed", "digest", todayLocal()],
    queryFn: () => api.digest(todayLocal()),
  });
  const feed = useQuery({
    queryKey: ["feed", "list", todayLocal(), "github"],
    queryFn: () => api.feed({ date: todayLocal(), source: "github" }),
  });
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const avatar = useAppAvatar();
  const reduced = useReducedMotion();
  const needAttention = (projects.data ?? []).filter(
    (p) => p.dirtyFiles > 0 || p.ahead > 0 || p.behind > 0,
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto flex w-full max-w-[860px] flex-col px-5 pt-8 pb-10 sm:px-8 sm:pt-[clamp(28px,6vh,72px)]"
      >
        <Glass className="mb-6" size={64} depth={60} shine={0.35} zoom={1.12}>
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-border/70 bg-surface-2/60 px-3 py-1 text-[12px] font-medium text-muted backdrop-blur-md">
            <AppMark src={avatar} className="h-4.5 w-4.5 rounded-md" />
            <StatusDot status="success" />
            <span>你的 Agent 液态玻璃工作空间</span>
          </div>
          <h1
            data-glass-target
            className="text-[28px] font-bold leading-tight tracking-tight sm:text-[34px]"
          >
            {greeting()}，<br className="sm:hidden" />
            今天想做什么？
          </h1>
          <p className="mt-2 text-[13.5px] leading-6 text-muted">
            从一个想法开始。查资料、写代码、推进项目，与你的 Agent 团队一起完成。
          </p>
        </Glass>

        {providers.data && providers.data.length === 0 ? (
          <Link
            to="/settings"
            search={{ tab: "providers" }}
            className="lb-glass mb-4 flex items-center gap-2 rounded-2xl border-brand/40 px-4 py-3 text-[13px] text-fg transition-transform hover:-translate-y-0.5"
          >
            <Sparkles className="h-4 w-4 text-brand" />
            还没有配置模型。从 CC Switch 或 .env 一键导入你的 Key
            <ArrowUpRight className="ml-auto h-4 w-4 text-brand" />
          </Link>
        ) : null}

        <PinnedCommandsBar onRunPrompt={(prompt) => onPick(prompt)} />
        {composer}

        {/* Apple Liquid Glass 2x2 Quick Action Bento Grid */}
        <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {SUGGESTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <LiquidCard
                key={item.title}
                interactive
                role="button"
                tabIndex={0}
                onClick={() => onPick(item.prompt, item.agent)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onPick(item.prompt, item.agent);
                  }
                }}
                className="group flex flex-col gap-2.5 p-4 text-left focus-visible:outline-2 focus-visible:outline-brand"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-xl border border-border/70 bg-surface-2/70 text-brand transition-transform duration-300 group-hover:scale-105">
                      <Icon className="h-4 w-4" strokeWidth={1.8} />
                    </span>
                    <span className="text-[14px] font-semibold tracking-tight">{item.title}</span>
                  </div>
                  <Badge tone="brand">{item.badge}</Badge>
                </div>
                <p className="line-clamp-2 text-[12.5px] leading-5 text-muted">{item.prompt}</p>
              </LiquidCard>
            );
          })}
        </div>

        <div className="mt-5 grid gap-3.5 md:grid-cols-2">
          <Link to="/feed" className="block">
            <LiquidCard interactive className="h-full p-4">
              <div className="mb-2.5 flex items-center gap-2 text-[12px] font-medium text-subtle">
                <Newspaper className="h-3.5 w-3.5 text-brand" />
                今日热榜
                {digest.data ? <Badge tone="brand">已生成速览</Badge> : null}
              </div>
              {digest.data ? (
                <p className="mb-2 text-[13.5px] font-medium">{digest.data.headline}</p>
              ) : null}
              <ul className="grid gap-1.5">
                {(feed.data ?? []).slice(0, 4).map((item) => (
                  <li key={item.id} className="flex items-center gap-2 text-[12.5px]">
                    <span className="truncate text-muted">{item.title}</span>
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-subtle">
                      +{compactNumber(item.starsToday)}
                    </span>
                  </li>
                ))}
                {feed.data?.length === 0 ? (
                  <li className="text-[12.5px] text-subtle">今天还没有抓取，点击进入刷新</li>
                ) : null}
              </ul>
            </LiquidCard>
          </Link>
          <Link to="/projects" className="block">
            <LiquidCard interactive className="h-full p-4">
              <div className="mb-2.5 flex items-center gap-2 text-[12px] font-medium text-subtle">
                <FolderGit2 className="h-3.5 w-3.5 text-brand" />
                项目动态
              </div>
              <p className="text-[13.5px] font-medium">
                {projects.data?.length ?? 0} 个项目
                {needAttention.length ? (
                  <span className="text-warning"> · {needAttention.length} 个需要关注</span>
                ) : null}
              </p>
              <ul className="mt-2 grid gap-1.5">
                {needAttention.slice(0, 3).map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-[12.5px] text-muted">
                    <span className="truncate">{p.name}</span>
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-subtle">
                      {p.dirtyFiles ? `${p.dirtyFiles} 改动 ` : ""}
                      {p.ahead ? `↑${p.ahead} ` : ""}
                      {p.behind ? `↓${p.behind}` : ""}
                    </span>
                  </li>
                ))}
                {projects.data?.length === 0 ? (
                  <li className="text-[12.5px] text-subtle">
                    在设置里添加文件夹后，项目会显示在这里
                  </li>
                ) : null}
              </ul>
            </LiquidCard>
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
