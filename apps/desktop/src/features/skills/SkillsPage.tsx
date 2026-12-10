import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import {
  AnimatePresence,
  Badge,
  Card,
  EmptyState,
  PageHeader,
  PageSurface,
  Spinner,
  gridItemVariants,
  motion,
} from "@agentdesk/ui";
import { api, type SkillInfo } from "../../lib/api";

function SkillCard({ skill }: { skill: SkillInfo }) {
  return (
    <Card className="flex flex-col p-4 opacity-80">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/10 text-brand">
          <Sparkles className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{skill.name}</p>
          <p className="mt-1 line-clamp-2 text-[12.5px] text-muted">{skill.description}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1">
        <Badge>v{skill.version}</Badge>
        {skill.triggers.slice(0, 3).map((t) => (
          <Badge key={t}>{t}</Badge>
        ))}
      </div>
      <p className="mt-4 text-[12px] text-subtle">
        Bot / 终端对话中输入 @ 选择，或按触发词自动加载；暂无独立运行界面
      </p>
    </Card>
  );
}

export function SkillsPage() {
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });

  return (
    <PageSurface>
      <PageHeader
        icon={<Sparkles className="h-5 w-5" />}
        title="技能"
        description="可运行的技能包：选一个技能，按步骤生成结果。也支持在 Bot 里用自然语言触发。"
      />
      {skills.isLoading ? <Spinner /> : null}
      {skills.data?.length ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence initial={false}>
            {skills.data.map((s) => (
              <motion.div
                key={s.name}
                layout
                variants={gridItemVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                <SkillCard skill={s} />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      ) : skills.isFetched ? (
        <EmptyState
          icon={<Sparkles className="h-5 w-5" />}
          title="还没有技能"
          description="把 SKILL.md 放到数据目录的 skills 文件夹，或使用内置技能。"
        />
      ) : null}
    </PageSurface>
  );
}
