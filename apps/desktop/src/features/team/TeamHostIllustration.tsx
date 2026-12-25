import { useId } from "react";

export function TeamHostIllustration({ remote }: { remote: boolean }) {
  const id = useId();
  const fill = (name: string) => `url(#${id}-${name})`;
  const color = remote ? "#507aff" : "#fe9365";
  return (
    <div className="ap-illustration" aria-hidden="true">
      <svg viewBox="0 0 260 100" fill="none">
        <defs>
          <linearGradient id={id + "-shell"} x2=".2" y2="1">
            <stop stopColor="#fff" />
            <stop offset=".5" stopColor="#b4beef" />
            <stop offset="1" stopColor="#7385c0" />
          </linearGradient>
          <linearGradient id={id + "-display"} x2=".83" y2="1">
            <stop stopColor="#7656e8" />
            <stop offset=".48" stopColor="#f4a5cc" />
            <stop offset=".96" stopColor="#ffddac" />
          </linearGradient>
          <linearGradient id={id + "-cloud"} x2=".42" y2="1">
            <stop stopColor="white" />
            <stop offset=".52" stopColor="#e3faff" />
            <stop offset="1" stopColor="#8fb3ff" />
          </linearGradient>
          <radialGradient id={id + "-light"}>
            <stop stopColor={color} stopOpacity=".62" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </radialGradient>
          <path id={id + "-star"} d="M0 -7 Q.7 -.8 6 0 Q.7 .8 0 7 Q-.7 .8 -6 0 Q-.7 -.8 0 -7" />
        </defs>
        <ellipse cx="130" cy="81" rx="95" ry="18" fill={fill("light")} />
        <g stroke={color} opacity=".52">
          <ellipse cx="130" cy="81" rx="91" ry="11" />
          <ellipse cx="130" cy="81" rx="113" ry="16" strokeDasharray="2 5" />
        </g>
        <g className="ap-sparks" fill={color}>
          <use href={"#" + id + "-star"} x="54" y="29" />
          <use href={"#" + id + "-star"} x="212" y="43" />
          <circle cx="68" cy="50" r="2" />
          <circle cx="198" cy="17" r="2.4" />
          <circle cx="46" cy="77" r="2.5" stroke="white" />
          <circle cx="208" cy="87" r="2.5" stroke="white" />
        </g>
        {remote ? (
          <g className="ap-cloud">
            <path
              d="M100 75C68 75 68 34 96 33C103 1 147 -3 160 29C192 25 202 73 164 75Z"
              fill="#5c72da"
            />
            <path
              d="M98 70C69 70 68 31 96 30C104 -1 149 -2 159 26C192 22 201 68 164 70Z"
              fill={fill("cloud")}
              stroke="white"
              strokeWidth="2"
            />
            <path
              d="M89 59C97 67 116 67 128 63C149 56 167 46 181 47C180 60 171 67 157 67H104Q94 67 89 59"
              fill="white"
              opacity=".42"
            />
            <image href="/agentdesk.svg#pilot" x="104" y="9" width="52" height="52" />
            <path
              d="M86 44C24 90 191 71 196 27Q196 19 170 23"
              stroke="#7695ff"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <circle cx="178" cy="47" r="4" fill="#7d6bff" stroke="white" />
          </g>
        ) : (
          <g>
            <rect
              x="78"
              y="10"
              width="104"
              height="66"
              rx="10"
              fill="#282e50"
              stroke={fill("shell")}
              strokeWidth="2.5"
            />
            <rect x="82" y="14" width="96" height="58" rx="6" fill={fill("display")} />
            <path
              d="M82 49Q120 8 178 43V21Q178 14 171 14H89Q82 14 82 21Z"
              fill="#fff"
              opacity=".27"
            />
            <image href="/agentdesk.svg#pilot" x="106" y="17" width="48" height="48" />
            <path d="M78 74H182L194 81Q194 86 186 86H74Q66 86 66 81Z" fill={fill("shell")} />
            <path d="M78 74H182L194 81H66Z" fill="#eef1ff" />
            <path d="M116 81H144L142 84H118Z" fill="#8797c5" />
          </g>
        )}
      </svg>
    </div>
  );
}
