import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ReachChannelInfo, ReachRequestInput } from "@agentdesk/shared";
import { Button, Card } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { toast } from "../../../lib/toast";
import { ReachChannelCard } from "./ReachChannelCard";

const connectionChecks: ReadonlyMap<string, ReachRequestInput> = new Map([
  ["web", { channel: "web", action: "search", query: "AgentDesk", limit: 1 }],
  ["github", { channel: "github", action: "search", query: "agentdesk", limit: 1 }],
  ["v2ex", { channel: "v2ex", action: "hot", limit: 1 }],
]);

export function ReachTab() {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();
  const capabilities = useQuery({
    queryKey: ["reach", "capabilities"],
    queryFn: api.reachCapabilities,
  });
  const status = useQuery({
    queryKey: ["reach", "status"],
    queryFn: api.reachStatus,
    refetchInterval: 15_000,
  });
  const save = useMutation({
    mutationFn: api.updateReachSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["reach"] }),
    onError: (error) => toast(error.message, { tone: "danger" }),
  });
  const check = useMutation({
    mutationFn: api.runReach,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["reach", "status"] });
      toast(
        result.ok ? t("reach.checkSuccess") : (result.error?.message ?? t("reach.checkFailed")),
        {
          tone: result.ok ? "success" : "danger",
        },
      );
    },
    onError: (error) => toast(error.message, { tone: "danger" }),
  });

  if (capabilities.isPending) {
    return (
      <p className="text-sm text-muted" role="status">
        {t("reach.loading")}
      </p>
    );
  }
  if (capabilities.isError) {
    return (
      <div role="alert" className="grid gap-3">
        <p>{t("reach.loadFailed", { detail: capabilities.error.message })}</p>
        <Button onClick={() => void capabilities.refetch()}>{t("reach.retry")}</Button>
      </div>
    );
  }

  const channels = capabilities.data.channels;
  const statusByChannel = new Map(status.data?.channels.map((entry) => [entry.id, entry]));

  function toggleChannel(channel: ReachChannelInfo) {
    const disabledChannels = channels.filter((entry) => !entry.enabled).map((entry) => entry.id);
    save.mutate({
      disabledChannels: channel.enabled
        ? [...disabledChannels, channel.id]
        : disabledChannels.filter((id) => id !== channel.id),
    });
  }

  return (
    <div className="grid max-w-3xl gap-4">
      <Card className="p-5">
        <h3 className="text-sm font-semibold">{t("reach.title")}</h3>
        <p className="mt-2 text-sm leading-6 text-muted">{t("reach.examples")}</p>
        <p className="mt-2 text-sm leading-6 text-muted">{t("reach.dataPolicy")}</p>
      </Card>
      {status.isError ? (
        <p role="alert" className="text-sm text-muted">
          {t("reach.statusFailed", { detail: status.error.message })}
        </p>
      ) : null}
      {channels.map((channel) => {
        const connectionCheck = connectionChecks.get(channel.id);
        return (
          <ReachChannelCard
            key={channel.id}
            channel={channel}
            recent={statusByChannel.get(channel.id)}
            saving={save.isPending}
            onToggle={() => toggleChannel(channel)}
            checkPending={check.isPending}
            checkingChannel={check.isPending && check.variables?.channel === channel.id}
            onCheck={connectionCheck ? () => check.mutate(connectionCheck) : undefined}
          />
        );
      })}
    </div>
  );
}
