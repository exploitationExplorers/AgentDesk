import { Link } from "@tanstack/react-router";
import { Trans, useTranslation } from "react-i18next";
import type { ReachChannelInfo, ReachChannelStatus } from "@agentdesk/shared";
import { Badge, Button, Card } from "@agentdesk/ui";

const knownChannels = ["web", "github", "v2ex"] as const;

function isKnownChannel(id: string): id is (typeof knownChannels)[number] {
  return knownChannels.some((channelId) => channelId === id);
}

type ReachChannelCardProps = {
  channel: ReachChannelInfo;
  recent?: ReachChannelStatus;
  saving: boolean;
  onToggle: () => void;
  checkPending: boolean;
  checkingChannel: boolean;
  onCheck?: () => void;
};

export function ReachChannelCard({
  channel,
  recent,
  saving,
  onToggle,
  checkPending,
  checkingChannel,
  onCheck,
}: ReachChannelCardProps) {
  const { t, i18n } = useTranslation("settings");
  const channelId = channel.id;
  const known = isKnownChannel(channelId);
  const title = known ? t(`reach.channels.${channelId}.title`) : channel.title;
  const description = known ? t(`reach.channels.${channelId}.description`) : channel.description;
  const enableAction = channel.enabled ? "reach.disable" : "reach.enable";
  const recipients = channel.sendsDataTo.join(t("reach.recipientSeparator"));

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          <Badge tone={channel.enabled ? "brand" : undefined}>
            {t(channel.enabled ? "reach.enabled" : "reach.disabled")}
          </Badge>
        </div>
        <Button
          variant="secondary"
          disabled={saving}
          aria-label={t(channel.enabled ? "reach.disableNamed" : "reach.enableNamed", { title })}
          onClick={onToggle}
        >
          {t(enableAction)}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted">{description}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {channel.actions.map((action) => (
          <Badge key={action}>{t(`reach.action.${action}`)}</Badge>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">
        {t("reach.recipients", { recipients: recipients || t("reach.noRecipients") })}
      </p>
      {channel.id === "github" ? (
        <p className="mt-2 text-xs text-muted">
          <Trans
            t={t}
            i18nKey="reach.githubCredentials"
            components={{
              gitSettings: (
                <Link to="/settings" search={{ tab: "git" }} className="text-brand underline" />
              ),
            }}
          />
        </p>
      ) : null}
      {channel.id === "v2ex" ? (
        <p className="mt-2 text-xs text-muted">{t("reach.v2exScope")}</p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-muted" aria-live="polite">
          <p>{recent?.detail ?? t("reach.unchecked")}</p>
          {recent?.lastCheckedAt ? (
            <p className="mt-1">
              {t("reach.lastCall", {
                date: new Date(recent.lastCheckedAt).toLocaleString(i18n.resolvedLanguage),
              })}
            </p>
          ) : null}
        </div>
        {onCheck ? (
          <Button
            variant="secondary"
            disabled={!channel.enabled || checkPending}
            loading={checkingChannel}
            onClick={onCheck}
          >
            {t("reach.check")}
          </Button>
        ) : null}
      </div>
      {channel.id === "web" ? (
        <p className="mt-2 text-xs text-subtle">{t("reach.webCheck")}</p>
      ) : null}
    </Card>
  );
}
