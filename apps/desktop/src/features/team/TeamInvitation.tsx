import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, UsersRound } from "lucide-react";
import type { TeamDetail } from "@agentdesk/shared";
import { CopyValue } from "./TeamCopyValue";
import { isTeamHost } from "./team-api";

type Invitation = { link: string; code: string; expiresAt: string };
interface InvitationProps {
  data: TeamDetail;
  issued?: Invitation;
  expired: boolean;
  pending: boolean;
  issue: () => void;
}
function downloadPoster(room: string, code: string, expires: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const sky = ctx.createLinearGradient(0, 0, 1080, 720);
  sky.addColorStop(0, "#ffeadc");
  sky.addColorStop(1, "#e1e6ff");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1080, 720);
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(52, 52, 976, 616, 52);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.fillStyle = "#6657cf";
  ctx.font = "bold 36px system-ui";
  ctx.fillText("AgentDesk", 540, 164);
  ctx.fillStyle = "#171923";
  ctx.font = "bold 62px system-ui";
  ctx.fillText(room, 540, 283, 850);
  ctx.font = "bold 32px monospace";
  ctx.fillText(code, 540, 405, 900);
  ctx.font = "24px system-ui";
  ctx.fillStyle = "#5a6072";
  ctx.fillText(window.location.origin, 540, 493, 880);
  ctx.fillText(expires, 540, 564, 880);
  const anchor = document.createElement("a");
  anchor.download = "AgentDesk-invitation.png";
  anchor.href = canvas.toDataURL();
  anchor.click();
}
export function TeamInvitation({ data, issued, expired, pending, issue }: InvitationProps) {
  const { t, i18n } = useTranslation("team");
  const [poster, setPoster] = useState(false);
  const members = data.members.filter((member) => !member.revoked && member.id !== data.me.id);
  const expiry = issued
    ? t("page.shareSingleUse", { date: new Date(issued.expiresAt).toLocaleString(i18n.language) })
    : "";
  return (
    <div className="space-y-5 pb-4">
      <div className="-mx-5 -mt-4 bg-linear-to-br from-orange-300/25 via-rose-300/10 to-violet-300/25 px-5 py-6 text-center">
        <svg aria-hidden="true" viewBox="0 0 300 108" className="mx-auto mb-2 w-60">
          <ellipse fill="#8276bd" opacity=".12" cx="146" cy="94" rx="123" ry="8" />
          <path fill="#9187de" d="M186 92V43a36 36 0 0 1 72 0v49z" />
          <path fill="#fff4ce" d="M193 92V43a29 29 0 0 1 58 0v49z" />
          <path fill="#7366c2" d="M222 19q25-5 30 24v49l-30 10z" />
          <circle cx="229" cy="63" r="3" fill="#ffe9af" />
          {["#76b5f9", "#ff9965", "#63c8ac"].map((color, index) => (
            <g
              key={color}
              transform={"translate(" + (28 + index * 57) + " " + (49 - index * 9) + ")"}
            >
              <path
                d={"M14 31l-4 " + (12 + index * 9) + " M35 31l8 " + (12 + index * 9)}
                stroke={color}
                strokeWidth="8"
                strokeLinecap="round"
              />
              <rect width="50" height="38" rx="16" fill={color} />
              <rect x="7" y="8" width="36" height="22" rx="10" fill="#23233d" />
              <path d="M18 17v4m14-4v4" stroke="white" strokeWidth="4" strokeLinecap="round" />
            </g>
          ))}
        </svg>
        <h3 className="break-words text-2xl font-semibold">{data.room.name}</h3>
        <p className="mt-1 text-sm text-muted">{t("sharing.welcome")}</p>
      </div>
      {issued && !expired ? (
        <>
          <div className="space-y-3 rounded-3xl border-2 border-fg p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted">{t("sharing.code")}</p>
                <p className="mt-1 select-all break-all font-mono text-base font-bold tracking-wide">
                  {issued.code}
                </p>
              </div>
              <CopyValue label={t("joinForm.copyLink")} value={issued.link} />
            </div>
            <input
              readOnly
              aria-label={t("page.projectInviteLink")}
              onFocus={(e) => e.currentTarget.select()}
              value={issued.link}
              className="w-full rounded-xl bg-fg/5 p-2 text-xs"
            />
          </div>
          <p className="text-sm text-muted">{expiry}</p>
        </>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={issue}
          className="w-full rounded-full bg-brand p-3 font-semibold text-white"
        >
          {t(expired ? "sharing.renew" : "sharing.issue")}
        </button>
      )}
      {!isTeamHost() && <p className="text-xs text-muted">{t("page.httpsRequired")}</p>}
      <div className="flex gap-6 border-b">
        {[false, true].map((flag) => (
          <button
            key={String(flag)}
            type="button"
            aria-pressed={flag === poster}
            className="border-b-2 border-transparent pb-3 text-sm font-semibold text-muted aria-pressed:border-fg aria-pressed:text-fg"
            onClick={() => setPoster(flag)}
          >
            {t(flag ? "sharing.poster" : "sharing.members")}
          </button>
        ))}
      </div>
      {poster ? (
        issued && !expired ? (
          <div className="rounded-2xl bg-linear-to-br from-orange-300/20 to-indigo-400/20 p-4 text-center">
            <b className="break-words">{data.room.name}</b>
            <p className="my-3 break-all font-mono text-sm">{issued.code}</p>
            <button
              type="button"
              onClick={() => downloadPoster(data.room.name, issued.code, expiry)}
              className="inline-flex items-center gap-2 rounded-full bg-brand px-4 py-2 text-sm text-white"
            >
              <Download size={16} />
              {t("sharing.download")}
            </button>
          </div>
        ) : (
          <p>{t("sharing.createFirst")}</p>
        )
      ) : members.length ? (
        <ul className="space-y-2">
          {members.map((member) => (
            <li key={member.id} className="flex items-center gap-3 break-all">
              <UsersRound className="size-4 shrink-0" />
              {member.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-muted">{t("sharing.empty")}</p>
      )}
    </div>
  );
}
