import type { ReviewFilter } from "./review-queues";

export function ReviewFilters(p: {
  label: string;
  items: { id: ReviewFilter; label: string; count: number }[];
  active: ReviewFilter;
  select: (id: ReviewFilter) => void;
}) {
  return (
    <div className="recall-filters" role="group" aria-label={p.label}>
      {p.items.map((item) => {
        const active = item.id === p.active;
        return (
          <button
            key={item.id}
            type="button"
            className={active ? "recall-filters__pill is-active" : "recall-filters__pill"}
            aria-pressed={active}
            onClick={() => p.select(item.id)}
          >
            <span className="recall-filters__label">{item.label}</span>
            <span className="recall-filters__count">{item.count}</span>
          </button>
        );
      })}
    </div>
  );
}
