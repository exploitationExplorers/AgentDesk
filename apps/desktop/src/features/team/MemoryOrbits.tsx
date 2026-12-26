export function MemoryOrbits({ brain }: { brain: boolean }) {
  return (
    <svg
      viewBox="0 0 800 500"
      aria-hidden="true"
      preserveAspectRatio={brain ? "xMidYMid meet" : "none"}
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      <g
        aria-hidden="true"
        fill="none"
        pointerEvents="none"
        strokeLinecap="round"
        strokeWidth=".85"
        transform="translate(400 250)"
      >
        <defs>
          {[
            ["flux-cyan", "#aff", ".6", "#0ae", ".12"],
            ["flux-amber", "#fe9", ".48", "#3bf", ".14"],
          ].map(([i, a, o, b, p], k) => (
            <linearGradient key={k} id={i} x2="1" y2="1">
              <stop stopColor={a} stopOpacity={o} />
              <stop offset="1" stopColor={b} stopOpacity={p} />
            </linearGradient>
          ))}
        </defs>
        {brain ? (
          <g>
            <path d="M0-178V178" stroke="#7df" strokeOpacity=".16" strokeDasharray="2 6" />
            <path
              d="M-36-34Q0-44 36-34M-42 0Q0-6 42 0M-36 34Q0 44 36 34"
              stroke="url(#flux-amber)"
            />
            {[-1, 1].map((s) => (
              <g key={s} transform={`scale(${s} 1)`}>
                <path
                  d="M7-166C24-192 80-194 120-168S184-96 190-40S194 86 164 134S78 196 34 182C16 176 7 158 7 136"
                  stroke="url(#flux-cyan)"
                  strokeWidth="1.2"
                />
                <path
                  d="M28-140Q52-104 32-52T74-18M118-138Q102-88 148-44M24-22Q96-24 136 24T126 124M26 74Q82 72 98 128Q106 154 70 162"
                  stroke="#7df"
                  strokeOpacity=".3"
                />
                <path
                  d="M64-122Q138-54 124 48T52 150"
                  stroke="url(#flux-amber)"
                  strokeDasharray="3 5"
                />
                <g strokeOpacity=".6" strokeWidth="2.8">
                  <path d="M74-18h.01M136 24h.01M98 128h.01" stroke="#bef" />
                  <path d="M64-122h.01M124 48h.01" stroke="#fd8" />
                </g>
              </g>
            ))}
          </g>
        ) : (
          <g>
            <path d="M-344 0H344M0-224V224" stroke="#7df" strokeOpacity=".08" />
            {"348 184 0 url(#flux-cyan) .48 .85 3,7|308 134 -12 url(#flux-cyan) 1 1.15|240 110 9 url(#flux-amber) 1 .95 10,6,2,6|168 82 -16 #7df .3 .85 4,5|84 44 6 #fe9 .28"
              .split("|")
              .map((v, i) => {
                const [x, y, r, s, o, w, d] = v.split(" ");
                return (
                  <ellipse
                    key={i}
                    rx={x}
                    ry={y}
                    transform={`rotate(${r})`}
                    stroke={s}
                    strokeOpacity={o}
                    strokeWidth={w}
                    strokeDasharray={d}
                  />
                );
              })}
            <g strokeOpacity=".62" strokeWidth="3">
              <path d="M-301 64h.01M301-64h.01M161-46h.01M0-184h.01" stroke="#bef" />
              <path d="M237 38h.01M-237-38h.01" stroke="#fd8" />
            </g>
          </g>
        )}
      </g>
    </svg>
  );
}
