import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@agentdesk/ui";
import { TeamMobileDevice, TeamMobileDeviceCode } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { teamRequest } from "./team-api";

const PairingCode = z.object({ code: TeamMobileDeviceCode, expiresAt: z.iso.datetime() });

export function TeamMobileDevices({
  roomId,
  memberId,
  token,
}: {
  roomId: string;
  memberId: string;
  token: string;
}) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "mobileDevices" });
  const queryClient = useQueryClient();
  const queryKey = ["team-mobile-devices", roomId, memberId];
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const devices = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      TeamMobileDevice.array().parse(
        await teamRequest<unknown>("/mobile-devices", token, undefined, signal),
      ),
  });
  const pairing = useMutation({
    mutationFn: async () =>
      PairingCode.parse(await teamRequest<unknown>("/mobile-pairing-code", token, {})),
  });
  const revocation = useMutation({
    mutationFn: (deviceId: string) =>
      teamRequest<unknown>(`/mobile-devices/${encodeURIComponent(deviceId)}/revoke`, token, {}),
    onSuccess: () => {
      setConfirmId(null);
      void queryClient.invalidateQueries({ queryKey });
    },
  });
  const formatDate = (value: string) => new Date(value).toLocaleString(i18n.language);

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <Button
          variant="outline"
          size="sm"
          disabled={pairing.isPending}
          onClick={() => pairing.mutate()}
        >
          {t("pair")}
        </Button>
      </div>
      {pairing.data && (
        <div className="space-y-1 text-sm" aria-live="polite">
          <p>{t("server", { origin: window.location.origin })}</p>
          <code className="select-all break-all">{pairing.data.code}</code>
          <p className="text-muted-foreground">
            {t("expires", { date: formatDate(pairing.data.expiresAt) })}
          </p>
        </div>
      )}
      {(devices.isError || pairing.isError || revocation.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {t("error")}
        </p>
      )}
      {devices.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
      <ul className="divide-y divide-border">
        {devices.data?.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 break-words text-sm">
              <p>{device.name}</p>
              <p className="text-muted-foreground">
                {t("expires", { date: formatDate(device.expiresAt) })}
              </p>
            </div>
            <Button
              variant={confirmId === device.id ? "danger" : "outline"}
              size="sm"
              disabled={revocation.isPending}
              onClick={() =>
                confirmId === device.id ? revocation.mutate(device.id) : setConfirmId(device.id)
              }
            >
              {confirmId === device.id ? t("confirm", { name: device.name }) : t("revoke")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
