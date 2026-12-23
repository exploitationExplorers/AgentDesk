import { useTranslation } from "react-i18next";
import type { MemoryPyramidNode } from "@agentdesk/shared";

interface MemoryMipmapViewProps {
  items: readonly MemoryPyramidNode[];
  fullscreen: boolean;
}

export function MemoryMipmapView({ items, fullscreen }: MemoryMipmapViewProps) {
  const { t } = useTranslation("settings");
  return (
    <div
      data-testid="memory-mipmap-view"
      className={`grid gap-2.5 rounded-2xl border border-white/10 bg-[#080c18] p-4 text-xs text-slate-100 transition-opacity duration-200 motion-reduce:transition-none sm:grid-cols-2 ${
        fullscreen ? "min-h-0 content-start overflow-y-auto" : ""
      }`}
    >
      {items.map((item) => (
        <article key={item.id} className="rounded-xl border border-cyan-300/20 bg-white/[0.03] p-3">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-slate-100">{item.title}</strong>
            <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-cyan-200">
              {item.periodKey}
            </span>
          </div>
          <p className="mt-1.5 leading-5 text-slate-300">{item.summary}</p>
          <p className="mt-1.5 font-mono text-[10px] text-slate-400">
            {t("memoryOs.mipmapSources", { count: item.sourceEpisodeIds.length })}
          </p>
        </article>
      ))}
    </div>
  );
}
