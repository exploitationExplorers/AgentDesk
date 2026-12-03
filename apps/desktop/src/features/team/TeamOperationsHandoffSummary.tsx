import type { TeamOperationsHandoff } from "@agentdesk/shared";

export function TeamOperationsHandoffSummary({ handoff }: { handoff: TeamOperationsHandoff }) {
  return (
    <dl className="grid gap-2 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-muted">接口版本</dt>
        <dd>{handoff.interfaceVersion}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-muted">目标环境</dt>
        <dd>测试</dd>
      </div>
      <div>
        <dt className="text-muted">配置要求</dt>
        <dd className="whitespace-pre-wrap">{handoff.instructions}</dd>
      </div>
    </dl>
  );
}
