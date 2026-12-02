import { useQuery } from "@tanstack/react-query";
import { Badge, Card } from "@agentdesk/ui";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";

export function SkillsTab() {
  const { t } = useTranslation("settings");
  const { data: skills = [] } = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">{t("skills.help")}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {skills.map((skill) => (
          <Card key={skill.name} className="p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-brand" />
              <span className="text-sm font-semibold">{skill.name}</span>
              <Badge>v{skill.version}</Badge>
            </div>
            <p className="mt-2 text-xs text-muted">{skill.description}</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {skill.agents.map((agent) => (
                <Badge key={agent} tone="brand">
                  {agent}
                </Badge>
              ))}
              {skill.triggers.map((trigger) => (
                <Badge key={trigger}>{trigger}</Badge>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
