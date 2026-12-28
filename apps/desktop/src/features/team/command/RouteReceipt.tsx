import { useTranslation } from "react-i18next";
import {
  Archive,
  ArrowUpRight,
  ChevronDown,
  FileText,
  Layers3,
  MessagesSquare,
  RefreshCw,
  Zap,
} from "lucide-react";
import type { TeamConversationResult } from "@agentdesk/shared";
import "./route-receipt.css";

const symbols = {
  quick: Zap,
  recall: Archive,
  analysis: Layers3,
  proposal: ArrowUpRight,
  followup: MessagesSquare,
};
interface Props {
  result: TeamConversationResult;
  busy: boolean;
  retry?: () => void;
}
export function RouteReceipt({ result, busy, retry }: Props) {
  const { t } = useTranslation("team");
  const { routing, references, handoffs } = result;
  const Icon = routing && symbols[routing.route];
  const count = (references?.length ?? 0) + (handoffs?.length ?? 0);
  return (
    <div className="route-receipt">
      {routing && Icon && (
        <div className="route-line">
          <span className="route-name" data-route={routing.route}>
            <Icon aria-hidden size={13} />
            {t(`routing.${routing.route}`)}
          </span>
          <span>{t("routing.elapsed", { ms: routing.elapsedMs })}</span>
          {routing.tokens !== undefined && (
            <span>{t("routing.tokens", { value: routing.tokens })}</span>
          )}
        </div>
      )}
      {count > 0 ? (
        <div className="route-evidence">
          <details>
            <summary>
              <FileText aria-hidden size={13} />
              {t("routing.sources", { value: count })}
              <ChevronDown size={13} aria-hidden />
            </summary>
            <ul>
              {references?.map((ref) => (
                <li key={ref.entryId}>
                  {ref.title} · {t("knowledge.version", { version: ref.version })}
                </li>
              ))}
              {handoffs?.map((receipt) => (
                <li key={receipt.taskId}>
                  {t(`memory.${receipt.environment}`)} · {receipt.title} ·{" "}
                  {receipt.interfaceVersion ?? receipt.revision.slice(0, 10)}
                </li>
              ))}
            </ul>
          </details>
          {retry && (
            <button type="button" disabled={busy} onClick={retry}>
              <RefreshCw size={12} aria-hidden />
              {t("routing.retry")}
            </button>
          )}
        </div>
      ) : references && routing?.route !== "quick" ? (
        <p className="pt-1 text-xs text-muted">{t("conversation.noMatch")}</p>
      ) : null}
    </div>
  );
}
