import { Crosshair, History, SearchX } from "lucide-react";
import { useId, useState } from "react";
import "./recall-quality.css";

type Quality = {
  passed: number;
  total: number;
  missed: number;
  wrong: number;
  stale: number;
  history: number[];
  labels: Record<
    "rate" | "missed" | "wrong" | "stale" | "trend" | "emptyTrend" | "coverage" | "historyHint",
    string
  >;
};

function Trend({ values, title }: { values: number[]; title: string }) {
  const gradient = useId();
  const points = values.map((value, i) => ({
    x: 6 + i * (122 / (values.length - 1)),
    y: 39 - value * 0.32,
    label: value + "%",
  }));
  const line = points.map(({ x, y }) => x + "," + y).join(" ");
  const legend = title + " · " + points.map((p) => p.label).join(" → ");
  return (
    <svg viewBox="0 0 134 46" role="img" aria-label={legend} className="rq-trend">
      <title>{legend}</title>
      <defs>
        <linearGradient id={gradient} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".25" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M5 7H129 M5 23H129 M5 39H129"
        stroke="currentColor"
        opacity=".25"
        strokeDasharray="2 3"
      />
      <polygon points={"6,46 " + line + " 128,46"} fill={`url(#${gradient})`} />
      <polyline
        points={line}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2.5"
        fill="none"
      />
      {points.map(({ x, y, label }, index) => (
        <g key={x}>
          <title>{label}</title>
          {index === points.length - 1 && (
            <circle cx={x} cy={y} r="6" fill="currentColor" opacity=".18" />
          )}
          <circle cx={x} cy={y} r="3.2" fill="currentColor" stroke="var(--color-bg)" />
        </g>
      ))}
    </svg>
  );
}

export function RecallQuality({ passed, total, missed, wrong, stale, history, labels }: Quality) {
  const [expanded, setExpanded] = useState(false);
  const description = useId();
  const comparable = history.length >= 2;
  const caption = comparable ? labels.trend : labels.emptyTrend;
  return (
    <div className="rq-panel">
      <div className="rq-rate">
        <div>
          <span>{labels.rate}</span>
          <strong>{total ? Math.round((passed / total) * 100) + "%" : "—"}</strong>
        </div>
        <button
          type="button"
          className="rq-history"
          aria-label={caption}
          aria-expanded={expanded}
          aria-controls={description}
          title={labels.historyHint}
          onClick={() => setExpanded(!expanded)}
        >
          {comparable && <Trend values={history} title={labels.trend} />}
          <span>{caption}</span>
        </button>
      </div>
      {(
        [
          [labels.missed, missed, SearchX],
          [labels.wrong, wrong, Crosshair],
          [labels.stale, stale, History],
        ] as const
      ).map(([label, count, Icon]) => (
        <div className="rq-stat" key={label}>
          <span>{label}</span>
          <strong>{count}</strong>
          <Icon aria-hidden size={18} />
        </div>
      ))}
      <p className="rq-description" id={description} hidden={!expanded}>
        {labels.coverage} {labels.historyHint}
        {history.length > 0 && <b>{history.map((value) => value + "%").join(" → ")}</b>}
      </p>
    </div>
  );
}

export function RecallEvidence({
  expected,
  actual,
  labels,
}: {
  expected: string;
  actual: string[];
  labels: Record<"expected" | "actual" | "empty", string>;
}) {
  return (
    <dl className="rq-proof">
      <div>
        <dt>{labels.expected}</dt>
        <dd>{expected}</dd>
      </div>
      <div>
        <dt>{labels.actual}</dt>
        <dd>
          {actual.length ? (
            <ul>
              {actual.map((hit, index) => (
                <li key={index}>{hit}</li>
              ))}
            </ul>
          ) : (
            labels.empty
          )}
        </dd>
      </div>
    </dl>
  );
}
